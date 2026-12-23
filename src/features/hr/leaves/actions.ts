"use server";

import { randomUUID } from "node:crypto";
import { Types, type QueryFilter } from "mongoose";
import { defineAction } from "@/server/action";
import { can } from "@/server/auth/session";
import { AppError } from "@/server/errors";
import { Attendance, Employee, LeaveOpening, type AttendanceDoc } from "@/server/models";
import { fromDateInput, toDateInput } from "@/lib/dates";
import { formatDate } from "@/lib/format";
import { attendanceStatusLabel } from "../constants";
import { leaveFormSchema, leaveOpeningSchema } from "../schemas";
import { assertDaysOpen, assertLaterLeaveOpen, ensureHrIndexes, getHrRules, todayIST } from "../server";
import { datesBetween, leaveTypeOf, leaveYearStart } from "../salary/calc";
import { planLeave } from "./plan";
import { deleteLeaveSchema, leavePreviewSchema } from "./schemas";
import type { LeavePlan } from "./types";

const REVALIDATE: [string, "layout"][] = [["/hr", "layout"]];

const dayLabel = (date: string) => formatDate(fromDateInput(date));

async function joinDateOf(employeeId: string): Promise<string | null> {
  const person = await Employee.findById(employeeId, { joinDate: 1 }).lean();
  return person?.joinDate ? toDateInput(person.joinDate) : null;
}

/** Works out what a leave would record, without saving anything. Used by the record leave dialog. */
export const previewLeave = defineAction(
  leavePreviewSchema,
  async (input): Promise<LeavePlan> => planLeave(input),
  { permission: "hr.leaves:create", readOnly: true },
);

/**
 * Records leave for one person over one day or a range of days: one attendance mark per day,
 * all sharing a new leave batch id so the leave lists and deletes as one.
 */
export const recordLeave = defineAction(
  leaveFormSchema,
  async (input, user) => {
    const joinDate = await joinDateOf(input.employeeId);
    await assertDaysOpen(datesBetween(input.from, input.to).map((date) => ({ date, joinDate })));
    const plan = await planLeave(input);

    if (!plan.days.length) {
      if (plan.skippedNotEmployed && !plan.skippedOff.length) {
        throw new AppError(`${plan.employee.name} was not employed on any of those days, so no leave was recorded.`, "invalid", {
          from: ["Outside the person's employment"],
        });
      }
      throw new AppError(
        "Every day in that range is a weekly off, a holiday or outside the person's employment, so there is nothing to record. To record leave on weekly offs and holidays, turn off \"Leave out weekly offs and holidays\".",
        "invalid",
      );
    }

    if (plan.conflicts.length && !input.overwrite) {
      const shown = plan.conflicts.slice(0, 8).map((c) => `${dayLabel(c.date)} (${attendanceStatusLabel(c.status).toLowerCase()})`);
      const more = plan.conflicts.length - shown.length;
      throw new AppError(
        `${plan.conflicts.length === 1 ? "This day is" : "These days are"} already marked: ${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""}. Replace those marks, or change the dates.`,
        "conflict",
        { overwrite: ["Replace those marks to record the leave"] },
      );
    }
    // Replacing a present, absent or half day mark changes attendance that is already marked,
    // which the daily sheet allows only with attendance edit. Plain leave marks are replaced freely.
    if (plan.conflicts.length && !can(user, "hr.attendance:edit")) {
      throw new AppError(
        "Some of these days are already marked on the daily sheet, and your role cannot change marked attendance. Ask someone who can edit attendance, or change the dates.",
        "forbidden",
      );
    }

    await assertLaterLeaveOpen(plan.days.map((date) => ({ date, joinDate })));

    const employee = new Types.ObjectId(plan.employee.id);
    const userId = new Types.ObjectId(user.id);
    const leaveBatch = randomUUID();
    // Half a day worked and already marked on the daily sheet stays that mark and only gains the leave,
    // so deleting the leave later leaves the half day in place.
    const standing = input.halfDay
      ? await Attendance.exists({ employee, date: { $in: plan.days.map(fromDateInput) }, status: "half_day", leaveBatch: { $exists: false } })
      : null;
    const status = input.halfDay ? "half_day" : "leave";

    const ops = plan.days.map((date) => {
      const set: Record<string, unknown> = { status, leaveType: plan.type.code, ...(standing ? {} : { leaveBatch }), updatedBy: userId };
      const unset: Record<string, ""> = {};
      if (input.reason) set.notes = input.reason;
      else unset.notes = "";
      // A full day of leave has no in and out times. A half day keeps the times of the half worked.
      if (!input.halfDay) {
        unset.inTime = "";
        unset.outTime = "";
      }
      return {
        updateOne: {
          filter: { employee, date: fromDateInput(date) },
          update: { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}), $setOnInsert: { markedBy: userId } },
          upsert: true,
        },
      };
    });
    await Attendance.bulkWrite(ops, { ordered: false });

    return {
      employeeName: plan.employee.name,
      typeName: plan.type.name,
      recorded: plan.days.length,
      units: plan.units,
      skippedOff: plan.skippedOff.length,
      skippedNotEmployed: plan.skippedNotEmployed,
      replaced: input.overwrite ? plan.conflicts.length : 0,
    };
  },
  { permission: "hr.leaves:create", revalidate: REVALIDATE, message: "Leave recorded" },
);

/** Only leave marks are removed by deleteLeave: a leave day, or a half day that carries a leave type. */
const leaveMarks = (ids: Types.ObjectId[]): QueryFilter<AttendanceDoc> => ({
  _id: { $in: ids },
  $or: [{ status: "leave" }, { status: "half_day", leaveType: { $type: "string", $ne: "" } }],
});

/**
 * Deletes one leave run: its days go back to "not marked". A half day that was worked keeps its mark,
 * times and notes, and only stops being leave. Marks that are no longer leave are left alone.
 */
export const deleteLeave = defineAction(
  deleteLeaveSchema,
  async ({ ids }, user) => {
    const objectIds = [...new Set(ids)].map((id) => new Types.ObjectId(id));
    const marks = await Attendance.find(leaveMarks(objectIds), { employee: 1, date: 1, status: 1, inTime: 1, leaveBatch: 1 }).lean();
    if (!marks.length) throw new AppError("This leave was already removed, or its days were marked as something else.", "not_found");

    const people = new Set(marks.map((m) => String(m.employee)));
    if (people.size > 1) throw new AppError("Those days belong to more than one person. Delete one person's leave at a time.", "invalid");

    const joinDate = await joinDateOf(String(marks[0].employee));
    const days = marks.map((m) => ({ date: toDateInput(m.date), joinDate }));
    await assertDaysOpen(days);
    await assertLaterLeaveOpen(days);
    // Worked: it has an in time, or was marked as a half day on the daily sheet. A half day still to come cannot stand without leave.
    const today = todayIST();
    const worked = marks.filter((m) => m.status === "half_day" && toDateInput(m.date) <= today && (m.inTime || !m.leaveBatch)).map((m) => m._id);
    const keep = new Set(worked.map(String));
    if (worked.length) {
      await Attendance.updateMany(leaveMarks(worked), { $unset: { leaveType: "", leaveBatch: "" }, $set: { updatedBy: new Types.ObjectId(user.id) } });
    }
    const gone = marks.map((m) => m._id).filter((id) => !keep.has(String(id)));
    const result = gone.length ? await Attendance.deleteMany(leaveMarks(gone)) : null;
    return { deleted: result?.deletedCount ?? 0, keptHalfDays: worked.length };
  },
  { permission: "hr.leaves:delete", revalidate: REVALIDATE, message: "Leave deleted" },
);

/**
 * Saves one person's starting balances for a leave year. A type with nothing used and nothing extra
 * has no record. Finalised months keep their stored salary; open months use the new balance.
 */
export const saveLeaveOpening = defineAction(
  leaveOpeningSchema,
  async ({ employeeId, yearStart, entries }, user) => {
    await ensureHrIndexes();
    const { rules } = await getHrRules();
    if (leaveYearStart(yearStart, rules.leaveYearStartMonth) !== yearStart) {
      throw new AppError("The leave year has changed in the attendance rules. Reload the page and try again.", "conflict");
    }
    if (new Set(entries.map((e) => e.leaveType)).size !== entries.length) throw new AppError("A leave type is in the list twice. Reload the page and try again.");
    const unknown = entries.filter((e) => !leaveTypeOf(rules, e.leaveType));
    if (unknown.length) throw new AppError(`${unknown.map((e) => e.leaveType).join(", ")} is not in the attendance rules. Reload the page and try again.`, "invalid");
    if (!(await Employee.exists({ _id: employeeId }))) throw new AppError("That employee was not found. They may have been deleted.", "not_found");

    const employee = new Types.ObjectId(employeeId);
    await LeaveOpening.bulkWrite(
      entries.map((e) => {
        const filter = { employee, yearStart, leaveType: e.leaveType };
        return e.used || e.extra
          ? { updateOne: { filter, update: { $set: { used: e.used, extra: e.extra, updatedBy: new Types.ObjectId(user.id) } }, upsert: true } }
          : { deleteOne: { filter } };
      }),
      { ordered: false },
    );
    return { employeeId };
  },
  { permission: "hr.settings:edit", revalidate: REVALIDATE, message: "Starting balance saved" },
);
