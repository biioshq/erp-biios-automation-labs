import "server-only";

import { connectDB } from "@/server/db";
import { Attendance, PayrollRun } from "@/server/models";
import { employeesBetween, finalisedMonths, getHrRules, holidaysBetween, monthOf, todayIST } from "../server";
import { addMonths } from "../salary/calc";
import { countsIn, type MonthStartChange } from "../salary/months";
import type { HrRules } from "../constants";

/** Everything the attendance rules page shows. Read only. */
export type RulesPageData = {
  rules: HrRules;
  /** False while nobody has saved rules yet (the defaults apply). */
  saved: boolean;
  updatedAt: string | null;
  year: number;
  holidays: { id: string; date: string; name: string }[];
  /** Days of attendance that carry each leave code, for codes in use. */
  leaveUsage: Record<string, number>;
  /** Holidays on days that belong to a finalised salary: they cannot be deleted. */
  lockedHolidays: string[];
};

/** What the salary month card shows. */
export type MonthStartData = {
  changes: MonthStartChange[];
  thisMonth: string;
  /** The first month whose start can still change: the one after the last finalised month. Null: none is finalised. */
  firstOpen: string | null;
  /** People working here today with no joining date: their months always run from the 1st. */
  noJoinDate: string[];
  /** How many people working here joined on another day than the 1st. */
  affected: number;
};

/**
 * How many attendance marks carry each leave type code. Counts every status that keeps a code
 * (leave days and half days with a leave half).
 * With `except`, only codes outside that list are counted.
 */
export async function leaveCodeUsage(except?: string[]): Promise<Record<string, number>> {
  await connectDB();
  const rows = await Attendance.aggregate<{ _id: string; days: number }>([
    { $match: { leaveType: except ? { $type: "string", $nin: except } : { $type: "string" } } },
    { $group: { _id: "$leaveType", days: { $sum: 1 } } },
  ]);
  const out: Record<string, number> = {};
  for (const r of rows) if (r._id) out[r._id] = r.days;
  return out;
}

export async function getRulesPageData(year: number): Promise<RulesPageData> {
  const months = [`${year - 1}-12`, ...Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`)];
  const [{ rules, saved, updatedAt, monthStarts }, holidays, leaveUsage, locked, people] = await Promise.all([
    getHrRules(),
    holidaysBetween(`${year}-01-01`, `${year}-12-31`),
    leaveCodeUsage(),
    finalisedMonths(months),
    employeesBetween(`${year - 1}-12-01`, `${year}-12-31`, { withSalary: false }),
  ]);
  // The same months assertHolidayMayChange refuses.
  const lockedOn = (date: string) => {
    const month = monthOf(date);
    if (!monthStarts.length) return locked.has(month);
    return [addMonths(month, -1), month].some((m) => locked.has(m) && people.some((p) => countsIn(date, m, p, monthStarts)));
  };
  return {
    rules,
    saved,
    updatedAt,
    year,
    holidays: holidays.map((h) => ({ id: h.id, date: h.date, name: h.name })),
    leaveUsage,
    lockedHolidays: holidays.filter((h) => lockedOn(h.date)).map((h) => h.id),
  };
}

export async function getMonthStartData(): Promise<MonthStartData> {
  const today = todayIST();
  const [{ monthStarts }, last, people] = await Promise.all([
    getHrRules(),
    PayrollRun.findOne({ status: "finalised" }, { month: 1 }).sort({ month: -1 }).lean(),
    employeesBetween(today, today, { withSalary: false }),
  ]);
  return {
    changes: monthStarts,
    thisMonth: monthOf(today),
    firstOpen: last ? addMonths(last.month, 1) : null,
    noJoinDate: people.filter((p) => !p.joinDate).map((p) => p.name),
    affected: people.filter((p) => p.joinDate && !p.joinDate.endsWith("-01")).length,
  };
}
