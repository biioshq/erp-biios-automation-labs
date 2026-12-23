"use server";

import { Types } from "mongoose";
import { defineAction } from "@/server/action";
import { can } from "@/server/auth/session";
import { AppError, isDuplicateKeyError, notFound } from "@/server/errors";
import { Attendance, Employee, HrHoliday, HrSettings, PayrollRun } from "@/server/models";
import { fromDateInput, toDateInput } from "@/lib/dates";
import { formatDate, formatNumber } from "@/lib/format";
import { holidayIdSchema, holidaySchema, hrRulesSchema, monthStartSchema } from "../schemas";
import { assertHolidayMayChange, assertLaterLeaveOpen, ensureHrIndexes, everyonesDay, getMonthStarts, monthOf, todayIST, type PersonDay } from "../server";
import { addMonths } from "../salary/calc";
import { monthStartIn, type MonthStartChange } from "../salary/months";
import { monthLabel } from "../salary/types";
import { leaveCodeUsage } from "./queries";

const REVALIDATE: [string, "layout"][] = [["/hr", "layout"], ["/settings/attendance", "layout"]];

const dayCount = (n: number) => `${formatNumber(n)} ${n === 1 ? "day" : "days"}`;

/**
 * Saves the attendance rules. A leave type whose code is on any attendance mark cannot be removed
 * (or have its code changed), or those days would lose their meaning: the save stops and says why.
 * Finalised months keep the rules they were finalised with, so no month lock applies here.
 */
export const saveHrRules = defineAction(
  hrRulesSchema,
  async (rules, user) => {
    // The upsert below relies on the unique key index for a single rules document.
    await ensureHrIndexes();
    const orphaned = Object.entries(await leaveCodeUsage(rules.leaveTypes.map((t) => t.code))).sort(([a], [b]) => a.localeCompare(b));
    if (orphaned.length) {
      const list = orphaned.map(([code, days]) => `${code} is used on ${dayCount(days)} of attendance`).join("; ");
      throw new AppError(
        orphaned.length === 1
          ? `${list}. Keep that leave type in the list, or add it back if it was removed: you can change the name, but not the code.`
          : `${list}. Keep those leave types in the list, or add them back if they were removed: you can change the names, but not the codes.`,
        "conflict",
        { leaveTypes: [`Still in use: ${orphaned.map(([code]) => code).join(", ")}`] },
      );
    }
    await HrSettings.findOneAndUpdate(
      { key: "default" },
      { $set: { rules, updatedBy: new Types.ObjectId(user.id) }, $setOnInsert: { key: "default" } },
      { upsert: true },
    );
    return { saved: true };
  },
  { permission: "hr.settings:edit", revalidate: REVALIDATE, message: "Attendance rules saved" },
);

/**
 * Sets how salary months start (the 1st, or each person's joining day) from a chosen month on. Earlier
 * months keep how they start. Refused while a finalised month would cover other days than it was paid for.
 */
export const saveMonthStart = defineAction(
  monthStartSchema,
  async ({ from, start }, user) => {
    await ensureHrIndexes();
    if (from > addMonths(monthOf(todayIST()), 12)) throw new AppError("Pick a month within the next year.", "invalid", { from: ["Within the next year"] });
    const current = await getMonthStarts();
    const before = current.filter((c) => c.from < from);
    const next: MonthStartChange[] = monthStartIn(from, before) === start ? before : [...before, { from, start }];
    const finalised = await PayrollRun.find({ status: "finalised" }, { month: 1 }).lean();
    // A month's days depend on how it starts and on how the month before it ends.
    const moved = finalised
      .map((r) => r.month)
      .filter((m) => [m, addMonths(m, -1)].some((x) => monthStartIn(x, current) !== monthStartIn(x, next)))
      .sort();
    if (moved.length) {
      throw new AppError(
        `The salary for ${moved.map(monthLabel).join(", ")} is finalised, and this would change the days it covers. Pick a month after ${monthLabel(moved.at(-1)!)}, or reopen ${moved.length === 1 ? "that month" : "those months"} on the Salary tab first.`,
        "conflict",
        { from: ["Touches a finalised month"] },
      );
    }
    await HrSettings.findOneAndUpdate(
      { key: "default" },
      { $set: { monthStarts: next, updatedBy: new Types.ObjectId(user.id) }, $setOnInsert: { key: "default" } },
      { upsert: true },
    );
    return { saved: true };
  },
  { permission: "hr.settings:edit", revalidate: REVALIDATE, message: "Salary month saved" },
);

/**
 * Adds a company holiday. One holiday per day. Leave already recorded on that day would still use the
 * person's allowance, so the save stops and asks whether to remove it (`recordedLeave`).
 */
export const addHoliday = defineAction(
  holidaySchema,
  async ({ date, name, recordedLeave }, user) => {
    // The holidays page shows 2000 to 2100 only; a holiday outside that could never be seen or deleted.
    const year = Number(date.slice(0, 4));
    if (year < 2000 || year > 2100) {
      throw new AppError("Pick a date from 2000 to 2100.", "invalid", { date: ["Pick a date from 2000 to 2100"] });
    }
    await assertHolidayMayChange(date);
    const touched = await everyonesDay(date);
    const day = fromDateInput(date);
    const taken = () =>
      new AppError(`${formatDate(day)} is already a holiday. Delete it first if you want to change it.`, "conflict", {
        date: ["Already a holiday"],
      });
    const existing = await HrHoliday.findOne({ date: day }, { name: 1 }).lean();
    if (existing) {
      throw new AppError(`${formatDate(day)} is already a holiday (${existing.name}). Delete it first if you want to change it.`, "conflict", {
        date: ["Already a holiday"],
      });
    }
    await assertHalfDayLeaveMayChange(day, touched);
    const onLeave = await Attendance.find({ date: day, status: "leave" }, { employee: 1 }).lean();
    if (onLeave.length && !recordedLeave) {
      const people = await Employee.find({ _id: { $in: onLeave.map((m) => m.employee) } }, { name: 1 }).sort({ name: 1 }).lean();
      const names = people.map((p) => p.name);
      const shown = names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ");
      throw new AppError(`${shown || dayCount(onLeave.length)} already ${onLeave.length === 1 ? "has" : "have"} leave on ${formatDate(day)}. Choose what to do with it.`, "conflict", {
        recordedLeave: ["Choose what to do with the leave on this day"],
      });
    }
    const removeLeave = onLeave.length > 0 && recordedLeave === "remove";
    if (removeLeave) {
      if (!can(user, "hr.leaves:delete")) throw new AppError("Your role cannot delete leave. Keep the leave, or ask someone who can.", "forbidden");
      await assertLaterLeaveOpen(touched);
    }
    try {
      const created = await HrHoliday.create({ date: day, name, createdBy: new Types.ObjectId(user.id) });
      if (removeLeave) await Attendance.deleteMany({ _id: { $in: onLeave.map((m) => m._id) }, status: "leave" });
      return { id: String(created._id), date };
    } catch (error) {
      if (isDuplicateKeyError(error)) throw taken();
      throw error;
    }
  },
  { permission: "hr.settings:edit", revalidate: REVALIDATE, message: "Holiday added" },
);

/** A half day of leave uses no leave on a holiday, so a holiday added or deleted there changes what later months had left. */
async function assertHalfDayLeaveMayChange(day: Date, touched: PersonDay[]) {
  if (await Attendance.exists({ date: day, status: "half_day", leaveType: { $type: "string", $ne: "" } })) await assertLaterLeaveOpen(touched);
}

/** Deletes a holiday. The day becomes a working day again (or a weekly off, by the rules). */
export const deleteHoliday = defineAction(
  holidayIdSchema,
  async ({ id }) => {
    const holiday = await HrHoliday.findById(id, { date: 1 }).lean();
    if (!holiday) throw notFound("The holiday");
    await assertHolidayMayChange(toDateInput(holiday.date));
    const touched = await everyonesDay(toDateInput(holiday.date));
    await assertHalfDayLeaveMayChange(holiday.date, touched);
    await HrHoliday.deleteOne({ _id: holiday._id });
    return { id };
  },
  { permission: "hr.settings:edit", revalidate: REVALIDATE, message: "Holiday deleted" },
);
