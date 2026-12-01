"use server";

import { Types } from "mongoose";
import { defineAction } from "@/server/action";
import { AppError, isDuplicateKeyError } from "@/server/errors";
import { Candidate, CandidateApplication, JobOpening } from "@/server/models";
import { audit } from "@/server/audit";
import { nextNumber } from "@/server/services/numbering";
import { fromDateInput, startOfDayIST, toDateInput } from "@/lib/dates";
import { emailKeyOf, phoneKeyOf } from "@/lib/recruitment";
import { candidateAddSchema } from "../schemas";
import { actorOf, candidateAuditLabel, findExistingCandidate, refreshCandidate } from "../server";
import type { AddCandidateResult } from "./types";

/**
 * HR adds a person who did not use the careers form (a CV that came by email, a referral). Refuses to
 * create a second profile for someone already in the database (same email, then same phone): the sheet
 * links to that profile instead, where a new application can be added. The CV is uploaded and attached
 * by the sheet afterwards (attachApplicationFile), so a failed upload never loses the candidate.
 */
export const addCandidate = defineAction(
  candidateAddSchema,
  async (input, user): Promise<AddCandidateResult> => {
    const now = new Date();

    let position = input.position;
    let department = input.department;
    let openingId: Types.ObjectId | undefined;
    if (input.openingId) {
      const opening = await JobOpening.findById(input.openingId, { title: 1, department: 1 }).lean();
      if (!opening) throw new AppError("That job opening no longer exists. Choose another or type the position.", "invalid", { openingId: ["Choose another opening"] });
      openingId = opening._id;
      position = opening.title;
      department = opening.department || input.department;
    }
    if (!position) throw new AppError("Choose an opening or type the position.", "invalid", { position: ["Type the position, or choose an opening"] });

    const today = toDateInput(now);
    if (input.appliedOn && input.appliedOn > today) {
      throw new AppError("The application date cannot be in the future.", "invalid", { appliedOn: ["Cannot be in the future"] });
    }
    const appliedAt = input.appliedOn ? fromDateInput(input.appliedOn) : startOfDayIST(now);

    const duplicateOf = async (): Promise<AddCandidateResult | null> => {
      const existing = await findExistingCandidate({ email: input.email, phone: input.phone });
      if (!existing) return null;
      const c = existing.candidate;
      return { created: false, duplicate: { id: String(c._id), code: c.code, name: c.name, matchedBy: existing.matchedBy } };
    };
    const duplicate = await duplicateOf();
    if (duplicate) return duplicate;

    const emailKey = emailKeyOf(input.email);
    const phoneKey = phoneKeyOf(input.phone);
    const createdBy = new Types.ObjectId(user.id);
    const expectedJoiningDate = input.expectedJoiningDate ? fromDateInput(input.expectedJoiningDate) : undefined;

    let candidate;
    try {
      candidate = await Candidate.create({
        code: await nextNumber("candidate"),
        name: input.name,
        ...(input.email ? { email: input.email } : {}),
        ...(emailKey ? { emailKey } : {}),
        ...(input.phone ? { phone: input.phone } : {}),
        ...(phoneKey ? { phoneKey } : {}),
        ...(input.location ? { location: input.location } : {}),
        ...(input.links ? { links: input.links } : {}),
        ...(input.availability ? { availability: input.availability } : {}),
        ...(input.noticePeriod ? { noticePeriod: input.noticePeriod } : {}),
        ...(expectedJoiningDate ? { expectedJoiningDate } : {}),
        source: "hr",
        consent: {
          applicationAt: appliedAt,
          futureConsideration: input.futureConsent,
          ...(input.futureConsent ? { futureAt: now, note: "Recorded by HR" } : {}),
          source: "hr",
        },
        currentStatus: "new",
        statuses: ["new"],
        lastActivityAt: now,
        createdBy,
      });
    } catch (error) {
      // Someone added the same email a moment ago (the unique email key): show that profile instead.
      if (isDuplicateKeyError(error)) {
        const raced = await duplicateOf();
        if (raced) return raced;
      }
      throw error;
    }

    let application;
    try {
      application = await CandidateApplication.create({
        candidate: candidate._id,
        ...(openingId ? { opening: openingId } : {}),
        position,
        ...(department ? { department } : {}),
        appliedAt,
        source: "hr",
        status: "new",
        statusChangedAt: now,
        statusHistory: [{ from: null, to: "new", at: now, ...actorOf(user), ...(input.remarks ? { remarks: input.remarks.slice(0, 1000) } : {}) }],
        ...(input.remarks ? { hrRemarks: input.remarks } : {}),
        ...(input.availability ? { availability: input.availability } : {}),
        ...(input.noticePeriod ? { noticePeriod: input.noticePeriod } : {}),
        ...(expectedJoiningDate ? { expectedJoiningDate } : {}),
        ...(input.links ? { links: input.links } : {}),
        createdBy,
      });
    } catch (error) {
      // A profile without its application would show as an empty candidate: take it back out.
      await Candidate.deleteOne({ _id: candidate._id }).catch(() => undefined);
      throw error;
    }

    await refreshCandidate(candidate._id, { activity: true, now });
    await audit({
      action: "created",
      entity: { type: "candidate", id: candidate._id, label: candidateAuditLabel(candidate.code) },
      note: `Added by HR for ${position}`,
    });
    return { created: true, id: String(candidate._id), applicationId: String(application._id), code: candidate.code };
  },
  { permission: "hr.candidates:create", revalidate: [["/hr/recruitment", "layout"]] },
);
