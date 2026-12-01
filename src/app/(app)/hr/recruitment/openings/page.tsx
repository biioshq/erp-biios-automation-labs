import type { Metadata } from "next";
import Link from "next/link";
import { Briefcase, CalendarPlus, Inbox, Lock, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Page, PageHeader } from "@/components/shared/page";
import { StatCard, StatGrid } from "@/components/shared/stat-card";
import { NoAccess } from "@/components/shared/no-access";
import { parseListParams } from "@/lib/list-params";
import { formatNumber } from "@/lib/format";
import { can, requireUser } from "@/server/auth/session";
import { getOpening, getOpeningDepartments, listOpenings } from "@/features/hr/recruitment/openings/queries";
import { OPENING_SORT_KEYS } from "@/features/hr/recruitment/openings/types";
import { OpeningsView } from "@/features/hr/recruitment/openings/components/openings-view";
import { CareersLinkActions } from "@/features/hr/recruitment/openings/components/careers-link-actions";

export const metadata: Metadata = { title: "Job openings" };

export default async function JobOpeningsPage({ searchParams }: PageProps<"/hr/recruitment/openings">) {
  // Every page checks the session itself: client navigations can skip the layout's check.
  const user = await requireUser();
  if (!can(user, "hr.job_openings:view")) return <NoAccess title="Job openings" />;
  const sp = await searchParams;
  const params = parseListParams(sp, {
    filterKeys: ["status"],
    sortable: OPENING_SORT_KEYS,
    defaultSort: { id: "openedAt", desc: true },
  });
  const editId = typeof sp.edit === "string" && can(user, "hr.job_openings:edit") ? sp.edit : null;
  const [data, departments, editing] = await Promise.all([
    listOpenings(params),
    getOpeningDepartments(),
    editId ? getOpening(editId) : Promise.resolve(null),
  ]);
  const s = data.summary;
  const canSeeCandidates = can(user, "hr.candidates:view");

  return (
    <Page>
      <PageHeader
        eyebrow="HR"
        title="Job openings"
        description="Applicants apply through each opening's public link, or through the careers page with a general application. Every application lands in Candidates."
        actions={
          <>
            <CareersLinkActions />
            {can(user, "hr.job_openings:create") ? (
              <Button asChild>
                <Link href="?new=1" scroll={false}>
                  <Plus /> New opening
                </Link>
              </Button>
            ) : null}
          </>
        }
      />

      <StatGrid>
        <StatCard label="Open openings" icon={Briefcase} tone="brand" value={formatNumber(s.open)} hint="Taking applications through their link" />
        <StatCard label="Closed" icon={Lock} tone="default" value={formatNumber(s.closed)} hint="Their candidates stay in the database" />
        <StatCard
          label="Applications this month"
          icon={CalendarPlus}
          tone="info"
          value={formatNumber(s.applicationsThisMonth)}
          hint="Through openings and general applications"
        />
        <StatCard
          label="New applications waiting"
          icon={Inbox}
          tone={s.newWaiting > 0 ? "warning" : "default"}
          value={formatNumber(s.newWaiting)}
          hint={
            canSeeCandidates && s.newWaiting > 0 ? (
              <Link href="/hr/recruitment?status=new" className="hover:underline">
                On open openings, not reviewed yet
              </Link>
            ) : (
              "On open openings, not reviewed yet"
            )
          }
        />
      </StatGrid>

      <OpeningsView data={data} editing={editing} departments={departments} />
    </Page>
  );
}
