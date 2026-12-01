"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CalendarClock,
  ChevronDown,
  CircleDot,
  Inbox,
  MapPin,
  Pencil,
  Phone,
  Plus,
  Star,
  Trash2,
  TriangleAlert,
  UserCheck,
  Users,
} from "lucide-react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { StatusBadge, type Tone } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { formatDate } from "@/lib/format";
import { RECRUITMENT_DEPARTMENTS, RECRUITMENT_LIMITS as L, type InterviewOutcome } from "@/lib/recruitment";
import { cn } from "@/lib/utils";
import { CandidateStatusBadge, StatusMenu, statusLabel } from "../../components/status";
import { removeApplicationDocument, removeInterview, saveApplicationRemarks, updateApplicationDetails } from "../actions";
import { receivedLabel, type ApplicationView, type InterviewView } from "../types";
import { InterviewSheet } from "./interview-sheet";
import {
  FileRow,
  InfoRow,
  applicationSourceLabel,
  availabilityLabel,
  formatDateTimeIST,
  modeLabel,
  outcomeLabel,
  safeHref,
  useRunAction,
} from "./parts";
import { UploadButton } from "./upload-button";

const OUTCOME_TONES: Record<InterviewOutcome, Tone> = {
  pending: "info",
  passed: "success",
  failed: "danger",
  no_show: "warning",
  cancelled: "neutral",
};

function SubHeading({ children, actions }: { children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="text-[13px] font-semibold tracking-tight">{children}</h4>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** One application: what was applied for, files, interviews, remarks and the status history. */
export function ApplicationCard({
  application,
  candidateId,
  candidateName,
  canEdit,
  defaultOpen,
}: {
  application: ApplicationView;
  candidateId: string;
  candidateName: string;
  /** Already false for anonymised profiles. */
  canEdit: boolean;
  defaultOpen: boolean;
}) {
  const a = application;
  const [open, setOpen] = useState(defaultOpen);
  const openingHref = a.opening ? `/hr/recruitment?opening=${a.opening.id}` : null;

  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <article className="min-w-0 rounded-xl border bg-card shadow-card" aria-label={`Application for ${a.position}`}>
        <header className="flex flex-wrap items-start gap-x-4 gap-y-3 p-4 sm:p-5">
          <div className="min-w-0 flex-1 basis-60 space-y-1">
            <h3 className="text-[15px] font-semibold tracking-tight [overflow-wrap:anywhere]">{a.position}</h3>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
              {a.department ? <span>{a.department}</span> : null}
              {a.department ? <span aria-hidden>·</span> : null}
              <span>Applied {formatDate(a.appliedAt)}</span>
              <span aria-hidden>·</span>
              <span>{applicationSourceLabel(a.source)}</span>
              {a.opening && openingHref ? (
                <>
                  <span aria-hidden>·</span>
                  <Link href={openingHref} className="text-brand-ink hover:underline">
                    {a.opening.code ? `${a.opening.code} ` : ""}
                    {a.opening.title ?? "Opening"}
                    {a.opening.status === "closed" ? " (closed)" : ""}
                  </Link>
                </>
              ) : null}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {canEdit ? <ApplicationDetailsButton application={a} /> : null}
            <StatusMenu applicationId={a.id} status={a.status} position={a.position} canEdit={canEdit} />
            <CollapsibleTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={open ? "Hide details" : "Show details"}>
                <ChevronDown className={cn("transition-transform", open && "rotate-180")} />
              </Button>
            </CollapsibleTrigger>
          </div>
        </header>

        {!open ? (
          <p className="-mt-2 px-4 pb-4 text-xs text-muted-foreground sm:px-5">
            {[
              a.cv ? "CV" : null,
              a.documents.length ? `${a.documents.length} ${a.documents.length === 1 ? "document" : "documents"}` : null,
              a.interviews.length ? `${a.interviews.length} ${a.interviews.length === 1 ? "interview" : "interviews"}` : null,
              `${a.statusHistory.length} ${a.statusHistory.length === 1 ? "status entry" : "status entries"}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        ) : null}

        <CollapsibleContent>
          <div className="space-y-6 border-t p-4 sm:p-5">
            <ApplicationNotices application={a} />
            <FilesBlock application={a} candidateId={candidateId} canEdit={canEdit} />
            <SubmittedBlock application={a} candidateName={candidateName} />
            <InterviewsBlock application={a} canEdit={canEdit} />
            <RemarksBlock application={a} canEdit={canEdit} />
            <HistoryBlock application={a} />
          </div>
        </CollapsibleContent>
      </article>
    </Collapsible>
  );
}

/** Sets or corrects the position and department (a general application arrives without a department). */
function ApplicationDetailsButton({ application: a }: { application: ApplicationView }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState(a.position);
  const [department, setDepartment] = useState(a.department ?? "");
  const { pending, run } = useRunAction();
  const listId = `departments-${a.id}`;
  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Edit position and department of the application for ${a.position}`}
        onClick={() => {
          setPosition(a.position);
          setDepartment(a.department ?? "");
          setOpen(true);
        }}
      >
        <Pencil />
      </Button>
      <Dialog open={open} onOpenChange={(o) => !pending && setOpen(o)}>
        <DialogContent className="sm:max-w-md">
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => updateApplicationDetails({ applicationId: a.id, position, department: department || undefined }), {
                success: "Application updated",
                onDone: () => setOpen(false),
              });
            }}
          >
            <DialogHeader>
              <DialogTitle>Position and department</DialogTitle>
              <DialogDescription>What this application is for. Both are used by the filters and the export.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor={`position-${a.id}`}>Position</Label>
              <Input id={`position-${a.id}`} value={position} maxLength={L.position} required onChange={(e) => setPosition(e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor={`department-${a.id}`}>Department</Label>
              <Input
                id={`department-${a.id}`}
                value={department}
                maxLength={L.department}
                list={listId}
                placeholder="For example Business development"
                onChange={(e) => setDepartment(e.target.value)}
              />
              <datalist id={listId}>
                {RECRUITMENT_DEPARTMENTS.map((d) => (
                  <option key={d} value={d} />
                ))}
              </datalist>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending || !position.trim()}>
                {pending ? <Spinner /> : null}
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Linked by phone number, and form details that differ from the profile. */
function ApplicationNotices({ application: a }: { application: ApplicationView }) {
  if (a.matchedBy !== "phone" && !a.differences.length) return null;
  return (
    <div className="space-y-2">
      {a.matchedBy === "phone" ? (
        <div role="status" className="flex items-start gap-2.5 rounded-xl border border-warning/30 bg-warning/8 px-3.5 py-3 text-sm">
          <Phone className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <div className="min-w-0">
            <p className="font-medium">Linked by phone number</p>
            <p className="text-muted-foreground">
              This application came with a different email and was added here because the phone number matched. Check that it is the same person.
            </p>
          </div>
        </div>
      ) : null}
      {a.differences.length ? (
        <div role="status" className="flex items-start gap-2.5 rounded-xl border border-info/25 bg-info/5 px-3.5 py-3 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-info" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-medium">Details on this application differ from the profile</p>
            <dl className="mt-1.5 grid gap-1.5">
              {a.differences.map((d) => (
                <div key={d.field} className="grid gap-x-3 sm:grid-cols-[5rem_1fr]">
                  <dt className="text-xs text-muted-foreground">{d.label}</dt>
                  <dd className="min-w-0 text-xs [overflow-wrap:anywhere]">
                    On the form: <span className="font-medium">{d.submitted}</span>
                    <span className="text-muted-foreground"> · Profile: {d.profile ?? "not given"}</span>
                  </dd>
                </div>
              ))}
            </dl>
            <p className="mt-1.5 text-xs text-muted-foreground">The profile was not changed. Edit the personal details if the new ones are right.</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function FilesBlock({ application: a, candidateId, canEdit }: { application: ApplicationView; candidateId: string; canEdit: boolean }) {
  const { pending, run } = useRunAction();
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  const hasResubmissions = a.resubmissions.length > 0;

  return (
    <section className="space-y-3">
      <SubHeading
        actions={
          canEdit ? (
            <>
              <UploadButton candidateId={candidateId} applicationId={a.id} as="cv" label={a.cv ? "Replace CV" : "Upload CV"} />
              <UploadButton candidateId={candidateId} applicationId={a.id} as="document" label="Add document" />
            </>
          ) : null
        }
      >
        CV and documents
      </SubHeading>
      {a.cv || a.documents.length ? (
        <ul className="space-y-2">
          {a.cv ? <FileRow file={a.cv} label="CV" /> : null}
          {a.documents.map((f) => (
            <FileRow
              key={f.id}
              file={f}
              label="Document"
              onRemove={canEdit ? () => setRemoving({ id: f.id, name: f.name }) : undefined}
              removing={pending}
            />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No CV or documents on this application.</p>
      )}
      {a.cv && canEdit ? <p className="text-xs text-muted-foreground">A replaced CV stays here as a document.</p> : null}

      {hasResubmissions ? (
        <div className="space-y-2 rounded-lg border border-dashed p-3">
          <p className="text-xs font-medium">Sent again on the form while in progress</p>
          <ul className="space-y-2">
            {a.resubmissions.map((r, i) => (
              <li key={`${r.at}-${i}`} className="space-y-1.5">
                <p className="text-xs text-muted-foreground">
                  {formatDateTimeIST(r.at)}
                  {r.note ? ` · ${r.note}` : ""}
                </p>
                {r.matchedBy === "phone" ? (
                  <p className="flex items-start gap-1.5 text-xs text-warning">
                    <Phone className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    Linked by phone number only: check that it is the same person.
                  </p>
                ) : null}
                {r.differences.length ? (
                  <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    Typed this time: {r.differences.map((d) => `${d.label.toLowerCase()} ${d.submitted}`).join(", ")} (the profile was not changed)
                  </p>
                ) : null}
                {r.files.length ? (
                  <ul className="space-y-2">
                    {r.files.map((f) => (
                      <FileRow key={f.id} file={f} />
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Remove this document?"
        description={removing ? `${removing.name} is taken off this application and deleted, unless another application of this candidate uses it.` : undefined}
        confirmLabel="Remove"
        onConfirm={() =>
          removing ? run(() => removeApplicationDocument({ applicationId: a.id, fileId: removing.id }), { success: "Document removed" }) : false
        }
      />
    </section>
  );
}

/** Availability for this application, cover note, links and what was typed on the form. */
function SubmittedBlock({ application: a, candidateName }: { application: ApplicationView; candidateName: string }) {
  const href = safeHref(a.links);
  const hasAny = a.availability || a.noticePeriod || a.expectedJoiningDate || a.coverNote || a.links || a.submitted;
  if (!hasAny) return null;
  return (
    <section className="space-y-3">
      <SubHeading>{a.source === "careers_form" ? "Submitted on the form" : "Details of this application"}</SubHeading>
      <dl className="grid gap-3.5 sm:grid-cols-3">
        <InfoRow label="Availability">{availabilityLabel(a.availability)}</InfoRow>
        <InfoRow label="Notice period">{a.noticePeriod}</InfoRow>
        <InfoRow label="Expected joining">{a.expectedJoiningDate ? formatDate(a.expectedJoiningDate) : null}</InfoRow>
        {a.submitted ? (
          <>
            <InfoRow label="Name given">{a.submitted.name ?? candidateName}</InfoRow>
            <InfoRow label="Email given">{a.submitted.email}</InfoRow>
            <InfoRow label="Phone given">{a.submitted.phone}</InfoRow>
            <InfoRow label="City given">{a.submitted.location}</InfoRow>
            {a.submitted.futureConsent !== null ? (
              <InfoRow label="Keep for future openings">
                {a.submitted.futureConsent ? "Ticked on this form" : "Not ticked on this form"}
              </InfoRow>
            ) : null}
          </>
        ) : null}
        {a.links ? (
          <InfoRow label="Link" className="sm:col-span-2">
            {href ? (
              <a href={href} target="_blank" rel="noopener noreferrer" className="text-brand-ink hover:underline">
                {a.links}
              </a>
            ) : (
              a.links
            )}
          </InfoRow>
        ) : null}
        {a.coverNote ? (
          <InfoRow label="Cover note" className="sm:col-span-3">
            <span className="whitespace-pre-line">{a.coverNote}</span>
          </InfoRow>
        ) : null}
      </dl>
    </section>
  );
}

function InterviewsBlock({ application: a, canEdit }: { application: ApplicationView; canEdit: boolean }) {
  const { run } = useRunAction();
  const [editing, setEditing] = useState<InterviewView | "new" | null>(null);
  const [removing, setRemoving] = useState<InterviewView | null>(null);

  return (
    <section className="space-y-3">
      <SubHeading
        actions={
          canEdit ? (
            <Button variant="outline" size="sm" onClick={() => setEditing("new")}>
              <Plus /> Add interview
            </Button>
          ) : null
        }
      >
        Interviews
      </SubHeading>
      {a.interviews.length ? (
        <ul className="space-y-2.5">
          {a.interviews.map((iv) => (
            <li key={iv.id} className="space-y-2 rounded-lg border p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-0.5">
                  <p className="flex items-center gap-1.5 text-sm font-medium">
                    <CalendarClock className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    {formatDateTimeIST(iv.scheduledAt)}
                  </p>
                  <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    <span>{modeLabel(iv.mode)}</span>
                    {iv.interviewers ? (
                      <span className="inline-flex items-center gap-1 [overflow-wrap:anywhere]">
                        <Users className="size-3 shrink-0" aria-hidden /> {iv.interviewers}
                      </span>
                    ) : null}
                    {iv.place ? (
                      <span className="inline-flex min-w-0 items-center gap-1 [overflow-wrap:anywhere]">
                        <MapPin className="size-3 shrink-0" aria-hidden /> {iv.place}
                      </span>
                    ) : null}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <StatusBadge tone={OUTCOME_TONES[iv.outcome]}>{outcomeLabel(iv.outcome)}</StatusBadge>
                  {iv.rating ? (
                    <StatusBadge tone="neutral" icon={<Star className="size-3" aria-hidden />}>
                      {iv.rating}/5
                    </StatusBadge>
                  ) : null}
                  {canEdit ? (
                    <>
                      <Button variant="ghost" size="icon-sm" aria-label="Edit interview" onClick={() => setEditing(iv)}>
                        <Pencil />
                      </Button>
                      <Button variant="ghost" size="icon-sm" aria-label="Remove interview" onClick={() => setRemoving(iv)}>
                        <Trash2 />
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>
              {iv.feedback ? <p className="text-sm whitespace-pre-line [overflow-wrap:anywhere]">{iv.feedback}</p> : <p className="text-xs text-muted-foreground">No feedback yet.</p>}
              {iv.byName ? <p className="text-xs text-muted-foreground">Booked by {iv.byName}</p> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No interviews on this application.</p>
      )}

      {canEdit ? (
        <InterviewSheet
          open={editing !== null}
          onOpenChange={(o) => !o && setEditing(null)}
          applicationId={a.id}
          position={a.position}
          interview={editing && editing !== "new" ? editing : null}
        />
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Remove this interview?"
        description={removing ? `The interview on ${formatDateTimeIST(removing.scheduledAt)} and its feedback are removed from this application.` : undefined}
        confirmLabel="Remove"
        onConfirm={() =>
          removing ? run(() => removeInterview({ applicationId: a.id, interviewId: removing.id }), { success: "Interview removed" }) : false
        }
      />
    </section>
  );
}

function RemarksBlock({ application: a, canEdit }: { application: ApplicationView; canEdit: boolean }) {
  const { pending, run } = useRunAction();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(a.hrRemarks ?? "");
  const id = `remarks-${a.id}`;

  return (
    <section className="space-y-3">
      <SubHeading
        actions={
          canEdit && !editing ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setValue(a.hrRemarks ?? "");
                setEditing(true);
              }}
            >
              <Pencil /> {a.hrRemarks ? "Edit remarks" : "Add remarks"}
            </Button>
          ) : null
        }
      >
        HR remarks
      </SubHeading>
      {editing ? (
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => saveApplicationRemarks({ applicationId: a.id, hrRemarks: value || undefined }), {
              success: "Remarks saved",
              onDone: () => setEditing(false),
            });
          }}
        >
          <Label htmlFor={id} className="sr-only">
            HR remarks
          </Label>
          <Textarea id={id} rows={4} maxLength={L.hrRemarks} value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setEditing(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? <Spinner /> : null}
              Save remarks
            </Button>
          </div>
        </form>
      ) : a.hrRemarks ? (
        <p className="text-sm whitespace-pre-line [overflow-wrap:anywhere]">{a.hrRemarks}</p>
      ) : (
        <p className="text-sm text-muted-foreground">No remarks yet.</p>
      )}
    </section>
  );
}

/** Every status this application had, newest first, with who changed it and why. */
function HistoryBlock({ application: a }: { application: ApplicationView }) {
  if (!a.statusHistory.length) return null;
  return (
    <section className="space-y-3">
      <SubHeading>Status history</SubHeading>
      <ol>
        {a.statusHistory.map((h, i) => {
          const last = i === a.statusHistory.length - 1;
          const Icon = h.from ? CircleDot : a.source === "careers_form" ? Inbox : UserCheck;
          return (
            <li key={`${h.at}-${i}`} className="relative flex gap-3 pb-4 last:pb-0">
              {!last ? <span className="absolute top-7 bottom-0 left-3.5 w-px -translate-x-1/2 bg-border" aria-hidden /> : null}
              <span className="relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Icon className="size-3.5" aria-hidden />
              </span>
              <div className="min-w-0 flex-1 space-y-1 py-0.5">
                {h.from ? (
                  <p className="flex flex-wrap items-center gap-1.5 text-sm" aria-hidden>
                    <CandidateStatusBadge status={h.from} />
                    <ArrowRight className="size-3.5 text-muted-foreground" />
                    <CandidateStatusBadge status={h.to} />
                  </p>
                ) : (
                  <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                    {receivedLabel(a.source)}
                    <CandidateStatusBadge status={h.to} />
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  {formatDateTimeIST(h.at)}
                  {h.byName ? ` · ${h.byName}` : ""}
                </p>
                {h.remarks && (h.from || h.remarks !== receivedLabel(a.source)) ? (
                  <p className="text-sm whitespace-pre-line text-muted-foreground [overflow-wrap:anywhere]">{h.remarks}</p>
                ) : null}
                {h.from ? <span className="sr-only">{`${statusLabel(h.from)} to ${statusLabel(h.to)}`}</span> : null}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
