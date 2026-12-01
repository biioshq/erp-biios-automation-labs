"use client";

import { useId, useTransition } from "react";
import { Controller, useForm, useWatch, type Control } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { SelectField, TextField } from "@/components/forms/fields";
import { formValidation } from "@/components/forms/form-options";
import { FormSheet, FormSheetBody, FormSheetFooter } from "@/components/shared/form-sheet";
import { applyFieldErrors } from "@/lib/action-result";
import { emitDataChanged } from "@/lib/events";
import { EMPLOYMENT_TYPES } from "@/lib/constants";
import { RECRUITMENT_LIMITS } from "@/lib/recruitment";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { openingFormSchema, type OpeningForm as OpeningFormValues, type OpeningFormInput } from "../../schemas";
import { createOpening, updateOpening } from "../actions";
import type { OpeningDetail } from "../types";
import { careersUrl, copyLink } from "./copy-link";

/**
 * The new / edit opening panel. It follows the URL: ?new=1 adds one, ?edit=<id> edits the opening the
 * page loaded for that id (`editing`, null when it no longer exists).
 */
export function OpeningSheet({
  mode,
  editing,
  departments,
  onClose,
}: {
  mode: "new" | "edit" | null;
  editing: OpeningDetail | null;
  departments: string[];
  onClose: () => void;
}) {
  const open = mode !== null;
  return (
    <FormSheet
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={mode === "edit" ? "Edit opening" : "New opening"}
      description={
        mode === "edit"
          ? editing
            ? `${editing.code}. The public link stays the same when you rename it.`
            : undefined
          : "Applicants apply through the opening's public link. Every application lands in Candidates."
      }
    >
      {mode === "new" ? (
        <OpeningForm departments={departments} onDone={onClose} />
      ) : mode === "edit" ? (
        editing ? (
          // Keyed by the opening: a refresh must not remount the form and drop what is being typed.
          <OpeningForm key={editing.id} opening={editing} departments={departments} onDone={onClose} />
        ) : (
          <FormSheetBody>
            <p className="text-sm text-muted-foreground">That opening no longer exists. It may have been deleted.</p>
          </FormSheetBody>
        )
      ) : null}
    </FormSheet>
  );
}

function OpeningForm({ opening, departments, onDone }: { opening?: OpeningDetail; departments: string[]; onDone: () => void }) {
  const [pending, startTransition] = useTransition();
  const form = useForm<OpeningFormInput, unknown, OpeningFormValues>({
    resolver: zodResolver(openingFormSchema),
    defaultValues: {
      title: opening?.title ?? "",
      department: opening?.department ?? "",
      location: opening?.location ?? "",
      employmentType: opening?.employmentType ?? "full_time",
      description: opening?.description ?? "",
    },
    ...formValidation,
  });
  const control = form.control as unknown as Control<OpeningFormInput>;

  const submit = form.handleSubmit((values) => {
    startTransition(async () => {
      if (opening) {
        const result = await updateOpening({ ...values, id: opening.id });
        if (!result.ok) {
          applyFieldErrors(result, form.setError);
          toast.error(result.error);
          return;
        }
        toast.success(result.message ?? "Saved");
      } else {
        const result = await createOpening(values);
        if (!result.ok) {
          applyFieldErrors(result, form.setError);
          toast.error(result.error);
          return;
        }
        const url = careersUrl(result.data.slug);
        toast.success(`${result.data.code} added`, {
          description: "Share its public link so people can apply.",
          action: { label: "Copy link", onClick: () => void copyLink(url) },
        });
      }
      emitDataChanged();
      onDone();
    });
  });

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
      <FormSheetBody className="space-y-4">
        <TextField control={control} name="title" label="Title" required placeholder="For example Site engineer" autoFocus={!opening} />
        <div className="grid gap-4 sm:grid-cols-2">
          <DepartmentInput control={control} suggestions={departments} />
          <TextField control={control} name="location" label="Location" placeholder="For example Pune" />
        </div>
        <SelectField
          control={control}
          name="employmentType"
          label="Employment type"
          required
          options={EMPLOYMENT_TYPES.map((t) => ({ value: t.value, label: t.label }))}
        />
        <DescriptionInput control={control} />
        {opening ? (
          <div className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
            <Link2 className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <p className="min-w-0 [overflow-wrap:anywhere]">
              Public link: <span className="font-mono text-foreground">/careers/{opening.slug}</span>
              {opening.status === "closed" ? ". The opening is closed, so the link does not take applications." : null}
            </p>
          </div>
        ) : null}
      </FormSheetBody>
      <FormSheetFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending} className="h-10 sm:h-9">
          Cancel
        </Button>
        <Button type="submit" disabled={pending} className="h-10 min-w-32 sm:h-9">
          {pending ? <Spinner /> : null}
          {opening ? "Save changes" : "Add opening"}
        </Button>
      </FormSheetFooter>
    </form>
  );
}

/** Free text with the usual departments and those already used on openings as suggestions. */
function DepartmentInput({ control, suggestions }: { control: Control<OpeningFormInput>; suggestions: string[] }) {
  const listId = useId();
  return (
    <Controller
      control={control}
      name="department"
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid || undefined} className="gap-1.5">
          <FieldLabel htmlFor="department" className="text-[13px]">
            Department
          </FieldLabel>
          <Input
            {...field}
            id="department"
            value={(field.value as string | undefined) ?? ""}
            list={listId}
            autoComplete="off"
            placeholder="Pick or type one"
            aria-invalid={fieldState.invalid}
          />
          <datalist id={listId}>
            {suggestions.map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
          <FieldError errors={fieldState.error ? [fieldState.error] : undefined} className="text-xs" />
        </Field>
      )}
    />
  );
}

/** Plain text description with a character counter. */
function DescriptionInput({ control }: { control: Control<OpeningFormInput> }) {
  const max = RECRUITMENT_LIMITS.openingDescription;
  const value = useWatch({ control, name: "description" }) ?? "";
  const over = value.length > max;
  return (
    <Controller
      control={control}
      name="description"
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid || undefined} className="gap-1.5">
          <FieldLabel htmlFor="description" className="text-[13px]">
            Description
          </FieldLabel>
          <Textarea
            {...field}
            id="description"
            rows={9}
            value={(field.value as string | undefined) ?? ""}
            placeholder="What the role involves, who it suits and anything applicants should know."
            aria-invalid={fieldState.invalid}
            aria-describedby="description-count"
            className="resize-y"
          />
          <div className="flex items-start justify-between gap-3">
            {fieldState.error ? (
              <FieldError errors={[fieldState.error]} className="text-xs" />
            ) : (
              <FieldDescription className="text-xs">Plain text. Shown on the public page of the opening.</FieldDescription>
            )}
            <span id="description-count" className={cn("tabular shrink-0 text-xs", over ? "text-danger" : "text-muted-foreground")}>
              {formatNumber(value.length)} / {formatNumber(max)}
            </span>
          </div>
        </Field>
      )}
    />
  );
}
