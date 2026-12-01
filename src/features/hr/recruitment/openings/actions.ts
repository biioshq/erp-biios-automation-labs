"use server";

import { Types } from "mongoose";
import { defineAction } from "@/server/action";
import { AppError, isDuplicateKeyError, notFound } from "@/server/errors";
import { CandidateApplication, JobOpening } from "@/server/models";
import { audit, diffSnapshots, snapshotChanges } from "@/server/audit";
import { nextNumber } from "@/server/services/numbering";
import { EMPLOYMENT_TYPES, labelOf, type EmploymentType } from "@/lib/constants";
import { openingFormSchema, openingIdSchema, openingStatusSchema, openingUpdateSchema, type OpeningForm } from "../schemas";
import { openingSlug } from "../server";

/**
 * Job openings: create, edit, close or reopen, and delete one that nobody applied to.
 * The slug (the public link /careers/<slug>) is set once and never changes, so links already shared keep
 * working. Closing an opening only stops new applications: its applications and candidates stay.
 */

// The candidates list and profile show opening titles too; the public careers pages list open openings.
const REVALIDATE: [string, "layout"][] = [
  ["/hr/recruitment", "layout"],
  ["/careers", "layout"],
];

const SLUG_ATTEMPTS = 4;

const auditLabel = (o: { code: string; title: string }) => `${o.code} ${o.title}`;

/** The fields the audit trail compares. The description is only named in the note (it can be long). */
function snapshot(o: { title: string; department?: string | null; location?: string | null; employmentType?: string | null }) {
  return {
    title: o.title,
    department: o.department ?? null,
    location: o.location ?? null,
    employmentType: o.employmentType ? labelOf(EMPLOYMENT_TYPES, o.employmentType as EmploymentType) : null,
  };
}

/** $set for the given values and $unset for the optional ones left empty. */
function fieldsUpdate(input: OpeningForm) {
  const set: Record<string, unknown> = { title: input.title, employmentType: input.employmentType };
  const unset: Record<string, 1> = {};
  for (const key of ["department", "location", "description"] as const) {
    if (input[key]) set[key] = input[key];
    else unset[key] = 1;
  }
  return { set, unset };
}

function isSlugClash(error: unknown) {
  if (!isDuplicateKeyError(error)) return false;
  const e = error as { keyValue?: Record<string, unknown>; keyPattern?: Record<string, unknown> };
  return Boolean(e.keyValue && "slug" in e.keyValue) || Boolean(e.keyPattern && "slug" in e.keyPattern);
}

export const createOpening = defineAction(
  openingFormSchema,
  async (input, user) => {
    const code = await nextNumber("job_opening");
    const now = new Date();
    const by = new Types.ObjectId(user.id);
    const { set } = fieldsUpdate(input);
    for (let attempt = 1; ; attempt++) {
      try {
        const doc = await JobOpening.create({
          ...set,
          code,
          slug: openingSlug(input.title),
          status: "open",
          openedAt: now,
          createdBy: by,
          updatedBy: by,
        });
        await audit({
          action: "created",
          entity: { type: "job_opening", id: doc._id, label: auditLabel(doc) },
          changes: snapshotChanges(snapshot(doc), "to"),
          note: input.description ? "With a description" : null,
        });
        return { id: String(doc._id), code: doc.code, slug: doc.slug };
      } catch (error) {
        // Two openings can rarely draw the same link: draw again. Anything else is a real failure.
        if (isSlugClash(error) && attempt < SLUG_ATTEMPTS) continue;
        throw error;
      }
    }
  },
  { permission: "hr.job_openings:create", revalidate: REVALIDATE, message: "Opening added" },
);

export const updateOpening = defineAction(
  openingUpdateSchema,
  async (input, user) => {
    const before = await JobOpening.findById(input.id).lean();
    if (!before) throw notFound("The opening");
    const { set, unset } = fieldsUpdate(input);
    set.updatedBy = new Types.ObjectId(user.id);
    // The slug is left alone on purpose: shared links must keep working after a rename.
    await JobOpening.updateOne({ _id: before._id }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) });

    const changes = diffSnapshots(snapshot(before), snapshot(input), ["title", "department", "location", "employmentType"]);
    const descriptionChanged = (before.description ?? "") !== (input.description ?? "");
    if (changes.length || descriptionChanged) {
      await audit({
        action: "edited",
        entity: { type: "job_opening", id: before._id, label: auditLabel({ code: before.code, title: input.title }) },
        changes,
        note: descriptionChanged ? "Changed: description" : null,
      });
    }
    return { id: String(before._id) };
  },
  { permission: "hr.job_openings:edit", revalidate: REVALIDATE, message: "Opening saved" },
);

/** Close an opening (no new applications) or open it again. Its applications and candidates are not touched. */
export const setOpeningStatus = defineAction(
  openingStatusSchema,
  async (input, user) => {
    const opening = await JobOpening.findById(input.id, { code: 1, title: 1, status: 1 }).lean();
    if (!opening) throw notFound("The opening");
    if (opening.status === input.status) {
      throw new AppError(input.status === "closed" ? "This opening is already closed." : "This opening is already open.", "conflict");
    }
    const by = new Types.ObjectId(user.id);
    const update =
      input.status === "closed"
        ? { $set: { status: "closed", closedAt: new Date(), updatedBy: by } }
        : { $set: { status: "open", updatedBy: by }, $unset: { closedAt: 1 } };
    // Only if nobody changed it meanwhile, so the trail never records a close that did not happen.
    const result = await JobOpening.updateOne({ _id: opening._id, status: opening.status }, update);
    if (!result.modifiedCount) throw new AppError("Someone changed this opening a moment ago. Reload the page and try again.", "conflict");
    await audit({
      action: "edited",
      entity: { type: "job_opening", id: opening._id, label: auditLabel(opening) },
      changes: [{ field: "status", from: opening.status === "closed" ? "Closed" : "Open", to: input.status === "closed" ? "Closed" : "Open" }],
      note: input.status === "closed" ? "Closed" : "Reopened",
    });
    return { id: String(opening._id), status: input.status };
  },
  { permission: "hr.job_openings:edit", revalidate: REVALIDATE },
);

/** Delete an opening nobody applied to. One with applications is kept (they point at it) and can be closed instead. */
export const deleteOpening = defineAction(
  openingIdSchema,
  async (input) => {
    const opening = await JobOpening.findById(input.id, { code: 1, title: 1, department: 1, location: 1, employmentType: 1 }).lean();
    if (!opening) throw notFound("The opening");
    if (await CandidateApplication.exists({ opening: opening._id })) {
      throw new AppError("This opening has applications, so it is kept with them. Close it instead to stop new applications.", "conflict");
    }
    await JobOpening.deleteOne({ _id: opening._id });
    await audit({
      action: "deleted",
      entity: { type: "job_opening", id: opening._id, label: auditLabel(opening) },
      changes: snapshotChanges(snapshot(opening), "from"),
    });
    return { id: String(opening._id) };
  },
  { permission: "hr.job_openings:delete", revalidate: REVALIDATE, message: "Opening deleted" },
);
