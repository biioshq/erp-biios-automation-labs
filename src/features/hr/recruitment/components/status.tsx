"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronDown } from "lucide-react";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { emitDataChanged } from "@/lib/events";
import { cn } from "@/lib/utils";
import {
  CANDIDATE_STATUSES,
  INTERVIEW_MODES,
  RECRUITMENT_LIMITS as L,
  STATUS_TONES,
  type CandidateStatus,
  type InterviewMode,
} from "@/lib/recruitment";
import { changeApplicationStatus } from "../actions";

export const statusLabel = (status: CandidateStatus | string | null | undefined) =>
  CANDIDATE_STATUSES.find((s) => s.value === status)?.label ?? (status ? String(status) : "");

/** A candidate or application status, in its colour. */
export function CandidateStatusBadge({ status, className }: { status: CandidateStatus; className?: string }) {
  return (
    <StatusBadge tone={STATUS_TONES[status] ?? "neutral"} className={className}>
      {statusLabel(status)}
    </StatusBadge>
  );
}

/**
 * Changes one application's status: the new status, optional remarks and, for "Interview scheduled",
 * an optional interview booked in the same step. The server records the previous and new status,
 * the time and who changed it.
 */
export function StatusChangeDialog({
  applicationId,
  current,
  position,
  initialTo,
  open,
  onOpenChange,
  onChanged,
}: {
  applicationId: string;
  current: CandidateStatus;
  /** Shown in the description, e.g. "Site engineer". */
  position?: string | null;
  initialTo?: CandidateStatus | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged?: (status: CandidateStatus) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open ? (
          <StatusChangeForm
            key={`${applicationId}:${current}:${initialTo ?? ""}`}
            applicationId={applicationId}
            current={current}
            position={position}
            initialTo={initialTo}
            onDone={(status) => {
              onOpenChange(false);
              onChanged?.(status);
            }}
            onCancel={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function StatusChangeForm({
  applicationId,
  current,
  position,
  initialTo,
  onDone,
  onCancel,
}: {
  applicationId: string;
  current: CandidateStatus;
  position?: string | null;
  initialTo?: CandidateStatus | null;
  onDone: (status: CandidateStatus) => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [to, setTo] = useState<CandidateStatus | "">(initialTo && initialTo !== current ? initialTo : "");
  const [remarks, setRemarks] = useState("");
  const [interviewAt, setInterviewAt] = useState("");
  const [mode, setMode] = useState<InterviewMode>("in_person");
  const [interviewers, setInterviewers] = useState("");
  const [place, setPlace] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    if (!to) {
      setError("Choose the new status.");
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await changeApplicationStatus({
        applicationId,
        from: current,
        to,
        remarks: remarks || undefined,
        interview:
          to === "interview_scheduled" && interviewAt
            ? { scheduledAt: interviewAt, mode, interviewers: interviewers || undefined, place: place || undefined }
            : undefined,
      });
      if (!result.ok) {
        setError(result.error);
        toast.error(result.error);
        return;
      }
      toast.success(`Status changed to ${statusLabel(to)}`);
      emitDataChanged();
      router.refresh();
      onDone(to);
    });
  };

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>Change status</DialogTitle>
        <DialogDescription>
          {position ? `Application for ${position}. ` : ""}Now: {statusLabel(current)}. The change is saved in the history with your name and the time.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-2">
        <Label htmlFor="status-to">New status</Label>
        <Select value={to} onValueChange={(v) => setTo(v as CandidateStatus)}>
          <SelectTrigger id="status-to" className="w-full">
            <SelectValue placeholder="Choose a status" />
          </SelectTrigger>
          <SelectContent>
            {CANDIDATE_STATUSES.filter((s) => s.value !== current).map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {to === "interview_scheduled" ? (
        <fieldset className="grid gap-3 rounded-lg border p-3">
          <legend className="px-1 text-xs font-medium text-muted-foreground">Interview (optional, can be added later)</legend>
          <div className="grid gap-2">
            <Label htmlFor="status-interview-at">Date and time</Label>
            <Input id="status-interview-at" type="datetime-local" value={interviewAt} onChange={(e) => setInterviewAt(e.target.value)} />
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="status-interview-mode">Mode</Label>
              <Select value={mode} onValueChange={(v) => setMode(v as InterviewMode)}>
                <SelectTrigger id="status-interview-mode" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {INTERVIEW_MODES.map((m) => (
                    <SelectItem key={m.value} value={m.value}>
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="status-interviewers">Interviewers</Label>
              <Input
                id="status-interviewers"
                value={interviewers}
                maxLength={L.interviewers}
                placeholder="Names"
                onChange={(e) => setInterviewers(e.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="status-place">Place or meeting link</Label>
            <Input id="status-place" value={place} maxLength={L.place} onChange={(e) => setPlace(e.target.value)} />
          </div>
        </fieldset>
      ) : null}

      <div className="grid gap-2">
        <Label htmlFor="status-remarks">Remarks (optional)</Label>
        <Textarea
          id="status-remarks"
          value={remarks}
          maxLength={L.remarks}
          rows={3}
          placeholder="Why the status changed, what was agreed"
          onChange={(e) => setRemarks(e.target.value)}
        />
      </div>

      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || !to}>
          {pending ? <Spinner /> : null}
          Change status
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * The status as a dropdown: shows the badge, lists the other statuses, and opens the change dialog for
 * the one picked. Read-only (just the badge) without `canEdit`.
 */
export function StatusMenu({
  applicationId,
  status,
  position,
  canEdit,
  className,
  onChanged,
}: {
  applicationId: string;
  status: CandidateStatus;
  position?: string | null;
  canEdit: boolean;
  className?: string;
  onChanged?: (status: CandidateStatus) => void;
}) {
  const [target, setTarget] = useState<CandidateStatus | null>(null);
  if (!canEdit) return <CandidateStatusBadge status={status} className={className} />;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className={cn("inline-flex items-center gap-1 rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", className)}
            aria-label={`Status: ${statusLabel(status)}. Change status`}
            onClick={(e) => e.stopPropagation()}
          >
            <CandidateStatusBadge status={status} />
            <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" onClick={(e) => e.stopPropagation()}>
          <DropdownMenuLabel>Change status to</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {CANDIDATE_STATUSES.filter((s) => s.value !== status).map((s) => (
            <DropdownMenuItem key={s.value} onSelect={() => setTarget(s.value)}>
              <span className={cn("size-1.5 rounded-full", DOT[STATUS_TONES[s.value]])} aria-hidden />
              {s.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <StatusChangeDialog
        applicationId={applicationId}
        current={status}
        position={position}
        initialTo={target}
        open={target !== null}
        onOpenChange={(o) => !o && setTarget(null)}
        onChanged={onChanged}
      />
    </>
  );
}

const DOT: Record<(typeof STATUS_TONES)[CandidateStatus], string> = {
  neutral: "bg-muted-foreground",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
  brand: "bg-brand",
  violet: "bg-chart-4",
};
