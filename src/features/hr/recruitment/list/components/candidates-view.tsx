"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { toast } from "sonner";
import { ArrowDownUp, Copy, ExternalLink, Info, Plus, UserSearch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DataTable, DateRangeFilter, useTableUrl, type FilterDef } from "@/components/data-table";
import { EmptyState } from "@/components/shared/empty-state";
import { formatDate, formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Paginated } from "@/lib/list-params";
import { AVAILABILITY, CANDIDATE_STATUSES } from "@/lib/recruitment";
import { CANDIDATE_SORTS, CANDIDATE_VIEWS, type CandidateSort } from "../../schemas";
import { CandidateStatusBadge, StatusMenu } from "../../components/status";
import type { CandidateFilterOptions, CandidateRow, CandidateView } from "../types";
import { CandidateFlags, candidateName } from "./candidate-badges";

const PROFILE = (id: string) => `/hr/recruitment/candidates/${id}`;
const availabilityLabel = (value: string | null) => AVAILABILITY.find((a) => a.value === value)?.label ?? null;
const Dash = () => <span className="text-muted-foreground/60">-</span>;

/**
 * Clicks inside stay inside: the status menu's dialog is rendered elsewhere in the page, but React
 * still passes its clicks up to the row, which would open the profile.
 */
function StopRowClick({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={className} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {children}
    </div>
  );
}

/** The status of the latest application: a dropdown to change it, or just the badge. */
function StatusCell({ row, canEdit }: { row: CandidateRow; canEdit: boolean }) {
  if (!row.latest || row.anonymised || !canEdit) return <CandidateStatusBadge status={row.latest?.status ?? row.currentStatus} />;
  return (
    <StopRowClick className="inline-flex">
      <StatusMenu applicationId={row.latest.id} status={row.latest.status} position={row.latest.position} canEdit />
    </StopRowClick>
  );
}

function PositionCell({ row }: { row: CandidateRow }) {
  if (!row.latest) return <Dash />;
  const more = Math.max(0, row.positionsCount - 1);
  return (
    <div className="min-w-36 max-w-56">
      <p className="truncate text-sm">{row.latest.position}</p>
      {more > 0 ? <p className="text-xs text-muted-foreground">+{more} more</p> : null}
    </div>
  );
}

/** A card on phones: name, code, position, status, applied date and the next interview. */
function CandidateMobileCard({ row, canEdit }: { row: CandidateRow; canEdit: boolean }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex min-w-0 items-start justify-between gap-2">
        <div className="min-w-0">
          <p className={cn("truncate font-medium", row.anonymised && "text-muted-foreground italic")}>{candidateName(row)}</p>
          <p className="truncate text-xs text-muted-foreground">
            <span className="font-mono">{row.code}</span>
            {row.latest ? <> · {row.latest.position}</> : null}
            {row.positionsCount > 1 ? ` (+${row.positionsCount - 1})` : ""}
          </p>
        </div>
        <StatusCell row={row} canEdit={canEdit} />
      </div>
      <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        <span>Applied {row.lastAppliedAt ? formatDate(row.lastAppliedAt) : "-"}</span>
        {row.nextInterviewAt ? <span className="text-foreground">Interview {formatDateTime(row.nextInterviewAt)}</span> : null}
      </p>
      <CandidateFlags row={row} />
    </div>
  );
}

/** The careers page's full address, to paste into a message or a job post. */
function CopyCareersLink() {
  return (
    <Button
      variant="outline"
      onClick={async () => {
        const url = `${window.location.origin}/careers`;
        try {
          await navigator.clipboard.writeText(url);
          toast.success("Careers page link copied", { description: url });
        } catch {
          toast.error(`Could not copy. The link is ${url}`);
        }
      }}
    >
      <Copy /> Copy careers link
    </Button>
  );
}

/**
 * The candidate records: search, filters, sort and the table (cards on phones). Every filter lives
 * in the URL, so the server renders the matching page and the export takes the same filters.
 */
export function CandidatesView({
  data,
  options,
  view,
  sortBy,
  canCreate,
  canEdit,
}: {
  data: Paginated<CandidateRow>;
  options: CandidateFilterOptions;
  view: CandidateView;
  sortBy: CandidateSort;
  canCreate: boolean;
  canEdit: boolean;
}) {
  const router = useRouter();
  const url = useTableUrl();
  const ifrom = url.get("ifrom");
  const ito = url.get("ito");
  const statusFiltered = url.getList("status").length > 0;

  const columns = useMemo<ColumnDef<CandidateRow>[]>(
    () => [
      {
        id: "candidate",
        meta: { label: "Candidate" },
        header: "Candidate",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const r = row.original;
          const contact = r.email ?? r.phone;
          return (
            <div className="min-w-48 max-w-72 space-y-0.5">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Link
                  href={PROFILE(r.id)}
                  // The row opens the profile too; a modified click (new tab) must not also navigate here.
                  onClick={(e) => e.stopPropagation()}
                  className={cn("truncate font-medium hover:underline", r.anonymised && "text-muted-foreground italic")}
                >
                  {candidateName(r)}
                </Link>
                <CandidateFlags row={r} showConsent={r.archived || r.currentStatus === "on_hold" || r.currentStatus === "rejected"} />
              </p>
              <p className="truncate text-[11px] text-muted-foreground">
                <span className="font-mono">{r.code}</span>
                {contact ? <> · {contact}</> : null}
              </p>
            </div>
          );
        },
      },
      {
        id: "position",
        meta: { label: "Position" },
        header: "Position",
        enableSorting: false,
        cell: ({ row }) => <PositionCell row={row.original} />,
      },
      {
        id: "department",
        meta: { label: "Department" },
        header: "Department",
        enableSorting: false,
        cell: ({ row }) => (row.original.latest?.department ? <span className="whitespace-nowrap text-muted-foreground">{row.original.latest.department}</span> : <Dash />),
      },
      {
        id: "status",
        meta: { label: "Status" },
        header: "Status",
        enableSorting: false,
        cell: ({ row }) => <StatusCell row={row.original} canEdit={canEdit} />,
      },
      {
        id: "applied",
        meta: { label: "Applied" },
        header: "Applied",
        enableSorting: false,
        cell: ({ row }) => (row.original.lastAppliedAt ? <span className="whitespace-nowrap text-muted-foreground">{formatDate(row.original.lastAppliedAt)}</span> : <Dash />),
      },
      {
        id: "interview",
        meta: { label: "Next interview" },
        header: "Next interview",
        enableSorting: false,
        cell: ({ row }) => (row.original.nextInterviewAt ? <span className="whitespace-nowrap">{formatDateTime(row.original.nextInterviewAt)}</span> : <Dash />),
      },
      {
        id: "availability",
        meta: { label: "Availability" },
        header: "Availability",
        enableSorting: false,
        cell: ({ row }) => {
          const label = availabilityLabel(row.original.availability);
          return label ? <span className="whitespace-nowrap text-muted-foreground">{label}</span> : <Dash />;
        },
      },
      {
        id: "updated",
        meta: { label: "Last updated" },
        header: "Last updated",
        enableSorting: false,
        cell: ({ row }) => (row.original.lastActivityAt ? <span className="whitespace-nowrap text-muted-foreground">{formatDate(row.original.lastActivityAt)}</span> : <Dash />),
      },
    ],
    [canEdit],
  );

  const filters: FilterDef[] = useMemo(
    () => [
      { key: "status", title: "Status", options: CANDIDATE_STATUSES.map((s) => ({ value: s.value, label: s.label })) },
      // Typed text may hold commas, which the URL uses between values, so these values are encoded.
      { key: "position", title: "Position", options: options.positions.map((p) => ({ value: encodeURIComponent(p), label: p })) },
      { key: "department", title: "Department", options: options.departments.map((d) => ({ value: encodeURIComponent(d), label: d })) },
      { key: "availability", title: "Availability", options: AVAILABILITY.map((a) => ({ value: a.value, label: a.label })) },
      {
        key: "opening",
        title: "Job opening",
        options: options.openings.map((o) => ({ value: o.id, label: o.status === "closed" ? `${o.title} (closed)` : o.title })),
      },
      { key: "consent", title: "Future openings", options: [{ value: "future", label: "Agreed to be considered" }] },
      { key: "followup", title: "Follow-up", options: [{ value: "due", label: "Due today or earlier" }] },
      { key: "retention", title: "Retention", options: [{ value: "due", label: "Due for review" }] },
    ],
    [options],
  );

  // The view and the interview dates are outside the table's own filters, so its "no candidates yet"
  // message would be wrong while they narrow the list.
  const extraFilter = Boolean(ifrom || ito);
  const emptyState = extraFilter ? undefined : view === "archived" ? (
    <EmptyState icon={UserSearch} title="No archived candidates" description="Candidates you archive from their profile are kept here, with their applications and CVs." />
  ) : (
    <EmptyState
      icon={UserSearch}
      title="No candidates yet"
      description="Share the careers page so people can apply. Their applications appear here on their own. You can also add a candidate by hand."
      action={
        <div className="flex flex-wrap justify-center gap-2">
          {canCreate ? (
            <Button asChild>
              <Link href="?new=1" scroll={false}>
                <Plus /> Add candidate
              </Link>
            </Button>
          ) : null}
          <CopyCareersLink />
          <Button variant="ghost" asChild>
            <a href="/careers" target="_blank" rel="noopener noreferrer">
              <ExternalLink /> Open careers page
            </a>
          </Button>
        </div>
      }
    />
  );

  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label="Which candidates" className="flex flex-wrap items-center gap-2">
        {CANDIDATE_VIEWS.map((v) => {
          const active = v.value === view;
          return (
            <button
              key={v.value}
              type="button"
              aria-pressed={active}
              onClick={() => url.set({ view: v.value === "active" ? null : v.value })}
              className={cn(
                "inline-flex min-h-10 shrink-0 items-center rounded-full border px-3.5 text-sm transition-colors md:min-h-8",
                active ? "border-foreground bg-foreground font-medium text-background" : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {v.value === "archived" ? "Archived and anonymised" : v.label}
            </button>
          );
        })}
      </div>

      {statusFiltered ? (
        <p className="flex items-start gap-1.5 px-1 text-xs text-muted-foreground">
          <Info className="mt-px size-3.5 shrink-0" aria-hidden />
          The status filter looks at every application a candidate has, so someone On hold for an earlier opening is still found after they apply again.
        </p>
      ) : null}

      <DataTable
        id="candidates"
        mode="server"
        columns={columns}
        data={data.rows}
        total={data.total}
        page={data.page}
        pageSize={data.pageSize}
        filters={filters}
        dateRange={{ label: "Applied" }}
        searchPlaceholder="Search name, email, phone, ID…"
        getRowId={(r) => r.id}
        onRowClick={(r) => router.push(PROFILE(r.id))}
        renderMobileRow={(r) => <CandidateMobileCard row={r} canEdit={canEdit} />}
        rowClassName={(r) => (r.archived || r.anonymised ? "bg-muted/20" : undefined)}
        toolbarActions={
          <>
            <DateRangeFilter label="Interview date" from={ifrom} to={ito} onChange={(r) => url.set({ ifrom: r.from, ito: r.to })} />
            <Select
              value={sortBy}
              onValueChange={(v) => url.set({ sort: v === "applied" ? null : v })}
            >
              <SelectTrigger className="w-auto" aria-label="Sort candidates">
                <ArrowDownUp className="size-3.5 opacity-60" aria-hidden />
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {CANDIDATE_SORTS.map((s) => (
                  <SelectItem key={s.value} value={s.value}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        }
        emptyState={emptyState}
      />

    </div>
  );
}
