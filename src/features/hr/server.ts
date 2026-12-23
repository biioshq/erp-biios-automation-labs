import "server-only";

import { Types } from "mongoose";
import { connectDB } from "@/server/db";
import { Attendance, Employee, HrHoliday, HrSettings, LeaveOpening, PayrollAdjustment, PayrollRun } from "@/server/models";
import { AppError } from "@/server/errors";
import { fromDateInput, toDateInput } from "@/lib/dates";
import { DEFAULT_HR_RULES, type HrRules } from "./constants";
import { hrRulesSchema, monthStartSchema } from "./schemas";
import { addMonths, dayKind, daysInMonth, leaveUnits, leaveYearStart, type CalcEmployee, type CalcHoliday, type CalcMark, type LeaveOpeningDays, type SalaryLine, type SalaryPeriod } from "./salary/calc";
import { countsIn, lastDayOf, linePaidDays, paidDays, salaryMonthOf, salaryPeriod, shiftDate, type MonthStartChange } from "./salary/months";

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
export async function getHrRules(): Promise<{ rules: HrRules; saved: boolean; updatedAt: string | null; monthStarts: MonthStartChange[] }> {
  await connectDB();
  await ensureHrIndexes();
  const doc = await HrSettings.findOne({ key: "default" }).lean();
  if (!doc) return { rules: DEFAULT_HR_RULES, saved: false, updatedAt: null, monthStarts: [] };
  const monthStarts = readMonthStarts(doc.monthStarts);
  // The month setting can be saved before the rules ever were.
  const saved = Boolean(doc.rules);
  const parsed = hrRulesSchema.safeParse({ ...DEFAULT_HR_RULES, ...(doc.rules as Partial<HrRules>) });
  if (!parsed.success) {
    console.warn("[hr] saved attendance rules did not validate; using the defaults", parsed.error.issues[0]);
    return { rules: DEFAULT_HR_RULES, saved, updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : null, monthStarts };
  }
  return { rules: parsed.data, saved, updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : null, monthStarts };
}

function readMonthStarts(raw: unknown): MonthStartChange[] {
  const list = Array.isArray(raw) ? raw.map((c) => monthStartSchema.safeParse({ from: c?.from, start: c?.start })) : [];
  return list.flatMap((p) => (p.success ? [p.data] : [])).sort((a, b) => a.from.localeCompare(b.from));
}

/** From which month on months start on the 1st or on each person's joining day. Empty: always the 1st. */
export async function getMonthStarts(): Promise<MonthStartChange[]> {
  await connectDB();
  const doc = await HrSettings.findOne({ key: "default" }, { monthStarts: 1 }).lean();
  return readMonthStarts(doc?.monthStarts);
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
 * `monthlySalary` is the one in force in `month` (the month of `to` when left out), and 0 unless `withSalary` (callers pass it only with the salaries data permission).
 */
export async function employeesBetween(from: string, to: string, opts: { withSalary: boolean; month?: string }): Promise<HrEmployee[]> {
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
    monthlySalary: opts.withSalary ? salaryIn(opts.month ?? monthOf(to), e) : 0,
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

/** The people employed on at least one day of a salary month, each with the days it covers for them. */
export async function salaryMonthPeople(month: string, opts: { withSalary: boolean }): Promise<{ people: (HrEmployee & { period: SalaryPeriod })[]; monthStarts: MonthStartChange[] }> {
  const monthStarts = await getMonthStarts();
  // A month from a joining day ends in the next calendar month.
  const employees = await employeesBetween(`${month}-01`, lastDayOf(monthStarts.length ? addMonths(month, 1) : month), { ...opts, month });
  const people = employees
    .map((e) => ({ ...e, period: salaryPeriod(month, e.joinDate, monthStarts) }))
    .filter((e) => (!e.joinDate || e.joinDate <= e.period.to) && (!e.exitDate || e.exitDate >= e.period.from));
  return { people, monthStarts };
}

/**
 * Leave days of each type each person used from the start of the leave year up to (not including)
 * `from`, their month's first day. Counted as calcSalary counts them, each day by the rules of the
 * salary month it belongs to, and only on days they were employed.
 */
export async function leaveUsedBefore(rules: HrRules, people: (Pick<HrEmployee, "id" | "joinDate" | "exitDate"> & { from: string })[], monthStarts: MonthStartChange[]): Promise<Map<string, Record<string, number>>> {
  const out = new Map<string, Record<string, number>>();
  const byId = new Map(
    people.map((p) => [p.id, { ...p, since: `${leaveYearStart(monthOf(p.from), rules.leaveYearStartMonth)}-01` }] as const).filter(([, p]) => p.since < p.from),
  );
  if (!byId.size) return out;
  const all = [...byId.values()];
  const from = all.map((p) => p.since).sort()[0];
  const to = shiftDate(all.map((p) => p.from).sort().at(-1)!, -1);
  const [rows, holidayList, rulesOf] = await Promise.all([marksBetween(from, to, [...byId.keys()]), holidaysBetween(from, to), rulesByMonth(monthsBetween(`${addMonths(monthOf(from), -1)}-01`, to))]);
  const holidays = new Map(holidayList.map((h) => [h.date, h.name]));
  for (const r of rows) {
    const person = byId.get(r.employeeId);
    if (!r.leaveType || !person || r.date < person.since || r.date >= person.from || !employedOn(person, r.date)) continue;
    const units = leaveUnits(r, dayKind(r.date, rulesOf(salaryMonthOf(r.date, person.joinDate, monthStarts)), holidays).kind);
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
export async function assertMonthsOpen(months: string[], note = "") {
  const locked = [...(await finalisedMonths(months))].sort();
  if (locked.length) {
    throw new AppError(
      `The salary for ${monthNames(locked)} is finalised, so its attendance is locked.${note} Reopen the month on the Salary tab to change it.`,
      "conflict",
    );
  }
}

/** One day of one person: which salary month it belongs to depends on their joining date. */
export type PersonDay = { date: string; joinDate: string | null };

/** Refuses a change on days that belong to a finalised salary month of the person. */
export async function assertDaysOpen(days: PersonDay[]) {
  const monthStarts = await getMonthStarts();
  const months = days.map((d) => salaryMonthOf(d.date, d.joinDate, monthStarts));
  const earlier = days.some((d, i) => months[i] !== monthOf(d.date));
  await assertMonthsOpen(months, earlier ? " Months run from the joining day, so the first days of a month belong to the one before." : "");
}

/** Everyone employed on a day, as days whose salary months a holiday there touches. */
export async function everyonesDay(date: string): Promise<PersonDay[]> {
  const people = await employeesBetween(date, date, { withSalary: false });
  return people.length ? people.map((p) => ({ date, joinDate: p.joinDate })) : [{ date, joinDate: null }];
}

const monthNames = (months: string[]) =>
  months.map((m) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })).join(" and ");

/**
 * Refuses a change to leave on these days while a later salary month that reaches into the same leave
 * year is finalised: its salary was worked out from the leave used before it, so the yearly allowance
 * would be paid twice or not at all. Call it only when the leave days change; other marks do not
 * affect later months.
 */
export async function assertLaterLeaveOpen(days: PersonDay[]) {
  if (!days.length) return;
  const { rules, monthStarts } = await getHrRules();
  const later = new Set<string>();
  for (const { date, joinDate } of days) {
    const end = salaryMonthOf(lastDayOf(addMonths(leaveYearStart(monthOf(date), rules.leaveYearStartMonth), 11)), joinDate, monthStarts);
    for (let n = addMonths(salaryMonthOf(date, joinDate, monthStarts), 1); n <= end; n = addMonths(n, 1)) later.add(n);
  }
  const locked = [...(await finalisedMonths([...later]))].sort();
  if (locked.length) {
    throw new AppError(
      `The salary for ${monthNames(locked)} is finalised, and it was worked out from the leave used before it. Reopen ${locked.length === 1 ? "that month" : "those months"} on the Salary tab first, then change this leave.`,
      "conflict",
    );
  }
}

/** The days a person works here. Null: no date on that side. */
export type Employment = { joinDate: string | null; exitDate: string | null };

/**
 * The finalised months these new dates change for a person, counted from the first month the salary
 * month was switched on (before it every month runs from the 1st and keeps its lines):
 * - `moved`: the days the month paid are no longer their days, or days of theirs move into it;
 * - `missing`: the month was finalised without them, and still holds days of theirs.
 * A month that pays exactly the days under the new dates is in neither, so a mistake can be put right.
 */
export async function finalisedMonthsMoved(employeeId: string | null, before: Employment | null, after: Employment): Promise<{ moved: string[]; missing: string[] }> {
  const monthStarts = await getMonthStarts();
  const out = { moved: [] as string[], missing: [] as string[] };
  if (!monthStarts.length) return out;
  const runs = await PayrollRun.find(
    { status: "finalised", month: { $gte: monthStarts[0].from } },
    { month: 1, lines: { $elemMatch: { employeeId: employeeId ?? "" } } },
  )
    .sort({ month: 1 })
    .lean();
  for (const { month, lines } of runs) {
    const was = before ? paidDays(month, before, monthStarts) : "";
    const now = paidDays(month, after, monthStarts);
    const line = (lines as SalaryLine[] | undefined)?.[0];
    const paid = line ? linePaidDays(line) : "";
    if (now === was || now === paid) continue;
    if (!line && (was || !before)) out.missing.push(month);
    else out.moved.push(month);
  }
  return out;
}

/** Tells HR which finalised months do not hold all of a person's days, for a save that goes through. */
export const reopenNotice = (months: string[]) =>
  months.length ? `The salary for ${monthNames(months)} was finalised without some of their days. Reopen ${months.length === 1 ? "that month" : "those months"} on the Salary tab to include them.` : null;

/**
 * Refuses a new joining or exit date that changes the paid days of a finalised month: its lines would no
 * longer match, and the open months would pay some days twice or not at all. Bringing someone back who
 * had left is never refused; it returns a notice that names the months to look at instead.
 */
export async function assertEmploymentMayChange(employeeId: string, before: Employment | null, after: Employment): Promise<string | null> {
  const { moved, missing } = await finalisedMonthsMoved(employeeId, before, after);
  const joining = before?.joinDate !== after.joinDate;
  // Unmarked days can count as paid, so months they were away must not simply be reopened.
  if (!before || (!joining && before.exitDate && !after.exitDate)) {
    const months = [...moved, ...missing].sort();
    if (!months.length) return null;
    return `The salary for ${monthNames(months)} is finalised without them. Reopen ${months.length === 1 ? "it" : "one of those months"} on the Salary tab only if they worked here then.`;
  }
  if (!moved.length) return reopenNotice(missing);
  const which = joining ? "joining" : "exit";
  throw new AppError(
    `The salary for ${monthNames(moved)} is finalised, and this ${which} date changes the days it pays for this person. Reopen ${moved.length === 1 ? "that month" : "those months"} on the Salary tab first, then change the ${which} date.`,
    "conflict",
    { [joining ? "joinDate" : "exitDate"]: ["Used by a finalised salary"] },
  );
}

/** Refuses a holiday added or deleted on a day that counts in a finalised month for anyone. */
export async function assertHolidayMayChange(date: string) {
  const month = monthOf(date);
  const touched: string[] = [];
  for (const m of await finalisedMonths([addMonths(month, -1), month])) {
    const { people, monthStarts } = await salaryMonthPeople(m, { withSalary: false });
    if (people.length ? people.some((p) => countsIn(date, m, p, monthStarts)) : m === month) touched.push(m);
  }
  await assertMonthsOpen(touched, touched.some((m) => m !== month) ? " Months run from the joining day, so this day counts in the month before for some people." : "");
}
