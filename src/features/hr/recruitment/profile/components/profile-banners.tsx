"use client";

import Link from "next/link";
import { Archive, ArchiveRestore, BellRing, EyeOff, Hourglass } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { CLOSED_RETENTION_MONTHS, RETENTION_MONTHS } from "@/lib/recruitment";
import { cn } from "@/lib/utils";
import { restoreCandidate } from "../actions";
import type { CandidateProfile } from "../types";
import { useRunAction } from "./parts";

const TONES = {
  neutral: "border-border bg-muted/50",
  warning: "border-warning/30 bg-warning/8",
  info: "border-info/25 bg-info/5",
} as const;

function Banner({
  tone,
  icon: Icon,
  title,
  children,
  action,
}: {
  tone: keyof typeof TONES;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div role="status" className={cn("flex flex-wrap items-start gap-x-3 gap-y-2 rounded-xl border px-3.5 py-3 text-sm sm:flex-nowrap sm:items-center", TONES[tone])}>
      <Icon className={cn("mt-0.5 size-4 shrink-0 sm:mt-0", tone === "warning" ? "text-warning" : tone === "info" ? "text-info" : "text-muted-foreground")} />
      <div className="min-w-0 flex-1 basis-56">
        <p className="font-medium">{title}</p>
        {children ? <div className="text-muted-foreground text-pretty">{children}</div> : null}
      </div>
      {action ? <div className="flex shrink-0 flex-wrap gap-2 max-sm:w-full max-sm:[&>*]:flex-1">{action}</div> : null}
    </div>
  );
}

/** Archived, anonymised, retention review and follow-up notices at the top of the profile. */
export function ProfileBanners({ profile, canEdit }: { profile: CandidateProfile; canEdit: boolean }) {
  const { pending, run } = useRunAction();
  const p = profile;
  const banners: React.ReactNode[] = [];

  if (p.anonymisedAt) {
    banners.push(
      <Banner key="anon" tone="neutral" icon={EyeOff} title={`Anonymised on ${formatDate(p.anonymisedAt)}${p.anonymisedByName ? ` by ${p.anonymisedByName}` : ""}`}>
        The name, contact details, links, notes, every CV and document, and all free text (remarks, feedback, summaries, cover notes) were removed.
        Statuses, dates, positions and departments are kept for the figures. Nothing on this profile can change.
      </Banner>,
    );
  } else if (p.archivedAt) {
    banners.push(
      <Banner
        key="archived"
        tone="neutral"
        icon={Archive}
        title={`Archived on ${formatDate(p.archivedAt)}${p.archivedByName ? ` by ${p.archivedByName}` : ""}`}
        action={
          canEdit ? (
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => run(() => restoreCandidate({ id: p.id }), { success: "Candidate restored to the active list" })}
            >
              <ArchiveRestore /> Restore
            </Button>
          ) : null
        }
      >
        Hidden from the active list and the cards. Nothing was removed. A new application brings the candidate back.
      </Banner>,
    );
  }

  if (p.retentionDue && p.retentionSince) {
    banners.push(
      <Banner key="retention" tone="warning" icon={Hourglass} title={`Due for a retention review since ${formatDate(p.retentionSince)}`}>
        {p.consent.futureConsideration
          ? `The candidate agreed to be considered for future openings, and there has been no activity for ${RETENTION_MONTHS} months.`
          : `Every application is closed, there is no consent for future openings, and there has been no activity for ${CLOSED_RETENTION_MONTHS} months.`}{" "}
        Archive, anonymise or delete the profile, or record fresh consent if the candidate agrees to stay on file.
      </Banner>,
    );
  }

  if (p.followUpDue && p.nextFollowUpAt) {
    const remarks = p.communications[0]?.followUpRemarks;
    banners.push(
      <Banner
        key="followup"
        tone="info"
        icon={BellRing}
        title={`Follow-up due ${formatDate(p.nextFollowUpAt)}`}
        action={
          canEdit ? (
            <Button asChild size="sm" variant="outline">
              <Link href="?log=1" scroll={false}>
                Log communication
              </Link>
            </Button>
          ) : null
        }
      >
        {remarks ? <span className="[overflow-wrap:anywhere]">{remarks}</span> : "Planned in the latest communication."}
      </Banner>,
    );
  }

  if (!banners.length) return null;
  return <div className="space-y-2">{banners}</div>;
}
