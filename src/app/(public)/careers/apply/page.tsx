import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { getCareersContactEmail } from "@/features/hr/recruitment/careers/queries";
import { ApplicationForm } from "@/features/hr/recruitment/careers/components/application-form";

/** Reads the company email saved in Settings, which may change. */
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "General application" };

/** Public: an application without an opening; the applicant types the position they are interested in. */
export default async function GeneralApplicationPage() {
  const contactEmail = await getCareersContactEmail();
  return (
    <div className="flex flex-col gap-6">
      <Link href="/careers" className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden />
        All openings
      </Link>
      <div className="space-y-2">
        <p className="eyebrow">General application</p>
        <h1 className="text-[24px] leading-tight font-semibold tracking-[-0.015em] text-balance sm:text-[30px]">Send us your CV</h1>
        <p className="max-w-2xl text-sm text-pretty text-muted-foreground">
          Tell us the position you are interested in. Our HR team reviews every application and contacts you when a role fits.
          Fields marked * are required.
        </p>
      </div>
      <ApplicationForm contactEmail={contactEmail} />
    </div>
  );
}
