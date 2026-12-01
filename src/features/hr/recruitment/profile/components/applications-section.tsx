"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import type { CandidateProfile } from "../types";
import { ApplicationCard } from "./application-card";

/** Every application of the candidate, newest first. The newest one starts open. */
export function ApplicationsSection({ profile, canEdit, canCreate }: { profile: CandidateProfile; canEdit: boolean; canCreate: boolean }) {
  const apps = profile.applications;
  return (
    <section className="min-w-0 space-y-3" aria-labelledby="applications-heading">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="applications-heading" className="text-[15px] font-semibold tracking-tight">
            Applications{apps.length ? ` (${apps.length})` : ""}
          </h2>
          <p className="text-xs text-muted-foreground">Each hiring process has its own status, files, interviews and history.</p>
        </div>
        {canCreate ? (
          <Button asChild variant="outline" size="sm">
            <Link href="?apply=1" scroll={false}>
              <Plus /> New application
            </Link>
          </Button>
        ) : null}
      </div>
      {apps.length ? (
        <div className="space-y-3">
          {apps.map((a, i) => (
            <ApplicationCard key={a.id} application={a} candidateId={profile.id} candidateName={profile.name} canEdit={canEdit} defaultOpen={i === 0} />
          ))}
        </div>
      ) : (
        <EmptyState
          compact
          title="No applications"
          description="This candidate is not in any hiring process yet."
          action={
            canCreate ? (
              <Button asChild size="sm">
                <Link href="?apply=1" scroll={false}>
                  <Plus /> New application
                </Link>
              </Button>
            ) : undefined
          }
        />
      )}
    </section>
  );
}
