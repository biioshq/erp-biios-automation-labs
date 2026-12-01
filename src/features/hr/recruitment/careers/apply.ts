import "server-only";

import { Types } from "mongoose";
import { Candidate, CandidateApplication, JobOpening, type CandidateDoc } from "@/server/models";
import { nextNumber } from "@/server/services/numbering";
import { createNotification } from "@/server/services/notifications";
import { audit } from "@/server/audit";
import { AppError, isDuplicateKeyError } from "@/server/errors";
import { UploadError } from "@/server/storage";
import { removeFile, storeBuffer } from "@/features/files/server";
import { fromDateInput } from "@/lib/dates";
import { CLOSED_STATUSES, emailKeyOf, phoneKeyOf } from "@/lib/recruitment";
import { candidateAuditLabel, findExistingCandidate, refreshCandidate } from "../server";
import type { PublicApplication } from "../schemas";

/**
 * The public application form's write (POST /api/careers/apply calls it after every check has
 * passed). One submission adds one application to the person's profile: a new profile, or the one
 * found by email or phone. Sending the form again for an application still in progress adds the
 * files to that application instead. Whatever happens, the applicant gets the same answer, so the
 * form never tells anyone who has applied before.
 *
 * Until the application (or the resubmission) is saved, a failure undoes this request's own writes:
 * the stored files and a profile created here that has no applications. After that the application
 * stands, and the follow-up steps (summary, notification, audit) only log their failures.
 */

/** A refusal the applicant should read as is, with the HTTP status to answer with. */
export class ApplyError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly fieldErrors?: Record<string, string[]>,
  ) {
    super(message);
    this.name = "ApplyError";
  }
}

/** A file already checked by the route: its bytes, the name as sent, and the type worked out from the bytes. */
export type ApplicationFile = { bytes: Buffer; name: string; mimeType: string };

export type OpeningForApplication = { id: Types.ObjectId; title: string; department: string | null };

export const CLOSED_OPENING_MESSAGE = "This opening is no longer accepting applications.";

/** The open opening with this slug; ApplyError when it does not exist or is closed. Call after connectDB(). */
export async function findOpeningForApplication(slug: string): Promise<OpeningForApplication> {
  const doc = await JobOpening.findOne({ slug }, { title: 1, department: 1, status: 1 }).lean();
  if (!doc || doc.status !== "open") throw new ApplyError(CLOSED_OPENING_MESSAGE);
  return { id: doc._id, title: doc.title, department: doc.department || null };
}

const FORM_ACTOR = "Application form";

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Logs a failure without personal data: the step, the error's name and code (Mongo errors repeat the
 * values they refused, so their message is left out). Storage and setup errors carry configuration
 * text only, so their message is logged too: it says what an admin has to fix.
 */
export function logFailure(step: string, error: unknown) {
  const e = error as { name?: string; code?: unknown; message?: string } | null;
  const message = error instanceof UploadError || error instanceof AppError ? e?.message : undefined;
  console.error(`[careers] application ${step} failed`, { name: e?.name ?? typeof error, code: e?.code ?? null, ...(message ? { message } : {}) });
}

type Submission = {
  data: PublicApplication;
  opening: OpeningForApplication | null;
  cv: ApplicationFile;
  documents: ApplicationFile[];
  now?: Date;
};

/** Saves one form submission. Throws on failure, after undoing what this request wrote. */
export async function submitApplication(input: Submission): Promise<void> {
  const { data, opening, cv, documents } = input;
  const now = input.now ?? new Date();
  const position = (opening ? opening.title : data.position)?.trim();
  if (!position) throw new ApplyError("Type the position you are applying for.", 400, { position: ["Type the position you are applying for"] });
  const department = opening?.department ?? undefined;
  const expectedJoiningDate = data.expectedJoiningDate ? fromDateInput(data.expectedJoiningDate) : undefined;

  // i. The same form sent again (a double click, a retry after a lost answer): nothing more to do.
  // Two copies arriving at the same moment are caught by the unique submissionId index below.
  if (await CandidateApplication.exists({ $or: [{ submissionId: data.submissionId }, { "resubmissions.submissionId": data.submissionId }] })) return;

  const stored: string[] = [];
  let createdId: Types.ObjectId | null = null;
  let step = "lookup";

  /** Undoes this request's writes. Each part is tried on its own; none of them throws. */
  const compensate = async () => {
    for (const id of stored) await removeFile(id).catch((error) => logFailure("cleanup (file)", error));
    if (createdId) {
      try {
        if (!(await CandidateApplication.exists({ candidate: createdId }))) await Candidate.deleteOne({ _id: createdId });
      } catch (error) {
        logFailure("cleanup (profile)", error);
      }
    }
  };

  let candidate: CandidateDoc;
  let matchedBy: "email" | "phone" | null = null;
  let application: { id: Types.ObjectId; resubmitted: boolean };

  try {
    // j. The person: the profile found by email, then phone, or a new one.
    const found = await findExistingCandidate({ email: data.email, phone: data.phone });
    if (found) {
      candidate = found.candidate;
      matchedBy = found.matchedBy;
    } else {
      step = "profile";
      const code = await nextNumber("candidate");
      try {
        const doc = await Candidate.create({
          code,
          name: data.name,
          email: data.email,
          emailKey: emailKeyOf(data.email) ?? undefined,
          phone: data.phone,
          phoneKey: phoneKeyOf(data.phone) ?? undefined,
          location: data.location,
          links: data.links,
          availability: data.availability,
          noticePeriod: data.noticePeriod,
          expectedJoiningDate,
          source: "careers_form",
          consent: {
            applicationAt: now,
            futureConsideration: data.futureConsent,
            futureAt: data.futureConsent ? now : undefined,
            source: "form",
          },
          currentStatus: "new",
          lastActivityAt: now,
        });
        candidate = doc.toObject() as CandidateDoc;
        createdId = doc._id;
      } catch (error) {
        // Two submissions from the same person at once: the other one created the profile first.
        if (!isDuplicateKeyError(error)) throw error;
        const again = await findExistingCandidate({ email: data.email, phone: data.phone });
        if (!again) throw error;
        candidate = again.candidate;
        matchedBy = again.matchedBy;
      }
    }
    const candidateId = String(candidate._id);

    // k. The files, each on the profile from the start (a file without its record would be open to any signed-in person).
    step = "files";
    const entity = { type: "candidate" as const, id: candidateId };
    const cvDoc = await storeBuffer({ bytes: cv.bytes, name: cv.name, mimeType: cv.mimeType, kind: "document", userId: null, entity });
    stored.push(String(cvDoc._id));
    const documentIds: Types.ObjectId[] = [];
    for (const file of documents) {
      const doc = await storeBuffer({ bytes: file.bytes, name: file.name, mimeType: file.mimeType, kind: "document", userId: null, entity });
      stored.push(String(doc._id));
      documentIds.push(doc._id);
    }
    const storedIds = [cvDoc._id, ...documentIds];

    // l. The application, or the files added to the one still in progress for the same opening or position.
    step = "application";
    const inProgress = await CandidateApplication.findOne(
      {
        candidate: candidate._id,
        status: { $nin: [...CLOSED_STATUSES] },
        ...(opening ? { opening: opening.id } : { opening: null, position: { $regex: `^${escapeRegex(position)}$`, $options: "i" } }),
      },
      { _id: 1 },
    )
      .sort({ appliedAt: -1, _id: -1 })
      .lean();
    if (inProgress) {
      // Only once per form load: a retried send of the same form matches nothing and its files are dropped.
      const added = await CandidateApplication.updateOne(
        { _id: inProgress._id, "resubmissions.submissionId": { $ne: data.submissionId } },
        {
          $push: { resubmissions: { at: now, note: "Sent the application form again", files: storedIds, submissionId: data.submissionId } },
          $addToSet: { documents: { $each: storedIds } },
        },
      );
      if (added.modifiedCount === 0) {
        for (const id of stored.splice(0)) await removeFile(id).catch((e) => logFailure("cleanup (file)", e));
        return;
      }
      application = { id: inProgress._id, resubmitted: true };
    } else {
      try {
        const doc = await CandidateApplication.create({
          candidate: candidate._id,
          opening: opening?.id,
          position,
          department,
          appliedAt: now,
          source: "careers_form",
          submitted: { name: data.name, email: data.email, phone: data.phone, location: data.location },
          matchedBy,
          availability: data.availability,
          noticePeriod: data.noticePeriod,
          expectedJoiningDate,
          coverNote: data.coverNote,
          links: data.links,
          cvFile: cvDoc._id,
          documents: documentIds,
          status: "new",
          statusChangedAt: now,
          statusHistory: [{ from: null, to: "new", at: now, byName: FORM_ACTOR }],
          submissionId: data.submissionId,
        });
        application = { id: doc._id, resubmitted: false };
      } catch (error) {
        // The same form saved by another request a moment ago: keep that one, drop this one's files.
        if (isDuplicateKeyError(error) && (await CandidateApplication.exists({ submissionId: data.submissionId }))) {
          for (const id of stored) await removeFile(id).catch((e) => logFailure("cleanup (file)", e));
          stored.length = 0;
          if (createdId && !(await CandidateApplication.exists({ candidate: createdId }))) await Candidate.deleteOne({ _id: createdId });
          return;
        }
        throw error;
      }
    }
  } catch (error) {
    if (!(error instanceof ApplyError)) logFailure(step, error);
    await compensate();
    throw error;
  }

  // From here the application is saved. What follows keeps the profile in step; failures are logged only.
  const candidateId = String(candidate._id);
  const isNew = createdId !== null;
  if (!isNew) await updateMatchedProfile(candidate, data, now, expectedJoiningDate);

  try {
    await refreshCandidate(candidateId, { activity: true, now });
  } catch (error) {
    logFailure("summary", error);
  }

  try {
    await createNotification({
      type: "candidate_application",
      severity: "info",
      title: application.resubmitted ? `Application sent again: ${candidate.code}` : `New application: ${candidate.code}`,
      body: position,
      href: `/hr/recruitment/candidates/${candidateId}`,
      entity: { type: "candidate", id: candidateId },
    });
  } catch (error) {
    logFailure("notification", error);
  }

  const linked = matchedBy ? ` (linked to the existing profile by ${matchedBy})` : "";
  await audit({
    action: isNew ? "created" : "applied",
    entity: { type: "candidate", id: candidateId, label: candidateAuditLabel(candidate.code) },
    source: "careers_form",
    actor: { name: FORM_ACTOR },
    note: application.resubmitted ? `Sent the application form again for ${position}${linked}` : `Applied for ${position}${linked}`,
  });
}

/**
 * The profile a submission was linked to: details HR already has are never overwritten, only empty
 * ones are filled; availability, notice period and expected joining date take the newest answer;
 * consent is what this submission said; an archived profile comes back, as the person applied again.
 */
async function updateMatchedProfile(candidate: CandidateDoc, data: PublicApplication, now: Date, expectedJoiningDate: Date | undefined) {
  const set: Record<string, unknown> = {
    availability: data.availability,
    "consent.applicationAt": now,
    "consent.futureConsideration": data.futureConsent,
    "consent.source": "form",
    lastActivityAt: now,
  };
  const unset: Record<string, 1> = {};
  if (data.noticePeriod) set.noticePeriod = data.noticePeriod;
  if (expectedJoiningDate) set.expectedJoiningDate = expectedJoiningDate;
  if (data.futureConsent) set["consent.futureAt"] = now;
  else unset["consent.futureAt"] = 1;
  if (!candidate.name) set.name = data.name;
  if (!candidate.phone) {
    set.phone = data.phone;
    const phoneKey = phoneKeyOf(data.phone);
    if (phoneKey) set.phoneKey = phoneKey;
  }
  if (!candidate.location) set.location = data.location;
  if (!candidate.links && data.links) set.links = data.links;
  if (candidate.archivedAt) {
    unset.archivedAt = 1;
    unset.archivedBy = 1;
  }
  const emailKey = emailKeyOf(data.email);
  const fillEmail = !candidate.email && Boolean(emailKey);

  const write = (withEmail: boolean) =>
    Candidate.updateOne(
      { _id: candidate._id },
      {
        $set: withEmail ? { ...set, email: data.email, emailKey } : set,
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
      },
    );
  try {
    await write(fillEmail);
  } catch (error) {
    // Another profile took this email in the meantime: keep the rest of the update without it.
    if (fillEmail && isDuplicateKeyError(error)) {
      await write(false).catch((e) => logFailure("profile update", e));
    } else {
      logFailure("profile update", error);
    }
  }
}
