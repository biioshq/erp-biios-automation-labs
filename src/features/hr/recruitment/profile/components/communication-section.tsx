"use client";

import { useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useForm, type Control } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import type { z } from "zod";
import { CalendarCheck, Mail, MessageCircle, MessageSquarePlus, MoreHorizontal, Pencil, Phone, Trash2, Users } from "lucide-react";
import { Section } from "@/components/shared/page";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FormSheet, FormSheetBody, FormSheetFooter } from "@/components/shared/form-sheet";
import { DateField, SelectField, TextareaField } from "@/components/forms/fields";
import { formValidation } from "@/components/forms/form-options";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { applyFieldErrors } from "@/lib/action-result";
import { toDateInput } from "@/lib/dates";
import { emitDataChanged } from "@/lib/events";
import { formatDate } from "@/lib/format";
import { COMMUNICATION_METHODS, type CommunicationMethod } from "@/lib/recruitment";
import { cn } from "@/lib/utils";
import { communicationSchema, toDateTimeInput, type CommunicationInput } from "../../schemas";
import { removeCommunication, saveCommunication } from "../actions";
import type { CandidateProfile, CommunicationView } from "../types";
import { DateTimeField, InfoRow, Muted, formatDateTimeIST, methodLabel, useRunAction } from "./parts";

const METHOD_ICONS: Record<CommunicationMethod, React.ComponentType<{ className?: string }>> = {
  email: Mail,
  phone: Phone,
  whatsapp: MessageCircle,
  in_person: Users,
  other: MessageSquarePlus,
};

/**
 * The communication log: last contact and next follow-up on top, then every conversation, newest
 * first. "Log communication" in the header opens the sheet through ?log=1.
 */
export function CommunicationSection({ profile, canEdit, followUpDue }: { profile: CandidateProfile; canEdit: boolean; followUpDue: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const urlOpen = canEdit && searchParams.get("log") === "1";
  const [editing, setEditing] = useState<CommunicationView | null>(null);
  const [removing, setRemoving] = useState<CommunicationView | null>(null);
  const [adding, setAdding] = useState(false);
  const { run } = useRunAction();
  const p = profile;
  const anonymised = Boolean(p.anonymisedAt);

  const open = urlOpen || adding || editing !== null;
  const close = () => {
    setAdding(false);
    setEditing(null);
    if (urlOpen) {
      const params = new URLSearchParams(searchParams.toString());
      params.delete("log");
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }
  };

  return (
    <Section
      title="Communication and follow-up"
      description={anonymised ? "Summaries and follow-up notes were removed when the profile was anonymised." : undefined}
      actions={
        canEdit ? (
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
            <MessageSquarePlus /> Log communication
          </Button>
        ) : null
      }
    >
      <dl className="mb-4 grid grid-cols-2 gap-3 rounded-lg bg-muted/40 p-3">
        <InfoRow label="Last contacted">{p.lastContactedAt ? formatDate(p.lastContactedAt) : <Muted>Never</Muted>}</InfoRow>
        <InfoRow label="Next follow-up">
          {p.nextFollowUpAt ? (
            <span className={cn("inline-flex items-center gap-1.5", followUpDue && "font-medium text-warning")}>
              <CalendarCheck className="size-3.5 shrink-0" aria-hidden />
              {formatDate(p.nextFollowUpAt)}
              {followUpDue ? " (due)" : ""}
            </span>
          ) : (
            <Muted>None planned</Muted>
          )}
        </InfoRow>
      </dl>

      {p.communications.length ? (
        <ol className="space-y-2.5">
          {p.communications.map((c) => {
            const Icon = METHOD_ICONS[c.method] ?? MessageSquarePlus;
            return (
              <li key={c.id} className="flex gap-3 rounded-lg border p-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-info/12 text-info">
                  <Icon className="size-4" aria-hidden />
                </span>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{methodLabel(c.method)}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatDateTimeIST(c.at)}
                        {c.byName ? ` · ${c.byName}` : ""}
                      </p>
                    </div>
                    {canEdit ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label="Communication actions">
                            <MoreHorizontal />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => setEditing(c)}>
                            <Pencil /> Edit
                          </DropdownMenuItem>
                          <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(c)}>
                            <Trash2 /> Remove
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : null}
                  </div>
                  {c.summary ? <p className="text-sm whitespace-pre-line [overflow-wrap:anywhere]">{c.summary}</p> : null}
                  {c.nextFollowUpAt || c.followUpRemarks ? (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs text-muted-foreground">
                      {c.nextFollowUpAt ? (
                        <StatusBadge tone="info" icon={<CalendarCheck className="size-3" aria-hidden />}>
                          Follow up {formatDate(c.nextFollowUpAt)}
                        </StatusBadge>
                      ) : null}
                      {c.followUpRemarks ? <span className="[overflow-wrap:anywhere]">{c.followUpRemarks}</span> : null}
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="text-sm text-muted-foreground">No communication logged yet.</p>
      )}

      {canEdit ? (
        <FormSheet
          open={open}
          onOpenChange={(o) => !o && close()}
          title={editing ? "Edit communication" : "Log communication"}
          description={`${p.code}. Times are India time (IST).`}
        >
          {open ? <CommunicationForm key={editing?.id ?? "new"} candidateId={p.id} entry={editing} onDone={close} /> : null}
        </FormSheet>
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Remove this communication?"
        description={removing ? `The ${methodLabel(removing.method).toLowerCase()} entry of ${formatDateTimeIST(removing.at)} is removed from the log.` : undefined}
        confirmLabel="Remove"
        onConfirm={() =>
          removing ? run(() => removeCommunication({ candidateId: p.id, communicationId: removing.id }), { success: "Communication removed" }) : false
        }
      />
    </Section>
  );
}

function CommunicationForm({ candidateId, entry, onDone }: { candidateId: string; entry: CommunicationView | null; onDone: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [now] = useState(() => new Date());
  const form = useForm<CommunicationInput, unknown, z.output<typeof communicationSchema>>({
    resolver: zodResolver(communicationSchema),
    defaultValues: {
      candidateId,
      communicationId: entry?.id ?? "",
      at: toDateTimeInput(entry?.at ?? now),
      method: entry?.method ?? "phone",
      summary: entry?.summary ?? "",
      nextFollowUpAt: toDateInput(entry?.nextFollowUpAt),
      followUpRemarks: entry?.followUpRemarks ?? "",
    },
    ...formValidation,
  });
  const control = form.control as unknown as Control<CommunicationInput>;

  const submit = form.handleSubmit((values) => {
    startTransition(async () => {
      const result = await saveCommunication(values);
      if (!result.ok) {
        applyFieldErrors(result, form.setError);
        toast.error(result.error);
        return;
      }
      toast.success(entry ? "Communication updated" : "Communication logged");
      emitDataChanged();
      router.refresh();
      onDone();
    });
  });

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
      <FormSheetBody className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <DateTimeField control={control} name="at" label="When (IST)" required />
          <SelectField control={control} name="method" label="Method" options={COMMUNICATION_METHODS} required />
        </div>
        <TextareaField control={control} name="summary" label="Summary" required rows={5} placeholder="What was discussed and agreed" />
        <DateField control={control} name="nextFollowUpAt" label="Next follow-up date" clearable />
        <TextareaField control={control} name="followUpRemarks" label="Follow-up remarks" rows={3} placeholder="What to do or ask at the follow-up" />
      </FormSheetBody>
      <FormSheetFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Spinner /> : null}
          {entry ? "Save" : "Log communication"}
        </Button>
      </FormSheetFooter>
    </form>
  );
}
