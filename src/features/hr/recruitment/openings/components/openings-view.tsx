"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { toast } from "sonner";
import { Briefcase, ExternalLink, Link2, Lock, LockOpen, MoreHorizontal, Pencil, Plus, Trash2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { DataTable, DataTableColumnHeader } from "@/components/data-table";
import { EmptyState } from "@/components/shared/empty-state";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { StatusBadge } from "@/components/shared/status-badge";
import { useCan } from "@/components/current-user";
import { EMPLOYMENT_TYPES, labelOf } from "@/lib/constants";
import { formatDate, formatNumber } from "@/lib/format";
import { emitDataChanged } from "@/lib/events";
import type { Paginated } from "@/lib/list-params";
import { deleteOpening, setOpeningStatus } from "../actions";
import type { OpeningDetail, OpeningRow, OpeningSummary, OpeningView } from "../types";
import { OpeningSheet } from "./opening-sheet";
import { OpeningStatusChips } from "./status-chips";
import { careersUrl, copyLink } from "./copy-link";

const plural = (n: number, one: string, many: string) => `${formatNumber(n)} ${n === 1 ? one : many}`;

export function OpeningStatusBadge({ status, className }: { status: OpeningRow["status"]; className?: string }) {
  return (
    <StatusBadge tone={status === "open" ? "success" : "neutral"} className={className}>
      {status === "open" ? "Open" : "Closed"}
    </StatusBadge>
  );
}

/** Where the list sends people to see an opening's candidates. */
const candidatesHref = (id: string) => `/hr/recruitment?opening=${id}`;

/**
 * The job openings list with its new / edit panel (?new=1, ?edit=<id>) and the row actions:
 * copy or open the public link, see the candidates, edit, close or reopen, delete.
 */
export function OpeningsView({
  data,
  editing,
  departments,
}: {
  data: Paginated<OpeningRow> & { summary: OpeningSummary; view: OpeningView };
  /** The opening named by ?edit=, loaded by the page; null when there is none or it no longer exists. */
  editing: OpeningDetail | null;
  departments: string[];
}) {
  const canCreate = useCan("hr.job_openings:create");
  const canEdit = useCan("hr.job_openings:edit");
  const canDelete = useCan("hr.job_openings:delete");
  const canSeeCandidates = useCan("hr.candidates:view");
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [closing, setClosing] = useState<OpeningRow | null>(null);
  const [deleting, setDeleting] = useState<OpeningRow | null>(null);

  const mode: "new" | "edit" | null =
    searchParams.get("new") === "1" && canCreate ? "new" : searchParams.get("edit") && canEdit ? "edit" : null;

  const setPanel = (next: { kind: "new" } | { kind: "edit"; id: string } | null) => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("new");
    params.delete("edit");
    if (next?.kind === "new") params.set("new", "1");
    if (next?.kind === "edit") params.set("edit", next.id);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  async function changeStatus(row: OpeningRow, status: "open" | "closed") {
    const result = await setOpeningStatus({ id: row.id, status });
    if (!result.ok) {
      toast.error(result.error);
      return false;
    }
    toast.success(status === "closed" ? `${row.code} closed` : `${row.code} reopened`, {
      description: status === "closed" ? "Its link no longer takes applications. Its candidates stay in the database." : "Its link takes applications again.",
    });
    emitDataChanged();
    return true;
  }

  async function remove(row: OpeningRow) {
    const result = await deleteOpening({ id: row.id });
    if (!result.ok) {
      toast.error(result.error);
      return false;
    }
    toast.success(`${row.code} deleted`);
    emitDataChanged();
    return true;
  }

  const menu = (row: OpeningRow) => (
    <RowActions
      row={row}
      canEdit={canEdit}
      canDelete={canDelete}
      canSeeCandidates={canSeeCandidates}
      onEdit={() => setPanel({ kind: "edit", id: row.id })}
      onClose={() => setClosing(row)}
      onReopen={() => void changeStatus(row, "open")}
      onDelete={() => setDeleting(row)}
    />
  );

  const columns = useMemo<ColumnDef<OpeningRow>[]>(
    () => [
      {
        id: "title",
        accessorKey: "title",
        meta: { label: "Opening" },
        header: ({ column }) => <DataTableColumnHeader column={column} title="Opening" />,
        cell: ({ row }) => (
          <div className="flex min-w-48 max-w-80 items-center gap-3">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-surface text-muted-foreground">
              <Briefcase className="size-4" />
            </span>
            <div className="min-w-0">
              <p className="truncate font-medium">{row.original.title}</p>
              <p className="truncate font-mono text-[11px] text-muted-foreground">{row.original.code}</p>
            </div>
          </div>
        ),
        enableHiding: false,
      },
      {
        id: "department",
        meta: { label: "Department" },
        header: "Department",
        enableSorting: false,
        cell: ({ row }) => <Muted value={row.original.department} />,
      },
      {
        id: "location",
        meta: { label: "Location" },
        header: "Location",
        enableSorting: false,
        cell: ({ row }) => <Muted value={row.original.location} />,
      },
      {
        id: "employmentType",
        meta: { label: "Type" },
        header: "Type",
        enableSorting: false,
        cell: ({ row }) => <span className="whitespace-nowrap text-muted-foreground">{labelOf(EMPLOYMENT_TYPES, row.original.employmentType)}</span>,
      },
      {
        id: "status",
        meta: { label: "Status" },
        header: "Status",
        enableSorting: false,
        cell: ({ row }) => <OpeningStatusBadge status={row.original.status} />,
      },
      {
        id: "applications",
        meta: { label: "Applications" },
        header: "Applications",
        enableSorting: false,
        cell: ({ row }) => <ApplicationsCell row={row.original} linked={canSeeCandidates} />,
      },
      {
        id: "openedAt",
        accessorKey: "openedAt",
        meta: { label: "Opened on" },
        header: ({ column }) => <DataTableColumnHeader column={column} title="Opened on" />,
        cell: ({ row }) => <span className="whitespace-nowrap text-muted-foreground">{row.original.openedAt ? formatDate(row.original.openedAt) : "-"}</span>,
      },
      {
        id: "closedAt",
        accessorKey: "closedAt",
        meta: { label: "Closed on" },
        header: ({ column }) => <DataTableColumnHeader column={column} title="Closed on" />,
        cell: ({ row }) => <span className="whitespace-nowrap text-muted-foreground">{row.original.closedAt ? formatDate(row.original.closedAt) : "-"}</span>,
      },
      {
        id: "actions",
        meta: { align: "right", className: "w-12" },
        header: () => <span className="sr-only">Actions</span>,
        enableHiding: false,
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
            {menu(row.original)}
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searchParams, canEdit, canDelete, canSeeCandidates],
  );

  const s = data.summary;
  const emptyState =
    s.open + s.closed === 0 ? (
      <EmptyState
        icon={Briefcase}
        title="No openings yet"
        description="Add an opening, then share its public link. Everyone who applies lands in Candidates."
        action={
          canCreate ? (
            <Button onClick={() => setPanel({ kind: "new" })}>
              <Plus /> New opening
            </Button>
          ) : undefined
        }
      />
    ) : data.view === "open" ? (
      <EmptyState
        icon={Briefcase}
        title="No open openings"
        description={`${plural(s.closed, "opening is", "openings are")} closed. Reopen one or add a new opening. The general careers page still takes applications.`}
        action={
          canCreate ? (
            <Button onClick={() => setPanel({ kind: "new" })}>
              <Plus /> New opening
            </Button>
          ) : undefined
        }
      />
    ) : (
      <EmptyState icon={Briefcase} title="No closed openings" description="Openings you close show here, with their applications." />
    );

  return (
    <>
      <OpeningStatusChips view={data.view} counts={{ open: s.open, closed: s.closed }} />
      <DataTable
        id="job-openings"
        mode="server"
        columns={columns}
        data={data.rows}
        total={data.total}
        page={data.page}
        pageSize={data.pageSize}
        searchPlaceholder="Search title, department, code…"
        getRowId={(r) => r.id}
        renderMobileRow={(r) => <OpeningMobileCard row={r} menu={menu(r)} linked={canSeeCandidates} />}
        initialHidden={data.view === "open" ? ["closedAt"] : []}
        emptyState={emptyState}
      />

      <OpeningSheet mode={mode} editing={mode === "edit" ? editing : null} departments={departments} onClose={() => setPanel(null)} />

      <ConfirmDialog
        open={closing !== null}
        onOpenChange={(o) => !o && setClosing(null)}
        title="Close this opening?"
        description={
          closing
            ? [
                `${closing.code} ${closing.title} stops taking applications through its link.`,
                closing.applications ? `Its ${plural(closing.applications, "application", "applications")} and their candidates stay in the database.` : null,
                "You can reopen it later.",
              ]
                .filter(Boolean)
                .join(" ")
            : undefined
        }
        confirmLabel="Close opening"
        destructive={false}
        onConfirm={() => (closing ? changeStatus(closing, "closed") : false)}
      />

      {deleting && deleting.applications > 0 ? (
        <KeptDialog row={deleting} canClose={canEdit && deleting.status === "open"} onCloseOpening={() => setClosing(deleting)} onDone={() => setDeleting(null)} />
      ) : (
        <ConfirmDialog
          open={deleting !== null}
          onOpenChange={(o) => !o && setDeleting(null)}
          title="Delete this opening?"
          description={deleting ? `${deleting.code} ${deleting.title} has no applications. It and its public link are removed.` : undefined}
          onConfirm={() => (deleting ? remove(deleting) : false)}
        />
      )}
    </>
  );
}

function Muted({ value }: { value: string | null }) {
  return value ? <span className="whitespace-nowrap text-muted-foreground">{value}</span> : <span className="text-muted-foreground/60">-</span>;
}

function ApplicationsCell({ row, linked }: { row: OpeningRow; linked: boolean }) {
  const count = <span className="tabular font-medium">{formatNumber(row.applications)}</span>;
  return (
    <div className="flex items-center gap-2 whitespace-nowrap">
      {linked && row.applications > 0 ? (
        <Link href={candidatesHref(row.id)} className="hover:underline" aria-label={`${plural(row.applications, "application", "applications")}, see the candidates`}>
          {count}
        </Link>
      ) : (
        count
      )}
      {row.newApplications > 0 ? (
        <StatusBadge tone="info" className="h-5 px-2 text-[11px]">
          {formatNumber(row.newApplications)} new
        </StatusBadge>
      ) : null}
    </div>
  );
}

function OpeningMobileCard({ row, menu, linked }: { row: OpeningRow; menu: React.ReactNode; linked: boolean }) {
  const details = [row.department, row.location, labelOf(EMPLOYMENT_TYPES, row.employmentType)].filter(Boolean).join(" · ");
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-medium [overflow-wrap:anywhere]">{row.title}</p>
          <p className="truncate text-xs text-muted-foreground">
            <span className="font-mono">{row.code}</span>
            {details ? ` · ${details}` : null}
          </p>
        </div>
        <div className="-mt-1 -mr-2 shrink-0">{menu}</div>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
        <OpeningStatusBadge status={row.status} className="h-5 px-2 text-[11px]" />
        {linked && row.applications > 0 ? (
          <Link href={candidatesHref(row.id)} className="text-xs text-muted-foreground underline-offset-2 hover:underline">
            {plural(row.applications, "application", "applications")}
          </Link>
        ) : (
          <span className="text-xs text-muted-foreground">{plural(row.applications, "application", "applications")}</span>
        )}
        {row.newApplications > 0 ? (
          <StatusBadge tone="info" className="h-5 px-2 text-[11px]">
            {formatNumber(row.newApplications)} new
          </StatusBadge>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        {row.openedAt ? `Opened ${formatDate(row.openedAt)}` : null}
        {row.closedAt ? ` · Closed ${formatDate(row.closedAt)}` : null}
      </p>
    </div>
  );
}

function RowActions({
  row,
  canEdit,
  canDelete,
  canSeeCandidates,
  onEdit,
  onClose,
  onReopen,
  onDelete,
}: {
  row: OpeningRow;
  canEdit: boolean;
  canDelete: boolean;
  canSeeCandidates: boolean;
  onEdit: () => void;
  onClose: () => void;
  onReopen: () => void;
  onDelete: () => void;
}) {
  const closedNote = row.status === "closed" ? "This opening is closed, so the link does not take applications until you reopen it." : undefined;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${row.title}`} className="max-md:size-9">
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="font-mono text-xs">{row.code}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void copyLink(careersUrl(row.slug), closedNote)}>
          <Link2 /> Copy application link
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href={`/careers/${encodeURIComponent(row.slug)}`} target="_blank" rel="noopener noreferrer">
            <ExternalLink /> Open public page
          </a>
        </DropdownMenuItem>
        {canSeeCandidates ? (
          <DropdownMenuItem asChild>
            <Link href={candidatesHref(row.id)}>
              <Users /> View candidates
            </Link>
          </DropdownMenuItem>
        ) : null}
        {canEdit ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onEdit}>
              <Pencil /> Edit
            </DropdownMenuItem>
            {row.status === "open" ? (
              <DropdownMenuItem onSelect={onClose}>
                <Lock /> Close opening
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onSelect={onReopen}>
                <LockOpen /> Reopen
              </DropdownMenuItem>
            )}
          </>
        ) : null}
        {canDelete ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={onDelete}>
              <Trash2 /> Delete
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Shown instead of the delete confirmation for an opening with applications: it is kept, and can be closed. */
function KeptDialog({ row, canClose, onCloseOpening, onDone }: { row: OpeningRow; canClose: boolean; onCloseOpening: () => void; onDone: () => void }) {
  return (
    <AlertDialog open onOpenChange={(o) => !o && onDone()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>This opening is kept</AlertDialogTitle>
          <AlertDialogDescription>
            {row.code} {row.title} has {plural(row.applications, "application", "applications")}. Openings with applications are kept so that every
            candidate&apos;s history stays complete.
            {row.status === "open" ? " Close it instead to stop new applications." : " It is already closed, so it takes no new applications."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          {canClose ? (
            <>
              <Button variant="outline" onClick={onDone}>
                Cancel
              </Button>
              <AlertDialogAction
                onClick={() => {
                  onDone();
                  onCloseOpening();
                }}
              >
                Close opening
              </AlertDialogAction>
            </>
          ) : (
            <AlertDialogAction onClick={onDone}>OK</AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
