import { Archive, BellRing, EyeOff } from "lucide-react";
import { StatusBadge } from "@/components/shared/status-badge";
import { cn } from "@/lib/utils";
import type { CandidateRow } from "../types";

/** What an anonymised profile is called everywhere: it keeps no name. */
export const ANONYMISED_NAME = "Anonymised candidate";

export const candidateName = (row: Pick<CandidateRow, "name" | "anonymised">) => (row.anonymised || !row.name ? ANONYMISED_NAME : row.name);

const SMALL = "h-5 px-2 text-[11px]";

/**
 * The few flags a row needs at a glance: anonymised or archived, a follow-up that is due, and (only
 * where asked for) consent for future openings. Kept short so the list stays readable.
 */
export function CandidateFlags({
  row,
  showConsent = false,
  className,
}: {
  row: Pick<CandidateRow, "archived" | "anonymised" | "followUpDue" | "futureConsent">;
  showConsent?: boolean;
  className?: string;
}) {
  const flags: React.ReactNode[] = [];
  if (row.anonymised) {
    flags.push(
      <StatusBadge key="anonymised" tone="neutral" icon={<EyeOff className="size-3" aria-hidden />} className={SMALL}>
        Anonymised
      </StatusBadge>,
    );
  } else if (row.archived) {
    flags.push(
      <StatusBadge key="archived" tone="neutral" icon={<Archive className="size-3" aria-hidden />} className={SMALL}>
        Archived
      </StatusBadge>,
    );
  }
  if (row.followUpDue) {
    flags.push(
      <StatusBadge key="followup" tone="warning" icon={<BellRing className="size-3" aria-hidden />} className={SMALL}>
        Follow-up due
      </StatusBadge>,
    );
  }
  if (showConsent && row.futureConsent && !row.anonymised) {
    flags.push(
      <StatusBadge key="consent" tone="info" className={SMALL}>
        Future openings: yes
      </StatusBadge>,
    );
  }
  if (!flags.length) return null;
  return <span className={cn("inline-flex flex-wrap items-center gap-1", className)}>{flags}</span>;
}
