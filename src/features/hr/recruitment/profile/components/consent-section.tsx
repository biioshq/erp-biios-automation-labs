"use client";

import { useState } from "react";
import { ShieldCheck, ShieldOff } from "lucide-react";
import { Section } from "@/components/shared/page";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { formatDate } from "@/lib/format";
import { setFutureConsent } from "../actions";
import type { CandidateProfile } from "../types";
import { InfoRow, Muted, availabilityLabel, useRunAction } from "./parts";

/** Availability, notice period, expected joining, and consent (this application and future openings). */
export function ConsentSection({ profile, canEdit }: { profile: CandidateProfile; canEdit: boolean }) {
  const p = profile;
  const [target, setTarget] = useState<boolean | null>(null);
  const future = p.consent.futureConsideration;
  const how = p.consent.source === "form" ? "On the application form" : p.consent.source === "hr" ? "Recorded by HR" : null;

  return (
    <Section
      title="Availability and consent"
      actions={
        canEdit ? (
          <Button variant="outline" size="sm" onClick={() => setTarget(!future)}>
            {future ? <ShieldOff /> : <ShieldCheck />}
            {future ? "Withdraw consent" : "Record consent"}
          </Button>
        ) : null
      }
    >
      <dl className="grid gap-3.5">
        <div className="grid grid-cols-2 gap-3">
          <InfoRow label="Availability">{availabilityLabel(p.availability)}</InfoRow>
          <InfoRow label="Notice period">{p.noticePeriod}</InfoRow>
        </div>
        <InfoRow label="Expected joining date">{p.expectedJoiningDate ? formatDate(p.expectedJoiningDate) : null}</InfoRow>
        <InfoRow label="Consent for this application">
          {p.consent.applicationAt ? `Given on ${formatDate(p.consent.applicationAt)}` : <Muted>Not recorded</Muted>}
        </InfoRow>
        <InfoRow label="Consent for future openings">
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={future ? "success" : "neutral"}>{future ? "Yes" : "No"}</StatusBadge>
            {p.consent.futureAt ? (
              <span className="text-xs text-muted-foreground">
                {future ? "Since" : "Changed on"} {formatDate(p.consent.futureAt)}
                {how ? ` · ${how}` : ""}
              </span>
            ) : how ? (
              <span className="text-xs text-muted-foreground">{how}</span>
            ) : null}
          </span>
          {p.consent.note ? <span className="mt-1 block text-xs whitespace-pre-line text-muted-foreground">{p.consent.note}</span> : null}
        </InfoRow>
      </dl>
      {canEdit ? (
        <ConsentDialog
          candidateId={p.id}
          to={target}
          onClose={() => setTarget(null)}
        />
      ) : null}
    </Section>
  );
}

function ConsentDialog({ candidateId, to, onClose }: { candidateId: string; to: boolean | null; onClose: () => void }) {
  const { pending, run } = useRunAction();
  const [note, setNote] = useState("");
  const open = to !== null;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o && !pending) {
          setNote("");
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (to === null) return;
            void run(() => setFutureConsent({ id: candidateId, futureConsideration: to, note: note || undefined }), {
              success: to ? "Consent for future openings recorded" : "Consent for future openings withdrawn",
              onDone: () => {
                setNote("");
                onClose();
              },
            });
          }}
        >
          <DialogHeader>
            <DialogTitle>{to ? "Record consent for future openings" : "Withdraw consent for future openings"}</DialogTitle>
            <DialogDescription>
              {to
                ? "Only record this when the candidate has agreed that Biios may keep their details and contact them about future openings."
                : "The candidate no longer wants to be considered for future openings. Their profile is kept until it is reviewed for retention."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="consent-note">How and when it was given (optional)</Label>
            <Textarea
              id="consent-note"
              rows={3}
              maxLength={300}
              value={note}
              placeholder={to ? "For example: agreed by email on 3 Dec" : "For example: asked by phone to be removed"}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Spinner /> : null}
              {to ? "Record consent" : "Withdraw consent"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
