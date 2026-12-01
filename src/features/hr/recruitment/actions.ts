"use server";

import { Types } from "mongoose";
import { defineAction } from "@/server/action";
import { can } from "@/server/auth/session";
import { AppError, notFound } from "@/server/errors";
import { Candidate, CandidateApplication, FileModel } from "@/server/models";
import { audit } from "@/server/audit";
import { attachFiles } from "@/features/files/server";
import { CANDIDATE_STATUSES } from "@/lib/recruitment";
import { applicationFileSchema, fromDateTimeInput, statusChangeSchema } from "./schemas";
import { actorOf, candidateAuditLabel, refreshCandidate } from "./server";

/**
 * Recruitment actions shared by the candidates list and the candidate profile: changing an
 * application's status (with its history entry) and attaching an uploaded CV or document.
 * The profile's own actions (interviews, communication, details, archive, anonymise, delete) live in
 * ./profile/actions.ts; adding candidates in ./list/actions.ts; openings in ./openings/actions.ts.
 */

const REVALIDATE: [string, "layout"][] = [["/hr/recruitment", "layout"]];

const statusLabel = (value: string) => CANDIDATE_STATUSES.find((s) => s.value === value)?.label ?? value;

/** The candidate an application belongs to, refusing anonymised ones (nothing on them may change). */
async function applicationWithCandidate(applicationId: string) {
  const application = await CandidateApplication.findById(applicationId, { candidate: 1, status: 1, position: 1, cvFile: 1, documents: 1, createdBy: 1 }).lean();
  if (!application) throw notFound("The application");
  const candidate = await Candidate.findById(application.candidate, { code: 1, anonymisedAt: 1 }).lean();
  if (!candidate) throw notFound("The candidate");
  if (candidate.anonymisedAt) throw new AppError("This candidate was anonymised, so their record can no longer change.", "conflict");
  return { application, candidate };
}

/**
 * Moves one application to another status. Records the previous and new status, when, who and the
 * remarks in the application's history. The change only applies if the application is still in the
 * status the person saw (`from`), so two people changing it at once cannot record a wrong history.
 * Moving to "Interview scheduled" may book the interview in the same step.
 */
export const changeApplicationStatus = defineAction(
  statusChangeSchema,
  async (input, user) => {
    const { application, candidate } = await applicationWithCandidate(input.applicationId);
    if (input.from === input.to) throw new AppError("Choose a different status.", "invalid", { to: ["Choose a different status"] });
    const now = new Date();
    const actor = actorOf(user);
    const push: Record<string, unknown> = {
      statusHistory: { from: input.from, to: input.to, at: now, ...actor, ...(input.remarks ? { remarks: input.remarks } : {}) },
    };
    if (input.interview && input.to === "interview_scheduled") {
      push.interviews = {
        _id: new Types.ObjectId(),
        scheduledAt: fromDateTimeInput(input.interview.scheduledAt),
        mode: input.interview.mode,
        ...(input.interview.interviewers ? { interviewers: input.interview.interviewers } : {}),
        ...(input.interview.place ? { place: input.interview.place } : {}),
        outcome: "pending",
        ...actor,
        createdAt: now,
        updatedAt: now,
      };
    }
    const updated = await CandidateApplication.findOneAndUpdate(
      { _id: application._id, status: input.from },
      { $set: { status: input.to, statusChangedAt: now }, $push: push },
      { returnDocument: "after", projection: { _id: 1 } },
    ).lean();
    if (!updated) {
      throw new AppError(
        `This application is no longer "${statusLabel(input.from)}": someone changed it a moment ago. Reload the page to see the latest status, then try again.`,
        "conflict",
      );
    }
    await refreshCandidate(application.candidate, { activity: true, now });
    await audit({
      action: "status_changed",
      entity: { type: "candidate", id: application.candidate, label: candidateAuditLabel(candidate.code) },
      changes: [{ field: "candidateStatus", from: input.from, to: input.to }],
      note: `Application for ${application.position}${push.interviews ? ", interview booked" : ""}`,
    });
    return { status: input.to };
  },
  { permission: "hr.candidates:edit", revalidate: REVALIDATE, message: "Status updated" },
);

/**
 * Attaches an uploaded file to an application, as its CV or as a supporting document. The file must be
 * one uploaded for this candidate (POST /api/files with entityType "candidate" and the candidate's id)
 * or a fresh upload by this person. A replaced CV stays on the application as a document, so earlier
 * CVs are never lost.
 */
export const attachApplicationFile = defineAction(
  applicationFileSchema,
  async (input, user) => {
    const { application, candidate } = await applicationWithCandidate(input.applicationId);
    // Changing an application's files is editing it. Someone who may only add candidates may still give
    // the CV to the application they have just added, as long as it has none yet.
    if (!can(user, "hr.candidates:edit")) {
      const ownNew = String(application.createdBy ?? "") === user.id && !application.cvFile && input.as === "cv";
      if (!ownNew) throw new AppError("You do not have permission to do this. Ask an admin if you need it.", "forbidden");
    }
    const file = await FileModel.findById(input.fileId, { entity: 1, uploadedBy: 1 }).lean();
    const candidateId = String(application.candidate);
    const ownsIt = file?.entity?.id ? file.entity.type === "candidate" && String(file.entity.id) === candidateId : false;
    const freshUpload = file && !file.entity?.id && String(file.uploadedBy ?? "") === user.id;
    if (!file || !(ownsIt || freshUpload)) throw new AppError("That file cannot be attached here. Upload it again.", "invalid");
    if (freshUpload) await attachFiles([input.fileId], { type: "candidate", id: candidateId });

    const fileId = new Types.ObjectId(input.fileId);
    if (input.as === "cv") {
      const previous = application.cvFile && String(application.cvFile) !== input.fileId ? application.cvFile : null;
      await CandidateApplication.updateOne(
        { _id: application._id },
        { $set: { cvFile: fileId }, ...(previous ? { $addToSet: { documents: previous } } : {}) },
      );
      // The new CV is no longer a supporting document if it was one.
      await CandidateApplication.updateOne({ _id: application._id }, { $pull: { documents: fileId } });
    } else {
      if (application.cvFile && String(application.cvFile) === input.fileId) throw new AppError("That file is already the CV.", "invalid");
      await CandidateApplication.updateOne({ _id: application._id }, { $addToSet: { documents: fileId } });
    }
    await refreshCandidate(application.candidate, { activity: true });
    await audit({
      action: "edited",
      entity: { type: "candidate", id: application.candidate, label: candidateAuditLabel(candidate.code) },
      note: `${input.as === "cv" ? "CV" : "Document"} added to the application for ${application.position}`,
    });
    return { fileId: input.fileId };
  },
  { permission: ["hr.candidates:create", "hr.candidates:edit"], revalidate: REVALIDATE, message: "File added" },
);
