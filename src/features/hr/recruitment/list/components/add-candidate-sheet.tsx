"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Controller, useForm, useWatch, type Control } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { FileText, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { ComboboxField, DateField, FormSection, SelectField, TextareaField, TextField } from "@/components/forms/fields";
import { formValidation } from "@/components/forms/form-options";
import { FormSheet, FormSheetBody, FormSheetFooter } from "@/components/shared/form-sheet";
import { applyFieldErrors } from "@/lib/action-result";
import { emitDataChanged } from "@/lib/events";
import { formatFileSize } from "@/lib/format";
import { AVAILABILITY, CV_ACCEPT, RECRUITMENT_DEPARTMENTS, RECRUITMENT_LIMITS as L } from "@/lib/recruitment";
import { uploadFile } from "@/features/files/upload";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } from "@/features/files/prepare";
import { candidateAddSchema, type CandidateAdd, type CandidateAddInput } from "../../schemas";
import { attachApplicationFile } from "../../actions";
import { addCandidate } from "../actions";
import type { AddCandidateResult, OpeningOption } from "../types";

const CV_EXTENSIONS = [".pdf", ".doc", ".docx"];

/** Why a chosen CV cannot be uploaded, or null when it can. Checked before the candidate is saved. */
function cvProblem(file: File): string | null {
  const name = file.name.toLowerCase();
  if (!CV_EXTENSIONS.some((ext) => name.endsWith(ext))) return "The CV must be a PDF or Word file (.pdf, .doc or .docx).";
  if (file.size > MAX_UPLOAD_BYTES) return `The CV is ${formatFileSize(file.size)}. Files can be at most ${MAX_UPLOAD_LABEL} here.`;
  if (file.size === 0) return "That file is empty. Choose the CV again.";
  return null;
}

type Duplicate = Extract<AddCandidateResult, { created: false }>["duplicate"];

/** The Add candidate panel, opened by ?new=1. */
export function AddCandidateSheet({
  openings,
  positions,
  departments,
  today,
}: {
  openings: OpeningOption[];
  /** Positions already in the database, as suggestions. */
  positions: string[];
  /** Departments already used, as suggestions next to the usual ones. */
  departments: string[];
  /** "yyyy-mm-dd" in India. */
  today: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const open = searchParams.get("new") === "1";

  const close = () => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("new");
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  return (
    <FormSheet
      open={open}
      onOpenChange={(o) => !o && close()}
      title="Add candidate"
      description="For a CV that came by email or a referral. People who apply on the careers page are added on their own."
    >
      {open ? <AddCandidateForm openings={openings} positions={positions} departments={departments} today={today} onCancel={close} /> : null}
    </FormSheet>
  );
}

function AddCandidateForm({
  openings,
  positions,
  departments,
  today,
  onCancel,
}: {
  openings: OpeningOption[];
  positions: string[];
  departments: string[];
  today: string;
  onCancel: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [phase, setPhase] = useState<"idle" | "saving" | "uploading">("idle");
  const [progress, setProgress] = useState(0);
  const [cv, setCv] = useState<File | null>(null);
  const [cvError, setCvError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<{ key: string; value: Duplicate } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const duplicateNotice = useRef<HTMLDivElement>(null);

  const form = useForm<CandidateAddInput, unknown, CandidateAdd>({
    resolver: zodResolver(candidateAddSchema),
    defaultValues: {
      name: "",
      email: "",
      phone: "",
      location: "",
      links: "",
      openingId: undefined,
      position: "",
      department: "",
      availability: undefined,
      noticePeriod: "",
      expectedJoiningDate: undefined,
      appliedOn: today,
      futureConsent: false,
      remarks: "",
    },
    ...formValidation,
  });
  const control = form.control as unknown as Control<CandidateAddInput>;
  const [openingId, email, phone] = useWatch({ control, name: ["openingId", "email", "phone"] });
  const opening = openings.find((o) => o.id === openingId) ?? null;
  // A duplicate notice belongs to the email and phone it was found for.
  const contactKey = `${email ?? ""}|${phone ?? ""}`;
  const shownDuplicate = duplicate?.key === contactKey ? duplicate.value : null;
  // The notice sits at the top of a long form: bring it into view when it appears.
  const shownDuplicateId = shownDuplicate?.id ?? null;
  useEffect(() => {
    if (shownDuplicateId) duplicateNotice.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [shownDuplicateId]);

  const departmentSuggestions = [...new Set([...RECRUITMENT_DEPARTMENTS, ...departments])].sort((a, b) => a.localeCompare(b));
  const openingOptions = openings.map((o) => ({
    value: o.id,
    label: o.status === "closed" ? `${o.title} (closed)` : o.title,
    description: [o.code, o.department, o.status === "closed" ? "Closed" : null].filter(Boolean).join(" · "),
  }));

  const chooseCv = (file: File | null) => {
    setCv(file);
    setCvError(file ? cvProblem(file) : null);
  };

  const onSubmit = form.handleSubmit((values) => {
    if (cv && cvProblem(cv)) {
      setCvError(cvProblem(cv));
      return;
    }
    startTransition(async () => {
      setPhase("saving");
      const result = await addCandidate(values);
      if (!result.ok) {
        setPhase("idle");
        applyFieldErrors(result, form.setError);
        toast.error(result.error);
        return;
      }
      if (!result.data.created) {
        setPhase("idle");
        const found = result.data.duplicate;
        setDuplicate({ key: contactKey, value: found });
        toast.warning(`Already in the database as ${found.code}`, {
          description: "Nothing was added. Open the profile to add a new application there.",
          action: { label: "Open profile", onClick: () => router.push(`/hr/recruitment/candidates/${found.id}`) },
        });
        return;
      }
      const { id, applicationId, code } = result.data;
      let cvFailed: string | null = null;
      if (cv) {
        setPhase("uploading");
        setProgress(0);
        try {
          const file = await uploadFile(cv, { kind: "document", entityType: "candidate", entityId: id }, setProgress);
          const attached = await attachApplicationFile({ applicationId, fileId: file.id, as: "cv" });
          if (!attached.ok) cvFailed = attached.error;
        } catch (error) {
          cvFailed = error instanceof Error ? error.message : "The upload failed.";
        }
      }
      if (cvFailed) {
        toast.warning(`${code} added, but the CV was not saved`, {
          description: `${cvFailed} Add the CV from the profile.`,
          duration: 12_000,
        });
      } else {
        toast.success(`${code} added`, { description: cv ? "The CV is attached to the application." : undefined });
      }
      emitDataChanged();
      router.push(`/hr/recruitment/candidates/${id}`);
    });
  });

  const busy = pending || phase !== "idle";
  const positionError = form.formState.errors.position;
  const departmentError = form.formState.errors.department;

  return (
    <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col" noValidate>
      <FormSheetBody className="space-y-6">
        {shownDuplicate ? (
          <div ref={duplicateNotice} role="alert" className="flex scroll-mt-4 items-start gap-2 rounded-lg border border-warning/30 bg-warning/8 px-3 py-2.5 text-sm">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
            <div className="min-w-0 space-y-1.5">
              <p className="text-pretty">
                Already in the database as <span className="font-mono font-medium">{shownDuplicate.code}</span> (matched by{" "}
                {shownDuplicate.matchedBy === "email" ? "email" : "phone number"}). Open the profile to add a new application there.
              </p>
              <Button asChild size="sm" variant="outline">
                <Link href={`/hr/recruitment/candidates/${shownDuplicate.id}`}>Open {shownDuplicate.code}</Link>
              </Button>
            </div>
          </div>
        ) : null}

        <FormSection title="Person">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField control={control} name="name" label="Name" required autoFocus className="sm:col-span-2" />
            <TextField control={control} name="email" label="Email" type="email" placeholder="name@example.com" />
            <TextField control={control} name="phone" label="Phone" type="tel" placeholder="98765 43210" />
            <TextField control={control} name="location" label="Location" placeholder="City" />
            <TextField control={control} name="links" label="LinkedIn or portfolio" placeholder="linkedin.com/in/name" />
          </div>
          <p className="text-xs text-muted-foreground">Email and phone are how a later application from the same person is linked to this profile.</p>
        </FormSection>

        <FormSection title="Application">
          <div className="grid gap-4 sm:grid-cols-2">
            <ComboboxField
              control={control}
              name="openingId"
              label="Job opening"
              options={openingOptions}
              clearable
              placeholder={openings.length ? "None, type the position below" : "No job openings yet"}
              searchPlaceholder="Search openings…"
              emptyText="No opening found."
              description={opening ? undefined : "Optional. Without one, type the position."}
              className="sm:col-span-2"
            />
            {opening ? (
              <p className="rounded-lg border bg-muted/30 px-3 py-2 text-sm sm:col-span-2">
                Position: <span className="font-medium">{opening.title}</span>
                {opening.department ? (
                  <>
                    , department: <span className="font-medium">{opening.department}</span>
                  </>
                ) : null}
                {opening.status === "closed" ? <span className="text-muted-foreground"> (this opening is closed)</span> : null}
              </p>
            ) : (
              <>
                <Field data-invalid={positionError ? true : undefined} className="gap-1.5">
                  <FieldLabel htmlFor="position" className="text-[13px]">
                    <span>
                      Position
                      <span className="ml-0.5 text-danger">*</span>
                    </span>
                  </FieldLabel>
                  <Input
                    id="position"
                    list="candidate-positions"
                    autoComplete="off"
                    maxLength={L.position}
                    placeholder="Site engineer"
                    aria-invalid={Boolean(positionError)}
                    {...form.register("position")}
                  />
                  <datalist id="candidate-positions">
                    {positions.map((p) => (
                      <option key={p} value={p} />
                    ))}
                  </datalist>
                  <FieldError errors={positionError ? [positionError] : undefined} className="text-xs" />
                </Field>
                <Field data-invalid={departmentError ? true : undefined} className="gap-1.5">
                  <FieldLabel htmlFor="department" className="text-[13px]">
                    Department
                  </FieldLabel>
                  <Input
                    id="department"
                    list="candidate-departments"
                    autoComplete="off"
                    maxLength={L.department}
                    placeholder="Engineering"
                    aria-invalid={Boolean(departmentError)}
                    {...form.register("department")}
                  />
                  <datalist id="candidate-departments">
                    {departmentSuggestions.map((d) => (
                      <option key={d} value={d} />
                    ))}
                  </datalist>
                  <FieldError errors={departmentError ? [departmentError] : undefined} className="text-xs" />
                </Field>
              </>
            )}
            <DateField control={control} name="appliedOn" label="Applied on" description="When the CV came in" />
            <SelectField
              control={control}
              name="availability"
              label="Availability"
              options={AVAILABILITY.map((a) => ({ value: a.value, label: a.label }))}
              placeholder="Not known"
              clearable
            />
            <TextField control={control} name="noticePeriod" label="Notice period" placeholder="30 days" />
            <DateField control={control} name="expectedJoiningDate" label="Expected joining date" clearable />
          </div>
        </FormSection>

        <FormSection title="CV">
          <Field data-invalid={cvError ? true : undefined} className="gap-1.5">
            <FieldLabel htmlFor="candidate-cv" className="text-[13px]">
              CV file
            </FieldLabel>
            {cv ? (
              <div className="flex min-w-0 items-center gap-2 rounded-lg border bg-card px-3 py-2">
                <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-sm">{cv.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{formatFileSize(cv.size)}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Remove the CV"
                  disabled={busy}
                  onClick={() => {
                    chooseCv(null);
                    if (fileInput.current) fileInput.current.value = "";
                  }}
                >
                  <X />
                </Button>
              </div>
            ) : null}
            <Input
              ref={fileInput}
              id="candidate-cv"
              type="file"
              accept={CV_ACCEPT}
              disabled={busy}
              aria-invalid={Boolean(cvError)}
              className={cv ? "sr-only" : undefined}
              onChange={(e) => chooseCv(e.target.files?.[0] ?? null)}
            />
            {cvError ? (
              <FieldError errors={[{ message: cvError }]} className="text-xs" />
            ) : (
              <FieldDescription className="text-xs">Optional. PDF or Word, at most {MAX_UPLOAD_LABEL}. It is uploaded after the candidate is saved.</FieldDescription>
            )}
          </Field>
        </FormSection>

        <FormSection title="Consent and remarks">
          <Controller
            control={control}
            name="futureConsent"
            render={({ field }) => (
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border bg-card px-3.5 py-3">
                <Checkbox checked={Boolean(field.value)} onCheckedChange={(v) => field.onChange(v === true)} className="mt-0.5" />
                <span className="min-w-0 space-y-0.5">
                  <span className="block text-sm font-medium">May be considered for future openings</span>
                  <span className="block text-xs text-pretty text-muted-foreground">
                    Tick only if the person agreed. It is recorded as consent confirmed by HR, with today&apos;s date, and keeps the profile for up to 24 months after the last activity.
                  </span>
                </span>
              </label>
            )}
          />
          <TextareaField control={control} name="remarks" label="HR remarks" placeholder="Referred by, first impressions" rows={3} />
        </FormSection>
      </FormSheetBody>

      <FormSheetFooter>
        {phase === "uploading" ? (
          <p className="mr-auto text-xs text-muted-foreground" aria-live="polite">
            Uploading the CV… {Math.round(progress * 100)}%
          </p>
        ) : null}
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy} className="h-10 sm:h-9">
          Cancel
        </Button>
        <Button type="submit" disabled={busy} className="h-10 min-w-32 sm:h-9">
          {busy ? <Spinner /> : null}
          Add candidate
        </Button>
      </FormSheetFooter>
    </form>
  );
}
