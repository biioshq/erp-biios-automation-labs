"use client";

import { useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Controller, useForm, useWatch, type Control } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import type { z } from "zod";
import { ComboboxField, TextareaField, TextField } from "@/components/forms/fields";
import { formValidation } from "@/components/forms/form-options";
import { FormSheet, FormSheetBody, FormSheetFooter } from "@/components/shared/form-sheet";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { applyFieldErrors } from "@/lib/action-result";
import { emitDataChanged } from "@/lib/events";
import { formatFileSize } from "@/lib/format";
import { CV_ACCEPT, RECRUITMENT_DEPARTMENTS } from "@/lib/recruitment";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } from "@/features/files/prepare";
import { newApplicationSchema, type NewApplicationInput } from "../../schemas";
import { createApplication } from "../actions";
import type { OpeningOption } from "../types";
import { uploadAndAttach } from "./upload-button";

/**
 * Puts the candidate forward again, opened by ?apply=1: an opening (open ones first) or a typed
 * position, the CV of their latest application or a new one, and optional remarks for the history.
 */
export function NewApplicationSheet({
  candidateId,
  code,
  openings,
  hasCv,
  archived,
}: {
  candidateId: string;
  code: string;
  openings: OpeningOption[];
  hasCv: boolean;
  archived: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const open = searchParams.get("apply") === "1";

  const close = () => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("apply");
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  return (
    <FormSheet
      open={open}
      onOpenChange={(o) => !o && close()}
      title="New application"
      description={`Consider ${code} for another opening. Earlier applications, their CVs, feedback and history stay as they are.${archived ? " The candidate comes back to the active list." : ""}`}
    >
      {open ? <NewApplicationForm candidateId={candidateId} openings={openings} hasCv={hasCv} onDone={close} /> : null}
    </FormSheet>
  );
}

function NewApplicationForm({
  candidateId,
  openings,
  hasCv,
  onDone,
}: {
  candidateId: string;
  openings: OpeningOption[];
  hasCv: boolean;
  onDone: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [file, setFile] = useState<File | null>(null);
  const form = useForm<NewApplicationInput, unknown, z.output<typeof newApplicationSchema>>({
    resolver: zodResolver(newApplicationSchema),
    defaultValues: { candidateId, openingId: "", position: "", department: "", reuseCv: hasCv, remarks: "" },
    ...formValidation,
  });
  const control = form.control as unknown as Control<NewApplicationInput>;
  const [openingId, reuseCv] = useWatch({ control, name: ["openingId", "reuseCv"] });
  const chosen = openings.find((o) => o.id === openingId);
  const needsUpload = !hasCv || reuseCv === false;

  const options = openings.map((o) => ({
    value: o.id,
    label: `${o.title}${o.status === "closed" ? " (closed)" : ""}`,
    description: [o.code, o.department].filter(Boolean).join(" · "),
  }));

  const submit = form.handleSubmit((values) => {
    if (!values.openingId && !values.position) {
      form.setError("position", { type: "manual", message: "Choose an opening or type the position" });
      return;
    }
    if (file && file.size > MAX_UPLOAD_BYTES) {
      toast.error(`${file.name} is larger than ${MAX_UPLOAD_LABEL}.`);
      return;
    }
    startTransition(async () => {
      const result = await createApplication({ ...values, reuseCv: hasCv && values.reuseCv });
      if (!result.ok) {
        applyFieldErrors(result, form.setError);
        toast.error(result.error);
        return;
      }
      const { applicationId, cvReused, restored } = result.data;
      let cvNote = cvReused ? "The CV of the latest application is attached." : "";
      if (needsUpload && file) {
        try {
          await uploadAndAttach(file, { candidateId, applicationId, as: "cv" });
          cvNote = "CV uploaded.";
        } catch (error) {
          toast.error(`The application was added, but the CV could not be uploaded: ${error instanceof Error ? error.message : "upload failed"}. Upload it on the application.`);
        }
      }
      toast.success("Application added", {
        description: [cvNote, restored ? "The candidate is back on the active list." : ""].filter(Boolean).join(" ") || undefined,
      });
      emitDataChanged();
      router.refresh();
      onDone();
    });
  });

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
      <FormSheetBody className="space-y-5">
        {openings.length ? (
          <ComboboxField
            control={control}
            name="openingId"
            label="Opening"
            placeholder="Choose an opening"
            searchPlaceholder="Search openings"
            emptyText="No opening matches."
            options={options}
            clearable
            description="Open openings first. Leave empty to type a position instead."
          />
        ) : (
          <p className="rounded-lg border border-dashed px-3 py-2.5 text-sm text-muted-foreground">There are no job openings yet. Type the position below.</p>
        )}
        {chosen ? (
          <p className="text-sm text-muted-foreground">
            Position: <span className="font-medium text-foreground">{chosen.title}</span>
            {chosen.department ? ` · ${chosen.department}` : ""}
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField control={control} name="position" label="Position" required placeholder="For example Site engineer" />
            <TextField control={control} name="department" label="Department" placeholder={RECRUITMENT_DEPARTMENTS[0]} />
          </div>
        )}

        <div className="space-y-3">
          {hasCv ? (
            <Controller
              control={control}
              name="reuseCv"
              render={({ field }) => (
                <label className="flex cursor-pointer items-start gap-3 rounded-lg border bg-card px-3.5 py-3">
                  <Checkbox checked={field.value !== false} onCheckedChange={(v) => field.onChange(v === true)} className="mt-0.5" />
                  <span className="min-w-0 space-y-0.5">
                    <span className="block text-sm font-medium">Use the CV of the latest application</span>
                    <span className="block text-xs text-pretty text-muted-foreground">The same file is attached. Untick to upload a newer CV.</span>
                  </span>
                </label>
              )}
            />
          ) : null}
          {needsUpload ? (
            <div className="grid gap-1.5">
              <Label htmlFor="new-application-cv" className="text-[13px]">
                CV (optional)
              </Label>
              <Input id="new-application-cv" type="file" accept={CV_ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <p className="text-xs text-muted-foreground">
                {file ? `${file.name}, ${formatFileSize(file.size)}. Uploaded after the application is added.` : `PDF or Word, at most ${MAX_UPLOAD_LABEL}. You can also add it later.`}
              </p>
            </div>
          ) : null}
        </div>

        <TextareaField control={control} name="remarks" label="Remarks (optional)" rows={3} placeholder="Why the candidate is being considered again" description="Saved as the first entry of this application's status history." />
      </FormSheetBody>
      <FormSheetFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Spinner /> : null}
          Add application
        </Button>
      </FormSheetFooter>
    </form>
  );
}
