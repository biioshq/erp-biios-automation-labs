import Link from "next/link";
import { ArrowRight, Briefcase, Building2, MapPin } from "lucide-react";
import type { PublicOpening, PublicOpeningSummary } from "../types";

/** Department, location and employment type in one wrapping row. */
export function OpeningFacts({ opening, className }: { opening: Pick<PublicOpening, "department" | "location" | "employmentTypeLabel">; className?: string }) {
  const facts = [
    opening.department ? { icon: Building2, label: "Department", value: opening.department } : null,
    opening.location ? { icon: MapPin, label: "Location", value: opening.location } : null,
    { icon: Briefcase, label: "Type", value: opening.employmentTypeLabel },
  ].filter((f): f is NonNullable<typeof f> => f !== null);
  return (
    <dl className={className ?? "flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground"}>
      {facts.map(({ icon: Icon, label, value }) => (
        <div key={label} className="flex min-w-0 items-center gap-1.5">
          <dt className="sr-only">{label}</dt>
          <Icon className="size-3.5 shrink-0" aria-hidden />
          <dd className="min-w-0 [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One open position on /careers; the whole card links to its page. */
export function OpeningCard({ opening }: { opening: PublicOpeningSummary }) {
  return (
    <li>
      <Link
        href={`/careers/${opening.slug}`}
        className="group flex flex-col gap-2 rounded-xl border bg-card p-4 transition-colors hover:border-brand/50 hover:bg-surface/60 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none sm:p-5"
      >
        <div className="flex items-start justify-between gap-3">
          <h3 className="min-w-0 text-base font-semibold [overflow-wrap:anywhere]">{opening.title}</h3>
          <ArrowRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" aria-hidden />
        </div>
        <OpeningFacts opening={opening} />
        {opening.summary ? <p className="text-sm text-pretty text-muted-foreground [overflow-wrap:anywhere]">{opening.summary}</p> : null}
        <span className="text-sm font-medium text-brand-ink dark:text-brand">View and apply</span>
      </Link>
    </li>
  );
}
