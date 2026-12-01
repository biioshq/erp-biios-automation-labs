"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Controller, type Control, type FieldPath, type FieldValues } from "react-hook-form";
import { Download, ExternalLink, FileText, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/action-result";
import { emitDataChanged } from "@/lib/events";
import { formatDate, formatFileSize, TIME_ZONE } from "@/lib/format";
import {
  APPLICATION_SOURCES,
  AVAILABILITY,
  COMMUNICATION_METHODS,
  INTERVIEW_MODES,
  INTERVIEW_OUTCOMES,
  type ApplicationSource,
  type Availability,
  type CommunicationMethod,
  type InterviewMode,
  type InterviewOutcome,
} from "@/lib/recruitment";
import { cn } from "@/lib/utils";
import type { FileDTO } from "@/features/files/types";

/** Small pieces shared by the profile's sections. */

export const availabilityLabel = (v: Availability | null | undefined) => AVAILABILITY.find((a) => a.value === v)?.label ?? null;
export const methodLabel = (v: CommunicationMethod) => COMMUNICATION_METHODS.find((m) => m.value === v)?.label ?? v;
export const modeLabel = (v: InterviewMode) => INTERVIEW_MODES.find((m) => m.value === v)?.label ?? v;
export const outcomeLabel = (v: InterviewOutcome) => INTERVIEW_OUTCOMES.find((o) => o.value === v)?.label ?? v;
export const applicationSourceLabel = (v: ApplicationSource) => APPLICATION_SOURCES.find((s) => s.value === v)?.label ?? v;

const timeFmt = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: TIME_ZONE });

/** "03 Dec 2026, 2:30 pm IST" */
export function formatDateTimeIST(value: string | null | undefined) {
  if (!value) return "Not set";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "Not set";
  return `${formatDate(d)}, ${timeFmt.format(d)} IST`;
}

/** A web address that is safe to open as a link (http or https only), or null. */
export function safeHref(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Runs a server action from a button: toast, refresh of this page and others' open pages.
 * Returns the result so the caller can close a dialog or set field errors.
 */
export function useRunAction() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const run = <T,>(call: () => Promise<ActionResult<T>>, options: { success?: string; refresh?: boolean; onDone?: (data: T) => void; onError?: (result: ActionResult<T>) => void } = {}) =>
    new Promise<boolean>((resolve) => {
      startTransition(async () => {
        const result = await call();
        if (!result.ok) {
          toast.error(result.error);
          options.onError?.(result);
          resolve(false);
          return;
        }
        toast.success(options.success ?? result.message ?? "Saved");
        emitDataChanged();
        if (options.refresh !== false) router.refresh();
        options.onDone?.(result.data);
        resolve(true);
      });
    });
  return { pending, run };
}

/** A label and a value, in the profile's detail lists. */
export function InfoRow({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("grid min-w-0 gap-0.5", className)}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm [overflow-wrap:anywhere]">{children ?? <span className="text-muted-foreground">Not given</span>}</dd>
    </div>
  );
}

export function Muted({ children }: { children: React.ReactNode }) {
  return <span className="text-muted-foreground">{children}</span>;
}

/** One stored file: its name and size, View (new tab) and Download, and Remove when allowed. */
export function FileRow({
  file,
  label,
  onRemove,
  removing,
}: {
  file: FileDTO;
  label?: string;
  onRemove?: () => void;
  removing?: boolean;
}) {
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border bg-surface/40 px-3 py-2">
      <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1 basis-40">
        <p className="truncate text-sm font-medium" title={file.name}>
          {file.name}
        </p>
        <p className="text-xs text-muted-foreground">
          {label ? `${label} · ` : ""}
          {formatFileSize(file.size)} · {formatDate(file.createdAt)}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button asChild variant="ghost" size="sm">
          <a href={file.url} target="_blank" rel="noopener noreferrer" aria-label={`View ${file.name}`}>
            <ExternalLink /> View
          </a>
        </Button>
        <Button asChild variant="ghost" size="sm">
          <a href={file.downloadUrl} aria-label={`Download ${file.name}`}>
            <Download /> Download
          </a>
        </Button>
        {onRemove ? (
          <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${file.name}`} onClick={onRemove} disabled={removing}>
            <Trash2 />
          </Button>
        ) : null}
      </div>
    </li>
  );
}

/** A date and time picked in India time ("yyyy-mm-ddTHH:mm"), for react-hook-form. */
export function DateTimeField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  required,
}: {
  control: Control<T>;
  name: FieldPath<T>;
  label: string;
  description?: string;
  required?: boolean;
}) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid || undefined} className="gap-1.5">
          <FieldLabel htmlFor={name} className="text-[13px]">
            <span>
              {label}
              {required ? <span className="ml-0.5 text-danger">*</span> : null}
            </span>
          </FieldLabel>
          <Input
            id={name}
            type="datetime-local"
            name={field.name}
            ref={field.ref}
            onBlur={field.onBlur}
            value={(field.value as string | undefined) ?? ""}
            onChange={(e) => field.onChange(e.target.value)}
            aria-invalid={fieldState.invalid}
          />
          {description && !fieldState.error ? <FieldDescription className="text-xs">{description}</FieldDescription> : null}
          <FieldError errors={fieldState.error ? [fieldState.error] : undefined} className="text-xs" />
        </Field>
      )}
    />
  );
}
