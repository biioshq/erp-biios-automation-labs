import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getCareersContactEmail, getPublicOpening } from "@/features/hr/recruitment/careers/queries";
import { OpeningFacts } from "@/features/hr/recruitment/careers/components/opening-card";
import { ApplicationForm } from "@/features/hr/recruitment/careers/components/application-form";

/** An opening may close at any time. */
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/careers/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const opening = await getPublicOpening(slug);
  return { title: opening?.title ?? "Opening not found" };
}

/** Public: one opening and its application form. A closed opening says so and has no form. */
export default async function OpeningPage({ params }: PageProps<"/careers/[slug]">) {
  const { slug } = await params;
  const opening = await getPublicOpening(slug);
  if (!opening) notFound();
  const contactEmail = opening.open ? await getCareersContactEmail() : null;

  return (
    <div className="flex flex-col gap-6">
      <Link href="/careers" className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden />
        All openings
      </Link>

      <div className="space-y-3">
        <p className="eyebrow">{opening.open ? "Open position" : "Closed"}</p>
        <h1 className="text-[24px] leading-tight font-semibold tracking-[-0.015em] text-balance [overflow-wrap:anywhere] sm:text-[30px]">
          {opening.title}
        </h1>
        <OpeningFacts opening={opening} />
      </div>

      {opening.description ? (
        <section aria-label="About the role" className="rounded-xl border bg-card p-4 sm:p-5">
          {/* Plain text as HR typed it: line breaks kept, never read as HTML. */}
          <p className="text-sm leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">{opening.description}</p>
        </section>
      ) : null}

      {opening.open ? (
        <section aria-labelledby="apply-heading" className="space-y-4">
          <div className="space-y-1">
            <h2 id="apply-heading" className="text-lg font-semibold">
              Apply for this position
            </h2>
            <p className="text-sm text-muted-foreground">Fields marked * are required.</p>
          </div>
          <ApplicationForm opening={{ slug: opening.slug, title: opening.title }} contactEmail={contactEmail} />
        </section>
      ) : (
        <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed p-5">
          <p className="font-medium">This opening is closed and no longer accepts applications.</p>
          <p className="text-sm text-muted-foreground">See the positions that are open now, or send a general application.</p>
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href="/careers">See open positions</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/careers/apply">Send a general application</Link>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
