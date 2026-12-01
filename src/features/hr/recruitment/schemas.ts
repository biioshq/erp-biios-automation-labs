import { z } from "zod";
import { objectId, optionalDateInput, optionalObjectId, optionalText, requiredText } from "@/lib/zod";
import { EMPLOYMENT_TYPES, valuesOf } from "@/lib/constants";
import {
  AVAILABILITY,
  CANDIDATE_STATUSES,
  COMMUNICATION_METHODS,
  INTERVIEW_MODES,
  INTERVIEW_OUTCOMES,
  RECRUITMENT_DEPARTMENTS,
  RECRUITMENT_LIMITS as L,
} from "@/lib/recruitment";

/**
 * Validation for recruitment: the public application form, HR's forms and the list's URL. Client-safe.
 * The server parses every input with these; the forms use the same ones through zodResolver.
 */

/** "yyyy-mm-ddTHH:mm" from a datetime-local input, read as India time (IST, UTC+05:30). */
export const dateTimeInput = z
  .string({ error: "Pick a date and time" })
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Pick a date and time")
  .refine((v) => !Number.isNaN(fromDateTimeInput(v).getTime()), "Not a real date and time");

/** A datetime-local value ("2026-12-03T14:30") as the moment it means in India. */
export function fromDateTimeInput(value: string): Date {
  return new Date(`${value}:00+05:30`);
}

/** A moment as a datetime-local value in India time ("2026-12-03T14:30"). */
export function toDateTimeInput(date: Date | string | null | undefined): string {
  if (!date) return "";
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  const ist = new Date(d.getTime() + 330 * 60_000);
  return ist.toISOString().slice(0, 16);
}

const email = z
  .string({ error: "Email is required" })
  .trim()
  .toLowerCase()
  .min(1, "Email is required")
  .max(L.email, `At most ${L.email} characters`)
  .pipe(z.email("Enter a valid email address"));

const optionalEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(L.email, `At most ${L.email} characters`)
  .optional()
  .transform((v) => (v ? v : undefined))
  .pipe(z.email("Enter a valid email address").optional());

/** A phone number people can type in any common way; it needs at least 7 digits. */
const phone = z
  .string({ error: "Phone number is required" })
  .trim()
  .min(1, "Phone number is required")
  .max(L.phone, `At most ${L.phone} characters`)
  .regex(/^[+\d][\d\s()./-]*$/, "Use digits, spaces and + ( ) - only")
  .refine((v) => v.replace(/\D/g, "").length >= 7, "Enter the full phone number");

const optionalPhone = z
  .string()
  .trim()
  .max(L.phone, `At most ${L.phone} characters`)
  .optional()
  .transform((v) => (v ? v : undefined))
  .pipe(
    z
      .string()
      .regex(/^[+\d][\d\s()./-]*$/, "Use digits, spaces and + ( ) - only")
      .refine((v) => v.replace(/\D/g, "").length >= 7, "Enter the full phone number")
      .optional(),
  );

/** A LinkedIn or portfolio link: http(s) only, so it is safe to show as a link. */
const optionalLink = z
  .string()
  .trim()
  .max(L.links, `At most ${L.links} characters`)
  .optional()
  .transform((v) => (v ? (/^https?:\/\//i.test(v) ? v : `https://${v}`) : undefined))
  .pipe(z.url({ protocol: /^https?$/, error: "Enter a web address, for example linkedin.com/in/your-name" }).optional());

export const candidateStatusSchema = z.enum(valuesOf(CANDIDATE_STATUSES));
export const availabilitySchema = z.enum(valuesOf(AVAILABILITY), { error: "Choose when you could join" });

/* Public application form (/careers). Files travel next to these fields in the same multipart body. */

export const publicApplicationSchema = z.object({
  /** The opening's public slug; empty for a general application. */
  opening: z
    .string()
    .trim()
    .max(140)
    .optional()
    .transform((v) => (v ? v.toLowerCase() : undefined)),
  /** Typed by the applicant on a general application; ignored when an opening is given. */
  position: optionalText(L.position),
  /** Chosen from RECRUITMENT_DEPARTMENTS on a general application (optional); ignored when an opening is given. */
  department: z
    .string()
    .optional()
    .transform((v) => (v ? v : undefined))
    .pipe(z.enum(RECRUITMENT_DEPARTMENTS, { error: "Choose a department from the list" }).optional()),
  name: requiredText("Your name", L.name),
  email,
  phone,
  location: requiredText("Your city", L.location),
  availability: availabilitySchema,
  noticePeriod: optionalText(L.noticePeriod),
  expectedJoiningDate: optionalDateInput,
  links: optionalLink,
  coverNote: optionalText(L.coverNote),
  /** Must be ticked: agreement to Biios using these details for this application. */
  consent: z.literal("yes", { error: "Please agree so that we can consider your application" }),
  /** Optional: may we keep the details for future openings. */
  futureConsent: z
    .string()
    .optional()
    .transform((v) => v === "yes"),
  /** Anti-spam: the signed token fetched when the form opened, and a field people never see (must stay empty). */
  token: z.string().max(400),
  website: z.string().max(200).optional(),
  /** One per opened form: sending it twice adds one application. */
  submissionId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
});
export type PublicApplicationInput = z.input<typeof publicApplicationSchema>;
export type PublicApplication = z.output<typeof publicApplicationSchema>;

/** The client-side part of the public form (files are checked separately). */
export const publicApplicationFormSchema = publicApplicationSchema.omit({ token: true, website: true, submissionId: true }).extend({
  consent: z.boolean().refine((v) => v, "Please agree so that we can consider your application"),
  futureConsent: z.boolean(),
});
export type PublicApplicationFormInput = z.input<typeof publicApplicationFormSchema>;

/* Job openings */

export const openingFormSchema = z.object({
  title: requiredText("Title", L.openingTitle),
  department: optionalText(L.department),
  location: optionalText(L.openingLocation),
  employmentType: z.enum(valuesOf(EMPLOYMENT_TYPES)),
  description: optionalText(L.openingDescription),
});
export type OpeningFormInput = z.input<typeof openingFormSchema>;
export type OpeningForm = z.output<typeof openingFormSchema>;

export const openingUpdateSchema = openingFormSchema.extend({ id: objectId });
export const openingIdSchema = z.object({ id: objectId });
export const openingStatusSchema = z.object({ id: objectId, status: z.enum(["open", "closed"]) });

/* Candidates (HR) */

export const candidateIdSchema = z.object({ id: objectId });

/** HR adds a person who did not use the form (a CV that came by email, a referral). The CV is uploaded after. */
export const candidateAddSchema = z.object({
  name: requiredText("Name", L.name),
  email: optionalEmail,
  phone: optionalPhone,
  location: optionalText(L.location),
  links: optionalLink,
  /** An open or closed opening, or none with a typed position. */
  openingId: optionalObjectId,
  position: optionalText(L.position),
  department: optionalText(L.department),
  availability: z
    .string()
    .optional()
    .transform((v) => (v ? v : undefined))
    .pipe(availabilitySchema.optional()),
  noticePeriod: optionalText(L.noticePeriod),
  expectedJoiningDate: optionalDateInput,
  appliedOn: optionalDateInput,
  futureConsent: z.boolean().default(false),
  remarks: optionalText(L.hrRemarks),
});
export type CandidateAddInput = z.input<typeof candidateAddSchema>;
export type CandidateAdd = z.output<typeof candidateAddSchema>;

/** HR puts a candidate forward for another opening or position: a new application on the same profile. */
export const newApplicationSchema = z.object({
  candidateId: objectId,
  openingId: optionalObjectId,
  position: optionalText(L.position),
  department: optionalText(L.department),
  /** Reuse the CV of their latest application. */
  reuseCv: z.boolean().default(true),
  remarks: optionalText(L.remarks),
});
export type NewApplicationInput = z.input<typeof newApplicationSchema>;

/** Change one application's status. `from` is the status the person saw, so two people at once cannot both win. */
export const statusChangeSchema = z.object({
  applicationId: objectId,
  from: candidateStatusSchema,
  to: candidateStatusSchema,
  remarks: optionalText(L.remarks),
  /** Optional when moving to "Interview scheduled": books the interview in the same step. */
  interview: z
    .object({
      scheduledAt: dateTimeInput,
      mode: z.enum(valuesOf(INTERVIEW_MODES)),
      interviewers: optionalText(L.interviewers),
      place: optionalText(L.place),
    })
    .optional(),
});
export type StatusChangeInput = z.input<typeof statusChangeSchema>;

export const interviewSchema = z.object({
  applicationId: objectId,
  /** Set to edit an interview; empty to add one. */
  interviewId: optionalObjectId,
  scheduledAt: dateTimeInput,
  mode: z.enum(valuesOf(INTERVIEW_MODES)),
  interviewers: optionalText(L.interviewers),
  place: optionalText(L.place),
  feedback: optionalText(L.feedback),
  rating: z
    .number()
    .int()
    .min(1)
    .max(5)
    .optional()
    .nullable()
    .transform((v) => v ?? undefined),
  outcome: z.enum(valuesOf(INTERVIEW_OUTCOMES)),
});
export type InterviewInput = z.input<typeof interviewSchema>;

export const interviewRemoveSchema = z.object({ applicationId: objectId, interviewId: objectId });

export const communicationSchema = z.object({
  candidateId: objectId,
  /** Set to edit an entry; empty to add one. */
  communicationId: optionalObjectId,
  at: dateTimeInput,
  method: z.enum(valuesOf(COMMUNICATION_METHODS)),
  summary: requiredText("Summary", L.summary),
  nextFollowUpAt: optionalDateInput,
  followUpRemarks: optionalText(L.followUpRemarks),
});
export type CommunicationInput = z.input<typeof communicationSchema>;

export const communicationRemoveSchema = z.object({ candidateId: objectId, communicationId: objectId });

/** HR edits the person's details. Email and phone still find the same person again, so they stay unique. */
export const candidateDetailsSchema = z.object({
  id: objectId,
  name: requiredText("Name", L.name),
  email: optionalEmail,
  phone: optionalPhone,
  location: optionalText(L.location),
  links: optionalLink,
  availability: z
    .string()
    .optional()
    .transform((v) => (v ? v : undefined))
    .pipe(availabilitySchema.optional()),
  noticePeriod: optionalText(L.noticePeriod),
  expectedJoiningDate: optionalDateInput,
  notes: optionalText(L.notes),
});
export type CandidateDetailsInput = z.input<typeof candidateDetailsSchema>;

export const applicationRemarksSchema = z.object({ applicationId: objectId, hrRemarks: optionalText(L.hrRemarks) });

/** HR sets or corrects what an application is for (a general application arrives without a department). */
export const applicationDetailsSchema = z.object({
  applicationId: objectId,
  position: requiredText("Position", L.position),
  department: optionalText(L.department),
});
export type ApplicationDetailsInput = z.input<typeof applicationDetailsSchema>;

/** Attach an uploaded file to an application as its CV or as a supporting document. */
export const applicationFileSchema = z.object({
  applicationId: objectId,
  fileId: objectId,
  as: z.enum(["cv", "document"]),
});

export const consentSchema = z.object({
  id: objectId,
  futureConsideration: z.boolean(),
  note: optionalText(300),
});

/** Anonymise and delete need the candidate code typed back, so a slip of the finger cannot do either. */
export const destructiveSchema = z.object({ id: objectId, confirm: z.string().trim().max(40) });

/* The candidates list (URL) */

export const CANDIDATE_FILTER_KEYS = ["status", "position", "department", "availability", "opening", "view", "consent", "followup", "retention"] as const;
export const CANDIDATE_SORTS = [
  { value: "applied", label: "Recently applied" },
  { value: "updated", label: "Recently updated" },
  { value: "interview", label: "Upcoming interviews" },
] as const;
export type CandidateSort = (typeof CANDIDATE_SORTS)[number]["value"];
export const CANDIDATE_VIEWS = [
  { value: "active", label: "Active" },
  { value: "archived", label: "Archived" },
  { value: "all", label: "All" },
] as const;
