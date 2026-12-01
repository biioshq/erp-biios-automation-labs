import type { Metadata } from "next";
import Link from "next/link";
import { Briefcase, ExternalLink, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Page, PageHeader } from "@/components/shared/page";
import { NoAccess } from "@/components/shared/no-access";
import { can, requireUser } from "@/server/auth/session";
import { toDateInput } from "@/lib/dates";
import type { CandidateStatus } from "@/lib/recruitment";
import {
  candidateCounts,
  candidateFilterOptions,
  candidateNotices,
  listCandidates,
  parseCandidateParams,
} from "@/features/hr/recruitment/list/queries";
import { CandidateStats } from "@/features/hr/recruitment/list/components/candidate-stats";
import { CandidatesView } from "@/features/hr/recruitment/list/components/candidates-view";
import { CandidateExportMenu } from "@/features/hr/recruitment/list/components/export-menu";
import { AddCandidateSheet } from "@/features/hr/recruitment/list/components/add-candidate-sheet";

export const metadata: Metadata = { title: "Candidates" };

export default async function CandidatesPage({ searchParams }: PageProps<"/hr/recruitment">) {
  // Every page checks the session itself: client navigations can skip the layout's check.
  const user = await requireUser();
  if (!can(user, "hr.candidates:view")) return <NoAccess eyebrow="HR" title="Candidates" />;

  const params = parseCandidateParams(await searchParams);
  const now = new Date();
  const [data, counts, notices, options] = await Promise.all([
    listCandidates(params, now),
    candidateCounts(),
    candidateNotices(now),
    candidateFilterOptions(),
  ]);

  const canCreate = can(user, "hr.candidates:create");
  const canEdit = can(user, "hr.candidates:edit");
  const statusFilter = params.filters.status ?? [];

  return (
    <Page>
      <PageHeader
        eyebrow="HR"
        title="Candidates"
        description="Everyone who applied or was added by HR, kept after each vacancy closes so they can be considered again."
        actions={
          <>
            {canCreate ? (
              <Button asChild>
                <Link href="?new=1" scroll={false}>
                  <Plus /> Add candidate
                </Link>
              </Button>
            ) : null}
            {can(user, "hr.candidates:export") ? <CandidateExportMenu /> : null}
            {can(user, "hr.job_openings:view") ? (
              <Button variant="outline" asChild>
                <Link href="/hr/recruitment/openings">
                  <Briefcase /> Job openings
                </Link>
              </Button>
            ) : null}
            <Button variant="outline" asChild>
              <a href="/careers" target="_blank" rel="noopener noreferrer">
                <ExternalLink /> Careers page
              </a>
            </Button>
          </>
        }
      />

      <CandidateStats
        counts={counts}
        notices={notices}
        activeStatus={statusFilter.length === 1 ? (statusFilter[0] as CandidateStatus) : null}
        statusFiltered={statusFilter.length > 0}
      />

      <CandidatesView data={data} options={options} view={params.view} sortBy={params.sortBy} canCreate={canCreate} canEdit={canEdit} />

      {canCreate ? (
        <AddCandidateSheet openings={options.openings} positions={options.positions} departments={options.departments} today={toDateInput(now)} />
      ) : null}
    </Page>
  );
}
