import "server-only";

import { randomBytes } from "node:crypto";
import { Types, type ClientSession } from "mongoose";
import { Candidate, CandidateApplication, type CandidateDoc } from "@/server/models";
import type { SessionUser } from "@/server/auth/session";
import { CLOSED_STATUSES, emailKeyOf, phoneKeyOf, type CandidateStatus } from "@/lib/recruitment";

/**
 * Shared server helpers for recruitment. Every write that touches a candidate's applications or
 * communications calls refreshCandidate afterwards, so the list's filters, cards and sorts (which read
 * the candidate's summary fields) always agree with the applications.
 */

const oid = (id: string | Types.ObjectId) => (id instanceof Types.ObjectId ? id : new Types.ObjectId(id));

/** Who did something, as stored on history entries: the account and its name at the time. */
export function actorOf(user: SessionUser): { by: Types.ObjectId; byName: string } {
  return { by: new Types.ObjectId(user.id), byName: (user.name || user.email || "Someone").slice(0, 160) };
}

/** The audit label of a candidate: their code, never their name (anonymising must leave no name behind). */
export const candidateAuditLabel = (code: string) => code;

/**
 * Recomputes a candidate's summary from their applications and communications:
 * currentStatus (latest application), statuses (every application's), positions, departments, openings,
 * counts, application and interview dates, pending interviews, last contact and the next follow-up.
 * `activity` also stamps lastActivityAt ("recently updated"). Safe to call any number of times.
 *
 * The write only lands if no other summary was written since this one read the applications
 * (summaryVersion), so two changes at once (HR changing a status while the same person sends the form)
 * can never leave a summary worked out from an outdated read; the loser reads again.
 */
export async function refreshCandidate(
  candidateId: string | Types.ObjectId,
  options: { session?: ClientSession; activity?: boolean; now?: Date } = {},
): Promise<void> {
  const id = oid(candidateId);
  const now = options.now ?? new Date();
  for (let attempt = 0; attempt < 5; attempt++) {
    const [apps, candidate] = await Promise.all([
      CandidateApplication.find({ candidate: id }, { status: 1, appliedAt: 1, position: 1, department: 1, opening: 1, interviews: 1 })
        .sort({ appliedAt: -1, _id: -1 })
        .session(options.session ?? null)
        .lean(),
      Candidate.findById(id, { communications: 1, summaryVersion: 1 }).session(options.session ?? null).lean(),
    ]);
    if (!candidate) return;

    const latest = apps[0];
    const unique = <T>(list: T[]) => [...new Set(list)];
    const byTime = (a: Date, b: Date) => a.getTime() - b.getTime();
    const interviewDates: Date[] = [];
    const pendingInterviewDates: Date[] = [];
    let nextInterviewAt: Date | null = null;
    for (const app of apps) {
      const open = !CLOSED_STATUSES.includes(app.status as CandidateStatus);
      for (const interview of app.interviews ?? []) {
        const at = interview.scheduledAt ? new Date(interview.scheduledAt) : null;
        if (!at || Number.isNaN(at.getTime())) continue;
        interviewDates.push(at);
        const pending = (interview.outcome ?? "pending") === "pending";
        if (open && pending) {
          pendingInterviewDates.push(at);
          if (at >= now && (!nextInterviewAt || at < nextInterviewAt)) nextInterviewAt = at;
        }
      }
    }

    const comms = [...(candidate.communications ?? [])].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
    const lastComm = comms[0];

    const set: Record<string, unknown> = {
      currentStatus: (latest?.status as CandidateStatus | undefined) ?? "new",
      statuses: unique(apps.map((a) => a.status as CandidateStatus)),
      positions: unique(apps.map((a) => a.position).filter((p): p is string => Boolean(p))),
      departments: unique(apps.map((a) => a.department).filter((d): d is string => Boolean(d))),
      openings: unique(apps.map((a) => (a.opening ? String(a.opening) : null)).filter((o): o is string => Boolean(o))).map(oid),
      applicationsCount: apps.length,
      appliedDates: apps.map((a) => new Date(a.appliedAt)).filter((d) => !Number.isNaN(d.getTime())).sort(byTime),
      interviewDates: interviewDates.sort(byTime),
      pendingInterviewDates: pendingInterviewDates.sort(byTime),
      allClosed: apps.length > 0 && apps.every((a) => CLOSED_STATUSES.includes(a.status as CandidateStatus)),
    };
    const unset: Record<string, 1> = {};
    const put = (field: string, value: unknown) => {
      if (value === null || value === undefined) unset[field] = 1;
      else set[field] = value;
    };
    put("latestApplication", latest?._id);
    put("lastAppliedAt", latest?.appliedAt);
    put("nextInterviewAt", nextInterviewAt);
    put("lastContactedAt", lastComm?.at);
    put("nextFollowUpAt", lastComm?.nextFollowUpAt);
    if (options.activity) set.lastActivityAt = now;

    const version = typeof candidate.summaryVersion === "number" ? candidate.summaryVersion : null;
    const written = await Candidate.updateOne(
      { _id: id, summaryVersion: version === null ? { $exists: false } : version },
      { $set: set, $inc: { summaryVersion: 1 }, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
      { session: options.session },
    );
    if (written.matchedCount > 0) return;
  }
  console.warn("[recruitment] a candidate summary kept changing while it was refreshed; it will catch up on the next change");
}

/** The first interview still ahead, from a candidate's pending interview times (read time, never stale). */
export function nextInterviewOf(pending: readonly (Date | string)[] | null | undefined, now: Date = new Date()): Date | null {
  let next: Date | null = null;
  for (const value of pending ?? []) {
    const at = new Date(value);
    if (Number.isNaN(at.getTime()) || at < now) continue;
    if (!next || at < next) next = at;
  }
  return next;
}

/**
 * The profile a person already has, found by email first and then by phone number (anonymised
 * profiles have neither, so they are never matched). `matchedBy` says which one matched.
 */
export async function findExistingCandidate(
  input: { email?: string | null; phone?: string | null },
  options: { session?: ClientSession; excludeId?: string } = {},
): Promise<{ candidate: CandidateDoc; matchedBy: "email" | "phone" } | null> {
  const emailKey = emailKeyOf(input.email);
  const phoneKey = phoneKeyOf(input.phone);
  const not = options.excludeId ? { _id: { $ne: oid(options.excludeId) } } : {};
  if (emailKey) {
    const byEmail = await Candidate.findOne({ emailKey, ...not }).session(options.session ?? null).lean();
    if (byEmail) return { candidate: byEmail as CandidateDoc, matchedBy: "email" };
  }
  if (phoneKey) {
    const byPhone = await Candidate.findOne({ phoneKey, ...not }).sort({ createdAt: 1 }).session(options.session ?? null).lean();
    if (byPhone) return { candidate: byPhone as CandidateDoc, matchedBy: "phone" };
  }
  return null;
}

/** "Site Engineer (Pune)" -> "site-engineer-pune-k3f9": the public link of a new opening. Never "apply". */
export function openingSlug(title: string): string {
  const base =
    title
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80)
      .replace(/-+$/g, "") || "opening";
  const suffix = randomBytes(3).toString("hex").slice(0, 5);
  return `${base}-${suffix}`;
}
