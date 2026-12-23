import "server-only";

import { Types } from "mongoose";
import { connectDB } from "@/server/db";
import { Attendance, Employee, HrHoliday, HrSettings, LeaveOpening, PayrollAdjustment, PayrollRun } from "@/server/models";
import { AppError } from "@/server/errors";
import { fromDateInput, toDateInput } from "@/lib/dates";
import { DEFAULT_HR_RULES, type HrRules } from "./constants";
import { hrRulesSchema } from "./schemas";
import { addMonths, dayKind, daysInMonth, leaveUnits, leaveYearStart, type CalcEmployee, type CalcHoliday, type CalcMark, type LeaveOpeningDays } from "./salary/calc";

/**
 * Shared server reads and checks for HR. Every HR page and action goes through these, so the
 * daily sheet, the register, leaves and salary agree on who is employed, the rules and the locks.
 */

const globalForHr = globalThis as unknown as { __hrIndexes?: Promise<void> };

/**
 * Makes sure the HR collections have their indexes (one mark per person per day, one run per month,
 * one holiday per date, one rules document). On Vercel the startup setup does not run and Mongoose
 * builds no indexes in production, so HR builds its own the first time it is used in a process.
 * Only the new HR collections are touched. A failure is logged and retried later; it never blocks HR.
 */
export function ensureHrIndexes(): Promise<void> {
  globalForHr.__hrIndexes ??= Promise.all([Attendance, HrHoliday, HrSettings, LeaveOpening, PayrollAdjustment, PayrollRun].map((m) => m.createIndexes()))
    .then(() => undefined)
    .catch((error) => {
      console.error("[hr] could not create the HR indexes; will try again", error);
      globalForHr.__hrIndexes = undefined;
    });
  return globalForHr.__hrIndexes;
}

/** Today in India, "YYYY-MM-DD". */
export function todayIST(): string {
  return toDateInput(new Date());
}

/** "2026-11-19" → "2026-11". */
export const monthOf = (date: string) => date.slice(0, 7);

/** The first and last day of a month as "YYYY-MM-DD". */
export function monthRange(month: string): { from: string; to: string } {
  return { from: `${month}-01`, to: `${month}-${String(daysInMonth(month)).padStart(2, "0")}` };
}

/** The attendance rules: the saved ones, or the defaults when none were saved. Never writes. */
export async function getHrRules(): Promise<{ rules: HrRules; saved: boolean; updatedAt: string | null }> {
  await connectDB();
  await ensureHrIndexes();
  const doc = await HrSettings.findOne({ key: "default" }).lean();
  if (!doc) return { rules: DEFAULT_HR_RULES, saved: false, updatedAt: null };
  const parsed = hrRulesSchema.safeParse({ ...DEFAULT_HR_RULES, ...(doc.rules as Partial<HrRules>) });
  if (!parsed.success) {
    console.warn("[hr] saved attendance rules did not validate; using the defaults", parsed.error.issues[0]);
    return { rules: DEFAULT_HR_RULES, saved: true, updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : null };
  }
  return { rules: parsed.data, saved: true, updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : null };
}

/** The rules stored with a finalised month, or null when they were not stored or do not validate. */
export function storedRules(raw: unknown): HrRules | null {
  if (!raw || typeof raw !== "object") return null;
  const parsed = hrRulesSchema.safeParse({ ...DEFAULT_HR_RULES, ...(raw as Partial<HrRules>) });
  return parsed.success ? parsed.data : null;
}

/**
 * The rules each of these months is worked out with: a finalised month, and one reopened with its
 * rules kept, use the rules stored with it; every other month uses the current ones. A reopened month
 * also knows leave types added since, so leave recorded with one while correcting it is not lost.
 */
export async function rulesByMonth(months: string[]): Promise<(month: string) => HrRules> {
  const [{ rules }, runs] = await Promise.all([
    getHrRules(),
    PayrollRun.find({ month: { $in: [...new Set(months)] } }, { month: 1, status: 1, keepRules: 1, rules: 1 }).lean(),
  ]);
  const own = new Map<string, HrRules>();
  for (const run of runs) {
    if (run.status !== "finalised" && !run.keepRules) continue;
    const stored = storedRules(run.rules);
    if (!stored) continue;
    const known = new Set(stored.leaveTypes.map((t) => t.code));
    own.set(run.month, run.status === "finalised" ? stored : { ...stored, leaveTypes: [...stored.leaveTypes, ...rules.leaveTypes.filter((t) => !known.has(t.code))] });
  }
  return (month) => own.get(month) ?? rules;
}

/** The rules one month is worked out with (see rulesByMonth). */
export async function rulesForMonth(month: string): Promise<HrRules> {
  return (await rulesByMonth([month]))(month);
}

/** The months ("YYYY-MM") a range of days touches. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = monthOf(from); m <= monthOf(to); m = addMonths(m, 1)) out.push(m);
  return out;
}

/**
 * The monthly salary in force in `month`. From the last recorded change on it is `monthlySalary` itself,
 * the amount the Employees page shows, so the two cannot differ; earlier months use the history.
 */
export function salaryIn(month: string, employee: { monthlySalary?: number | null; salaryHistory?: { from: string; amount: number }[] | null }): number {
  const history = employee.salaryHistory ?? [];
  const last = history.at(-1);
  if (!last || month >= last.from) return Number(employee.monthlySalary ?? 0);
  return Number((history.filter((h) => h.from <= month).at(-1) ?? history[0]).amount);
}

/** Holidays from `from` to `to` ("YYYY-MM-DD", both included), oldest first. */
export async function holidaysBetween(from: string, to: string): Promise<(CalcHoliday & { id: string })[]> {
  await connectDB();
  const rows = await HrHoliday.find({ date: { $gte: fromDateInput(from), $lte: fromDateInput(to) } })
    .sort({ date: 1 })
    .lean();
  return rows.map((h) => ({ id: String(h._id), date: toDateInput(h.date), name: h.name }));
}

export type HrEmployee = CalcEmployee & {
  department: string;
  status: string;
  employmentType: string;
};

/**
 * Employees who were employed on at least one day from `from` to `to`: joined on or before `to`
 * (or no join date), and not gone before `from` (no exit date, or an exit date on or after `from`).
 * Someone marked "exited" without an exit date has no days to mark and is left out.
 * `monthlySalary` is the one in force in the month of `to`, and 0 unless `withSalary` (callers pass it only with the salaries data permission).
 */
export async function employeesBetween(from: string, to: string, opts: { withSalary: boolean }): Promise<HrEmployee[]> {
  await connectDB();
  const start = fromDateInput(from);
  const end = fromDateInput(to);
  const rows = await Employee.find(
    {
      $and: [
        { $or: [{ joinDate: null }, { joinDate: { $exists: false } }, { joinDate: { $lte: end } }] },
        { $or: [{ exitDate: { $gte: start } }, { $and: [{ $or: [{ exitDate: null }, { exitDate: { $exists: false } }] }, { status: { $ne: "exited" } }] }] },
      ],
    },
    { code: 1, name: 1, designation: 1, department: 1, status: 1, employmentType: 1, joinDate: 1, exitDate: 1, ...(opts.withSalary ? { monthlySalary: 1, salaryHistory: 1 } : {}) },
  )
    .sort({ name: 1 })
    .lean();
  return rows.map((e) => ({
    id: String(e._id),
    name: e.name,
    code: e.code,
    designation: e.designation ?? null,
    department: e.department ?? "engineering",
    status: e.status ?? "active",
    employmentType: e.employmentType ?? "full_time",
    joinDate: e.joinDate ? toDateInput(e.joinDate) : null,
    exitDate: e.exitDate ? toDateInput(e.exitDate) : null,
    monthlySalary: opts.withSalary ? salaryIn(monthOf(to), e) : 0,
  }));
}

/** True when the employee was employed on that day. */
export function employedOn(e: Pick<CalcEmployee, "joinDate" | "exitDate">, date: string): boolean {
  return (!e.joinDate || date >= e.joinDate) && (!e.exitDate || date <= e.exitDate);
}

/** Attendance marks from `from` to `to`, optionally for some employees, as plain rows. */
export async function marksBetween(
  from: string,
  to: string,
  employeeIds?: string[],
): Promise<(CalcMark & { id: string; employeeId: string; notes: string | null; leaveBatch: string | null; updatedAt: string | null })[]> {
  await connectDB();
  const rows = await Attendance.find({
    date: { $gte: fromDateInput(from), $lte: fromDateInput(to) },
    ...(employeeIds ? { employee: { $in: employeeIds.map((id) => new Types.ObjectId(id)) } } : {}),
  })
    .sort({ date: 1 })
    .lean();
  return rows.map((a) => ({
    id: String(a._id),
    employeeId: String(a.employee),
    date: toDateInput(a.date),
    status: a.status as CalcMark["status"],
    leaveType: a.leaveType ?? null,
    inTime: a.inTime ?? null,
    outTime: a.outTime ?? null,
    notes: a.notes ?? null,
    leaveBatch: a.leaveBatch ?? null,
    updatedAt: a.updatedAt ? new Date(a.updatedAt).toISOString() : null,
  }));
}

/**
 * Leave days of each type each employee used from the start of the leave year up to (not
 * including) `month`, counted as calcSalary counts them, each day by its own month's rules, and only
 * on days they were employed.
 */
export async function leaveUsedBefore(month: string, rules: HrRules, employees: Pick<HrEmployee, "id" | "joinDate" | "exitDate">[]): Promise<Map<string, Record<string, number>>> {
  const first = leaveYearStart(month, rules.leaveYearStartMonth);
  const out = new Map<string, Record<string, number>>();
  if (first >= month || !employees.length) return out;
  const from = `${first}-01`;
  const { to } = monthRange(addMonths(month, -1));
  const [rows, holidayList, rulesOf] = await Promise.all([marksBetween(from, to, employees.map((e) => e.id)), holidaysBetween(from, to), rulesByMonth(monthsBetween(from, to))]);
  const holidays = new Map(holidayList.map((h) => [h.date, h.name]));
  const byId = new Map(employees.map((e) => [e.id, e]));
  for (const r of rows) {
    const person = byId.get(r.employeeId);
    if (!r.leaveType || !person || !employedOn(person, r.date)) continue;
    const units = leaveUnits(r, dayKind(r.date, rulesOf(monthOf(r.date)), holidays).kind);
    if (!units) continue;
    const used = out.get(r.employeeId) ?? {};
    used[r.leaveType] = (used[r.leaveType] ?? 0) + units;
    out.set(r.employeeId, used);
  }
  return out;
}

/** Starting leave balances for the leave year that starts in `yearStart`: by employee id, then type code. */
export async function leaveOpenings(yearStart: string, employeeIds?: string[]): Promise<Map<string, Record<string, LeaveOpeningDays>>> {
  await connectDB();
  const rows = await LeaveOpening.find({ yearStart, ...(employeeIds ? { employee: { $in: employeeIds.map((id) => new Types.ObjectId(id)) } } : {}) }).lean();
  const out = new Map<string, Record<string, LeaveOpeningDays>>();
  for (const r of rows) {
    const id = String(r.employee);
    out.set(id, { ...out.get(id), [r.leaveType]: { used: Number(r.used ?? 0), extra: Number(r.extra ?? 0) } });
  }
  return out;
}

/** The months ("YYYY-MM") among these that are finalised. */
export async function finalisedMonths(months: string[]): Promise<Set<string>> {
  await connectDB();
  await ensureHrIndexes();
  if (!months.length) return new Set();
  const rows = await PayrollRun.find({ month: { $in: [...new Set(months)] }, status: "finalised" }, { month: 1 }).lean();
  return new Set(rows.map((r) => r.month));
}

/** Refuses a change to attendance, leave or adjustments in a finalised month. */
export async function assertMonthsOpen(months: string[]) {
  const locked = [...(await finalisedMonths(months))].sort();
  if (locked.length) {
    throw new AppError(
      `The salary for ${monthNames(locked)} is finalised, so its attendance is locked. Reopen the month on the Salary tab to change it.`,
      "conflict",
    );
  }
}

const monthNames = (months: string[]) =>
  months.map((m) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })).join(" and ");

/**
 * Refuses a change to leave in these months while a later month of the same leave year is finalised:
 * its salary was worked out from the leave used before it, so the yearly allowance would be paid twice
 * or not at all. Call it only when the leave days change; other marks do not affect later months.
 */
export async function assertLaterLeaveOpen(months: string[]) {
  if (!months.length) return;
  const { rules } = await getHrRules();
  const later = new Set<string>();
  for (const m of new Set(months)) {
    const end = addMonths(leaveYearStart(m, rules.leaveYearStartMonth), 11);
    for (let n = addMonths(m, 1); n <= end; n = addMonths(n, 1)) later.add(n);
  }
  const locked = [...(await finalisedMonths([...later]))].sort();
  if (locked.length) {
    throw new AppError(
      `The salary for ${monthNames(locked)} is finalised, and it was worked out from the leave used before it. Reopen ${locked.length === 1 ? "that month" : "those months"} on the Salary tab first, then change this leave.`,
      "conflict",
    );
  }
}
