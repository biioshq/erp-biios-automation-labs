import { Schema, model, models, type InferSchemaType, type Model, type Types } from "mongoose";
import { EMPLOYMENT_TYPES, valuesOf } from "@/lib/constants";
import {
  APPLICATION_SOURCES,
  AVAILABILITY,
  CANDIDATE_SOURCES,
  CANDIDATE_STATUSES,
  COMMUNICATION_METHODS,
  INTERVIEW_MODES,
  INTERVIEW_OUTCOMES,
  OPENING_STATUSES,
  RECRUITMENT_LIMITS as L,
} from "@/lib/recruitment";

/**
 * Recruitment: the permanent candidate database.
 *
 *   jobOpenings ─< candidateApplications >── candidates ─< files (entity "candidate": CVs and documents)
 *
 * A candidate is the person (kept after every vacancy closes); an application is one hiring process for
 * one position. The same person applying again, or being put forward again by HR, adds an application to
 * the same candidate. The candidate's summary fields (currentStatus, statuses, positions, …) are worked
 * out from their applications by refreshCandidate (src/features/hr/recruitment/server.ts) after every change.
 */

/** A vacancy. Applicants reach an open one through its public link /careers/<slug>. */
const jobOpeningSchema = new Schema(
  {
    /** JOB-0001 */
    code: { type: String, required: true, unique: true },
    title: { type: String, required: true, trim: true, maxlength: L.openingTitle },
    department: { type: String, trim: true, maxlength: L.department },
    location: { type: String, trim: true, maxlength: L.openingLocation },
    employmentType: { type: String, enum: valuesOf(EMPLOYMENT_TYPES), default: "full_time" },
    description: { type: String, trim: true, maxlength: L.openingDescription },
    status: { type: String, enum: valuesOf(OPENING_STATUSES), default: "open", index: true },
    /** The public link: slugified title plus a short random part, never "apply". */
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 140 },
    openedAt: { type: Date },
    closedAt: { type: Date },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

export type JobOpeningDoc = InferSchemaType<typeof jobOpeningSchema> & { _id: Types.ObjectId };
export const JobOpening: Model<JobOpeningDoc> = models.JobOpening ?? model<JobOpeningDoc>("JobOpening", jobOpeningSchema, "jobOpenings");

/** One conversation with a candidate, and the follow-up it planned. */
const communicationSchema = new Schema(
  {
    at: { type: Date, required: true },
    method: { type: String, enum: valuesOf(COMMUNICATION_METHODS), required: true },
    summary: { type: String, trim: true, maxlength: L.summary },
    nextFollowUpAt: { type: Date },
    followUpRemarks: { type: String, trim: true, maxlength: L.followUpRemarks },
    by: { type: Schema.Types.ObjectId, ref: "User" },
    byName: { type: String, trim: true, maxlength: 160 },
  },
  { timestamps: true },
);

const candidateSchema = new Schema(
  {
    /** CAND-0001 */
    code: { type: String, required: true, unique: true },
    name: { type: String, required: true, trim: true, maxlength: L.name },
    email: { type: String, trim: true, maxlength: L.email },
    /** emailKeyOf(email): finds the same person again. Removed when the profile is anonymised. */
    emailKey: { type: String },
    phone: { type: String, trim: true, maxlength: L.phone },
    /** phoneKeyOf(phone): finds the same person again. Removed when the profile is anonymised. */
    phoneKey: { type: String },
    location: { type: String, trim: true, maxlength: L.location },
    /** LinkedIn or portfolio link, as given. */
    links: { type: String, trim: true, maxlength: L.links },
    availability: { type: String, enum: valuesOf(AVAILABILITY) },
    noticePeriod: { type: String, trim: true, maxlength: L.noticePeriod },
    expectedJoiningDate: { type: Date },
    /** HR's own notes on the person (not tied to one application). */
    notes: { type: String, trim: true, maxlength: L.notes },
    source: { type: String, enum: valuesOf(CANDIDATE_SOURCES), required: true },
    consent: {
      /** When the person agreed to their details being used for the application. */
      applicationAt: { type: Date },
      /** Whether they agreed to be considered for future openings, and when. */
      futureConsideration: { type: Boolean, default: false },
      futureAt: { type: Date },
      /** How consent was given: "form" or recorded by HR (with a note). */
      source: { type: String, enum: ["form", "hr"] },
      note: { type: String, trim: true, maxlength: 300 },
    },

    /* Summary of the applications (refreshCandidate). */
    currentStatus: { type: String, enum: valuesOf(CANDIDATE_STATUSES), default: "new" },
    /** Every status any of their applications is in now: "On hold" stays findable after a newer application. */
    statuses: [{ type: String, enum: valuesOf(CANDIDATE_STATUSES) }],
    latestApplication: { type: Schema.Types.ObjectId, ref: "CandidateApplication" },
    lastAppliedAt: { type: Date },
    positions: [{ type: String, trim: true, maxlength: L.position }],
    departments: [{ type: String, trim: true, maxlength: L.department }],
    openings: [{ type: Schema.Types.ObjectId, ref: "JobOpening" }],
    applicationsCount: { type: Number, default: 0 },
    /** The earliest interview still ahead, across applications that are not closed. */
    nextInterviewAt: { type: Date },
    /** Every interview date, for the interview date filter. */
    interviewDates: [{ type: Date }],
    /**
     * The times of interviews still awaiting an outcome on applications that are not closed. The next
     * upcoming interview is worked out from these when the list is read (the first one not yet past), so
     * it stays right after an earlier interview passes without anyone touching the record.
     */
    pendingInterviewDates: [{ type: Date }],
    /** Every application date, so the application date filter finds earlier applications too. */
    appliedDates: [{ type: Date }],
    /** Bumped by every summary write: a summary worked out from an outdated read is never saved. */
    summaryVersion: { type: Number },
    /** True once every application is joined or rejected. */
    allClosed: { type: Boolean, default: false },

    /** Any change by HR or a new application; "recently updated" sorts by it. */
    lastActivityAt: { type: Date },
    lastContactedAt: { type: Date },
    /** The follow-up date the latest communication planned. */
    nextFollowUpAt: { type: Date },
    communications: [communicationSchema],

    archivedAt: { type: Date },
    archivedBy: { type: Schema.Types.ObjectId, ref: "User" },
    /** Personal details, files and free text removed; statuses and dates kept for the figures. */
    anonymisedAt: { type: Date },
    anonymisedBy: { type: Schema.Types.ObjectId, ref: "User" },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);
candidateSchema.index({ emailKey: 1 }, { unique: true, partialFilterExpression: { emailKey: { $type: "string" } } });
candidateSchema.index({ phoneKey: 1 }, { partialFilterExpression: { phoneKey: { $type: "string" } } });
candidateSchema.index({ currentStatus: 1, archivedAt: 1 });
candidateSchema.index({ statuses: 1 });
candidateSchema.index({ lastAppliedAt: -1 });
candidateSchema.index({ lastActivityAt: -1 });
candidateSchema.index({ nextInterviewAt: 1 });
candidateSchema.index({ pendingInterviewDates: 1 });
candidateSchema.index({ appliedDates: 1 });
candidateSchema.index({ positions: 1 });
candidateSchema.index({ departments: 1 });

export type CandidateDoc = InferSchemaType<typeof candidateSchema> & { _id: Types.ObjectId };
export const Candidate: Model<CandidateDoc> = models.Candidate ?? model<CandidateDoc>("Candidate", candidateSchema, "candidates");

const statusChangeSchema = new Schema(
  {
    /** null for the first status the application got. */
    from: { type: String, enum: [...valuesOf(CANDIDATE_STATUSES), null], default: null },
    to: { type: String, enum: valuesOf(CANDIDATE_STATUSES), required: true },
    at: { type: Date, required: true },
    by: { type: Schema.Types.ObjectId, ref: "User" },
    /** Who changed it, kept as text so the history reads the same after the account is renamed or removed. */
    byName: { type: String, trim: true, maxlength: 160 },
    remarks: { type: String, trim: true, maxlength: L.remarks },
  },
  { _id: false },
);

const interviewSchema = new Schema(
  {
    scheduledAt: { type: Date, required: true },
    mode: { type: String, enum: valuesOf(INTERVIEW_MODES), default: "in_person" },
    interviewers: { type: String, trim: true, maxlength: L.interviewers },
    /** Address or meeting link. */
    place: { type: String, trim: true, maxlength: L.place },
    feedback: { type: String, trim: true, maxlength: L.feedback },
    rating: { type: Number, min: 1, max: 5 },
    outcome: { type: String, enum: valuesOf(INTERVIEW_OUTCOMES), default: "pending" },
    by: { type: Schema.Types.ObjectId, ref: "User" },
    byName: { type: String, trim: true, maxlength: 160 },
  },
  { timestamps: true },
);

const candidateApplicationSchema = new Schema(
  {
    candidate: { type: Schema.Types.ObjectId, ref: "Candidate", required: true, index: true },
    /** The opening applied for; none for a general application or one HR typed in. */
    opening: { type: Schema.Types.ObjectId, ref: "JobOpening", index: true },
    /** The position and department as they were at the time (an opening may be renamed later). */
    position: { type: String, required: true, trim: true, maxlength: L.position },
    department: { type: String, trim: true, maxlength: L.department },
    appliedAt: { type: Date, required: true },
    source: { type: String, enum: valuesOf(APPLICATION_SOURCES), required: true },
    /**
     * What the applicant typed on the form. The profile keeps its own details (a form sent by anyone never
     * changes another person's profile); these show any difference, and HR copies what is right.
     */
    submitted: {
      name: { type: String, trim: true, maxlength: L.name },
      email: { type: String, trim: true, maxlength: L.email },
      phone: { type: String, trim: true, maxlength: L.phone },
      location: { type: String, trim: true, maxlength: L.location },
      /** Ticked "keep my details for future openings" on this form. Recorded on the profile only for a new profile. */
      futureConsent: { type: Boolean },
    },
    /** How a form submission was linked to a profile that already existed ("phone" alone is worth a check). */
    matchedBy: { type: String, enum: ["email", "phone", null], default: null },
    availability: { type: String, enum: valuesOf(AVAILABILITY) },
    noticePeriod: { type: String, trim: true, maxlength: L.noticePeriod },
    expectedJoiningDate: { type: Date },
    coverNote: { type: String, trim: true, maxlength: L.coverNote },
    links: { type: String, trim: true, maxlength: L.links },
    cvFile: { type: Schema.Types.ObjectId, ref: "File" },
    documents: [{ type: Schema.Types.ObjectId, ref: "File" }],
    status: { type: String, enum: valuesOf(CANDIDATE_STATUSES), default: "new", index: true },
    statusChangedAt: { type: Date },
    statusHistory: [statusChangeSchema],
    interviews: [interviewSchema],
    hrRemarks: { type: String, trim: true, maxlength: L.hrRemarks },
    /** The same person sending the form again for the same opening while this application is in progress. */
    resubmissions: [
      new Schema(
        {
          at: { type: Date, required: true },
          note: { type: String, trim: true, maxlength: 300 },
          files: [{ type: Schema.Types.ObjectId, ref: "File" }],
          /** The form load that sent it, so a retried send adds nothing. */
          submissionId: { type: String, maxlength: 64 },
          /** What was typed this time and how it was linked, for HR to check it is the same person. */
          submitted: {
            name: { type: String, trim: true, maxlength: L.name },
            email: { type: String, trim: true, maxlength: L.email },
            phone: { type: String, trim: true, maxlength: L.phone },
            location: { type: String, trim: true, maxlength: L.location },
            futureConsent: { type: Boolean },
          },
          matchedBy: { type: String, enum: ["email", "phone", null], default: null },
        },
        { _id: false },
      ),
    ],
    /** Set by the public form (one per form load): sending the same form twice adds one application. */
    submissionId: { type: String, maxlength: 64 },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);
candidateApplicationSchema.index({ candidate: 1, appliedAt: -1 });
candidateApplicationSchema.index({ "interviews.scheduledAt": 1 });
candidateApplicationSchema.index({ submissionId: 1 }, { unique: true, partialFilterExpression: { submissionId: { $type: "string" } } });

export type CandidateApplicationDoc = InferSchemaType<typeof candidateApplicationSchema> & { _id: Types.ObjectId };
export const CandidateApplication: Model<CandidateApplicationDoc> =
  models.CandidateApplication ??
  model<CandidateApplicationDoc>("CandidateApplication", candidateApplicationSchema, "candidateApplications");

/**
 * Counters for the public form's rate limits, shared by every server instance (the in-memory limiter is
 * per instance). `_id` is "<scope>:<key>:<hour>"; documents expire on their own after `expiresAt`.
 */
const publicRateBucketSchema = new Schema(
  {
    _id: { type: String, required: true },
    count: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);
publicRateBucketSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type PublicRateBucketDoc = InferSchemaType<typeof publicRateBucketSchema>;
export const PublicRateBucket: Model<PublicRateBucketDoc> =
  models.PublicRateBucket ?? model<PublicRateBucketDoc>("PublicRateBucket", publicRateBucketSchema, "publicRateBuckets");
