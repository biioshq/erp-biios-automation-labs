"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { CircleCheck, FileText, Paperclip, Upload, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { DateField, FormSection, SelectField, TextareaField, TextField } from "@/components/forms/fields";
import { formValidation } from "@/components/forms/form-options";
import { cn } from "@/lib/utils";
import { requiredText } from "@/lib/zod";
import {
  AVAILABILITY,
  CLOSED_RETENTION_MONTHS,
  CV_ACCEPT,
  DOCUMENT_ACCEPT,
  RECRUITMENT_DEPARTMENTS,
  RECRUITMENT_LIMITS as L,
  RETENTION_MONTHS,
} from "@/lib/recruitment";
import { publicApplicationFormSchema, type PublicApplicationFormInput } from "../../schemas";
import type { ApplyResponse } from "../types";

/**
 * The public application form, for one opening or (without `opening`) a general application where the
 * applicant types the position. No session: it fetches a signed token when it opens, sends everything
 * as one multipart request to /api/careers/apply and shows a thank-you message when it is received.
 */

/** Each file and all files together: the server and Vercel refuse more. */
const MAX_FILES_BYTES = 4 * 1024 * 1024;
/** A token is valid for 24 hours; a fresh one is fetched before that. */
const TOKEN_REFRESH_MS = 20 * 60 * 60 * 1000;
/** The server refuses a token younger than this (a person needs longer to fill the form). */
const TOKEN_MIN_AGE_MS = 3_000;

const CV_EXTENSIONS = ["pdf", "doc", "docx"];
const DOCUMENT_EXTENSIONS = ["pdf", "doc", "docx", "jpg", "jpeg", "png"];

const generalSchema = publicApplicationFormSchema.extend({
  position: requiredText("Position", L.position),
});

type FormOutput = ReturnType<typeof publicApplicationFormSchema.parse>;

const extensionOf = (name: string) => /\.([a-z0-9]{1,8})$/i.exec(name.trim())?.[1]?.toLowerCase() ?? "";
const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, "");
const sizeLabel = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${mb(bytes)} MB`);

/** One id per opened form, so sending it twice adds one application. */
function newSubmissionId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID().replace(/-/g, "");
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

type Token = { value: string; fetchedAt: number };
const ageOf = (token: Token) => Date.now() - token.fetchedAt;

async function fetchToken(): Promise<Token | null> {
  try {
    const res = await fetch("/api/careers/token", { cache: "no-store" });
    if (!res.ok) return null;
    const json = (await res.json()) as { token?: string };
    return json.token ? { value: json.token, fetchedAt: Date.now() } : null;
  } catch {
    return null;
  }
}

/** Sends the form with upload progress (fetch cannot report it). */
function send(body: FormData, onProgress: (percent: number) => void): Promise<{ status: number; json: ApplyResponse | null }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/careers/apply");
    xhr.responseType = "text";
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.onload = () => {
      let json: ApplyResponse | null = null;
      try {
        json = JSON.parse(xhr.responseText) as ApplyResponse;
      } catch {
        json = null;
      }
      resolve({ status: xhr.status, json });
    };
    xhr.onerror = () => reject(new Error("network"));
    xhr.ontimeout = () => reject(new Error("timeout"));
    xhr.timeout = 120_000;
    xhr.send(body);
  });
}

export function ApplicationForm({
  opening,
  contactEmail,
}: {
  /** The opening applied for; none for a general application. */
  opening?: { slug: string; title: string } | null;
  /** Where applicants write to have their details removed (Settings > Company); null when none is saved. */
  contactEmail: string | null;
}) {
  const general = !opening;
  const form = useForm<PublicApplicationFormInput, unknown, FormOutput>({
    resolver: zodResolver(general ? generalSchema : publicApplicationFormSchema) as never,
    defaultValues: {
      opening: opening?.slug ?? "",
      position: "",
      department: "",
      name: "",
      email: "",
      phone: "",
      location: "",
      availability: undefined,
      noticePeriod: "",
      expectedJoiningDate: undefined,
      links: "",
      coverNote: "",
      consent: false,
      futureConsent: false,
    },
    ...formValidation,
  });
  const coverNote = useWatch({ control: form.control, name: "coverNote" }) ?? "";

  const [cv, setCv] = useState<File | null>(null);
  const [documents, setDocuments] = useState<File[]>([]);
  const [cvError, setCvError] = useState<string | null>(null);
  const [documentsError, setDocumentsError] = useState<string | null>(null);
  const [honeypot, setHoneypot] = useState("");
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const token = useRef<Token | null>(null);
  const submissionId = useRef<string | null>(null);
  const thanksRef = useRef<HTMLHeadingElement>(null);

  const refreshToken = useCallback(async () => {
    const next = await fetchToken();
    if (next) token.current = next;
    return next;
  }, []);

  useEffect(() => {
    submissionId.current ??= newSubmissionId();
    void refreshToken();
  }, [refreshToken]);

  useEffect(() => {
    if (done) thanksRef.current?.focus();
  }, [done]);

  /** Checks the files; sets their messages and says whether they can be sent. */
  function checkFiles(nextCv = cv, nextDocuments = documents): boolean {
    let cvMessage: string | null = null;
    let documentsMessage: string | null = null;
    if (!nextCv) cvMessage = "Attach your CV";
    else if (!CV_EXTENSIONS.includes(extensionOf(nextCv.name))) cvMessage = "Upload your CV as a PDF or Word file (.pdf, .doc or .docx)";
    else if (nextCv.size === 0) cvMessage = "This file is empty";
    else if (nextCv.size > MAX_FILES_BYTES)
      cvMessage = `Your CV is ${mb(nextCv.size)} MB; the limit is 4 MB. Save it as a PDF and try again.`;

    const badType = nextDocuments.find((f) => !DOCUMENT_EXTENSIONS.includes(extensionOf(f.name)));
    const empty = nextDocuments.find((f) => f.size === 0);
    const large = nextDocuments.find((f) => f.size > MAX_FILES_BYTES);
    if (nextDocuments.length > L.maxDocuments) documentsMessage = `Add at most ${L.maxDocuments} documents`;
    else if (badType) documentsMessage = `${badType.name} is not a PDF, Word, JPG or PNG file`;
    else if (empty) documentsMessage = `${empty.name} is empty`;
    else if (large) documentsMessage = `${large.name} is ${mb(large.size)} MB; the limit is 4 MB`;

    const total = (nextCv?.size ?? 0) + nextDocuments.reduce((sum, f) => sum + f.size, 0);
    if (!cvMessage && !documentsMessage && total > MAX_FILES_BYTES) {
      documentsMessage = `Your files add up to ${mb(total)} MB; the limit is 4 MB. Use a PDF CV or fewer documents.`;
    }
    setCvError(cvMessage);
    setDocumentsError(documentsMessage);
    return !cvMessage && !documentsMessage;
  }

  function pickCv(file: File | null) {
    setCv(file);
    checkFiles(file, documents);
  }

  function addDocuments(files: File[]) {
    const next = [...documents, ...files].slice(0, L.maxDocuments + 1);
    setDocuments(next);
    checkFiles(cv, next);
  }

  function removeDocument(index: number) {
    const next = documents.filter((_, i) => i !== index);
    setDocuments(next);
    checkFiles(cv, next);
  }

  async function submit(values: FormOutput) {
    setError(null);
    if (!checkFiles()) return;
    setSending(true);
    setProgress(0);
    try {
      let current = token.current;
      if (!current || ageOf(current) > TOKEN_REFRESH_MS) current = await refreshToken();
      if (!current) {
        setError("The form could not be prepared. Check your connection, reload the page and try again.");
        return;
      }
      // A form filled by the browser's autofill can be ready within the token's minimum age.
      const wait = TOKEN_MIN_AGE_MS + 250 - ageOf(current);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));

      const body = new FormData();
      const put = (key: string, value: string | undefined | null) => {
        if (value) body.append(key, value);
      };
      put("opening", opening?.slug);
      put("position", general ? values.position : undefined);
      put("department", general ? values.department : undefined);
      put("name", values.name);
      put("email", values.email);
      put("phone", values.phone);
      put("location", values.location);
      put("availability", values.availability);
      put("noticePeriod", values.noticePeriod);
      put("expectedJoiningDate", values.expectedJoiningDate);
      put("links", values.links);
      put("coverNote", values.coverNote);
      body.append("consent", values.consent ? "yes" : "");
      if (values.futureConsent) body.append("futureConsent", "yes");
      body.append("token", current.value);
      body.append("website", honeypot);
      body.append("submissionId", (submissionId.current ??= newSubmissionId()));
      if (cv) body.append("cv", cv, cv.name);
      for (const file of documents) body.append("documents", file, file.name);

      const { status, json } = await send(body, setProgress);
      if (status >= 200 && status < 300 && json && "ok" in json && json.ok) {
        setProgress(100);
        setDone(true);
        return;
      }
      const failure = json && "error" in json ? json : null;
      if (failure?.fieldErrors) {
        for (const [field, messages] of Object.entries(failure.fieldErrors)) {
          const message = messages?.[0];
          if (!message) continue;
          if (field === "cv") setCvError(message);
          else if (field === "documents") setDocumentsError(message);
          else if (field in form.getValues())
            form.setError(field as keyof PublicApplicationFormInput, {
              message,
            });
        }
      }
      if (failure && "code" in failure && (failure as { code?: string }).code === "expired") void refreshToken();
      if (failure?.error) setError(failure.error);
      else if (status === 413)
        setError("Your files are too large. The limit is 4 MB for all files together. Use a PDF CV or fewer documents.");
      else if (status === 429) setError("Too many applications from here right now. Please try again later.");
      else setError("Your application could not be sent. Please try again in a few minutes.");
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setSending(false);
      setProgress(null);
    }
  }

  function invalid() {
    checkFiles();
    setError("Some details are missing or need a fix. Check the marked fields.");
  }

  if (done) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-xl border bg-card p-5 sm:p-6" role="status">
        <CircleCheck className="size-7 text-success" aria-hidden />
        <h2 ref={thanksRef} tabIndex={-1} className="text-lg font-semibold outline-none">
          Application received
        </h2>
        <p className="text-sm text-pretty text-muted-foreground">
          Thank you, your application has been received. Our HR team will contact you if your profile matches.
        </p>
        <Button asChild variant="outline">
          <Link href="/careers">See other openings</Link>
        </Button>
      </div>
    );
  }

  const removal = contactEmail ? (
    <>
      write to{" "}
      <a href={`mailto:${contactEmail}`} className="font-medium text-foreground underline underline-offset-2">
        {contactEmail}
      </a>
    </>
  ) : (
    "tell our HR team when they contact you, or reply to any email from them"
  );

  return (
    <form
      onSubmit={(e) => void form.handleSubmit(submit, invalid)(e)}
      noValidate
      className="relative flex flex-col gap-5"
      aria-busy={sending}
    >
      {/* Left empty by people; robots that fill every field are told their form was sent. */}
      <div aria-hidden="true" className="pointer-events-none absolute -left-[10000px] top-0 h-px w-px overflow-hidden">
        <label htmlFor="website">Leave this field empty</label>
        <input
          id="website"
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={honeypot}
          onChange={(e) => setHoneypot(e.target.value)}
        />
      </div>

      <FormSection title="About you">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField control={form.control} name="name" label="Full name" required className="sm:col-span-2" />
          <TextField control={form.control} name="email" label="Email" type="email" required />
          <TextField control={form.control} name="phone" label="Phone number" type="tel" required placeholder="+91 98765 43210" />
          <TextField
            control={form.control}
            name="location"
            label="City"
            required
            placeholder="For example Pune"
            className="sm:col-span-2"
          />
        </div>
      </FormSection>

      <FormSection title={general ? "The role" : "Joining"}>
        <div className="grid gap-4 sm:grid-cols-2">
          {general ? (
            <TextField
              control={form.control}
              name="position"
              label="Position you are interested in"
              required
              placeholder="For example Site engineer"
              className="sm:col-span-2"
            />
          ) : null}
          {general ? (
            <SelectField
              control={form.control}
              name="department"
              label="Department (optional)"
              placeholder="Choose"
              options={RECRUITMENT_DEPARTMENTS.map((d) => ({ value: d, label: d }))}
              className="sm:col-span-2"
            />
          ) : null}
          <SelectField
            control={form.control}
            name="availability"
            label="When could you join?"
            required
            placeholder="Choose"
            options={AVAILABILITY}
            className="sm:col-span-2"
          />
          <TextField control={form.control} name="noticePeriod" label="Notice period" placeholder="For example 30 days" />
          <DateField control={form.control} name="expectedJoiningDate" label="Expected joining date" clearable />
        </div>
      </FormSection>

      <FormSection title="CV and documents">
        <FilePicker
          id="cv"
          label="CV"
          required
          accept={CV_ACCEPT}
          hint="PDF or Word, up to 4 MB"
          error={cvError}
          disabled={sending}
          onFiles={(files) => pickCv(files[0] ?? null)}
          buttonLabel={cv ? "Choose another file" : "Choose your CV"}
        >
          {cv ? <FileRow file={cv} onRemove={() => pickCv(null)} disabled={sending} /> : null}
        </FilePicker>
        <FilePicker
          id="documents"
          label="Supporting documents"
          accept={DOCUMENT_ACCEPT}
          multiple
          hint={`Optional. Up to ${L.maxDocuments} files: PDF, Word, JPG or PNG. All files together up to 4 MB.`}
          error={documentsError}
          disabled={sending || documents.length >= L.maxDocuments}
          onFiles={addDocuments}
          buttonLabel="Add documents"
        >
          {documents.length ? (
            <ul className="grid gap-2">
              {documents.map((file, i) => (
                <li key={`${file.name}-${i}`}>
                  <FileRow file={file} onRemove={() => removeDocument(i)} disabled={sending} />
                </li>
              ))}
            </ul>
          ) : null}
        </FilePicker>
      </FormSection>

      <FormSection title="Anything else">
        <TextField
          control={form.control}
          name="links"
          label="LinkedIn or portfolio link"
          type="url"
          placeholder="linkedin.com/in/your-name"
        />
        <div className="space-y-1">
          <TextareaField
            control={form.control}
            name="coverNote"
            label="Cover note"
            rows={5}
            placeholder="Anything you would like us to know"
          />
          <p
            className={cn("text-right text-xs tabular-nums", coverNote.length > L.coverNote ? "text-danger" : "text-muted-foreground")}
            aria-live="polite"
          >
            {coverNote.length.toLocaleString("en-IN")} / {L.coverNote.toLocaleString("en-IN")}
          </p>
        </div>
      </FormSection>

      <div className="space-y-4 rounded-xl border p-4">
        <div className="space-y-2 text-xs text-pretty text-muted-foreground">
          <p className="text-sm font-semibold text-foreground">Your privacy</p>
          <p>
            We store the details and files you send here to consider your application. Only the Biios HR team can see them. If you ask us to
            keep them for future openings, we keep them for up to {RETENTION_MONTHS} months; otherwise for up to {CLOSED_RETENTION_MONTHS}{" "}
            months after we decide on your application. To have your details removed, {removal}.
          </p>
        </div>
        <Controller
          control={form.control}
          name="consent"
          render={({ field, fieldState }) => (
            <div className="space-y-1">
              <div className="flex items-start gap-2.5">
                <Checkbox
                  id="consent"
                  ref={field.ref}
                  checked={field.value === true}
                  onCheckedChange={(v) => field.onChange(v === true)}
                  onBlur={field.onBlur}
                  aria-invalid={fieldState.invalid}
                  aria-describedby={fieldState.error ? "consent-error" : undefined}
                  className="mt-0.5"
                />
                <label htmlFor="consent" className="text-sm leading-snug">
                  I agree that Biios may store and use these details to consider my application.
                  <span className="ml-0.5 text-danger">*</span>
                </label>
              </div>
              {fieldState.error ? (
                <p id="consent-error" className="pl-6.5 text-xs text-destructive">
                  {fieldState.error.message}
                </p>
              ) : null}
            </div>
          )}
        />
        <Controller
          control={form.control}
          name="futureConsent"
          render={({ field }) => (
            <div className="flex items-start gap-2.5">
              <Checkbox
                id="futureConsent"
                ref={field.ref}
                checked={field.value === true}
                onCheckedChange={(v) => field.onChange(v === true)}
                onBlur={field.onBlur}
                aria-describedby="futureConsent-hint"
                className="mt-0.5"
              />
              <div className="space-y-0.5">
                <label htmlFor="futureConsent" className="text-sm leading-snug">
                  Keep my details for future openings
                </label>
                <p id="futureConsent-hint" className="text-xs text-muted-foreground">
                  Optional. Up to {RETENTION_MONTHS} months; you can ask us to remove them at any time.
                </p>
              </div>
            </div>
          )}
        />
      </div>

      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-col gap-2">
        <Button type="submit" size="lg" disabled={sending} className="w-full sm:w-auto sm:self-start">
          {sending ? <Spinner /> : null}
          {sending ? (progress !== null && progress > 0 && progress < 100 ? `Sending ${progress}%` : "Sending…") : "Send application"}
        </Button>
        {sending && progress !== null ? <Progress value={progress} aria-label="Upload progress" className="sm:max-w-xs" /> : null}
        <p className="sr-only" aria-live="polite">
          {sending ? "Sending your application" : ""}
        </p>
      </div>
    </form>
  );
}

/** A labelled file input: the button opens the browser's picker, the chosen files show below it. */
function FilePicker({
  id,
  label,
  required,
  accept,
  multiple,
  hint,
  error,
  disabled,
  buttonLabel,
  onFiles,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  accept: string;
  multiple?: boolean;
  hint: string;
  error: string | null;
  disabled?: boolean;
  buttonLabel: string;
  onFiles: (files: File[]) => void;
  children?: React.ReactNode;
}) {
  const describedBy = `${id}-hint${error ? ` ${id}-error` : ""}`;
  return (
    <div className="space-y-2" data-invalid={error ? true : undefined}>
      <p className="text-[13px] font-medium" id={`${id}-label`}>
        {label}
        {required ? <span className="ml-0.5 text-danger">*</span> : null}
      </p>
      {children}
      <label
        className={cn(
          "flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-3 text-sm font-medium transition-colors hover:bg-surface/60 has-[:focus-visible]:border-ring has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50 sm:w-auto sm:justify-start",
          error && "border-destructive",
          disabled && "pointer-events-none opacity-50",
        )}
      >
        <Upload className="size-4 text-muted-foreground" aria-hidden />
        <span id={`${id}-action`}>{buttonLabel}</span>
        <input
          id={id}
          type="file"
          accept={accept}
          multiple={multiple}
          disabled={disabled}
          aria-labelledby={`${id}-label ${id}-action`}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          className="sr-only"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length) onFiles(files);
          }}
        />
      </label>
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        {hint}
      </p>
      {error ? (
        <p id={`${id}-error`} className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function FileRow({ file, onRemove, disabled }: { file: File; onRemove: () => void; disabled?: boolean }) {
  const image = /\.(jpe?g|png)$/i.test(file.name);
  const Icon = image ? Paperclip : FileText;
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg border bg-card px-3 py-2">
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1 truncate text-sm" title={file.name}>
        {file.name}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{sizeLabel(file.size)}</span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-7 shrink-0"
        onClick={onRemove}
        disabled={disabled}
        aria-label={`Remove ${file.name}`}
      >
        <X />
      </Button>
    </div>
  );
}
