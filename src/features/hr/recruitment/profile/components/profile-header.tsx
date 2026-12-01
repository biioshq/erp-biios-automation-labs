"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, ArrowLeft, Eraser, MessageSquarePlus, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { StatusBadge } from "@/components/shared/status-badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { CandidateStatus } from "@/lib/recruitment";
import { CandidateStatusBadge, StatusMenu } from "../../components/status";
import { anonymiseCandidate, archiveCandidate, deleteCandidate, restoreCandidate } from "../actions";
import { ConfirmCodeDialog } from "./confirm-code-dialog";
import { useRunAction } from "./parts";

export type HeaderCandidate = {
  id: string;
  code: string;
  name: string;
  status: CandidateStatus;
  latest: { id: string; position: string; status: CandidateStatus } | null;
  applicationsCount: number;
  archived: boolean;
  anonymised: boolean;
};

/**
 * Back link, name, code, current status (changeable on the latest application) and the actions on
 * the whole candidate. Anonymised profiles show only Delete.
 */
export function ProfileHeader({
  candidate,
  canCreate,
  canEdit,
  canDelete,
}: {
  candidate: HeaderCandidate;
  /** Already false for anonymised profiles. */
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const router = useRouter();
  const { pending, run } = useRunAction();
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [anonymiseOpen, setAnonymiseOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const c = candidate;

  return (
    <div className="space-y-4">
      <Link href="/hr/recruitment" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground">
        <ArrowLeft className="size-3.5" aria-hidden /> All candidates
      </Link>
      <div className="flex flex-col gap-3 sm:gap-4 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0 space-y-1.5">
          <p className="eyebrow">Candidates</p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h1 className="min-w-0 text-[22px] leading-tight font-semibold tracking-[-0.015em] text-balance [overflow-wrap:anywhere] sm:text-2xl md:text-[28px]">
              {c.name}
            </h1>
            <StatusBadge tone="neutral" dot={false} className="font-mono">
              {c.code}
            </StatusBadge>
            {c.latest && canEdit ? (
              <StatusMenu applicationId={c.latest.id} status={c.latest.status} position={c.latest.position} canEdit />
            ) : c.applicationsCount ? (
              <CandidateStatusBadge status={c.status} />
            ) : null}
            {c.archived && !c.anonymised ? (
              <StatusBadge tone="neutral" icon={<Archive className="size-3" aria-hidden />}>
                Archived
              </StatusBadge>
            ) : null}
            {c.anonymised ? <StatusBadge tone="neutral">Anonymised</StatusBadge> : null}
          </div>
          {c.latest ? (
            <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
              Latest application: {c.latest.position}
              {c.applicationsCount > 1 ? ` · ${c.applicationsCount} applications in all` : ""}
            </p>
          ) : null}
        </div>

        {canCreate || canEdit || canDelete ? (
          <div className="flex w-full flex-wrap items-center gap-2 max-sm:[&>*]:flex-[1_1_calc(50%-0.25rem)] md:w-auto md:shrink-0 md:justify-end">
            {canEdit ? (
              <Button asChild variant="outline">
                <Link href="?log=1" scroll={false}>
                  <MessageSquarePlus /> Log communication
                </Link>
              </Button>
            ) : null}
            {canEdit ? (
              c.archived ? (
                <Button
                  variant="outline"
                  disabled={pending}
                  onClick={() => run(() => restoreCandidate({ id: c.id }), { success: "Candidate restored to the active list" })}
                >
                  <ArchiveRestore /> Restore
                </Button>
              ) : (
                <Button variant="outline" onClick={() => setArchiveOpen(true)} disabled={pending}>
                  <Archive /> Archive
                </Button>
              )
            ) : null}
            {canCreate ? (
              <Button asChild>
                <Link href="?apply=1" scroll={false}>
                  <Plus /> New application
                </Link>
              </Button>
            ) : null}
            {canDelete ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" aria-label="More actions" className="max-sm:!flex-none">
                    <MoreHorizontal /> <span className="sm:sr-only">More</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuLabel>Remove personal data</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {!c.anonymised ? (
                    <DropdownMenuItem onSelect={() => setAnonymiseOpen(true)}>
                      <Eraser /> Anonymise
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem variant="destructive" onSelect={() => setDeleteOpen(true)}>
                    <Trash2 /> Delete permanently
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        ) : null}
      </div>

      <ConfirmDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        title={`Archive ${c.code}?`}
        description="The candidate leaves the active list and the figures on the cards. Nothing is removed: the profile, applications, CVs and history stay, and you can restore it at any time."
        confirmLabel="Archive"
        destructive={false}
        onConfirm={() => run(() => archiveCandidate({ id: c.id }), { success: "Candidate archived" })}
      />

      <ConfirmCodeDialog
        open={anonymiseOpen}
        onOpenChange={setAnonymiseOpen}
        code={c.code}
        title="Anonymise this candidate?"
        confirmLabel="Anonymise"
        description={
          <>
            <p>
              This removes the name, email, phone number, location, links and notes, every CV and document (the files themselves), and all
              free text: remarks, interview feedback, interviewers, communication summaries, cover notes and what was typed on the form.
            </p>
            <p>Statuses, dates, positions and departments stay, so the figures stay right. The profile becomes read-only.</p>
            <p className="font-medium text-foreground">This cannot be undone.</p>
          </>
        }
        onConfirm={(typed) => run(() => anonymiseCandidate({ id: c.id, confirm: typed }), { success: "Candidate anonymised" })}
      />

      <ConfirmCodeDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        code={c.code}
        title="Delete this candidate permanently?"
        confirmLabel="Delete permanently"
        description={
          <>
            <p>
              This removes the profile, {c.applicationsCount === 1 ? "its application" : `all ${c.applicationsCount} applications`}, every CV and
              document, interviews, communication and status history. The candidate also drops out of every count.
            </p>
            {!c.anonymised ? <p>To remove the personal data but keep the figures, anonymise instead.</p> : null}
            <p className="font-medium text-foreground">This cannot be undone.</p>
          </>
        }
        onConfirm={(typed) =>
          run(() => deleteCandidate({ id: c.id, confirm: typed }), {
            success: `${c.code} deleted`,
            refresh: false,
            onDone: () => router.push("/hr/recruitment"),
          })
        }
      />
    </div>
  );
}
