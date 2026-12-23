import Link from "next/link";
import { cn } from "@/lib/utils";
import type { MonthStart } from "../../salary/months";

const VIEWS: { value: MonthStart; label: string }[] = [
  { value: "first", label: "1st to last day" },
  { value: "joining_day", label: "From joining day" },
];

/** Shows the month from the 1st, or from each person's joining day. Only changes the view. */
export function MonthStartToggle({ month, start }: { month: string; start: MonthStart }) {
  return (
    <nav aria-label="How the month starts" className="flex w-full rounded-lg border bg-muted/40 p-0.5 sm:w-auto">
      {VIEWS.map((v) => (
        <Link
          key={v.value}
          href={`?${new URLSearchParams({ month, start: v.value }).toString()}`}
          scroll={false}
          aria-current={v.value === start ? "true" : undefined}
          className={cn(
            "flex min-h-8 flex-1 items-center justify-center rounded-md px-3 text-sm whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-none",
            v.value === start ? "bg-card font-medium shadow-xs" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {v.label}
        </Link>
      ))}
    </nav>
  );
}
