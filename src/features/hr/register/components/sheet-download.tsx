"use client";

import { useId, useState } from "react";
import { Check, ChevronsUpDown, Download, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { FormSheet, FormSheetBody, FormSheetFooter } from "@/components/shared/form-sheet";
import { cn } from "@/lib/utils";
import { addMonths } from "../../salary/calc";
import type { MonthStart } from "../../salary/months";
import { longDayLabel } from "../format";
import { readSheetRequest } from "../request";

type Person = { id: string; name: string; code: string; left: string | null };
type Kind = "month" | "months" | "dates";

const KINDS: { value: Kind; label: string }[] = [
  { value: "month", label: "One month" },
  { value: "months", label: "Several months" },
  { value: "dates", label: "Any dates" },
];

/** Cards to pick one of a few choices. */
function Choices<T extends string>({ legend, value, options, onChange }: { legend: string; value: T; options: { value: T; label: string; hint?: string }[]; onChange: (value: T) => void }) {
  const id = useId();
  return (
    <div className="space-y-2">
      <p id={`${id}-legend`} className="text-[13px] font-medium">
        {legend}
      </p>
      <RadioGroup aria-labelledby={`${id}-legend`} value={value} onValueChange={(v) => onChange(v as T)} className={cn("grid gap-2", options.length > 2 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
        {options.map((o) => (
          <label
            key={o.value}
            htmlFor={`${id}-${o.value}`}
            className="flex cursor-pointer items-start gap-2.5 rounded-lg border bg-card p-3 has-[[aria-checked=true]]:border-primary/60 has-[[aria-checked=true]]:bg-primary/5"
          >
            <RadioGroupItem id={`${id}-${o.value}`} value={o.value} className="mt-0.5" />
            <span className="min-w-0 space-y-0.5">
              <span className="block text-sm font-medium">{o.label}</span>
              {o.hint ? <span className="block text-xs text-pretty text-muted-foreground">{o.hint}</span> : null}
            </span>
          </label>
        ))}
      </RadioGroup>
    </div>
  );
}

function PeriodInput({ type, label, value, onChange }: { type: "month" | "date"; label: string; value: string; onChange: (value: string) => void }) {
  const id = useId();
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id} className="text-[13px]">
        {label}
      </Label>
      <Input id={id} type={type} value={value} onChange={(e) => onChange(e.target.value)} className="tabular" />
    </div>
  );
}

function PeoplePicker({ people, value, onChange }: { people: Person[]; value: string[]; onChange: (ids: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const toggle = (personId: string) => onChange(value.includes(personId) ? value.filter((v) => v !== personId) : [...value, personId]);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-[13px]">
        People
      </Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button id={id} type="button" variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between px-2.5 font-normal">
            <span className="truncate">{value.length ? `${value.length} selected` : "Everyone"}</span>
            <ChevronsUpDown className="size-4 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) max-w-[calc(100vw-1rem)] min-w-64 p-0" align="start">
          <Command>
            <CommandInput placeholder="Search name or code" />
            <CommandList>
              <CommandEmpty>Nobody by that name.</CommandEmpty>
              <CommandGroup>
                {people.map((p) => (
                  <CommandItem key={p.id} value={`${p.name} ${p.code} ${p.id}`} onSelect={() => toggle(p.id)}>
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">{p.name}</span>
                      <span className="truncate text-xs text-muted-foreground">
                        {p.code}
                        {p.left ? ` · left ${longDayLabel(p.left)}` : ""}
                      </span>
                    </div>
                    <Check className={cn("size-4", value.includes(p.id) ? "opacity-100" : "opacity-0")} />
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {value.length ? (
        <div className="flex flex-wrap gap-1.5">
          {people
            .filter((p) => value.includes(p.id))
            .map((p) => (
              <span key={p.id} className="inline-flex max-w-full items-center gap-1 rounded-full border bg-muted/50 py-0.5 pr-1 pl-2.5 text-xs">
                <span className="truncate">{p.name}</span>
                <button type="button" className="rounded-full p-0.5 hover:bg-muted" aria-label={`Remove ${p.name}`} onClick={() => toggle(p.id)}>
                  <X className="size-3" />
                </button>
              </span>
            ))}
        </div>
      ) : null}
    </div>
  );
}

/** Saves a file the server sends, or shows the server's reason when there is none. */
async function saveFile(href: string): Promise<string | null> {
  const response = await fetch(href);
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    return body?.error ?? "The sheet could not be generated. Try again.";
  }
  const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? "attendance";
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return null;
}

/** The Download button of the attendance pages: which days, which people and what the file holds. */
export function SheetDownload({ month, thisMonth, start: startNow, people }: { month: string; thisMonth: string; start: MonthStart; people: Person[] }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [kind, setKind] = useState<Kind>("month");
  const [first, setFirst] = useState(month);
  const [last, setLast] = useState(month);
  const [from, setFrom] = useState(`${month}-01`);
  const [to, setTo] = useState("");
  const [start, setStart] = useState<MonthStart>(startNow);
  const [picked, setPicked] = useState<string[]>([]);
  const [times, setTimes] = useState(false);
  const [format, setFormat] = useState<"xlsx" | "csv">("xlsx");
  const timesId = useId();

  const params = new URLSearchParams();
  if (kind === "dates") {
    params.set("from", from);
    params.set("to", to);
  } else {
    params.set("month", first);
    if (kind === "months") params.set("toMonth", last);
    params.set("start", start);
  }
  for (const id of picked) params.append("employee", id);
  if (times) params.set("times", "1");
  params.set("format", format);
  const request = readSheetRequest(params, thisMonth);

  const pickMonths = (a: string, b: string) => {
    setFirst(a);
    setLast(b);
  };
  const yearStart = (y: string) => (y.slice(5) >= "04" ? `${y.slice(0, 4)}-04` : `${Number(y.slice(0, 4)) - 1}-04`);
  const quick =
    kind === "month"
      ? [
          { label: "This month", a: thisMonth, b: thisMonth },
          { label: "Last month", a: addMonths(thisMonth, -1), b: addMonths(thisMonth, -1) },
        ]
      : kind === "months"
        ? [
            { label: "Last 3 months", a: addMonths(thisMonth, -2), b: thisMonth },
            { label: "This financial year", a: yearStart(thisMonth), b: thisMonth },
          ]
        : [];

  const download = async () => {
    setPending(true);
    const error = await saveFile(`/api/hr/attendance/export?${params.toString()}`).catch(() => "The download did not finish. Check the connection and try again.");
    setPending(false);
    if (error) toast.error(error);
    else setOpen(false);
  };

  return (
    <>
      <Button variant="outline" className="w-full sm:w-auto" onClick={() => setOpen(true)}>
        <Download className="opacity-70" /> Download
      </Button>
      <FormSheet open={open} onOpenChange={setOpen} title="Download the attendance sheet" description="Pick the days, the people and what the file holds.">
        <FormSheetBody>
          <div className="space-y-6">
            <Choices legend="Which days" value={kind} options={KINDS} onChange={setKind} />
            <div className="space-y-2">
              {kind === "dates" ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <PeriodInput type="date" label="First day" value={from} onChange={setFrom} />
                  <PeriodInput type="date" label="Last day" value={to} onChange={setTo} />
                </div>
              ) : kind === "months" ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <PeriodInput type="month" label="First month" value={first} onChange={setFirst} />
                  <PeriodInput type="month" label="Last month" value={last} onChange={setLast} />
                </div>
              ) : (
                <PeriodInput type="month" label="Month" value={first} onChange={(v) => pickMonths(v, v)} />
              )}
              {quick.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {quick.map((q) => (
                    <Button key={q.label} type="button" size="sm" variant="outline" className="h-8" onClick={() => pickMonths(q.a, q.b)}>
                      {q.label}
                    </Button>
                  ))}
                </div>
              ) : null}
              {!request.ok ? (
                <p role="status" className="text-xs text-danger">
                  {request.error}
                </p>
              ) : null}
            </div>
            {kind === "dates" ? null : (
              <Choices
                legend="Each month runs"
                value={start}
                onChange={setStart}
                options={[
                  { value: "first", label: "1st to last day", hint: "The same days for everyone." },
                  { value: "joining_day", label: "From the joining day", hint: "Joined on the 12th: the 12th to the 11th." },
                ]}
              />
            )}
            <PeoplePicker people={people} value={picked} onChange={setPicked} />
            <Choices
              legend="File"
              value={format}
              onChange={setFormat}
              options={[
                { value: "xlsx", label: "Excel (.xlsx)", hint: "Colours, totals and one sheet a month." },
                { value: "csv", label: "CSV", hint: "One plain table, for other programs." },
              ]}
            />
            <label htmlFor={timesId} className="flex cursor-pointer items-start gap-2.5">
              <Checkbox id={timesId} checked={times} onCheckedChange={(v) => setTimes(v === true)} className="mt-0.5" />
              <span className="space-y-0.5 text-sm">
                <span className="block font-medium">In and out times, day by day</span>
                <span className="block text-xs text-pretty text-muted-foreground">
                  {format === "csv"
                    ? "The file is a list with one line per person and day (times, hours, late, notes) instead of the day grid."
                    : "Adds a sheet with one line per person and day: times, hours, late and notes."}
                </span>
              </span>
            </label>
          </div>
        </FormSheetBody>
        <FormSheetFooter>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void download()} disabled={pending || !request.ok} className="min-w-32">
            {pending ? <Spinner /> : <Download />}
            Download
          </Button>
        </FormSheetFooter>
      </FormSheet>
    </>
  );
}
