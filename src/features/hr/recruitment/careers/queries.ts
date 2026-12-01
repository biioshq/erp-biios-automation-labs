import "server-only";

import { cache } from "react";
import { connectDB } from "@/server/db";
import { CompanyProfile, JobOpening } from "@/server/models";
import { EMPLOYMENT_TYPES, labelOf, type EmploymentType } from "@/lib/constants";
import type { PublicOpening, PublicOpeningSummary } from "./types";

/**
 * Reads for the public careers pages (no session). Only public fields leave this file: title,
 * department, location, employment type, description and the slug.
 */

const PUBLIC_FIELDS = { _id: 0, slug: 1, title: 1, department: 1, location: 1, employmentType: 1, description: 1, status: 1 } as const;

/** Slugs are lowercase letters, digits and dashes (openingSlug); anything else cannot be one. */
const SLUG = /^[a-z0-9][a-z0-9-]{0,139}$/;

type OpeningRow = {
  slug: string;
  title: string;
  department?: string | null;
  location?: string | null;
  employmentType?: string | null;
  description?: string | null;
  status?: string | null;
};

function toPublic(doc: OpeningRow): PublicOpening {
  const employmentType = doc.employmentType ?? "full_time";
  return {
    slug: doc.slug,
    title: doc.title,
    department: doc.department || null,
    location: doc.location || null,
    employmentType,
    employmentTypeLabel: labelOf(EMPLOYMENT_TYPES, employmentType as EmploymentType) || employmentType,
    description: doc.description || null,
    open: doc.status === "open",
  };
}

/** The first lines of a description, cut at a word near `max` characters. */
function summaryOf(text: string | null, max = 220): string | null {
  if (!text) return null;
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, "")}…`;
}

/** Open openings, newest first. */
export async function listOpenOpenings(): Promise<PublicOpeningSummary[]> {
  await connectDB();
  const docs = await JobOpening.find({ status: "open" }, PUBLIC_FIELDS).sort({ openedAt: -1, createdAt: -1 }).limit(200).lean<OpeningRow[]>();
  return docs.map((doc) => {
    const o = toPublic(doc);
    return {
      slug: o.slug,
      title: o.title,
      department: o.department,
      location: o.location,
      employmentType: o.employmentType,
      employmentTypeLabel: o.employmentTypeLabel,
      summary: summaryOf(o.description),
    };
  });
}

/** One opening by its public slug, open or closed; null when there is none. Shared by the page and its metadata. */
export const getPublicOpening = cache(async (slug: string): Promise<PublicOpening | null> => {
  const key = slug.trim().toLowerCase();
  if (!SLUG.test(key) || key === "apply") return null;
  await connectDB();
  const doc = await JobOpening.findOne({ slug: key }, PUBLIC_FIELDS).lean<OpeningRow | null>();
  return doc ? toPublic(doc) : null;
});

/** The company email saved in Settings > Company, for removal requests; null when none is saved. */
export const getCareersContactEmail = cache(async (): Promise<string | null> => {
  await connectDB();
  const doc = await CompanyProfile.findOne({ key: "company" }, { email: 1 }).lean<{ email?: string | null } | null>();
  const email = doc?.email?.trim();
  return email && email.includes("@") ? email : null;
});
