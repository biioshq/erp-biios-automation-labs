import "server-only";

import { Types, type QueryFilter } from "mongoose";
import { connectDB } from "@/server/db";
import { CandidateApplication, JobOpening, type JobOpeningDoc } from "@/server/models";
import { idOf, iso } from "@/server/serialize";
import { startOfMonthIST } from "@/lib/dates";
import { mongoSort, searchRegex, type ListParams, type Paginated } from "@/lib/list-params";
import type { EmploymentType } from "@/lib/constants";
import { RECRUITMENT_DEPARTMENTS, type OpeningStatus } from "@/lib/recruitment";
import { OPENING_VIEWS, type OpeningDetail, type OpeningRow, type OpeningSummary, type OpeningView } from "./types";

/** The list's status choice from the URL: open unless "closed" or "all" is asked for. */
export function openingViewOf(params: ListParams): OpeningView {
  const value = params.filters.status?.[0];
  return (OPENING_VIEWS as readonly string[]).includes(value ?? "") ? (value as OpeningView) : "open";
}

function listFilter(params: ListParams): QueryFilter<JobOpeningDoc> {
  const filter: QueryFilter<JobOpeningDoc> = {};
  const view = openingViewOf(params);
  if (view !== "all") filter.status = view;
  if (params.q) {
    const rx = searchRegex(params.q);
    filter.$or = [{ title: rx }, { department: rx }, { code: rx }];
  }
  return filter;
}

/** Applications per opening, and how many of them still wait as "New application". */
async function applicationCounts(openingIds: Types.ObjectId[]): Promise<Map<string, { total: number; fresh: number }>> {
  if (!openingIds.length) return new Map();
  const groups = await CandidateApplication.aggregate<{ _id: Types.ObjectId; total: number; fresh: number }>([
    { $match: { opening: { $in: openingIds } } },
    { $group: { _id: "$opening", total: { $sum: 1 }, fresh: { $sum: { $cond: [{ $eq: ["$status", "new"] }, 1, 0] } } } },
  ]);
  return new Map(groups.map((g) => [String(g._id), { total: g.total, fresh: g.fresh }]));
}

async function openingSummary(now: Date): Promise<OpeningSummary> {
  const [open, closed, applicationsThisMonth, openIds] = await Promise.all([
    JobOpening.countDocuments({ status: "open" }),
    JobOpening.countDocuments({ status: "closed" }),
    CandidateApplication.countDocuments({ appliedAt: { $gte: startOfMonthIST(now), $lt: startOfMonthIST(now, 1) } }),
    JobOpening.distinct("_id", { status: "open" }),
  ]);
  const newWaiting = openIds.length ? await CandidateApplication.countDocuments({ opening: { $in: openIds }, status: "new" }) : 0;
  return { open, closed, applicationsThisMonth, newWaiting };
}

/** The openings list (one page, with application counts) and the figures for the cards. */
export async function listOpenings(params: ListParams): Promise<Paginated<OpeningRow> & { summary: OpeningSummary; view: OpeningView }> {
  await connectDB();
  const filter = listFilter(params);
  const [docs, total, summary] = await Promise.all([
    JobOpening.find(filter, { description: 0 })
      .sort(mongoSort(params.sort ?? { id: "openedAt", desc: true }))
      .skip((params.page - 1) * params.pageSize)
      .limit(params.pageSize)
      .lean(),
    JobOpening.countDocuments(filter),
    openingSummary(new Date()),
  ]);
  const counts = await applicationCounts(docs.map((d) => d._id));
  const rows: OpeningRow[] = docs.map((d) => {
    const id = idOf(d._id)!;
    const count = counts.get(id);
    return {
      id,
      code: d.code,
      title: d.title,
      department: d.department ?? null,
      location: d.location ?? null,
      employmentType: (d.employmentType ?? "full_time") as EmploymentType,
      status: (d.status ?? "open") as OpeningStatus,
      slug: d.slug,
      openedAt: iso(d.openedAt ?? d.createdAt),
      closedAt: d.status === "closed" ? iso(d.closedAt) : null,
      applications: count?.total ?? 0,
      newApplications: count?.fresh ?? 0,
    };
  });
  return { rows, total, page: params.page, pageSize: params.pageSize, summary, view: openingViewOf(params) };
}

/** One opening for the edit sheet; null when the id is not an opening. */
export async function getOpening(id: string): Promise<OpeningDetail | null> {
  if (!Types.ObjectId.isValid(id)) return null;
  await connectDB();
  const d = await JobOpening.findById(id).lean();
  if (!d) return null;
  return {
    id: idOf(d._id)!,
    code: d.code,
    title: d.title,
    department: d.department ?? null,
    location: d.location ?? null,
    employmentType: (d.employmentType ?? "full_time") as EmploymentType,
    description: d.description ?? null,
    status: (d.status ?? "open") as OpeningStatus,
    slug: d.slug,
  };
}

/** Departments to suggest for an opening: the usual ones, then any other already used on openings. */
export async function getOpeningDepartments(): Promise<string[]> {
  await connectDB();
  const used = (await JobOpening.distinct("department")) as (string | null)[];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of [...RECRUITMENT_DEPARTMENTS, ...used.filter((d): d is string => Boolean(d?.trim())).sort((a, b) => a.localeCompare(b))]) {
    const key = name.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name.trim());
  }
  return out;
}
