import "server-only";

import { Types } from "mongoose";
import { connectDB } from "@/server/db";
import { Employee, Expense, PayrollAdjustment, PayrollRun, User } from "@/server/models";
import { fromDateInput, toDateInput } from "@/lib/dates";
import { round2 } from "@/lib/format";
import type { HrRules } from "../constants";
import { holidaysBetween, leaveOpenings, leaveUsedBefore, marksBetween, monthRange, rulesForMonth, salaryMonthPeople, todayIST } from "../server";
import { calcSalary, leaveYearStart, type CalcMark, type SalaryLine } from "./calc";
import { isCalendarMonth, monthStartIn, shiftDate } from "./months";
import type { LeftOutAdjustment, SalaryMonthData, SalaryRow, SalaryRunInfo, SalaryTotals } from "./types";

/**
 * Reads for the salary page, its export and the finalise action. The page, the export and a
 * finalised snapshot all come from computeSalaryLines, so they always agree. Nothing here writes.
 */

/** Warnings that would tell someone without the salaries permission about a person's pay. */
const AMOUNT_WARNINGS = [/^No monthly salary/, /^Deductions are more/];

/** A line with every rupee figure removed, for people without "data.salaries". */
function withoutAmounts(line: SalaryLine): SalaryLine {
  return {
    ...line,
    monthlySalary: 0,
    perDay: 0,
    earned: 0,
    overtimePay: 0,
    additions: 0,
    deductions: 0,
    net: 0,
    ...(line.parts ? { parts: line.parts.map((p) => ({ ...p, earned: 0, overtimePay: 0 })) } : {}),
    adjustmentNote: null,
    warnings: line.warnings.filter((w) => !AMOUNT_WARNINGS.some((r) => r.test(w))),
  };
}

/** Bonuses and deductions saved for a month, by employee id. */
async function adjustmentsFor(month: string): Promise<Map<string, { additions: number; deductions: number; note: string | null }>> {
  await connectDB();
  const rows = await PayrollAdjustment.find({ month }).lean();
  return new Map(
    rows.map((a) => [String(a.employee), { additions: Number(a.additions ?? 0), deductions: Number(a.deductions ?? 0), note: a.note ?? null }]),
  );
}

/**
 * Works out every employed person's salary for a month from attendance, live. `withSalary` false
 * never loads a monthly salary or an adjustment, and the lines carry no amounts.
 */
export async function computeSalaryLines(month: string, opts: { withSalary: boolean }): Promise<{ lines: SalaryLine[]; rules: HrRules }> {
  const [rules, { people: employees, monthStarts }] = await Promise.all([rulesForMonth(month), salaryMonthPeople(month, opts)]);
  if (!employees.length) return { lines: [], rules };
  const ids = employees.map((e) => e.id);
  const { from, to: monthEnd } = monthRange(month);
  const to = employees.reduce((last, e) => (e.period.to > last ? e.period.to : last), monthEnd);
  const yearStart = leaveYearStart(month, rules.leaveYearStartMonth);
  const nextYearStart = leaveYearStart(to.slice(0, 7), rules.leaveYearStartMonth);
  const [holidays, marks, used, openings, nextOpenings, adjustments] = await Promise.all([
    holidaysBetween(from, to),
    marksBetween(from, to, ids),
    leaveUsedBefore(rules, employees.map((e) => ({ id: e.id, joinDate: e.joinDate, exitDate: e.exitDate, from: e.period.from })), monthStarts),
    leaveOpenings(yearStart, ids),
    nextYearStart === yearStart ? null : leaveOpenings(nextYearStart, ids),
    opts.withSalary ? adjustmentsFor(month) : Promise.resolve(new Map<string, { additions: number; deductions: number; note: string | null }>()),
  ]);
  const marksBy = new Map<string, CalcMark[]>();
  for (const m of marks) {
    const list = marksBy.get(m.employeeId) ?? [];
    list.push({ date: m.date, status: m.status, leaveType: m.leaveType, inTime: m.inTime, outTime: m.outTime });
    marksBy.set(m.employeeId, list);
  }
  const today = todayIST();
  const fromJoiningDay = monthStartIn(month, monthStarts) === "joining_day";
  const lines = employees.map(({ period, ...employee }) => {
    const line = calcSalary({
      month,
      period: isCalendarMonth(month, period) ? null : period,
      employee,
      marks: marksBy.get(employee.id) ?? [],
      rules,
      holidays,
      leaveUsedBefore: used.get(employee.id),
      leaveOpening: openings.get(employee.id),
      nextLeaveOpening: nextOpenings?.get(employee.id),
      adjustment: adjustments.get(employee.id) ?? null,
      today,
    });
    if (fromJoiningDay && !employee.joinDate) line.warnings.push("No joining date is set for this person on the Employees page, so their month runs from the 1st.");
    return line;
  });
  return { lines: opts.withSalary ? lines : lines.map(withoutAmounts), rules };
}

/** Pay lost to loss-of-pay days, at the daily rate of the days they fall on. */
function lopAmount(l: SalaryLine): number {
  const lost = (days: number, baseDays: number) => (baseDays > 0 ? Math.min(l.monthlySalary, (l.monthlySalary * days) / baseDays) : 0);
  return l.parts ? l.parts.reduce((sum, p) => sum + lost(p.lop, p.baseDays), 0) : lost(l.days.lop, l.baseDays);
}

export function salaryTotals(lines: SalaryLine[]): SalaryTotals {
  const sum = (pick: (l: SalaryLine) => number) => round2(lines.reduce((s, l) => s + (Number(pick(l)) || 0), 0));
  const monthlySalary = sum((l) => l.monthlySalary);
  const earned = sum((l) => l.earned);
  return {
    people: lines.length,
    monthlySalary,
    earned,
    lopDays: sum((l) => l.days.lop),
    // Pay lost to loss-of-pay days only; joining or leaving part-way through the month is not loss of pay.
    lopAmount: sum(lopAmount),
    overtimeMinutes: sum((l) => l.overtimeMinutes),
    overtimePay: sum((l) => l.overtimePay),
    additions: sum((l) => l.additions),
    deductions: sum((l) => l.deductions),
    net: sum((l) => l.net),
    unmarked: sum((l) => l.days.unmarked),
  };
}

/** Sum of "salaries" expenses dated in each person's month, by employee. Read only. */
async function bookedByEmployee(lines: SalaryLine[]): Promise<Map<string, number>> {
  const periods = new Map(lines.filter((l) => Types.ObjectId.isValid(l.employeeId)).map((l) => [l.employeeId, l.period ?? monthRange(l.month)]));
  if (!periods.size) return new Map();
  await connectDB();
  const all = [...periods.values()];
  const from = all.map((p) => p.from).sort()[0];
  const to = all.map((p) => p.to).sort().at(-1)!;
  const rows = await Expense.aggregate<{ _id: { employee: Types.ObjectId; date: Date }; total: number }>([
    {
      $match: {
        category: "salaries",
        employee: { $in: [...periods.keys()].map((id) => new Types.ObjectId(id)) },
        date: { $gte: fromDateInput(from), $lt: fromDateInput(shiftDate(to, 1)) },
      },
    },
    { $group: { _id: { employee: "$employee", date: "$date" }, total: { $sum: "$amount" } } },
  ]);
  const out = new Map<string, number>();
  for (const r of rows) {
    const id = String(r._id.employee);
    const period = periods.get(id)!;
    const date = toDateInput(r._id.date);
    if (date >= period.from && date <= period.to) out.set(id, round2((out.get(id) ?? 0) + r.total));
  }
  return out;
}

/**
 * Bonuses and deductions saved for the month for people who have no line in it, so they are in no
 * salary: an exit date set later can leave someone without days in the month.
 */
async function adjustmentsLeftOut(month: string, lines: SalaryLine[]): Promise<LeftOutAdjustment[]> {
  const withLine = new Set(lines.map((l) => l.employeeId));
  const left = [...(await adjustmentsFor(month))].filter(([id, a]) => !withLine.has(id) && (a.additions || a.deductions));
  if (!left.length) return [];
  const people = await Employee.find({ _id: { $in: left.map(([id]) => new Types.ObjectId(id)) } }, { name: 1 }).lean();
  const names = new Map(people.map((p) => [String(p._id), p.name]));
  return left
    .map(([employeeId, a]) => ({ employeeId, name: names.get(employeeId) ?? "A deleted person", additions: a.additions, deductions: a.deductions }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function userNames(ids: (Types.ObjectId | null | undefined)[]): Promise<Map<string, string>> {
  const list = ids.filter((id): id is Types.ObjectId => Boolean(id));
  if (!list.length) return new Map();
  const rows = await User.find({ _id: { $in: list } }, { name: 1, email: 1 }).lean();
  return new Map(rows.map((u) => [String(u._id), u.name || u.email || "Someone"]));
}

/**
 * Everything the salary page and the export show for a month: the stored lines of a finalised
 * month, otherwise the lines worked out live. Amounts only with `withSalary`.
 */
export async function getSalaryMonth(month: string, opts: { withSalary: boolean }): Promise<SalaryMonthData> {
  await connectDB();
  const run = await PayrollRun.findOne({ month }).lean();
  const finalised = run?.status === "finalised";

  let lines: SalaryLine[];
  let rules: HrRules;
  if (finalised) {
    lines = (run.lines ?? []) as SalaryLine[];
    rules = await rulesForMonth(month);
    if (!opts.withSalary) lines = lines.map(withoutAmounts);
  } else {
    ({ lines, rules } = await computeSalaryLines(month, opts));
  }

  const [booked, names, leftOut] = await Promise.all([
    opts.withSalary ? bookedByEmployee(lines) : Promise.resolve(null),
    run ? userNames([run.finalisedBy, run.reopenedBy]) : Promise.resolve(new Map<string, string>()),
    opts.withSalary && !finalised ? adjustmentsLeftOut(month, lines) : Promise.resolve([]),
  ]);

  const rows: SalaryRow[] = lines.map((l) => ({ ...l, booked: booked ? (booked.get(l.employeeId) ?? 0) : null }));
  const info: SalaryRunInfo | null = run
    ? {
        status: run.status as SalaryRunInfo["status"],
        finalisedAt: run.finalisedAt ? new Date(run.finalisedAt).toISOString() : null,
        finalisedByName: run.finalisedBy ? (names.get(String(run.finalisedBy)) ?? null) : null,
        reopenedAt: run.reopenedAt ? new Date(run.reopenedAt).toISOString() : null,
        reopenedByName: run.reopenedBy ? (names.get(String(run.reopenedBy)) ?? null) : null,
      }
    : null;

  return {
    month,
    rules,
    rows,
    totals: salaryTotals(lines),
    finalised,
    lastDay: lines.reduce((last, l) => (l.period && l.period.to > last ? l.period.to : last), monthRange(month).to),
    run: info,
    withSalary: opts.withSalary,
    leftOut,
    bookedTotal: booked ? round2(rows.reduce((s, r) => s + (r.booked ?? 0), 0)) : null,
  };
}
