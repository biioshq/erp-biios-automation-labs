import "server-only";

import { Types } from "mongoose";
import { connectDB } from "@/server/db";
import { Candidate, CandidateApplication, JobOpening, User } from "@/server/models";
import type { SessionUser } from "@/server/auth/session";
import { iso } from "@/server/serialize";
import { getFiles } from "@/features/files/server";
import { entityHistory } from "@/features/finance/audit/queries";
import { endOfDayIST } from "@/lib/dates";
import { formatDateTime } from "@/lib/format";
import {
  CANDIDATE_STATUSES,
  CLOSED_RETENTION_MONTHS,
  COMMUNICATION_METHODS,
  RETENTION_MONTHS,
  retentionCutoff,
  emailKeyOf,
  phoneKeyOf,
  type ApplicationSource,
  type Availability,
  type CandidateSource,
  type CandidateStatus,
  type CommunicationMethod,
  type InterviewMode,
  type InterviewOutcome,
} from "@/lib/recruitment";
import type { FileDTO } from "@/features/files/types";
import type {
  ActivityItem,
  ApplicationView,
  CandidateProfile,
  CommunicationView,
  OpeningOption,
  SubmittedDifference,
} from "./types";
import { COMMUNICATION_LOGGED, INTERVIEW_BOOKED, receivedLabel } from "./types";

/**
 * Reading one candidate for the profile page: the person, every application (newest first) with its
 * files, interviews and status history, the communication log, and the merged activity feed.
 */

const OBJECT_ID = /^[a-f\d]{24}$/i;

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

const addMonths = (date: Date, months: number) => {
  const d = new Date(date);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d;
};

/**
 * Data retention (src/lib/recruitment.ts): the moment a profile became due for review, or null.
 * With consent for future openings: RETENTION_MONTHS after the last activity. Without it:
 * CLOSED_RETENTION_MONTHS after the last activity, once every application is closed. Anonymised
 * profiles are never due. Nothing is removed automatically; HR decides.
 */
export function retentionDueSince(
  candidate: {
    anonymisedAt?: Date | null;
    allClosed?: boolean | null;
    consent?: { futureConsideration?: boolean | null } | null;
    lastActivityAt?: Date | null;
    createdAt?: Date | null;
  },
  now: Date = new Date(),
): Date | null {
  if (candidate.anonymisedAt) return null;
  // Same rule as the candidates list's "Due for review" filter: last activity, else when the profile was added.
  const last = candidate.lastActivityAt ?? candidate.createdAt;
  if (!last) return null;
  const consented = Boolean(candidate.consent?.futureConsideration);
  if (!consented && !candidate.allClosed) return null;
  const months = consented ? RETENTION_MONTHS : CLOSED_RETENTION_MONTHS;
  if (!(new Date(last) < retentionCutoff(now, months))) return null;
  const due = addMonths(new Date(last), months);
  return due <= now ? due : now;
}

const methodLabel = (m: string) => COMMUNICATION_METHODS.find((x) => x.value === m)?.label ?? m;


type StoredSubmitted = { name?: string | null; email?: string | null; phone?: string | null; location?: string | null; futureConsent?: boolean | null };

/** What was typed on a form, as the profile shows it. */
function submittedView(s: StoredSubmitted | null | undefined) {
  if (!s) return null;
  return {
    name: text(s.name),
    email: text(s.email),
    phone: text(s.phone),
    location: text(s.location),
    futureConsent: typeof s.futureConsent === "boolean" ? s.futureConsent : null,
  };
}

const sameName = (a: string, b: string) => a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();

function differencesOf(
  submitted: { name?: string | null; email?: string | null; phone?: string | null } | null | undefined,
  profile: { name: string; email?: string | null; phone?: string | null },
): SubmittedDifference[] {
  if (!submitted) return [];
  const out: SubmittedDifference[] = [];
  if (submitted.name && !sameName(submitted.name, profile.name)) {
    out.push({ field: "name", label: "Name", submitted: submitted.name, profile: profile.name });
  }
  if (submitted.email && emailKeyOf(submitted.email) !== emailKeyOf(profile.email)) {
    out.push({ field: "email", label: "Email", submitted: submitted.email, profile: text(profile.email) });
  }
  if (submitted.phone && phoneKeyOf(submitted.phone) !== phoneKeyOf(profile.phone)) {
    out.push({ field: "phone", label: "Phone", submitted: submitted.phone, profile: text(profile.phone) });
  }
  return out;
}

/** The whole profile, or null when the id is not a candidate. */
export async function getCandidateProfile(id: string, user: SessionUser): Promise<{ profile: CandidateProfile; activity: ActivityItem[] } | null> {
  if (!OBJECT_ID.test(id)) return null;
  await connectDB();
  const oid = new Types.ObjectId(id);
  const candidate = await Candidate.findById(oid).lean();
  if (!candidate) return null;

  const [apps, people, history] = await Promise.all([
    CandidateApplication.find({ candidate: oid }).sort({ appliedAt: -1, _id: -1 }).lean(),
    User.find({ _id: { $in: [candidate.archivedBy, candidate.anonymisedBy].filter((v): v is Types.ObjectId => Boolean(v)) } }, { name: 1 }).lean(),
    entityHistory("candidate", id, user, 200),
  ]);
  const openingIds = [...new Set(apps.map((a) => (a.opening ? String(a.opening) : null)).filter((o): o is string => Boolean(o)))];
  const fileIds = apps.flatMap((a) => [a.cvFile, ...(a.documents ?? []), ...(a.resubmissions ?? []).flatMap((r) => r.files ?? [])]);
  const [openings, files] = await Promise.all([
    openingIds.length ? JobOpening.find({ _id: { $in: openingIds.map((o) => new Types.ObjectId(o)) } }, { code: 1, title: 1, status: 1 }).lean() : [],
    getFiles(fileIds),
  ]);
  const openingById = new Map(openings.map((o) => [String(o._id), o]));
  const fileById = new Map(files.map((f) => [f.id, f]));
  const fileOf = (fid: unknown): FileDTO | null => (fid ? (fileById.get(String(fid)) ?? null) : null);
  const filesOf = (list: unknown[] | null | undefined) => (list ?? []).map(fileOf).filter((f): f is FileDTO => Boolean(f));
  const nameOf = (uid: unknown) => (uid ? (people.find((p) => String(p._id) === String(uid))?.name ?? null) : null);

  const profileContact = { name: candidate.name, email: candidate.email, phone: candidate.phone };
  const applications: ApplicationView[] = apps.map((a) => {
    const opening = a.opening ? openingById.get(String(a.opening)) : undefined;
    const submitted = a.submitted && (a.submitted.name || a.submitted.email || a.submitted.phone || a.submitted.location) ? a.submitted : null;
    return {
      id: String(a._id),
      position: a.position,
      department: text(a.department),
      opening: a.opening
        ? { id: String(a.opening), code: opening?.code ?? null, title: opening?.title ?? null, status: opening?.status ?? null }
        : null,
      appliedAt: iso(a.appliedAt) ?? new Date(0).toISOString(),
      source: a.source as ApplicationSource,
      status: a.status as CandidateStatus,
      statusChangedAt: iso(a.statusChangedAt),
      // Nobody can check an anonymised profile against the person any more.
      matchedBy: candidate.anonymisedAt ? null : ((a.matchedBy as "email" | "phone" | null | undefined) ?? null),
      submitted: submittedView(submitted),
      differences: candidate.anonymisedAt ? [] : differencesOf(submitted, profileContact),
      availability: (a.availability as Availability | undefined) ?? null,
      noticePeriod: text(a.noticePeriod),
      expectedJoiningDate: iso(a.expectedJoiningDate),
      coverNote: text(a.coverNote),
      links: text(a.links),
      cv: fileOf(a.cvFile),
      documents: filesOf(a.documents),
      resubmissions: (a.resubmissions ?? [])
        .map((r) => {
          const typed = r.submitted && (r.submitted.name || r.submitted.email || r.submitted.phone) ? r.submitted : null;
          return {
            at: iso(r.at) ?? "",
            note: text(r.note),
            files: filesOf(r.files),
            submitted: candidate.anonymisedAt ? null : submittedView(typed),
            matchedBy: candidate.anonymisedAt ? null : ((r.matchedBy as "email" | "phone" | null | undefined) ?? null),
            differences: candidate.anonymisedAt ? [] : differencesOf(typed, profileContact),
          };
        })
        .sort((x, y) => y.at.localeCompare(x.at)),
      interviews: (a.interviews ?? [])
        .map((i) => ({
          id: String(i._id),
          scheduledAt: iso(i.scheduledAt) ?? "",
          mode: (i.mode as InterviewMode | undefined) ?? "in_person",
          interviewers: text(i.interviewers),
          place: text(i.place),
          feedback: text(i.feedback),
          rating: typeof i.rating === "number" ? i.rating : null,
          outcome: (i.outcome as InterviewOutcome | undefined) ?? "pending",
          byName: text(i.byName),
          createdAt: iso((i as { createdAt?: Date }).createdAt),
        }))
        .sort((x, y) => y.scheduledAt.localeCompare(x.scheduledAt)),
      hrRemarks: text(a.hrRemarks),
      statusHistory: (a.statusHistory ?? [])
        .map((h) => ({
          from: (h.from as CandidateStatus | null | undefined) ?? null,
          to: h.to as CandidateStatus,
          at: iso(h.at) ?? "",
          byName: text(h.byName),
          remarks: text(h.remarks),
        }))
        .sort((x, y) => y.at.localeCompare(x.at)),
    };
  });

  const communications: CommunicationView[] = (candidate.communications ?? [])
    .map((c) => ({
      id: String(c._id),
      at: iso(c.at) ?? "",
      method: c.method as CommunicationMethod,
      summary: text(c.summary),
      nextFollowUpAt: iso(c.nextFollowUpAt),
      followUpRemarks: text(c.followUpRemarks),
      byName: text(c.byName),
    }))
    .sort((x, y) => y.at.localeCompare(x.at));

  const now = new Date();
  const due = retentionDueSince(candidate, now);
  const profile: CandidateProfile = {
    id,
    code: candidate.code,
    name: candidate.name,
    email: text(candidate.email),
    phone: text(candidate.phone),
    location: text(candidate.location),
    links: text(candidate.links),
    availability: (candidate.availability as Availability | undefined) ?? null,
    noticePeriod: text(candidate.noticePeriod),
    expectedJoiningDate: iso(candidate.expectedJoiningDate),
    notes: text(candidate.notes),
    source: candidate.source as CandidateSource,
    createdAt: iso(candidate.createdAt),
    consent: {
      applicationAt: iso(candidate.consent?.applicationAt),
      futureConsideration: Boolean(candidate.consent?.futureConsideration),
      futureAt: iso(candidate.consent?.futureAt),
      source: (candidate.consent?.source as "form" | "hr" | undefined) ?? null,
      note: text(candidate.consent?.note),
    },
    currentStatus: (candidate.currentStatus as CandidateStatus | undefined) ?? "new",
    lastAppliedAt: iso(candidate.lastAppliedAt),
    lastActivityAt: iso(candidate.lastActivityAt),
    lastContactedAt: iso(candidate.lastContactedAt),
    nextFollowUpAt: iso(candidate.nextFollowUpAt),
    archivedAt: iso(candidate.archivedAt),
    archivedByName: nameOf(candidate.archivedBy),
    anonymisedAt: iso(candidate.anonymisedAt),
    anonymisedByName: nameOf(candidate.anonymisedBy),
    followUpDue: Boolean(!candidate.anonymisedAt && candidate.nextFollowUpAt && new Date(candidate.nextFollowUpAt) <= endOfDayIST(now)),
    retentionDue: Boolean(due),
    retentionSince: iso(due),
    applications,
    communications,
    hasCv: apps.some((a) => Boolean(a.cvFile)),
  };

  return { profile, activity: buildActivity(applications, communications, history) };
}

/** Everything that happened, newest first: status changes, interviews booked, communications and the audit trail. */
function buildActivity(
  applications: ApplicationView[],
  communications: CommunicationView[],
  history: Awaited<ReturnType<typeof entityHistory>>,
): ActivityItem[] {
  const items: ActivityItem[] = [];
  const statusName = (s: string | null) => (s ? (STATUS_LABEL.get(s) ?? s) : "");
  for (const a of applications) {
    a.statusHistory.forEach((h, i) => {
      items.push({
        id: `s:${a.id}:${i}`,
        kind: h.from ? "status" : "received",
        at: h.at,
        title: h.from ? `${a.position}: ${statusName(h.from)} to ${statusName(h.to)}` : `${receivedLabel(a.source)}: ${a.position}`,
        detail: h.remarks && (h.from || h.remarks !== receivedLabel(a.source)) ? h.remarks : null,
        byName: h.byName,
        changes: [],
      });
    });
    for (const iv of a.interviews) {
      items.push({
        id: `i:${iv.id}`,
        kind: "interview",
        at: iv.createdAt ?? iv.scheduledAt,
        title: `Interview booked for ${formatDateTime(iv.scheduledAt)}`,
        detail: `${a.position}${iv.interviewers ? `, with ${iv.interviewers}` : ""}`,
        byName: iv.byName,
        changes: [],
      });
    }
  }
  for (const c of communications) {
    items.push({
      id: `c:${c.id}`,
      kind: "communication",
      at: c.at,
      title: `${methodLabel(c.method)} with the candidate`,
      detail: c.summary,
      byName: c.byName,
      changes: [],
    });
  }
  for (const r of history) {
    // Status changes, new applications, interviews booked and communications are listed from the records
    // themselves (with remarks). A form sent again for an application in progress has no record of its own, so it stays.
    if (r.action === "status_changed" || r.action === "created") continue;
    if (r.action === "applied" && !r.note?.startsWith("Sent the application form again")) continue;
    if (r.note?.startsWith(COMMUNICATION_LOGGED) || r.note?.startsWith(INTERVIEW_BOOKED)) continue;
    items.push({
      id: `a:${r.id}`,
      kind: "audit",
      at: r.at,
      title: r.actionLabel,
      detail: r.note,
      byName: r.actor,
      changes: r.changes,
    });
  }
  return items.filter((i) => i.at).sort((x, y) => y.at.localeCompare(x.at));
}

const STATUS_LABEL = new Map<string, string>(CANDIDATE_STATUSES.map((s) => [s.value, s.label]));

/** Openings to put a candidate forward for: open ones first, then closed, newest first within each. */
export async function getOpeningOptions(): Promise<OpeningOption[]> {
  await connectDB();
  const docs = await JobOpening.find({}, { code: 1, title: 1, department: 1, status: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(300).lean();
  return docs
    .map((o) => ({
      id: String(o._id),
      code: o.code,
      title: o.title,
      department: text(o.department),
      status: (o.status === "closed" ? "closed" : "open") as "open" | "closed",
    }))
    .sort((a, b) => (a.status === b.status ? 0 : a.status === "open" ? -1 : 1));
}
