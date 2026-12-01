"use server";

import { Types } from "mongoose";
import { z } from "zod";
import { defineAction } from "@/server/action";
import { AppError, isDuplicateKeyError, notFound } from "@/server/errors";
import { Candidate, CandidateApplication, FileModel, JobOpening, Notification } from "@/server/models";
import { audit, diffSnapshots } from "@/server/audit";
import { removeFileBytesFirst } from "@/features/files/server";
import { objectId } from "@/lib/zod";
import { fromDateInput, toDateInput } from "@/lib/dates";
import { formatDateTime } from "@/lib/format";
import { CLOSED_STATUSES, COMMUNICATION_METHODS, INTERVIEW_OUTCOMES, emailKeyOf, phoneKeyOf } from "@/lib/recruitment";
import {
  applicationDetailsSchema,
  applicationRemarksSchema,
  candidateDetailsSchema,
  candidateIdSchema,
  communicationRemoveSchema,
  communicationSchema,
  consentSchema,
  destructiveSchema,
  fromDateTimeInput,
  interviewRemoveSchema,
  interviewSchema,
  newApplicationSchema,
} from "../schemas";
import { actorOf, candidateAuditLabel, findExistingCandidate, refreshCandidate } from "../server";
import { COMMUNICATION_LOGGED, INTERVIEW_BOOKED } from "./types";

/**
 * Everything HR does on one candidate's profile: details, consent, interviews, remarks, documents,
 * the communication log, a new application, archive and restore, anonymise and delete.
 * Status changes and attaching uploaded files are shared with the list (../actions.ts).
 *
 * Anonymised profiles are read-only: every action here refuses them, except deleting permanently.
 * Audit entries name the candidate by code only and never hold personal details.
 */

const REVALIDATE: [string, "layout"][] = [["/hr/recruitment", "layout"]];

const ANONYMISED = "This candidate was anonymised, so their record can no longer change.";

const oid = (id: string | Types.ObjectId) => (id instanceof Types.ObjectId ? id : new Types.ObjectId(id));

const methodLabel = (m: string) => COMMUNICATION_METHODS.find((x) => x.value === m)?.label ?? m;
const outcomeLabel = (o: string) => INTERVIEW_OUTCOMES.find((x) => x.value === o)?.label ?? o;

const entityOf = (candidate: { _id: Types.ObjectId; code: string }) => ({
  type: "candidate" as const,
  id: candidate._id,
  label: candidateAuditLabel(candidate.code),
});

/** The candidate, refusing anonymised ones unless `allowAnonymised`. */
async function loadCandidate(id: string, options: { allowAnonymised?: boolean } = {}) {
  const candidate = await Candidate.findById(id).lean();
  if (!candidate) throw notFound("The candidate");
  if (candidate.anonymisedAt && !options.allowAnonymised) throw new AppError(ANONYMISED, "conflict");
  return candidate;
}

/** An application and the candidate it belongs to (not anonymised). */
async function loadApplication(applicationId: string) {
  const application = await CandidateApplication.findById(applicationId).lean();
  if (!application) throw notFound("The application");
  const candidate = await Candidate.findById(application.candidate, { code: 1, anonymisedAt: 1 }).lean();
  if (!candidate) throw notFound("The candidate");
  if (candidate.anonymisedAt) throw new AppError(ANONYMISED, "conflict");
  return { application, candidate };
}

/** Every stored file of a candidate: linked to them, or named on any of their applications. */
async function candidateFileIds(candidateId: Types.ObjectId, apps: { cvFile?: unknown; documents?: unknown[] | null; resubmissions?: { files?: unknown[] | null }[] | null }[]) {
  const linked = await FileModel.find({ "entity.type": "candidate", "entity.id": candidateId }, { _id: 1 }).lean();
  const ids = [
    ...linked.map((f) => f._id),
    ...apps.flatMap((a) => [a.cvFile, ...(a.documents ?? []), ...(a.resubmissions ?? []).flatMap((r) => r.files ?? [])]),
  ];
  return [...new Set(ids.filter(Boolean).map((v) => String(v)))];
}

/**
 * Removes stored files one by one, the bytes before the record (so a storage failure leaves a record a
 * later attempt can find); a file that cannot be removed does not stop the others.
 */
async function removeFiles(ids: string[]) {
  let failed = 0;
  for (const id of ids) {
    try {
      await removeFileBytesFirst(id);
    } catch (error) {
      failed += 1;
      console.error("[recruitment] could not remove a candidate file", id, error);
    }
  }
  return failed;
}

/* Personal details */

/**
 * HR edits the person's details. A new email or phone number that belongs to another candidate is
 * refused, naming that candidate's code. The audit entry names changed personal fields, never values.
 */
export const updateCandidateDetails = defineAction(
  candidateDetailsSchema,
  async (input) => {
    const candidate = await loadCandidate(input.id);
    const emailKey = emailKeyOf(input.email);
    const phoneKey = phoneKeyOf(input.phone);

    if (emailKey && emailKey !== (candidate.emailKey ?? null)) {
      const other = await findExistingCandidate({ email: input.email }, { excludeId: input.id });
      if (other?.matchedBy === "email") {
        throw new AppError(`This email belongs to candidate ${other.candidate.code}.`, "conflict", {
          email: [`Already on ${other.candidate.code}. Open that profile instead, or use another email.`],
        });
      }
    }
    if (phoneKey && phoneKey !== (candidate.phoneKey ?? null)) {
      const other = await findExistingCandidate({ phone: input.phone }, { excludeId: input.id });
      if (other?.matchedBy === "phone") {
        throw new AppError(`This phone number belongs to candidate ${other.candidate.code}.`, "conflict", {
          phone: [`Already on ${other.candidate.code}. Open that profile instead, or use another number.`],
        });
      }
    }

    const expectedJoiningDate = input.expectedJoiningDate ? fromDateInput(input.expectedJoiningDate) : undefined;
    const next: Record<string, unknown> = {
      name: input.name,
      email: input.email,
      emailKey: emailKey ?? undefined,
      phone: input.phone,
      phoneKey: phoneKey ?? undefined,
      location: input.location,
      links: input.links,
      availability: input.availability,
      noticePeriod: input.noticePeriod,
      expectedJoiningDate,
      notes: input.notes,
    };
    const set: Record<string, unknown> = {};
    const unset: Record<string, 1> = {};
    for (const [key, value] of Object.entries(next)) {
      if (value === undefined || value === null || value === "") unset[key] = 1;
      else set[key] = value;
    }

    try {
      await Candidate.updateOne({ _id: candidate._id }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) });
    } catch (error) {
      if (isDuplicateKeyError(error) && emailKey) {
        const other = await Candidate.findOne({ emailKey, _id: { $ne: candidate._id } }, { code: 1 }).lean();
        const code = other?.code ?? "another candidate";
        throw new AppError(`This email belongs to ${code}.`, "conflict", { email: [`Already on ${code}.`] });
      }
      throw error;
    }
    await refreshCandidate(candidate._id, { activity: true });

    const personal: [string, unknown, unknown][] = [
      ["name", candidate.name, input.name],
      ["email", emailKeyOf(candidate.email), emailKey],
      ["phone", phoneKeyOf(candidate.phone), phoneKey],
      ["location", candidate.location, input.location],
      ["links", candidate.links, input.links],
      ["notes", candidate.notes, input.notes],
      // Free text and dates about the person: named only, so anonymising leaves no trace in the trail.
      ["notice period", candidate.noticePeriod, input.noticePeriod],
      ["expected joining date", candidate.expectedJoiningDate ? toDateInput(candidate.expectedJoiningDate) : null, input.expectedJoiningDate ?? null],
    ];
    const changedPersonal = personal.filter(([, before, after]) => (before || null) !== (after || null)).map(([field]) => field);
    const changes = diffSnapshots({ availability: candidate.availability }, { availability: input.availability }, ["availability"]);
    if (changedPersonal.length || changes.length) {
      await audit({
        action: "edited",
        entity: entityOf(candidate),
        changes,
        note: changedPersonal.length ? `Changed: ${changedPersonal.join(", ")}` : null,
      });
    }
    return { id: input.id };
  },
  { permission: "hr.candidates:edit", revalidate: REVALIDATE, message: "Details saved" },
);

/** Records or withdraws consent to be considered for future openings, with how it was given. */
export const setFutureConsent = defineAction(
  consentSchema,
  async (input) => {
    const candidate = await loadCandidate(input.id);
    const before = Boolean(candidate.consent?.futureConsideration);
    const now = new Date();
    const set: Record<string, unknown> = { "consent.futureConsideration": input.futureConsideration, "consent.futureAt": now, "consent.source": "hr" };
    if (input.note) set["consent.note"] = input.note;
    await Candidate.updateOne({ _id: candidate._id }, { $set: set, ...(input.note ? {} : { $unset: { "consent.note": 1 } }) });
    await refreshCandidate(candidate._id, { activity: true, now });
    await audit({
      action: "edited",
      entity: entityOf(candidate),
      changes: [{ field: "futureConsideration", from: before, to: input.futureConsideration }],
      note: input.futureConsideration ? "Consent for future openings recorded by HR" : "Consent for future openings withdrawn",
    });
    return { futureConsideration: input.futureConsideration };
  },
  { permission: "hr.candidates:edit", revalidate: REVALIDATE, message: "Consent saved" },
);

/* Interviews */

/** Books an interview on an application, or edits one (date, mode, interviewers, place, outcome, rating, feedback). */
export const saveInterview = defineAction(
  interviewSchema,
  async (input, user) => {
    const { application, candidate } = await loadApplication(input.applicationId);
    const now = new Date();
    const scheduledAt = fromDateTimeInput(input.scheduledAt);
    const optional = { interviewers: input.interviewers, place: input.place, feedback: input.feedback, rating: input.rating };

    let note: string;
    let changes: { field: string; from: string | null; to: string | null }[] = [];
    if (input.interviewId) {
      const existing = (application.interviews ?? []).find((i) => String(i._id) === input.interviewId);
      if (!existing) throw notFound("The interview");
      const set: Record<string, unknown> = {
        "interviews.$.scheduledAt": scheduledAt,
        "interviews.$.mode": input.mode,
        "interviews.$.outcome": input.outcome,
        "interviews.$.updatedAt": now,
      };
      const unset: Record<string, 1> = {};
      for (const [key, value] of Object.entries(optional)) {
        if (value === undefined || value === null) unset[`interviews.$.${key}`] = 1;
        else set[`interviews.$.${key}`] = value;
      }
      const result = await CandidateApplication.updateOne(
        { _id: application._id, "interviews._id": oid(input.interviewId) },
        { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
      );
      if (!result.matchedCount) throw notFound("The interview");
      const beforeAt = existing.scheduledAt ? formatDateTime(existing.scheduledAt) : null;
      const afterAt = formatDateTime(scheduledAt);
      if (beforeAt !== afterAt) changes = [{ field: "interviewAt", from: beforeAt, to: afterAt }];
      note = `Interview updated on the application for ${application.position}${existing.outcome !== input.outcome ? ` (outcome: ${outcomeLabel(input.outcome)})` : ""}`;
    } else {
      const interview: Record<string, unknown> = {
        _id: new Types.ObjectId(),
        scheduledAt,
        mode: input.mode,
        outcome: input.outcome,
        ...actorOf(user),
        createdAt: now,
        updatedAt: now,
      };
      for (const [key, value] of Object.entries(optional)) if (value !== undefined && value !== null) interview[key] = value;
      await CandidateApplication.updateOne({ _id: application._id }, { $push: { interviews: interview } });
      changes = [{ field: "interviewAt", from: null, to: formatDateTime(scheduledAt) }];
      note = `${INTERVIEW_BOOKED} on the application for ${application.position}`;
    }
    await refreshCandidate(application.candidate, { activity: true, now });
    await audit({ action: "edited", entity: entityOf(candidate), changes, note });
    return { applicationId: input.applicationId };
  },
  { permission: "hr.candidates:edit", revalidate: REVALIDATE, message: "Interview saved" },
);

export const removeInterview = defineAction(
  interviewRemoveSchema,
  async (input) => {
    const { application, candidate } = await loadApplication(input.applicationId);
    const existing = (application.interviews ?? []).find((i) => String(i._id) === input.interviewId);
    if (!existing) throw notFound("The interview");
    await CandidateApplication.updateOne({ _id: application._id }, { $pull: { interviews: { _id: oid(input.interviewId) } } });
    await refreshCandidate(application.candidate, { activity: true });
    await audit({
      action: "edited",
      entity: entityOf(candidate),
      changes: [{ field: "interviewAt", from: existing.scheduledAt ? formatDateTime(existing.scheduledAt) : null, to: null }],
      note: `Interview removed from the application for ${application.position}`,
    });
    return { applicationId: input.applicationId };
  },
  { permission: "hr.candidates:edit", revalidate: REVALIDATE, message: "Interview removed" },
);

/* HR remarks and documents on an application */

export const saveApplicationRemarks = defineAction(
  applicationRemarksSchema,
  async (input) => {
    const { application, candidate } = await loadApplication(input.applicationId);
    await CandidateApplication.updateOne(
      { _id: application._id },
      input.hrRemarks ? { $set: { hrRemarks: input.hrRemarks } } : { $unset: { hrRemarks: 1 } },
    );
    await refreshCandidate(application.candidate, { activity: true });
    if ((application.hrRemarks || null) !== (input.hrRemarks || null)) {
      await audit({ action: "edited", entity: entityOf(candidate), note: `HR remarks changed on the application for ${application.position}` });
    }
    return { applicationId: input.applicationId };
  },
  { permission: "hr.candidates:edit", revalidate: REVALIDATE, message: "Remarks saved" },
);

/** Sets or corrects an application's position and department (both show in filters and the export). */
export const updateApplicationDetails = defineAction(
  applicationDetailsSchema,
  async (input) => {
    const { application, candidate } = await loadApplication(input.applicationId);
    await CandidateApplication.updateOne(
      { _id: application._id },
      input.department ? { $set: { position: input.position, department: input.department } } : { $set: { position: input.position }, $unset: { department: 1 } },
    );
    await refreshCandidate(application.candidate, { activity: true });
    const changes = diffSnapshots(
      { position: application.position, department: application.department },
      { position: input.position, department: input.department },
      ["position", "department"],
    );
    if (changes.length) await audit({ action: "edited", entity: entityOf(candidate), changes, note: "Application details changed" });
    return { applicationId: input.applicationId };
  },
  { permission: "hr.candidates:edit", revalidate: REVALIDATE, message: "Application updated" },
);

const documentRemoveSchema = z.object({ applicationId: objectId, fileId: objectId });

/**
 * Takes a supporting document off an application. The stored file is deleted too, unless another
 * application of the same candidate still uses it (a CV reused for a later application).
 */
export const removeApplicationDocument = defineAction(
  documentRemoveSchema,
  async (input) => {
    const { application, candidate } = await loadApplication(input.applicationId);
    const fileId = oid(input.fileId);
    if (!(application.documents ?? []).some((d) => String(d) === input.fileId)) throw notFound("The document");
    await CandidateApplication.updateOne({ _id: application._id }, { $pull: { documents: fileId } });
    const stillUsed = await CandidateApplication.exists({
      candidate: application.candidate,
      $or: [{ cvFile: fileId }, { documents: fileId }, { "resubmissions.files": fileId }],
    });
    if (!stillUsed) await removeFileBytesFirst(input.fileId);
    await refreshCandidate(application.candidate, { activity: true });
    await audit({ action: "edited", entity: entityOf(candidate), note: `Document removed from the application for ${application.position}` });
    return { fileId: input.fileId };
  },
  { permission: "hr.candidates:edit", revalidate: REVALIDATE, message: "Document removed" },
);

/* Communication log */

/** Logs a conversation with the candidate (and the follow-up it planned), or edits one. */
export const saveCommunication = defineAction(
  communicationSchema,
  async (input, user) => {
    const candidate = await loadCandidate(input.candidateId);
    const now = new Date();
    const at = fromDateTimeInput(input.at);
    const optional = {
      nextFollowUpAt: input.nextFollowUpAt ? fromDateInput(input.nextFollowUpAt) : undefined,
      followUpRemarks: input.followUpRemarks,
    };
    if (input.communicationId) {
      const set: Record<string, unknown> = {
        "communications.$.at": at,
        "communications.$.method": input.method,
        "communications.$.summary": input.summary,
        "communications.$.updatedAt": now,
      };
      const unset: Record<string, 1> = {};
      for (const [key, value] of Object.entries(optional)) {
        if (value === undefined) unset[`communications.$.${key}`] = 1;
        else set[`communications.$.${key}`] = value;
      }
      const result = await Candidate.updateOne(
        { _id: candidate._id, "communications._id": oid(input.communicationId) },
        { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
      );
      if (!result.matchedCount) throw notFound("The communication");
    } else {
      const entry: Record<string, unknown> = {
        _id: new Types.ObjectId(),
        at,
        method: input.method,
        summary: input.summary,
        ...actorOf(user),
        createdAt: now,
        updatedAt: now,
      };
      for (const [key, value] of Object.entries(optional)) if (value !== undefined) entry[key] = value;
      await Candidate.updateOne({ _id: candidate._id }, { $push: { communications: entry } });
    }
    await refreshCandidate(candidate._id, { activity: true, now });
    await audit({
      action: "edited",
      entity: entityOf(candidate),
      note: input.communicationId ? `Communication changed (${methodLabel(input.method)})` : `${COMMUNICATION_LOGGED} (${methodLabel(input.method)})`,
    });
    return { candidateId: input.candidateId };
  },
  { permission: "hr.candidates:edit", revalidate: REVALIDATE, message: "Communication saved" },
);

export const removeCommunication = defineAction(
  communicationRemoveSchema,
  async (input) => {
    const candidate = await loadCandidate(input.candidateId);
    const existing = (candidate.communications ?? []).find((c) => String(c._id) === input.communicationId);
    if (!existing) throw notFound("The communication");
    await Candidate.updateOne({ _id: candidate._id }, { $pull: { communications: { _id: oid(input.communicationId) } } });
    await refreshCandidate(candidate._id, { activity: true });
    await audit({ action: "edited", entity: entityOf(candidate), note: `Communication removed (${methodLabel(existing.method)})` });
    return { candidateId: input.candidateId };
  },
  { permission: "hr.candidates:edit", revalidate: REVALIDATE, message: "Communication removed" },
);

/* New application */

/**
 * Puts the candidate forward for another opening or position: a new application with its own
 * status and history. Earlier applications stay as they are. The CV of their latest application
 * can be reused (the same stored file). An archived candidate comes back to the active list.
 */
export const createApplication = defineAction(
  newApplicationSchema,
  async (input, user) => {
    const candidate = await loadCandidate(input.candidateId);
    let position = input.position;
    let department = input.department;
    let openingId: Types.ObjectId | undefined;
    if (input.openingId) {
      const opening = await JobOpening.findById(input.openingId, { title: 1, department: 1 }).lean();
      if (!opening) throw new AppError("That opening was not found. It may have been deleted.", "not_found", { openingId: ["Choose another opening"] });
      openingId = opening._id;
      position = opening.title;
      department = opening.department ?? undefined;
      const inProgress = await CandidateApplication.exists({ candidate: candidate._id, opening: opening._id, status: { $nin: [...CLOSED_STATUSES] } });
      if (inProgress) {
        throw new AppError("This candidate already has an application in progress for this opening.", "conflict", {
          openingId: ["Already in progress for this opening. Change that application's status instead."],
        });
      }
    }
    if (!position) throw new AppError("Choose an opening or type the position.", "invalid", { position: ["Choose an opening or type the position"] });

    const reused = input.reuseCv
      ? await CandidateApplication.findOne({ candidate: candidate._id, cvFile: { $exists: true, $ne: null } }, { cvFile: 1 })
          .sort({ appliedAt: -1, _id: -1 })
          .lean()
      : null;

    const now = new Date();
    const actor = actorOf(user);
    const created = await CandidateApplication.create({
      candidate: candidate._id,
      ...(openingId ? { opening: openingId } : {}),
      position,
      ...(department ? { department } : {}),
      appliedAt: now,
      source: "re_engaged",
      ...(candidate.availability ? { availability: candidate.availability } : {}),
      ...(candidate.noticePeriod ? { noticePeriod: candidate.noticePeriod } : {}),
      ...(candidate.expectedJoiningDate ? { expectedJoiningDate: candidate.expectedJoiningDate } : {}),
      ...(reused?.cvFile ? { cvFile: reused.cvFile } : {}),
      documents: [],
      status: "new",
      statusChangedAt: now,
      statusHistory: [{ from: null, to: "new", at: now, ...actor, remarks: input.remarks ?? "Considered again by HR" }],
      createdBy: actor.by,
    });

    const restored = Boolean(candidate.archivedAt);
    if (restored) await Candidate.updateOne({ _id: candidate._id }, { $unset: { archivedAt: 1, archivedBy: 1 } });
    await refreshCandidate(candidate._id, { activity: true, now });
    await audit({
      action: "applied",
      entity: entityOf(candidate),
      changes: [{ field: "position", from: null, to: position }],
      note: `Put forward for ${position}${restored ? ", restored from the archive" : ""}`,
    });
    return { applicationId: String(created._id), cvReused: Boolean(reused?.cvFile), restored };
  },
  { permission: "hr.candidates:create", revalidate: REVALIDATE, message: "Application added" },
);

/* Archive and restore */

/** Hides the candidate from the active list and the cards. Nothing is removed. */
export const archiveCandidate = defineAction(
  candidateIdSchema,
  async (input, user) => {
    const candidate = await loadCandidate(input.id);
    if (candidate.archivedAt) throw new AppError("This candidate is already archived.", "conflict");
    await Candidate.updateOne({ _id: candidate._id }, { $set: { archivedAt: new Date(), archivedBy: new Types.ObjectId(user.id) } });
    await refreshCandidate(candidate._id, { activity: true });
    await audit({ action: "archived", entity: entityOf(candidate) });
    return { id: input.id };
  },
  { permission: "hr.candidates:edit", revalidate: REVALIDATE, message: "Candidate archived" },
);

export const restoreCandidate = defineAction(
  candidateIdSchema,
  async (input) => {
    const candidate = await loadCandidate(input.id);
    if (!candidate.archivedAt) throw new AppError("This candidate is not archived.", "conflict");
    await Candidate.updateOne({ _id: candidate._id }, { $unset: { archivedAt: 1, archivedBy: 1 } });
    await refreshCandidate(candidate._id, { activity: true });
    await audit({ action: "restored", entity: entityOf(candidate) });
    return { id: input.id };
  },
  { permission: "hr.candidates:edit", revalidate: REVALIDATE, message: "Candidate restored" },
);

/* Anonymise and delete */

function assertConfirmed(code: string, typed: string) {
  if (typed.trim() !== code) {
    throw new AppError(`Type ${code} exactly to confirm.`, "invalid", { confirm: [`Type ${code} to confirm`] });
  }
}

/**
 * Irreversible. Removes the person's details, every file (with the stored bytes) and every free text
 * (remarks, feedback, summaries, cover notes, what was typed on the form). Keeps statuses, dates,
 * positions, departments, interview dates, outcomes and ratings, so the figures stay right.
 */
export const anonymiseCandidate = defineAction(
  destructiveSchema,
  async (input, user) => {
    const candidate = await loadCandidate(input.id);
    assertConfirmed(candidate.code, input.confirm);
    const apps = await CandidateApplication.find({ candidate: candidate._id }).lean();
    const fileIds = await candidateFileIds(candidate._id, apps);
    const now = new Date();
    const by = new Types.ObjectId(user.id);

    // The database first, so no personal detail is left even if removing a stored file fails.
    await Candidate.updateOne(
      { _id: candidate._id },
      {
        $set: {
          name: "Anonymised candidate",
          anonymisedAt: now,
          anonymisedBy: by,
          communications: (candidate.communications ?? []).map((c) => ({
            _id: c._id,
            at: c.at,
            method: c.method,
            by: c.by,
            byName: c.byName,
            createdAt: (c as { createdAt?: Date }).createdAt,
          })),
          ...(candidate.archivedAt ? {} : { archivedAt: now, archivedBy: by }),
        },
        $unset: {
          email: 1,
          emailKey: 1,
          phone: 1,
          phoneKey: 1,
          location: 1,
          links: 1,
          notes: 1,
          noticePeriod: 1,
          expectedJoiningDate: 1,
          "consent.note": 1,
        },
      },
    );
    for (const app of apps) {
      await CandidateApplication.updateOne(
        { _id: app._id },
        {
          $set: {
            documents: [],
            resubmissions: (app.resubmissions ?? []).map((r) => ({ at: r.at, files: [] })),
            interviews: (app.interviews ?? []).map((i) => ({
              _id: i._id,
              scheduledAt: i.scheduledAt,
              mode: i.mode,
              outcome: i.outcome,
              ...(typeof i.rating === "number" ? { rating: i.rating } : {}),
              by: i.by,
              byName: i.byName,
              createdAt: (i as { createdAt?: Date }).createdAt,
              updatedAt: now,
            })),
            statusHistory: (app.statusHistory ?? []).map((h) => ({ from: h.from ?? null, to: h.to, at: h.at, by: h.by, byName: h.byName })),
          },
          $unset: { submitted: 1, coverNote: 1, links: 1, hrRemarks: 1, cvFile: 1, noticePeriod: 1, expectedJoiningDate: 1 },
        },
      );
    }
    let failed = await removeFiles(fileIds);
    // An upload that finished while this ran is linked to the candidate too: remove it as well.
    const late = (await FileModel.find({ "entity.type": "candidate", "entity.id": candidate._id }, { _id: 1 }).lean())
      .map((f) => String(f._id))
      .filter((id) => !fileIds.includes(id));
    if (late.length) {
      failed += await removeFiles(late);
      fileIds.push(...late);
    }
    await refreshCandidate(candidate._id, { activity: true, now });
    await audit({
      action: "anonymised",
      entity: entityOf(candidate),
      note: `${fileIds.length - failed} ${fileIds.length - failed === 1 ? "file" : "files"} removed${failed ? `, ${failed} could not be removed from storage` : ""}`,
    });
    return { id: input.id, filesRemoved: fileIds.length - failed, filesFailed: failed };
  },
  { permission: "hr.candidates:delete", revalidate: REVALIDATE, message: "Candidate anonymised" },
);

/**
 * Irreversible. Removes the candidate, every application and every file (with the stored bytes).
 * Works on anonymised profiles too, so a record can be removed completely at the end of retention.
 */
export const deleteCandidate = defineAction(
  destructiveSchema,
  async (input) => {
    const candidate = await loadCandidate(input.id, { allowAnonymised: true });
    assertConfirmed(candidate.code, input.confirm);
    const apps = await CandidateApplication.find({ candidate: candidate._id }, { cvFile: 1, documents: 1, resubmissions: 1 }).lean();
    const fileIds = await candidateFileIds(candidate._id, apps);

    const removed = await CandidateApplication.deleteMany({ candidate: candidate._id });
    await Candidate.deleteOne({ _id: candidate._id });
    await Notification.deleteMany({
      $or: [{ "entity.type": "candidate", "entity.id": candidate._id }, { href: `/hr/recruitment/candidates/${String(candidate._id)}` }],
    });
    const failed = await removeFiles(fileIds);
    const count = removed.deletedCount ?? apps.length;
    await audit({
      action: "deleted",
      entity: entityOf(candidate),
      note: `${count} ${count === 1 ? "application" : "applications"} removed${failed ? `, ${failed} ${failed === 1 ? "file" : "files"} could not be removed from storage` : ""}`,
    });
    return { id: input.id };
  },
  { permission: "hr.candidates:delete", revalidate: REVALIDATE, message: "Candidate deleted" },
);
