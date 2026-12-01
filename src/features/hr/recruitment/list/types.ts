import type { Availability, CandidateStatus } from "@/lib/recruitment";
import type { ListParams } from "@/lib/list-params";
import type { CandidateSort } from "../schemas";

/**
 * Shapes the candidates list, its cards and its export share. Client-safe: ids are strings and dates
 * ISO strings. Anonymised candidates carry no personal data (name, email and phone are null).
 */

/** The list's URL state: the usual list params plus the interview date range, the view and the sort. */
export type CandidateListParams = ListParams & {
  /** Interview date range, "yyyy-mm-dd" (IST days). */
  ifrom: string | null;
  ito: string | null;
  view: CandidateView;
  sortBy: CandidateSort;
};

export type CandidateView = "active" | "archived" | "all";

/** One row of the list (and a card on phones). */
export type CandidateRow = {
  id: string;
  code: string;
  /** null when the profile was anonymised. */
  name: string | null;
  email: string | null;
  phone: string | null;
  /** The latest application: its id, position and department, and its status (the candidate's status). */
  latest: { id: string; position: string; department: string | null; status: CandidateStatus } | null;
  currentStatus: CandidateStatus;
  /** How many different positions they applied for. */
  positionsCount: number;
  applicationsCount: number;
  lastAppliedAt: string | null;
  /** Only when still ahead. */
  nextInterviewAt: string | null;
  availability: Availability | null;
  lastActivityAt: string | null;
  nextFollowUpAt: string | null;
  followUpDue: boolean;
  futureConsent: boolean;
  archived: boolean;
  anonymised: boolean;
};

/** The dashboard cards: candidates neither archived nor anonymised, by their latest application's status. */
export type CandidateCounts = {
  total: number;
  archived: number;
  byStatus: Record<CandidateStatus, number>;
};

/** The short notice under the cards. */
export type CandidateNotices = {
  /** Every profile, archived ones too, past the retention period. */
  retentionDue: number;
  /** Active profiles whose planned follow-up is today or earlier. */
  followUpsDue: number;
};

/** A job opening in the filter and the Add candidate form. */
export type OpeningOption = {
  id: string;
  code: string;
  title: string;
  department: string | null;
  status: "open" | "closed";
};

/** Values for the filters and the form's suggestions. */
export type CandidateFilterOptions = {
  positions: string[];
  departments: string[];
  openings: OpeningOption[];
};

/** What addCandidate answers. A duplicate is not created: the sheet links to the existing profile. */
export type AddCandidateResult =
  | { created: true; id: string; applicationId: string; code: string }
  | { created: false; duplicate: { id: string; code: string; name: string; matchedBy: "email" | "phone" } };
