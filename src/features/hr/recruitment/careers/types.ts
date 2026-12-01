/** What the public careers pages show of an opening: public fields only, never ids, creators or counts. */
export type PublicOpening = {
  slug: string;
  title: string;
  department: string | null;
  location: string | null;
  employmentType: string;
  /** The employment type's label ("Full time"). */
  employmentTypeLabel: string;
  description: string | null;
  open: boolean;
};

/** One opening in the list on /careers: the description cut to a short summary. */
export type PublicOpeningSummary = Omit<PublicOpening, "description" | "open"> & { summary: string | null };

/** What POST /api/careers/apply answers. Success is the same for new, matched and repeated applications. */
export type ApplyResponse = { ok: true } | { ok?: false; error: string; fieldErrors?: Record<string, string[]> };
