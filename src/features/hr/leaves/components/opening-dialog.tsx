"use client";

import { useState, useTransition } from "react";
import { SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { emitDataChanged } from "@/lib/events";
import { saveLeaveOpening } from "../actions";
import type { LeaveBalanceRow, LeaveBalanceType } from "../types";

type Entry = { used: string; extra: string };

/** Whole or half days from 0 to 366, or null when the text is not that. Empty counts as 0. */
function days(text: string): number | null {
  const n = text.trim() === "" ? 0 : Number(text);
  return Number.isFinite(n) && n >= 0 && n <= 366 && n * 2 === Math.round(n * 2) ? n : null;
}

/** One person's starting balance for a leave year: days used before the system, and days carried forward. */
export function LeaveOpeningButton({ row, types, yearStart, yearLabel }: { row: LeaveBalanceRow; types: LeaveBalanceType[]; yearStart: string; yearLabel: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon" className="size-9 text-muted-foreground" aria-label={`Starting balance for ${row.name}`} title="Starting balance">
          <SlidersHorizontal />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <OpeningForm row={row} types={types.filter((t) => t.known)} yearStart={yearStart} yearLabel={yearLabel} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function OpeningForm({ row, types, yearStart, yearLabel, onDone }: { row: LeaveBalanceRow; types: LeaveBalanceType[]; yearStart: string; yearLabel: string; onDone: () => void }) {
  const [pending, startTransition] = useTransition();
  // Only what was typed; the rest shows what is saved, also for a leave type added while this is open.
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const entryOf = (code: string): Entry => entries[code] ?? { used: String(row.opening[code]?.used || ""), extra: String(row.opening[code]?.extra || "") };
  const invalid = Object.values(entries).some((e) => days(e.used) === null || days(e.extra) === null);
  const set = (code: string, field: keyof Entry, value: string) => setEntries((prev) => ({ ...prev, [code]: { ...(prev[code] ?? entryOf(code)), [field]: value } }));

  const save = () =>
    startTransition(async () => {
      const result = await saveLeaveOpening({
        employeeId: row.employeeId,
        yearStart,
        entries: types.map((t) => ({ leaveType: t.code, used: days(entryOf(t.code).used) ?? 0, extra: days(entryOf(t.code).extra) ?? 0 })),
      });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(result.message ?? "Starting balance saved");
      emitDataChanged();
      onDone();
    });

  const field = (type: LeaveBalanceType, name: keyof Entry, label: string) => (
    <Input
      type="number"
      inputMode="decimal"
      min={0}
      max={366}
      step={0.5}
      value={entryOf(type.code)[name]}
      onChange={(e) => set(type.code, name, e.target.value)}
      onWheel={(e) => e.currentTarget.blur()}
      placeholder="0"
      aria-label={`${label}, ${type.name}`}
      aria-invalid={days(entryOf(type.code)[name]) === null || undefined}
      className="tabular"
    />
  );

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!invalid) save();
      }}
    >
      <DialogHeader>
        <DialogTitle>Starting balance for {row.name}</DialogTitle>
        <DialogDescription>Leave year {yearLabel}. For leave taken before attendance was kept here, and days carried forward from last year.</DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-[minmax(0,1fr)_6.5rem_6.5rem] items-center gap-x-3 gap-y-2 text-sm">
        <span className="text-xs font-medium text-muted-foreground">Leave type</span>
        <span className="text-xs font-medium text-muted-foreground">Already used</span>
        <span className="text-xs font-medium text-muted-foreground">Extra days</span>
        {types.map((t) => (
          <div key={t.code} className="contents">
            <span className="min-w-0 truncate">{t.name}</span>
            {field(t, "used", "Already used")}
            {t.yearlyQuota === null ? <span className="text-xs text-muted-foreground">No limit</span> : field(t, "extra", "Extra days")}
          </div>
        ))}
      </div>
      {invalid ? <p className="text-xs text-danger">Use whole or half days, from 0 to 366.</p> : null}
      <p className="text-xs text-muted-foreground">Salaries of months not finalised yet are worked out with this balance. Finalised months do not change.</p>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || invalid}>
          {pending ? <Spinner /> : null}
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}
