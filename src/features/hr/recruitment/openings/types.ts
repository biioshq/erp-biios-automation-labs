import type { EmploymentType } from "@/lib/constants";
import type { OpeningStatus } from "@/lib/recruitment";

/** Which openings the list shows (URL ?status=): open ones unless asked otherwise. */
export const OPENING_VIEWS = ["open", "closed", "all"] as const;
export type OpeningView = (typeof OPENING_VIEWS)[number];

/** Columns the list can sort by (URL ?sort=). */
export const OPENING_SORT_KEYS = ["title", "openedAt", "closedAt"] as const;

/** One opening in the list. Dates are ISO strings. */
export type OpeningRow = {
  id: string;
  code: string;
  title: string;
  department: string | null;
  location: string | null;
  employmentType: EmploymentType;
  status: OpeningStatus;
  /** The public link is /careers/<slug>. */
  slug: string;
  openedAt: string | null;
  closedAt: string | null;
  /** Every application made for this opening, and how many of them are still "New application". */
  applications: number;
  newApplications: number;
};

/** An opening as the edit sheet needs it. */
export type OpeningDetail = {
  id: string;
  code: string;
  title: string;
  department: string | null;
  location: string | null;
  employmentType: EmploymentType;
  description: string | null;
  status: OpeningStatus;
  slug: string;
};

/** Figures for the cards above the list. They ignore the list's filters. */
export type OpeningSummary = {
  open: number;
  closed: number;
  /** Applications (to any opening, or general) made this calendar month in India. */
  applicationsThisMonth: number;
  /** Applications to open openings still in "New application". */
  newWaiting: number;
};
