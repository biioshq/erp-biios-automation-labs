/**
 * Which days a salary month covers for each person. Pure and client-safe.
 *
 * A salary month ("2027-01") runs from the 1st to the last day, or from the day of the month the
 * person joined: joined on the 12th, January is 12 January to 11 February. HR switches between the
 * two from a chosen month on (MonthStartChange, kept with the attendance rules).
 *
 * Every day belongs to exactly one salary month of a person, so no day is paid twice or left out: a
 * month always starts the day after the one before it ends. In the month of the switch the days left
 * over are part of that month, at that month's own daily rate (joined on the 12th, January is then
 * 1 to 11 January and 12 January to 11 February).
 */
import { addMonths, daysInMonth, type SalaryLine, type SalaryPart, type SalaryPeriod } from "./calc";

export const MONTH_STARTS = [
  { value: "first", label: "1st of the month", description: "Everyone's month runs from the 1st to the last day." },
  {
    value: "joining_day",
    label: "Each person's joining day",
    description: "Someone who joined on the 12th has months from the 12th to the 11th, for the attendance sheet and the salary.",
  },
] as const;
export type MonthStart = (typeof MONTH_STARTS)[number]["value"];

/** From `from` ("YYYY-MM") on, months start this way. A list of these is kept oldest first; before the first one months start on the 1st. */
export type MonthStartChange = { from: string; start: MonthStart };

const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-11-19" plus n days. */
export function shiftDate(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Days from `from` to `to`, both included. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
}

export const lastDayOf = (month: string) => `${month}-${pad(daysInMonth(month))}`;

/** How `month` starts under the changes HR made. */
export function monthStartIn(month: string, changes: MonthStartChange[]): MonthStart {
  return changes.filter((c) => c.from <= month).at(-1)?.start ?? "first";
}

/** The person's joining day in `month`. The last day in a month that is too short (31st: 28 February). The 1st without a joining date. */
export function joiningDayIn(month: string, joinDate: string | null): string {
  return `${month}-${pad(joinDate ? Math.min(Number(joinDate.slice(8, 10)), daysInMonth(month)) : 1)}`;
}

/** The plain month from the person's joining day to the day before the next one, whatever the setting is. */
export function joiningMonth(month: string, joinDate: string | null): { from: string; to: string } {
  return { from: joiningDayIn(month, joinDate), to: shiftDate(joiningDayIn(addMonths(month, 1), joinDate), -1) };
}

function monthEnd(month: string, joinDate: string | null, changes: MonthStartChange[]): string {
  return monthStartIn(month, changes) === "joining_day" ? joiningMonth(month, joinDate).to : lastDayOf(month);
}

/** The salary month of a person that holds `date`. */
export function salaryMonthOf(date: string, joinDate: string | null, changes: MonthStartChange[]): string {
  const month = date.slice(0, 7);
  const before = addMonths(month, -1);
  return date > monthEnd(before, joinDate, changes) ? month : before;
}

/** The days of a person's salary month, and the parts it is paid in (more than one only in the month of a switch). */
export function salaryPeriod(month: string, joinDate: string | null, changes: MonthStartChange[]): SalaryPeriod {
  const whole = { from: `${month}-01`, to: lastDayOf(month) };
  const own = monthStartIn(month, changes) === "joining_day" ? joiningMonth(month, joinDate) : whole;
  // Nobody has days left over in the month they joined: their first month starts on the joining day.
  const from = joinDate?.slice(0, 7) === month && own.from === joinDate ? own.from : shiftDate(monthEnd(addMonths(month, -1), joinDate, changes), 1);
  const parts: SalaryPart[] = [];
  if (from < own.from) parts.push({ from, to: shiftDate(own.from, -1), span: whole });
  parts.push({ from: from > own.from ? from : own.from, to: own.to, span: own });
  return { from, to: own.to, parts };
}

/**
 * What kind of day `date` is counts in this person's salary for `month`: it is one of the days the daily
 * rate is worked out from, whether or not they were employed on it. A holiday there changes their pay.
 */
export function countsIn(date: string, month: string, person: { joinDate: string | null; exitDate: string | null }, changes: MonthStartChange[]): boolean {
  const { parts } = salaryPeriod(month, person.joinDate, changes);
  return employedDays(month, person, changes) !== null && parts.some((p) => p.span.from <= date && date <= p.span.to);
}

/** The days of a salary month the person was employed on, or null when there are none. */
export function employedDays(month: string, person: { joinDate: string | null; exitDate: string | null }, changes: MonthStartChange[]): { from: string; to: string } | null {
  const period = salaryPeriod(month, person.joinDate, changes);
  const from = person.joinDate && person.joinDate > period.from ? person.joinDate : period.from;
  const to = person.exitDate && person.exitDate < period.to ? person.exitDate : period.to;
  return from <= to ? { from, to } : null;
}

/** The days a month pays a person for, part by part, as text to compare: equal texts are paid alike. "" when there are none. */
export function paidDays(month: string, person: { joinDate: string | null; exitDate: string | null }, changes: MonthStartChange[]): string {
  const days = employedDays(month, person, changes);
  return days ? daysText(salaryPeriod(month, person.joinDate, changes).parts, days) : "";
}

/** The same for a finalised line, from what is stored with it. */
export function linePaidDays(line: Pick<SalaryLine, "month" | "period" | "parts" | "breakdown">): string {
  const days = line.breakdown.filter((d) => d.status !== "not_employed").map((d) => d.date);
  if (!days.length) return "";
  return daysText(line.parts ?? [line.period ?? { from: `${line.month}-01`, to: lastDayOf(line.month) }], { from: days[0], to: days[days.length - 1] });
}

const daysText = (parts: { from: string; to: string }[], days: { from: string; to: string }) => [...parts, days].map((p) => `${p.from} ${p.to}`).join(", ");

/** The period is simply the calendar month. */
export function isCalendarMonth(month: string, period: Pick<SalaryPeriod, "from" | "to">): boolean {
  return period.from === `${month}-01` && period.to === lastDayOf(month);
}
