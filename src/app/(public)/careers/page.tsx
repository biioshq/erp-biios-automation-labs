import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BriefcaseBusiness } from "lucide-react";
import { Button } from "@/components/ui/button";
import { COMPANY } from "@/config/company";
import { listOpenOpenings } from "@/features/hr/recruitment/careers/queries";
import { OpeningCard } from "@/features/hr/recruitment/careers/components/opening-card";

/** Openings open and close at any time. */
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: { absolute: `Careers at ${COMPANY.name}` } };

/** Public: the open positions, each linking to its form, and a general application for everyone else. */
export default async function CareersPage() {
  const openings = await listOpenOpenings();
  return (
    <div className="flex flex-col gap-8">
      <div className="space-y-2">
        <p className="eyebrow">Careers</p>
        <h1 className="text-[26px] leading-tight font-semibold tracking-[-0.015em] text-balance sm:text-[32px]">Work with {COMPANY.name}</h1>
        <p className="max-w-2xl text-sm text-pretty text-muted-foreground sm:text-base">
          Apply for one of the open positions below, or send a general application with the role you are interested in.
        </p>
      </div>

      <section aria-labelledby="open-positions" className="space-y-3">
        <h2 id="open-positions" className="text-lg font-semibold">
          Open positions
        </h2>
        {openings.length ? (
          <ul className="grid gap-3">
            {openings.map((opening) => (
              <OpeningCard key={opening.slug} opening={opening} />
            ))}
          </ul>
        ) : (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-5 py-10 text-center">
            <BriefcaseBusiness className="size-6 text-muted-foreground" aria-hidden />
            <p className="font-medium">No open positions right now</p>
            <p className="max-w-sm text-sm text-muted-foreground">You can still send a general application. We will contact you when a role that fits opens.</p>
          </div>
        )}
      </section>

      <section aria-labelledby="general-application" className="flex flex-col gap-3 rounded-xl border bg-surface/40 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="space-y-1">
          <h2 id="general-application" className="font-semibold">
            Not seeing your role?
          </h2>
          <p className="text-sm text-muted-foreground">Tell us the position you are interested in and send your CV.</p>
        </div>
        <Button asChild className="sm:shrink-0">
          <Link href="/careers/apply">
            Send a general application
            <ArrowRight aria-hidden />
          </Link>
        </Button>
      </section>
    </div>
  );
}
