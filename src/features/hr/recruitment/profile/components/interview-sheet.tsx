"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Controller, useForm, type Control } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import type { z } from "zod";
import { FormSheet, FormSheetBody, FormSheetFooter } from "@/components/shared/form-sheet";
import { SelectField, TextareaField, TextField } from "@/components/forms/fields";
import { formValidation } from "@/components/forms/form-options";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { applyFieldErrors } from "@/lib/action-result";
import { emitDataChanged } from "@/lib/events";
import { INTERVIEW_MODES, INTERVIEW_OUTCOMES } from "@/lib/recruitment";
import { interviewSchema, toDateTimeInput, type InterviewInput } from "../../schemas";
import { saveInterview } from "../actions";
import type { InterviewView } from "../types";
import { DateTimeField } from "./parts";

const RATINGS = [
  { value: "none", label: "Not rated" },
  ...[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `${n} of 5` })),
];

/** Book an interview on an application, or edit one (feedback, outcome and rating after it took place). */
export function InterviewSheet({
  open,
  onOpenChange,
  applicationId,
  position,
  interview,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  applicationId: string;
  position: string;
  /** The interview to edit; none to book a new one. */
  interview: InterviewView | null;
}) {
  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={interview ? "Edit interview" : "Add interview"}
      description={`Application for ${position}. Times are India time (IST).`}
    >
      {open ? <InterviewForm key={interview?.id ?? "new"} applicationId={applicationId} interview={interview} onDone={() => onOpenChange(false)} /> : null}
    </FormSheet>
  );
}

function InterviewForm({ applicationId, interview, onDone }: { applicationId: string; interview: InterviewView | null; onDone: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const form = useForm<InterviewInput, unknown, z.output<typeof interviewSchema>>({
    resolver: zodResolver(interviewSchema),
    defaultValues: {
      applicationId,
      interviewId: interview?.id ?? "",
      scheduledAt: toDateTimeInput(interview?.scheduledAt),
      mode: interview?.mode ?? "in_person",
      interviewers: interview?.interviewers ?? "",
      place: interview?.place ?? "",
      feedback: interview?.feedback ?? "",
      rating: interview?.rating ?? null,
      outcome: interview?.outcome ?? "pending",
    },
    ...formValidation,
  });
  const control = form.control as unknown as Control<InterviewInput>;

  const submit = form.handleSubmit((values) => {
    startTransition(async () => {
      const result = await saveInterview(values);
      if (!result.ok) {
        applyFieldErrors(result, form.setError);
        toast.error(result.error);
        return;
      }
      toast.success(interview ? "Interview updated" : "Interview added");
      emitDataChanged();
      router.refresh();
      onDone();
    });
  });

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
      <FormSheetBody className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <DateTimeField control={control} name="scheduledAt" label="Date and time (IST)" required />
          <SelectField control={control} name="mode" label="Mode" options={INTERVIEW_MODES} required />
        </div>
        <TextField control={control} name="interviewers" label="Interviewers" placeholder="Names of the people interviewing" />
        <TextField control={control} name="place" label="Place or meeting link" />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField control={control} name="outcome" label="Outcome" options={INTERVIEW_OUTCOMES} required />
          <Controller
            control={control}
            name="rating"
            render={({ field }) => (
              <Field className="gap-1.5">
                <FieldLabel htmlFor="interview-rating" className="text-[13px]">
                  Rating
                </FieldLabel>
                <Select
                  value={typeof field.value === "number" ? String(field.value) : "none"}
                  onValueChange={(v) => field.onChange(v === "none" ? null : Number(v))}
                >
                  <SelectTrigger id="interview-rating" ref={field.ref} onBlur={field.onBlur} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {RATINGS.map((r) => (
                      <SelectItem key={r.value} value={r.value}>
                        {r.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
          />
        </div>
        <TextareaField control={control} name="feedback" label="Feedback" rows={5} placeholder="What went well, concerns, next steps" />
      </FormSheetBody>
      <FormSheetFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Spinner /> : null}
          {interview ? "Save interview" : "Add interview"}
        </Button>
      </FormSheetFooter>
    </form>
  );
}
