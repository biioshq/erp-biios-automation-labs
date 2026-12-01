import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { BadgeCheck, BellRing, CalendarClock, ChevronRight, CirclePause, Inbox, ListChecks, ShieldAlert, UserCheck, UserX, Users } from "lucide-react";
import { StatCard, StatGrid } from "@/components/shared/stat-card";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { CandidateStatus } from "@/lib/recruitment";
import type { CandidateCounts, CandidateNotices } from "../types";

const BASE = "/hr/recruitment";

type Card = { label: string; status: CandidateStatus | null; icon: LucideIcon; tone: "default" | "brand" | "success" | "warning" | "danger" | "info" };

const CARDS: Card[] = [
  { label: "Total candidates", status: null, icon: Users, tone: "brand" },
  { label: "New applications", status: "new", icon: Inbox, tone: "info" },
  { label: "Shortlisted", status: "shortlisted", icon: ListChecks, tone: "brand" },
  { label: "Interviews scheduled", status: "interview_scheduled", icon: CalendarClock, tone: "info" },
  { label: "Selected", status: "selected", icon: BadgeCheck, tone: "success" },
  { label: "Joined", status: "joined", icon: UserCheck, tone: "success" },
  { label: "Rejected", status: "rejected", icon: UserX, tone: "danger" },
  { label: "On hold", status: "on_hold", icon: CirclePause, tone: "warning" },
];

const plural = (n: number, one: string, many: string) => `${formatNumber(n)} ${n === 1 ? one : many}`;

/**
 * The dashboard cards. Each opens the list filtered by its status (Total clears the status filter).
 * `activeStatus` is the status filter in the URL when it is exactly one status, to mark its card.
 */
export function CandidateStats({
  counts,
  notices,
  activeStatus,
  statusFiltered,
}: {
  counts: CandidateCounts;
  notices: CandidateNotices;
  activeStatus: CandidateStatus | null;
  statusFiltered: boolean;
}) {
  return (
    <div className="space-y-3">
      <StatGrid>
        {CARDS.map((card) => {
          const value = card.status ? counts.byStatus[card.status] : counts.total;
          const active = card.status ? activeStatus === card.status : !statusFiltered;
          const href = card.status ? `${BASE}?status=${card.status}` : BASE;
          return (
            <Link
              key={card.label}
              href={href}
              scroll={false}
              aria-current={active ? "true" : undefined}
              aria-label={`${card.label}: ${formatNumber(value)}. Show ${card.status ? "these candidates" : "all candidates"}`}
              className="group/card block min-w-0 rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <StatCard
                label={card.label}
                icon={card.icon}
                tone={card.tone}
                value={formatNumber(value)}
                hint={
                  card.status === null
                    ? counts.archived > 0
                      ? `${plural(counts.archived, "archived candidate", "archived candidates")} not counted`
                      : "Archived candidates are not counted"
                    : undefined
                }
                className={cn("h-full", active && card.status !== null && "border-foreground/40 ring-1 ring-foreground/15")}
              />
            </Link>
          );
        })}
      </StatGrid>
      <p className="px-1 text-xs text-muted-foreground">A status card counts the candidates with any application in that status, the same people its list shows. Archived and anonymised profiles are left out.</p>

      {notices.retentionDue > 0 || notices.followUpsDue > 0 ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {notices.followUpsDue > 0 ? (
            <Notice
              href={`${BASE}?followup=due`}
              icon={BellRing}
              tone="warning"
              text={`${plural(notices.followUpsDue, "follow-up is", "follow-ups are")} due`}
            />
          ) : null}
          {notices.retentionDue > 0 ? (
            <Notice
              href={`${BASE}?retention=due&view=all`}
              icon={ShieldAlert}
              tone="info"
              text={`${plural(notices.retentionDue, "candidate is", "candidates are")} due for a retention review`}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Notice({ href, icon: Icon, tone, text }: { href: string; icon: LucideIcon; tone: "warning" | "info"; text: string }) {
  return (
    <Link
      href={href}
      scroll={false}
      className={cn(
        "inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:min-h-9",
        tone === "warning" ? "border-warning/30 bg-warning/8" : "border-info/25 bg-info/8",
      )}
    >
      <Icon className={cn("size-4 shrink-0", tone === "warning" ? "text-warning" : "text-info")} aria-hidden />
      <span className="min-w-0 flex-1">{text}</span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  );
}
