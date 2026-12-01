import "server-only";

import { Types, type PipelineStage, type QueryFilter } from "mongoose";
import { connectDB } from "@/server/db";
import { Candidate, CandidateApplication, JobOpening, type CandidateDoc } from "@/server/models";
import { idOf, iso } from "@/server/serialize";
import { dateRangeFilter, endOfDayIST } from "@/lib/dates";
import { parseListParams, searchRegex, type Paginated, type SearchParams } from "@/lib/list-params";
import {
  AVAILABILITY,
  CANDIDATE_STATUSES,
  CLOSED_RETENTION_MONTHS,
  RECRUITMENT_LIMITS,
  RETENTION_MONTHS,
  retentionCutoff,
  type Availability,
  type CandidateStatus,
} from "@/lib/recruitment";
import { nextInterviewOf } from "../server";
import { CANDIDATE_FILTER_KEYS, CANDIDATE_SORTS, CANDIDATE_VIEWS, type CandidateSort } from "../schemas";
import type {
  CandidateCounts,
  CandidateFilterOptions,
  CandidateListParams,
  CandidateNotices,
  CandidateRow,
  CandidateView,
  OpeningOption,
} from "./types";

/**
 * The candidates list: its URL, its filter (one builder for the list, the notices and the export, so
 * they always agree), the dashboard counts and the filter options. Everything reads the database live.
 */

const STATUS_VALUES = new Set<string>(CANDIDATE_STATUSES.map((s) => s.value));
const AVAILABILITY_VALUES = new Set<string>(AVAILABILITY.map((a) => a.value));
const SORT_VALUES = CANDIDATE_SORTS.map((s) => s.value);
const VIEW_VALUES = CANDIDATE_VIEWS.map((v) => v.value);
const OBJECT_ID = /^[a-f\d]{24}$/i;
/** At most this many values per filter key: a URL cannot ask for an unbounded $in. */
const MAX_FILTER_VALUES = 50;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/** Position and department filter values are URI-encoded by the list (typed text may hold commas). */
function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** "yyyy-mm-dd" that is a real calendar day, else null. */
function dayParam(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? value : null;
}

/** The list's URL as the page and the export read it (the export ignores the paging). */
export function parseCandidateParams(sp: SearchParams): CandidateListParams {
  const params = parseListParams(sp, {
    filterKeys: CANDIDATE_FILTER_KEYS,
    sortable: SORT_VALUES,
    defaultSort: { id: "applied", desc: true },
  });
  const view = first(sp.view);
  const sortBy = (SORT_VALUES as readonly string[]).includes(params.sort?.id ?? "") ? (params.sort!.id as CandidateSort) : "applied";
  return {
    ...params,
    from: params.from ? dayParam(params.from) : null,
    to: params.to ? dayParam(params.to) : null,
    ifrom: dayParam(first(sp.ifrom)),
    ito: dayParam(first(sp.ito)),
    view: (VIEW_VALUES as readonly string[]).includes(view) ? (view as CandidateView) : "active",
    sortBy,
  };
}

const monthsBefore = retentionCutoff;

/** Last activity before `cutoff` (profiles from before lastActivityAt existed fall back to when they were added). */
const inactiveSince = (cutoff: Date) => ({
  $or: [{ lastActivityAt: { $lt: cutoff } }, { lastActivityAt: null, createdAt: { $lt: cutoff } }],
});

/**
 * Due for a retention review: not anonymised, and either kept with consent for future openings and
 * quiet for RETENTION_MONTHS, or kept without that consent with every application closed and quiet
 * for CLOSED_RETENTION_MONTHS. Nothing is removed automatically; HR decides.
 */
export function retentionDueFilter(now: Date): QueryFilter<CandidateDoc> {
  return {
    anonymisedAt: null,
    $or: [
      { $and: [{ "consent.futureConsideration": true }, inactiveSince(monthsBefore(now, RETENTION_MONTHS))] },
      { $and: [{ "consent.futureConsideration": { $ne: true } }, { allClosed: true }, inactiveSince(monthsBefore(now, CLOSED_RETENTION_MONTHS))] },
    ],
  } as QueryFilter<CandidateDoc>;
}

/**
 * The one filter for the candidates list, its notices and its export. Values are cast here (ObjectId,
 * Date) because aggregation pipelines do not cast.
 *
 * - q: name, email, code, phone (by its digits when the search has 4 or more).
 * - status: any of the candidate's applications is in one of the statuses, so "On hold" stays
 *   findable after a newer application.
 * - position, department, opening: any application. availability: the profile's.
 * - from/to: any application date in the range. ifrom/ito: any interview in the range.
 * - view: active (default), archived (archived or anonymised) or all.
 * - consent=future, followup=due (planned follow-up today or earlier), retention=due.
 */
export function candidateQuery(params: CandidateListParams, now: Date = new Date()): QueryFilter<CandidateDoc> {
  const and: Record<string, unknown>[] = [];
  const values = (key: string) => (params.filters[key] ?? []).slice(0, MAX_FILTER_VALUES);

  if (params.view === "active") and.push({ archivedAt: null, anonymisedAt: null });
  else if (params.view === "archived") and.push({ $or: [{ archivedAt: { $ne: null } }, { anonymisedAt: { $ne: null } }] });

  const q = params.q.trim();
  if (q) {
    const rx = searchRegex(q);
    const or: Record<string, unknown>[] = [{ name: rx }, { email: rx }, { code: rx }, { phone: rx }];
    const digits = q.replace(/\D/g, "");
    // The stored key keeps the last 10 digits, so "+91 98765 43210" is searched as 9876543210.
    if (digits.length >= 4) or.push({ phoneKey: { $regex: digits.length > 10 ? digits.slice(-10) : digits } });
    and.push({ $or: or });
  }

  const statuses = values("status").filter((s) => STATUS_VALUES.has(s));
  if (statuses.length) and.push({ statuses: { $in: statuses } });
  const positions = values("position").map((p) => decoded(p).slice(0, RECRUITMENT_LIMITS.position));
  if (positions.length) and.push({ positions: { $in: positions } });
  const departments = values("department").map((d) => decoded(d).slice(0, RECRUITMENT_LIMITS.department));
  if (departments.length) and.push({ departments: { $in: departments } });
  const availability = values("availability").filter((a) => AVAILABILITY_VALUES.has(a));
  if (availability.length) and.push({ availability: { $in: availability } });
  const openings = values("opening").filter((o) => OBJECT_ID.test(o));
  if (openings.length) and.push({ openings: { $in: openings.map((o) => new Types.ObjectId(o)) } });

  // Any application in the range (appliedDates), so a person who applied again later is still found.
  const applied = dateRangeFilter(params.from, params.to);
  if (applied) and.push({ $or: [{ appliedDates: { $elemMatch: applied } }, { appliedDates: { $exists: false }, lastAppliedAt: applied }] });
  const interview = dateRangeFilter(params.ifrom, params.ito);
  if (interview) and.push({ interviewDates: { $elemMatch: interview } });

  if (values("consent").includes("future")) and.push({ "consent.futureConsideration": true });
  if (values("followup").includes("due")) and.push({ nextFollowUpAt: { $lte: endOfDayIST(now) } });
  if (values("retention").includes("due")) and.push(retentionDueFilter(now) as Record<string, unknown>);

  return (and.length ? { $and: and } : {}) as QueryFilter<CandidateDoc>;
}

/**
 * Sort stages for the list and the export: recently applied (default), recently updated, or upcoming
 * interviews first (soonest first, then everyone without an interview ahead).
 */
export function candidateSortStages(sortBy: CandidateSort, now: Date = new Date()): PipelineStage[] {
  if (sortBy === "updated") return [{ $sort: { lastActivityAt: -1, _id: -1 } }];
  if (sortBy === "interview") {
    return [
      // The next interview is worked out now from the pending ones, so it never goes stale.
      {
        $addFields: {
          _next: {
            $min: {
              $filter: { input: { $ifNull: ["$pendingInterviewDates", []] }, as: "d", cond: { $gte: ["$$d", now] } },
            },
          },
        },
      },
      { $addFields: { _noUpcoming: { $cond: [{ $eq: [{ $type: "$_next" }, "date"] }, 0, 1] } } },
      { $sort: { _noUpcoming: 1, _next: 1, lastAppliedAt: -1, _id: -1 } },
    ];
  }
  return [{ $sort: { lastAppliedAt: -1, _id: -1 } }];
}

/** A plain, emptied filter set: what the notices count over. */
export function emptyCandidateParams(overrides: Partial<CandidateListParams> = {}): CandidateListParams {
  return { q: "", page: 1, pageSize: 20, sort: null, filters: {}, from: null, to: null, ifrom: null, ito: null, view: "active", sortBy: "applied", ...overrides };
}

const LIST_PROJECTION = {
  code: 1,
  name: 1,
  email: 1,
  phone: 1,
  latestApplication: 1,
  currentStatus: 1,
  positions: 1,
  applicationsCount: 1,
  lastAppliedAt: 1,
  pendingInterviewDates: 1,
  availability: 1,
  lastActivityAt: 1,
  nextFollowUpAt: 1,
  "consent.futureConsideration": 1,
  archivedAt: 1,
  anonymisedAt: 1,
} as const;

type ListDoc = Pick<
  CandidateDoc,
  | "_id"
  | "code"
  | "name"
  | "email"
  | "phone"
  | "latestApplication"
  | "currentStatus"
  | "positions"
  | "applicationsCount"
  | "lastAppliedAt"
  | "pendingInterviewDates"
  | "availability"
  | "lastActivityAt"
  | "nextFollowUpAt"
  | "archivedAt"
  | "anonymisedAt"
> & { consent?: { futureConsideration?: boolean | null } | null };

export type LatestApplication = { _id: Types.ObjectId; position: string; department?: string | null; status: CandidateStatus };

/** The latest application of each candidate, by id. */
export async function latestApplicationsOf(ids: (Types.ObjectId | null | undefined)[]): Promise<Map<string, LatestApplication>> {
  const wanted = ids.filter((id): id is Types.ObjectId => Boolean(id));
  if (!wanted.length) return new Map();
  const apps = await CandidateApplication.find({ _id: { $in: wanted } }, { position: 1, department: 1, status: 1 }).lean();
  return new Map(apps.map((a) => [String(a._id), { _id: a._id, position: a.position, department: a.department ?? null, status: a.status as CandidateStatus }]));
}

function toRow(doc: ListDoc, latest: LatestApplication | undefined, now: Date): CandidateRow {
  const anonymised = Boolean(doc.anonymisedAt);
  const next = nextInterviewOf(doc.pendingInterviewDates as Date[] | undefined, now);
  const followUp = doc.nextFollowUpAt ? new Date(doc.nextFollowUpAt) : null;
  return {
    id: String(doc._id),
    code: doc.code,
    // An anonymised profile shows no personal data at all, not even what is left in the document.
    name: anonymised ? null : doc.name,
    email: anonymised ? null : (doc.email ?? null),
    phone: anonymised ? null : (doc.phone ?? null),
    latest: latest
      ? { id: String(latest._id), position: latest.position, department: latest.department ?? null, status: latest.status }
      : null,
    currentStatus: (doc.currentStatus as CandidateStatus | undefined) ?? "new",
    positionsCount: doc.positions?.length ?? 0,
    applicationsCount: doc.applicationsCount ?? 0,
    lastAppliedAt: iso(doc.lastAppliedAt),
    nextInterviewAt: next ? next.toISOString() : null,
    availability: (doc.availability as Availability | undefined) ?? null,
    lastActivityAt: iso(doc.lastActivityAt),
    nextFollowUpAt: iso(followUp),
    followUpDue: Boolean(followUp && !anonymised && !doc.archivedAt && followUp <= endOfDayIST(now)),
    futureConsent: Boolean(doc.consent?.futureConsideration),
    archived: Boolean(doc.archivedAt),
    anonymised,
  };
}

/** One page of candidates for the list. */
export async function listCandidates(params: CandidateListParams, now: Date = new Date()): Promise<Paginated<CandidateRow>> {
  await connectDB();
  const filter = candidateQuery(params, now);
  const [docs, total] = await Promise.all([
    Candidate.aggregate<ListDoc>([
      { $match: filter },
      ...candidateSortStages(params.sortBy, now),
      { $skip: (params.page - 1) * params.pageSize },
      { $limit: params.pageSize },
      { $project: LIST_PROJECTION },
    ]),
    Candidate.countDocuments(filter),
  ]);
  const latest = await latestApplicationsOf(docs.map((d) => d.latestApplication as Types.ObjectId | undefined));
  return {
    rows: docs.map((d) => toRow(d, latest.get(idOf(d.latestApplication as Types.ObjectId | undefined) ?? ""), now)),
    total,
    page: params.page,
    pageSize: params.pageSize,
  };
}

/**
 * The dashboard cards, in one aggregate over the active candidates (not archived, not anonymised):
 * the total, how many are archived, and per status the candidates with any application in that status.
 * That is exactly what each card's link (?status=X) lists, so a card and its list always agree; someone
 * with an older application on hold and a newer one shortlisted counts under both.
 */
export async function candidateCounts(): Promise<CandidateCounts> {
  await connectDB();
  const [result] = await Candidate.aggregate<{
    totals: { _id: boolean; n: number }[];
    statuses: { _id: string | null; n: number }[];
  }>([
    { $match: { anonymisedAt: null } },
    {
      $facet: {
        totals: [{ $group: { _id: { $eq: [{ $type: "$archivedAt" }, "date"] }, n: { $sum: 1 } } }],
        statuses: [
          { $match: { archivedAt: null } },
          { $unwind: "$statuses" },
          { $group: { _id: "$statuses", n: { $sum: 1 } } },
        ],
      },
    },
  ]);
  const byStatus = Object.fromEntries(CANDIDATE_STATUSES.map((s) => [s.value, 0])) as Record<CandidateStatus, number>;
  let total = 0;
  let archived = 0;
  for (const t of result?.totals ?? []) {
    if (t._id) archived += t.n;
    else total += t.n;
  }
  for (const g of result?.statuses ?? []) {
    const status = g._id as CandidateStatus;
    if (status in byStatus) byStatus[status] += g.n;
  }
  return { total, archived, byStatus };
}

/** How many profiles need a retention review (archived ones too) and how many follow-ups are due. */
export async function candidateNotices(now: Date = new Date()): Promise<CandidateNotices> {
  await connectDB();
  const [retentionDue, followUpsDue] = await Promise.all([
    Candidate.countDocuments(candidateQuery(emptyCandidateParams({ view: "all", filters: { retention: ["due"] } }), now)),
    Candidate.countDocuments(candidateQuery(emptyCandidateParams({ filters: { followup: ["due"] } }), now)),
  ]);
  return { retentionDue, followUpsDue };
}

/** Every job opening, open ones first, for the filter and the Add candidate form. */
export async function openingOptions(): Promise<OpeningOption[]> {
  await connectDB();
  const docs = await JobOpening.find({}, { code: 1, title: 1, department: 1, status: 1 }).sort({ title: 1, _id: 1 }).lean();
  const options = docs.map((d) => ({
    id: String(d._id),
    code: d.code,
    title: d.title,
    department: d.department || null,
    status: (d.status === "closed" ? "closed" : "open") as OpeningOption["status"],
  }));
  return [...options.filter((o) => o.status === "open"), ...options.filter((o) => o.status === "closed")];
}

const byText = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });
const MAX_OPTIONS = 300;

/** Positions and departments people applied for, and every opening: the filters' choices. */
export async function candidateFilterOptions(): Promise<CandidateFilterOptions> {
  await connectDB();
  const [positions, departments, openingDepartments, openings] = await Promise.all([
    Candidate.distinct("positions"),
    Candidate.distinct("departments"),
    JobOpening.distinct("department"),
    openingOptions(),
  ]);
  const clean = (list: unknown[]) =>
    [...new Set(list.filter((v): v is string => typeof v === "string" && v.trim().length > 0))].sort(byText).slice(0, MAX_OPTIONS);
  return {
    positions: clean(positions),
    departments: clean([...departments, ...openingDepartments]),
    openings,
  };
}
