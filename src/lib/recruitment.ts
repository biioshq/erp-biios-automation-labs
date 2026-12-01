/**
 * Recruitment vocabulary: candidate statuses, availability, communication methods, interview modes and
 * the limits the public application form and HR share. Client-safe (models, schemas and the UI use it).
 * Stored values are never renamed; new ones may be added.
 */

const options = <T extends string>(entries: readonly { value: T; label: string }[]) => entries;

/** Where an application is in hiring. Each application has one; a candidate shows their latest application's. */
export const CANDIDATE_STATUSES = options([
  { value: "new", label: "New application" },
  { value: "shortlisted", label: "Shortlisted" },
  { value: "interview_scheduled", label: "Interview scheduled" },
  { value: "selected", label: "Accepted / selected" },
  { value: "offer_accepted", label: "Offer accepted" },
  { value: "joined", label: "Joined" },
  { value: "rejected", label: "Rejected" },
  { value: "on_hold", label: "On hold" },
] as const);
export type CandidateStatus = (typeof CANDIDATE_STATUSES)[number]["value"];

/** Statuses that end a hiring process: a new application from the same person for the same opening starts afresh. */
export const CLOSED_STATUSES: readonly CandidateStatus[] = ["joined", "rejected"];

/** Badge tone per status (StatusBadge tones). */
export const STATUS_TONES: Record<CandidateStatus, "neutral" | "success" | "warning" | "danger" | "info" | "brand" | "violet"> = {
  new: "info",
  shortlisted: "brand",
  interview_scheduled: "violet",
  selected: "success",
  offer_accepted: "success",
  joined: "success",
  rejected: "danger",
  on_hold: "warning",
};

export const AVAILABILITY = options([
  { value: "immediately", label: "Immediately" },
  { value: "within_15_days", label: "Within 15 days" },
  { value: "within_30_days", label: "Within 30 days" },
  { value: "within_60_days", label: "Within 60 days" },
  { value: "more_than_60_days", label: "More than 60 days" },
  { value: "not_looking", label: "Not available now" },
] as const);
export type Availability = (typeof AVAILABILITY)[number]["value"];

export const COMMUNICATION_METHODS = options([
  { value: "email", label: "Email" },
  { value: "phone", label: "Phone" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "in_person", label: "In person" },
  { value: "other", label: "Other" },
] as const);
export type CommunicationMethod = (typeof COMMUNICATION_METHODS)[number]["value"];

export const INTERVIEW_MODES = options([
  { value: "in_person", label: "In person" },
  { value: "video", label: "Video call" },
  { value: "phone", label: "Phone" },
] as const);
export type InterviewMode = (typeof INTERVIEW_MODES)[number]["value"];

export const INTERVIEW_OUTCOMES = options([
  { value: "pending", label: "Awaiting feedback" },
  { value: "passed", label: "Passed" },
  { value: "failed", label: "Not passed" },
  { value: "no_show", label: "Did not attend" },
  { value: "cancelled", label: "Cancelled" },
] as const);
export type InterviewOutcome = (typeof INTERVIEW_OUTCOMES)[number]["value"];

export const OPENING_STATUSES = options([
  { value: "open", label: "Open" },
  { value: "closed", label: "Closed" },
] as const);
export type OpeningStatus = (typeof OPENING_STATUSES)[number]["value"];

/** How a candidate profile was started. */
export const CANDIDATE_SOURCES = options([
  { value: "careers_form", label: "Application form" },
  { value: "hr", label: "Added by HR" },
] as const);
export type CandidateSource = (typeof CANDIDATE_SOURCES)[number]["value"];

/** How one application came in: the public form, HR by hand, or HR putting a past candidate forward again. */
export const APPLICATION_SOURCES = options([
  { value: "careers_form", label: "Application form" },
  { value: "hr", label: "Added by HR" },
  { value: "re_engaged", label: "Considered again by HR" },
] as const);
export type ApplicationSource = (typeof APPLICATION_SOURCES)[number]["value"];

/** Departments offered for openings and HR-added applications. Free text is allowed too; these are suggestions. */
export const RECRUITMENT_DEPARTMENTS = [
  "Engineering",
  "Field installation",
  "Design",
  "Sales",
  "Business development",
  "Marketing",
  "Operations",
  "Human resources",
  "Finance & admin",
  "Management",
] as const;

/**
 * Data retention. Profiles are never removed automatically: past these periods a candidate shows under
 * "Due for review" so HR can archive, anonymise or delete it, or record fresh consent.
 * - With consent for future openings: RETENTION_MONTHS after the last activity.
 * - Without it: CLOSED_RETENTION_MONTHS after the last activity, once every application is closed.
 */
export const RETENTION_MONTHS = 24;
export const CLOSED_RETENTION_MONTHS = 6;

/**
 * The moment `months` months before `now`: a profile whose last activity is earlier is past that
 * retention period. The list's filter and the profile's banner both use this, so they always agree.
 */
export function retentionCutoff(now: Date, months: number): Date {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
}

/** Field limits shared by the public form, HR forms and the models. */
export const RECRUITMENT_LIMITS = {
  name: 120,
  email: 200,
  phone: 30,
  location: 120,
  position: 120,
  department: 80,
  links: 300,
  noticePeriod: 80,
  coverNote: 3000,
  remarks: 1000,
  hrRemarks: 4000,
  notes: 4000,
  feedback: 3000,
  interviewers: 300,
  place: 300,
  summary: 2000,
  followUpRemarks: 1000,
  openingTitle: 120,
  openingLocation: 120,
  openingDescription: 4000,
  /** Supporting documents an applicant may add next to the CV. */
  maxDocuments: 2,
} as const;

/** Files the public form takes. The type is worked out from the bytes on the server, not from the browser. */
export const CV_ACCEPT = ".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const DOCUMENT_ACCEPT = `${CV_ACCEPT},.jpg,.jpeg,.png,image/jpeg,image/png`;

/** Lowercased, trimmed email used to find the same person again. */
export function emailKeyOf(email: string | null | undefined): string | null {
  const key = (email ?? "").trim().toLowerCase();
  return key.includes("@") ? key : null;
}

/**
 * Phone number used to find the same person again: its digits, the last 10 when there are more
 * (so +91 98765 43210, 098765 43210 and 9876543210 match). Fewer than 7 digits is not a usable number.
 */
export function phoneKeyOf(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length < 7) return null;
  return digits.length > 10 ? digits.slice(-10) : digits;
}
