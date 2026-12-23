import { Schema, model, models, type InferSchemaType, type Model, type Types } from "mongoose";

/**
 * One person's starting balance of one leave type for one leave year: days already used before the
 * system had their attendance, and days added to the allowance (carried forward from last year).
 * No document means zero for both. `yearStart` is the first month of the leave year ("2026-01").
 */
const leaveOpeningSchema = new Schema(
  {
    employee: { type: Schema.Types.ObjectId, ref: "Employee", required: true },
    yearStart: { type: String, required: true, match: /^\d{4}-(0[1-9]|1[0-2])$/ },
    leaveType: { type: String, required: true, trim: true, uppercase: true, maxlength: 12 },
    used: { type: Number, min: 0, default: 0 },
    extra: { type: Number, min: 0, default: 0 },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);
leaveOpeningSchema.index({ employee: 1, yearStart: 1, leaveType: 1 }, { unique: true });
leaveOpeningSchema.index({ yearStart: 1 });

export type LeaveOpeningDoc = InferSchemaType<typeof leaveOpeningSchema> & { _id: Types.ObjectId };
export const LeaveOpening: Model<LeaveOpeningDoc> = models.LeaveOpening ?? model<LeaveOpeningDoc>("LeaveOpening", leaveOpeningSchema, "leaveOpenings");
