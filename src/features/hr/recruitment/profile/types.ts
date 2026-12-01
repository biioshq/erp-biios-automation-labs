import type { AuditChangeView } from "@/lib/audit";
import type {
  ApplicationSource,
  Availability,
  CandidateSource,
  CandidateStatus,
  CommunicationMethod,
  InterviewMode,
  InterviewOutcome,
} from "@/lib/recruitment";
import type { FileDTO } from "@/features/files/types";

/** The candidate profile page's data. Client-safe: ids are strings and dates ISO strings. */

export type StatusChangeView = {
  from: CandidateStatus | null;
  to: CandidateStatus;
  at: string;
  byName: string | null;
  remarks: string | null;
};

export type InterviewView = {
  id: string;
  scheduledAt: string;
  mode: InterviewMode;
  interviewers: string | null;
  place: string | null;
  feedback: string | null;
  rating: number | null;
  outcome: InterviewOutcome;
  byName: string | null;
  createdAt: string | null;
};

export type SubmittedView = { name: string | null; email: string | null; phone: string | null; location: string | null; futureConsent: boolean | null };

export type ResubmissionView = {
  at: string;
  note: string | null;
  files: FileDTO[];
  submitted: SubmittedView | null;
  matchedBy: "email" | "phone" | null;
  differences: SubmittedDifference[];
};

/** A difference between what was typed on the form and the profile (name, email or phone). */
export type SubmittedDifference = { field: "name" | "email" | "phone"; label: string; submitted: string; profile: string | null };

export type ApplicationView = {
  id: string;
  position: string;
  department: string | null;
  opening: { id: string; code: string | null; title: string | null; status: string | null } | null;
  appliedAt: string;
  source: ApplicationSource;
  status: CandidateStatus;
  statusChangedAt: string | null;
  matchedBy: "email" | "phone" | null;
  submitted: SubmittedView | null;
  differences: SubmittedDifference[];
  availability: Availability | null;
  noticePeriod: string | null;
  expectedJoiningDate: string | null;
  coverNote: string | null;
  links: string | null;
  cv: FileDTO | null;
  documents: FileDTO[];
  resubmissions: ResubmissionView[];
  interviews: InterviewView[];
  hrRemarks: string | null;
  statusHistory: StatusChangeView[];
};

export type CommunicationView = {
  id: string;
  at: string;
  method: CommunicationMethod;
  summary: string | null;
  nextFollowUpAt: string | null;
  followUpRemarks: string | null;
  byName: string | null;
};

export type ActivityKind = "received" | "status" | "interview" | "communication" | "audit";

export type ActivityItem = {
  id: string;
  kind: ActivityKind;
  at: string;
  title: string;
  detail: string | null;
  byName: string | null;
  /** Changed fields of an audit entry. */
  changes: AuditChangeView[];
};

export type OpeningOption = { id: string; code: string; title: string; department: string | null; status: "open" | "closed" };

export type CandidateProfile = {
  id: string;
  code: string;
  name: string;
  email: string | null;
  phone: string | null;
  location: string | null;
  links: string | null;
  availability: Availability | null;
  noticePeriod: string | null;
  expectedJoiningDate: string | null;
  notes: string | null;
  source: CandidateSource;
  createdAt: string | null;
  consent: {
    applicationAt: string | null;
    futureConsideration: boolean;
    futureAt: string | null;
    source: "form" | "hr" | null;
    note: string | null;
  };
  currentStatus: CandidateStatus;
  lastAppliedAt: string | null;
  lastActivityAt: string | null;
  lastContactedAt: string | null;
  nextFollowUpAt: string | null;
  archivedAt: string | null;
  archivedByName: string | null;
  anonymisedAt: string | null;
  anonymisedByName: string | null;
  /** Worked out on the server against today in India. */
  followUpDue: boolean;
  retentionDue: boolean;
  /** The date the retention period ran out, when it did. */
  retentionSince: string | null;
  /** Newest first. */
  applications: ApplicationView[];
  /** Newest first. */
  communications: CommunicationView[];
  /** Whether an earlier application has a CV a new application can reuse. */
  hasCv: boolean;
};

/** The start of the audit note written when a communication is logged; the activity feed shows the entry itself instead. */
export const COMMUNICATION_LOGGED = "Communication logged";

/** The start of the audit note written when an interview is booked from the profile; the feed shows the interview itself. */
export const INTERVIEW_BOOKED = "Interview booked";

/** What the first status entry of an application says, by how it came in. */
export function receivedLabel(source: ApplicationSource | string): string {
  if (source === "careers_form") return "Application received";
  if (source === "re_engaged") return "Considered again by HR";
  return "Added by HR";
}
