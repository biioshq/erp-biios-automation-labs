"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useForm, type Control } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Mail, Pencil, Phone } from "lucide-react";
import { Section } from "@/components/shared/page";
import { FormSheet, FormSheetBody, FormSheetFooter } from "@/components/shared/form-sheet";
import { DateField, SelectField, TextareaField, TextField, FormSection } from "@/components/forms/fields";
import { formValidation } from "@/components/forms/form-options";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { applyFieldErrors } from "@/lib/action-result";
import { toDateInput } from "@/lib/dates";
import { emitDataChanged } from "@/lib/events";
import { formatDate } from "@/lib/format";
import { AVAILABILITY, CANDIDATE_SOURCES } from "@/lib/recruitment";
import type { z } from "zod";
import { candidateDetailsSchema, type CandidateDetailsInput } from "../../schemas";
import { updateCandidateDetails } from "../actions";
import type { CandidateProfile } from "../types";
import { InfoRow, Muted, safeHref } from "./parts";

/** Name, contact details, location, link, source and HR's notes, with an edit sheet. */
export function DetailsSection({ profile, canEdit }: { profile: CandidateProfile; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const p = profile;
  const href = safeHref(p.links);
  const anonymised = Boolean(p.anonymisedAt);

  return (
    <Section
      title="Personal details"
      actions={
        canEdit ? (
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            <Pencil /> Edit
          </Button>
        ) : null
      }
    >
      {anonymised ? (
        <p className="text-sm text-muted-foreground">Removed when the profile was anonymised.</p>
      ) : (
        <dl className="grid gap-3.5">
          <InfoRow label="Name">{p.name}</InfoRow>
          <InfoRow label="Email">
            {p.email ? (
              <a href={`mailto:${p.email}`} className="inline-flex items-center gap-1.5 text-brand-ink hover:underline">
                <Mail className="size-3.5 shrink-0" aria-hidden />
                <span className="[overflow-wrap:anywhere]">{p.email}</span>
              </a>
            ) : null}
          </InfoRow>
          <InfoRow label="Phone">
            {p.phone ? (
              <a href={`tel:${p.phone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-1.5 text-brand-ink hover:underline">
                <Phone className="size-3.5 shrink-0" aria-hidden />
                {p.phone}
              </a>
            ) : null}
          </InfoRow>
          <InfoRow label="Location">{p.location}</InfoRow>
          <InfoRow label="LinkedIn or portfolio">
            {href ? (
              <a href={href} target="_blank" rel="noopener noreferrer" className="text-brand-ink hover:underline">
                {p.links}
              </a>
            ) : p.links ? (
              p.links
            ) : null}
          </InfoRow>
          <div className="grid grid-cols-2 gap-3">
            <InfoRow label="Source">{CANDIDATE_SOURCES.find((s) => s.value === p.source)?.label ?? p.source}</InfoRow>
            <InfoRow label="Added on">{p.createdAt ? formatDate(p.createdAt) : null}</InfoRow>
          </div>
          <InfoRow label="HR notes">{p.notes ? <span className="whitespace-pre-line">{p.notes}</span> : <Muted>None</Muted>}</InfoRow>
        </dl>
      )}
      {canEdit ? (
        <FormSheet open={open} onOpenChange={setOpen} title="Edit details" description={`${p.code}. Email and phone number must not belong to another candidate.`}>
          {open ? <DetailsForm profile={p} onDone={() => setOpen(false)} /> : null}
        </FormSheet>
      ) : null}
    </Section>
  );
}

function DetailsForm({ profile, onDone }: { profile: CandidateProfile; onDone: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const form = useForm<CandidateDetailsInput, unknown, z.output<typeof candidateDetailsSchema>>({
    resolver: zodResolver(candidateDetailsSchema),
    defaultValues: {
      id: profile.id,
      name: profile.name,
      email: profile.email ?? "",
      phone: profile.phone ?? "",
      location: profile.location ?? "",
      links: profile.links ?? "",
      availability: profile.availability ?? "",
      noticePeriod: profile.noticePeriod ?? "",
      expectedJoiningDate: toDateInput(profile.expectedJoiningDate),
      notes: profile.notes ?? "",
    },
    ...formValidation,
  });
  const control = form.control as unknown as Control<CandidateDetailsInput>;

  const submit = form.handleSubmit((values) => {
    startTransition(async () => {
      const result = await updateCandidateDetails(values);
      if (!result.ok) {
        applyFieldErrors(result, form.setError);
        toast.error(result.error);
        return;
      }
      toast.success(result.message ?? "Details saved");
      emitDataChanged();
      router.refresh();
      onDone();
    });
  });

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
      <FormSheetBody className="space-y-6">
        <FormSection title="Contact">
          <div className="grid gap-4">
            <TextField control={control} name="name" label="Name" required />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField control={control} name="email" label="Email" type="email" />
              <TextField control={control} name="phone" label="Phone" type="tel" />
            </div>
            <TextField control={control} name="location" label="Location" placeholder="City" />
            <TextField control={control} name="links" label="LinkedIn or portfolio" type="url" placeholder="linkedin.com/in/name" />
          </div>
        </FormSection>
        <FormSection title="Availability">
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField control={control} name="availability" label="Availability" options={AVAILABILITY} placeholder="Not given" clearable />
            <TextField control={control} name="noticePeriod" label="Notice period" placeholder="For example 30 days" />
            <DateField control={control} name="expectedJoiningDate" label="Expected joining date" clearable />
          </div>
        </FormSection>
        <TextareaField control={control} name="notes" label="HR notes" rows={4} description="About the person, not one application. Seen by everyone with access to candidates." />
      </FormSheetBody>
      <FormSheetFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Spinner /> : null}
          Save details
        </Button>
      </FormSheetFooter>
    </form>
  );
}
