"use client";

import { useId, useState } from "react";
import { CalendarRange } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FormSection } from "@/components/forms/fields";
import { emitDataChanged } from "@/lib/events";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { addMonths } from "../../salary/calc";
import { MONTH_STARTS, daysBetween, monthStartIn, salaryPeriod, type MonthStart, type MonthStartChange } from "../../salary/months";
import { monthLabel, shortDay } from "../../salary/types";
import { saveMonthStart } from "../actions";
import type { MonthStartData } from "../queries";

const label = (start: MonthStart) => (start === "joining_day" ? "each person's joining day" : "the 1st");

/** The changes with `start` from `from` on, as the server saves them. */
function withChange(changes: MonthStartChange[], from: string, start: MonthStart): MonthStartChange[] {
  const before = changes.filter((c) => c.from < from);
  return monthStartIn(from, before) === start ? before : [...before, { from, start }];
}

/**
 * How salary months start, from which month on. Kept apart from the rules form: it has its own month,
 * and shows what the first months look like before anything is saved.
 */
export function MonthStartCard({ data, canEdit }: { data: MonthStartData; canEdit: boolean }) {
  const { changes, thisMonth, firstOpen, noJoinDate, affected } = data;
  const id = useId();
  const latest = changes.at(-1)?.start ?? "first";
  const [start, setStart] = useState<MonthStart>(latest);
  // This month and the ones around it, from the first month that is not finalised.
  const months = [-2, -1, 0, 1, 2, 3].map((n) => addMonths(thisMonth, n)).filter((m) => !firstOpen || m >= firstOpen);
  const suggested = [addMonths(thisMonth, 1), ...months].find((m) => months.includes(m)) ?? firstOpen ?? thisMonth;
  const [from, setFrom] = useState(suggested);
  const options = months.includes(from) ? months : [...months, from].sort();

  const next = withChange(changes, from, start);
  const changed = JSON.stringify(next) !== JSON.stringify(changes);
  const now = monthStartIn(thisMonth, changes);
  const planned = changes.filter((c) => c.from > thisMonth);

  // Someone who joined on the 12th, two years before.
  const example = `${Number(from.slice(0, 4)) - 2}-01-12`;
  const rows = [addMonths(from, -1), from, addMonths(from, 1)].map((month) => ({ month, period: salaryPeriod(month, example, next) }));

  return (
    <FormSection title="Salary month" icon={<CalendarRange />} description="Which days a month covers, for the salary and the attendance sheet." className="min-w-0">
      <p className="text-sm">
        Months now start on <span className="font-medium">{label(now)}</span>.
        {planned.map((c) => ` From ${monthLabel(c.from)} they start on ${label(c.start)}.`).join("")}
      </p>
      <RadioGroup aria-label="Months start on" value={start} onValueChange={(v) => setStart(v as MonthStart)} disabled={!canEdit} className="grid gap-2 sm:grid-cols-2">
        {MONTH_STARTS.map((o) => (
          <label
            key={o.value}
            htmlFor={`${id}-${o.value}`}
            className={cn(
              "flex items-start gap-3 rounded-lg border bg-card p-3 has-[[aria-checked=true]]:border-primary/60 has-[[aria-checked=true]]:bg-primary/5",
              canEdit ? "cursor-pointer" : "cursor-not-allowed opacity-80",
            )}
          >
            <RadioGroupItem id={`${id}-${o.value}`} value={o.value} className="mt-0.5" />
            <span className="min-w-0 space-y-0.5">
              <span className="block text-sm font-medium">{o.label}</span>
              <span className="block text-xs text-pretty text-muted-foreground">{o.description}</span>
            </span>
          </label>
        ))}
      </RadioGroup>

      {canEdit && (start !== latest || planned.length) ? (
        <div className="space-y-3 rounded-lg border bg-surface/40 p-3">
          <div className="space-y-1.5 sm:max-w-xs">
            <Label htmlFor={`${id}-from`} className="text-[13px]">
              From which month
            </Label>
            <Select value={from} onValueChange={setFrom}>
              <SelectTrigger id={`${id}-from`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {options.map((m) => (
                  <SelectItem key={m} value={m}>
                    {monthLabel(m)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {firstOpen ? <p className="text-xs text-muted-foreground">Months up to {monthLabel(addMonths(firstOpen, -1))} are finalised and do not change.</p> : null}
          </div>
          <div className="space-y-1 text-sm">
            <p className="font-medium">Someone who joined on the 12th gets</p>
            <ul className="space-y-0.5 text-muted-foreground">
              {rows.map(({ month, period }) => {
                const extra = period.parts.length > 1 ? period.parts[0] : null;
                const last = period.parts[period.parts.length - 1];
                const short = last.from > last.span.from;
                return (
                  <li key={month}>
                    <span className="text-foreground">{monthLabel(month)}:</span> {shortDay(period.from)} to {shortDay(period.to)}
                    {extra ? `. ${daysBetween(extra.from, extra.to)} days left over from the change (${shortDay(extra.from)} to ${shortDay(extra.to)}) are paid at their share of a month, on top of the full month` : ""}
                    {short ? `. Paid for ${daysBetween(last.from, last.to)} of ${daysBetween(last.span.from, last.span.to)} days: the days before were paid with the month before` : ""}
                  </li>
                );
              })}
            </ul>
          </div>
          <ConfirmDialog
            trigger={
              <Button type="button" disabled={!changed}>
                Change the salary month
              </Button>
            }
            title={`Start months on ${label(start)} from ${monthLabel(from)}?`}
            description={
              <>
                {start === "joining_day"
                  ? `This changes the days and the pay of ${formatNumber(affected)} ${affected === 1 ? "person who joined" : "people who joined"} on another day than the 1st, for ${monthLabel(from)} and every month after it.`
                  : `Everyone's months run from the 1st to the last day again, for ${monthLabel(from)} and every month after it.`}{" "}
                {from <= thisMonth ? "Months already worked out but not finalised change too. " : ""}
                Attendance already marked stays as it is. Expenses do not change.
              </>
            }
            confirmLabel="Change the salary month"
            destructive={false}
            onConfirm={async () => {
              const result = await saveMonthStart({ from, start });
              if (!result.ok) {
                toast.error(result.error);
                return false;
              }
              toast.success(result.message ?? "Salary month saved");
              emitDataChanged();
            }}
          />
        </div>
      ) : null}

      {noJoinDate.length ? (
        <p className="text-xs text-pretty text-muted-foreground">
          No joining date is set for {noJoinDate.length > 4 ? `${noJoinDate.slice(0, 4).join(", ")} and ${noJoinDate.length - 4} more` : noJoinDate.join(", ")}. Their months always start on the 1st, and they count as employed on every earlier day. Set it on the Employees page.
        </p>
      ) : null}
    </FormSection>
  );
}
