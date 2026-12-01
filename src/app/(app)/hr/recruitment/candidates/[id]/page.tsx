import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Page } from "@/components/shared/page";
import { NoAccess } from "@/components/shared/no-access";
import { can, requireUser } from "@/server/auth/session";
import { getCandidateProfile, getOpeningOptions } from "@/features/hr/recruitment/profile/queries";
import { ActivitySection } from "@/features/hr/recruitment/profile/components/activity-section";
import { ApplicationsSection } from "@/features/hr/recruitment/profile/components/applications-section";
import { CommunicationSection } from "@/features/hr/recruitment/profile/components/communication-section";
import { ConsentSection } from "@/features/hr/recruitment/profile/components/consent-section";
import { DetailsSection } from "@/features/hr/recruitment/profile/components/details-section";
import { NewApplicationSheet } from "@/features/hr/recruitment/profile/components/new-application-sheet";
import { ProfileBanners } from "@/features/hr/recruitment/profile/components/profile-banners";
import { ProfileHeader } from "@/features/hr/recruitment/profile/components/profile-header";

// A fixed title: the person's name never ends up in browser tabs or history.
export const metadata: Metadata = { title: "Candidate" };

const OBJECT_ID = /^[a-f\d]{24}$/i;

export default async function CandidateProfilePage({ params }: PageProps<"/hr/recruitment/candidates/[id]">) {
  // Every page checks the session itself: client navigations can skip the layout's check.
  const user = await requireUser();
  if (!can(user, "hr.candidates:view")) return <NoAccess eyebrow="HR" title="Candidate" />;
  const { id } = await params;
  if (!OBJECT_ID.test(id)) notFound();
  const data = await getCandidateProfile(id, user);
  if (!data) notFound();
  const { profile, activity } = data;

  // Anonymised profiles are read-only; only deleting permanently stays possible.
  const readOnly = Boolean(profile.anonymisedAt);
  const canCreate = !readOnly && can(user, "hr.candidates:create");
  const canEdit = !readOnly && can(user, "hr.candidates:edit");
  const canDelete = can(user, "hr.candidates:delete");
  const openings = canCreate ? await getOpeningOptions() : [];
  const latest = profile.applications[0];

  return (
    <Page>
      <ProfileHeader
        candidate={{
          id: profile.id,
          code: profile.code,
          name: profile.name,
          status: profile.currentStatus,
          latest: latest ? { id: latest.id, position: latest.position, status: latest.status } : null,
          applicationsCount: profile.applications.length,
          archived: Boolean(profile.archivedAt),
          anonymised: readOnly,
        }}
        canCreate={canCreate}
        canEdit={canEdit}
        canDelete={canDelete}
      />
      <ProfileBanners profile={profile} canEdit={canEdit} />

      {/* Desktop: the applications and the logs on the left, the person on the right. Phones: one column, the person first. */}
      <div className="grid min-w-0 gap-5 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(300px,380px)] lg:items-start">
        <aside className="min-w-0 space-y-5 sm:space-y-6 lg:order-last" aria-label="The candidate">
          <DetailsSection profile={profile} canEdit={canEdit} />
          <ConsentSection profile={profile} canEdit={canEdit} />
        </aside>
        <div className="min-w-0 space-y-5 sm:space-y-6">
          <ApplicationsSection profile={profile} canEdit={canEdit} canCreate={canCreate} />
          <CommunicationSection profile={profile} canEdit={canEdit} followUpDue={profile.followUpDue} />
          <ActivitySection items={activity} />
        </div>
      </div>

      {canCreate ? (
        <NewApplicationSheet candidateId={profile.id} code={profile.code} openings={openings} hasCv={profile.hasCv} archived={Boolean(profile.archivedAt)} />
      ) : null}
    </Page>
  );
}
