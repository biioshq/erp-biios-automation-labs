import "server-only";

import { connectDB } from "@/server/db";
import { Employee } from "@/server/models";
import { toDateInput } from "@/lib/dates";
import { addMonths, calcSalary, datesBetween, dayKind, weekdayOf, type CalcMark } from "../salary/calc";
import { daysBetween, joiningMonth, lastDayOf, monthStartIn, salaryMonthOf, salaryPeriod, shiftDate, type MonthStart, type MonthStartChange } from "../salary/months";
import { employeesBetween, finalisedMonths, getMonthStarts, holidaysBetween, marksBetween, monthOf, monthsBetween, rulesByMonth, todayIST, type HrEmployee } from "../server";
import { buildCell, buildEntry, longDayLabel, monthLabel, weekdayName, type Register, type RegisterDay, type RegisterRow, type RegisterTotals } from "./format";
import type { SheetPeriod } from "./request";

/**
 * The attendance sheet: one row per person employed on at least one of its days, one cell per day,
 * and the totals. The Monthly page and the Excel / CSV download both use this.
 *
 * The days and totals come from the same calculation as the Salary tab (with no salary passed in),
 * so late marks, unmarked days and leave always agree with it. Reads only; never reads salaries.
 */

/** Longer ranges get one sheet a month, so a sheet stays readable. */
const MAX_SHEET_DAYS = 62;

/** One sheet: the same days for everyone, or a month where each person has their own days. */
type Block = { month: string | null; from: string; to: string; start: MonthStart };

const monthBlock = (month: string, start: MonthStart): Block => ({ month, from: `${month}-01`, to: lastDayOf(month), start });

function blocksOf(period: SheetPeriod, monthStarts: MonthStartChange[], oneTable: boolean): Block[] {
  if (period.kind === "months") {
    const months = monthsBetween(`${period.from}-01`, `${period.to}-01`);
    // As the salary month is set: everyone has their own days on every sheet once one month needs it.
    const own = [addMonths(months[0], -1), ...months].some((m) => monthStartIn(m, monthStarts) === "joining_day");
    const blocks = months.map((m) => monthBlock(m, period.start ?? (own ? "joining_day" : "first")));
    if (!oneTable || blocks.length === 1 || blocks[0].start === "joining_day") return blocks;
    return [{ month: null, from: blocks[0].from, to: blocks[blocks.length - 1].to, start: "first" }];
  }
  const { from, to } = period;
  if (oneTable || daysBetween(from, to) <= MAX_SHEET_DAYS) return [{ month: null, from, to, start: "first" }];
  return monthsBetween(from, to).map((m) => {
    const block = monthBlock(m, "first");
    const cut = { from: block.from < from ? from : block.from, to: block.to > to ? to : block.to };
    return { ...block, ...cut, month: cut.from === block.from && cut.to === block.to ? m : null };
  });
}

/**
 * The days of a person's row on each sheet. A month from the joining day is their salary month when
 * salaries use it too (`asSet`: always). No day is on two sheets: in a file that starts before the switch,
 * the days left over by it are on the sheet before.
 */
function windowsOf(blocks: Block[], joinDate: string | null, monthStarts: MonthStartChange[], asSet: boolean): { from: string; to: string }[] {
  let done = "";
  return blocks.map((block) => {
    if (block.start !== "joining_day" || !block.month) return { from: block.from, to: block.to };
    const { from, to } = asSet || monthStartIn(block.month, monthStarts) === "joining_day" ? salaryPeriod(block.month, joinDate, monthStarts) : joiningMonth(block.month, joinDate);
    const days = { from: from <= done ? shiftDate(done, 1) : from, to };
    done = to;
    return days;
  });
}

/**
 * The sheets of a download, or of the Monthly page. `oneTable` keeps one table where the days are the
 * same for everyone (a CSV file holds one table).
 */
export async function getSheets(period: SheetPeriod, opts: { employeeIds?: string[] | null; oneTable?: boolean } = {}): Promise<Register[]> {
  const today = todayIST();
  const monthStarts = await getMonthStarts();
  const blocks = blocksOf(period, monthStarts, Boolean(opts.oneTable));
  const from = blocks[0].from;
  const last = blocks[blocks.length - 1];
  const to = last.start === "joining_day" && last.month ? lastDayOf(addMonths(last.month, 1)) : last.to;
  const [everyone, holidays, rulesOf, locked] = await Promise.all([
    employeesBetween(from, to, { withSalary: false }),
    holidaysBetween(from, to),
    rulesByMonth(monthsBetween(`${addMonths(monthOf(from), -1)}-01`, to)),
    finalisedMonths(blocks.flatMap((b) => (b.month ? [b.month] : []))),
  ]);
  const wanted = opts.employeeIds ? new Set(opts.employeeIds) : null;
  const employees = wanted ? everyone.filter((e) => wanted.has(e.id)) : everyone;
  const holidayOn = new Map(holidays.map((h) => [h.date, h.name]));

  type Mark = CalcMark & { notes: string | null };
  const marksBy = new Map<string, Mark[]>();
  for (const m of await marksBetween(from, to, wanted ? employees.map((e) => e.id) : undefined)) {
    const list = marksBy.get(m.employeeId) ?? [];
    list.push({ date: m.date, status: m.status, leaveType: m.leaveType, inTime: m.inTime, outTime: m.outTime, notes: m.notes });
    marksBy.set(m.employeeId, list);
  }

  const rowFor = (employee: HrEmployee, days: { from: string; to: string }): RegisterRow => {
    const own = marksBy.get(employee.id) ?? [];
    const byDate = new Map(own.map((m) => [m.date, m]));
    const row: RegisterRow = {
      id: employee.id, name: employee.name, code: employee.code, designation: employee.designation ?? null, joinDate: employee.joinDate, exitDate: employee.exitDate, ...days,
      cells: [], entries: [], totals: { present: 0, halfDays: 0, absent: 0, leave: 0, late: 0, unmarked: 0, workedMinutes: 0 },
    };
    // Each stretch of days by the rules of the salary month it belongs to for this person.
    for (let start = days.from; start <= days.to; ) {
      const month = salaryMonthOf(start, employee.joinDate, monthStarts);
      const monthEnd = salaryPeriod(month, employee.joinDate, monthStarts).to;
      const part = { from: start, to: monthEnd < days.to ? monthEnd : days.to };
      const rules = rulesOf(month);
      const line = calcSalary({ month, period: { ...part, parts: [{ ...part, span: part }] }, employee: { ...employee, monthlySalary: 0 }, marks: own, rules, holidays, today });
      for (const day of line.breakdown) {
        const mark = byDate.get(day.date) ?? null;
        row.cells.push(buildCell({ name: employee.name, day, mark, today, rules }));
        if (day.status !== "not_employed") row.entries.push(buildEntry(day, mark));
      }
      const t: RegisterTotals = row.totals;
      t.present += line.days.present;
      t.halfDays += line.days.halfDays;
      t.absent += line.days.absent;
      t.leave += line.days.leavePaid + line.days.leaveUnpaid;
      t.late += line.days.late;
      t.unmarked += line.days.unmarked;
      t.workedMinutes += line.workedMinutes;
      start = shiftDate(part.to, 1);
    }
    return row;
  };

  const asSet = period.kind === "months" && period.start === null;
  const people = employees.map((e) => ({ e, windows: windowsOf(blocks, e.joinDate, monthStarts, asSet) }));

  return blocks.map((block, i) => {
    const joining = block.start === "joining_day";
    const days: RegisterDay[] = joining
      ? []
      : datesBetween(block.from, block.to).map((date) => {
          const name = weekdayName(weekdayOf(date));
          return { date, day: Number(date.slice(8, 10)), weekday: name.slice(0, 1), weekdayName: name, ...dayKind(date, rulesOf(monthOf(date)), holidayOn), isToday: date === today };
        });
    const rows = people
      .map(({ e, windows }) => ({ e, days: windows[i] }))
      .filter(({ e, days: d }) => (!e.joinDate || e.joinDate <= d.to) && (!e.exitDate || e.exitDate >= d.from))
      .map(({ e, days: d }) => rowFor(e, d));
    const lastDay = rows.reduce((end, r) => (r.to > end ? r.to : end), block.to);
    const rules = rulesOf(block.month ?? monthOf(block.to));
    return {
      month: block.month,
      start: block.start,
      from: block.from,
      to: lastDay,
      label: block.month ? monthLabel(block.month) : `${longDayLabel(block.from)} to ${longDayLabel(block.to)}`,
      today,
      // A finalised salary locks these days only when the sheet and the salary cover the same ones.
      locked:
        block.month !== null &&
        locked.has(block.month) &&
        rows.every((r) => {
          // Only the days they were employed: someone who joined this month has blank days before it.
          const own = salaryPeriod(block.month!, r.joinDate, monthStarts);
          const from = r.joinDate && r.joinDate > r.from ? r.joinDate : r.from;
          const to = r.exitDate && r.exitDate < r.to ? r.exitDate : r.to;
          return from >= own.from && to <= own.to;
        }),
      days,
      workingDays: joining ? null : days.filter((d) => d.kind === "working").length,
      rows,
      leaveTypes: rules.leaveTypes.map((t) => ({ code: t.code, name: t.name })),
      holidays: holidays.filter((h) => h.date >= block.from && h.date <= lastDay).map((h) => ({ date: h.date, name: h.name })),
    };
  });
}

/** One month for the Monthly page. */
export async function getRegister(month: string, start: MonthStart | null): Promise<Register> {
  return (await getSheets({ kind: "months", from: month, to: month, start }))[0];
}

/** Everyone who can be picked for a download, people who left included. No salary. */
export async function sheetPeople(): Promise<{ id: string; name: string; code: string; left: string | null }[]> {
  await connectDB();
  const rows = await Employee.find({}, { name: 1, code: 1, exitDate: 1 }).sort({ name: 1 }).lean();
  return rows.map((e) => ({ id: String(e._id), name: e.name, code: e.code, left: e.exitDate ? toDateInput(e.exitDate) : null }));
}
