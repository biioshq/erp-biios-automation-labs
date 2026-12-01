"use client";

import { useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";
import { formatNumber } from "@/lib/format";
import type { OpeningView } from "../types";

/**
 * Open / Closed / All over the URL's ?status (no value means open). Same look as the other lists'
 * quick filters; scrolls sideways on phones.
 */
export function OpeningStatusChips({ view, counts }: { view: OpeningView; counts: { open: number; closed: number } }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();

  const chips: { value: OpeningView; label: string; count: number }[] = [
    { value: "open", label: "Open", count: counts.open },
    { value: "closed", label: "Closed", count: counts.closed },
    { value: "all", label: "All", count: counts.open + counts.closed },
  ];

  const choose = (value: OpeningView) => {
    const next = new URLSearchParams(searchParams.toString());
    if (value === "open") next.delete("status");
    else next.set("status", value);
    next.delete("page");
    const qs = next.toString();
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };

  return (
    <div role="group" aria-label="Opening status" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:px-0 [&::-webkit-scrollbar]:hidden">
      {chips.map((c) => {
        const active = view === c.value;
        return (
          <button
            key={c.value}
            type="button"
            aria-pressed={active}
            onClick={() => choose(c.value)}
            className={cn(
              "inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm transition-colors md:min-h-8",
              active ? "border-foreground bg-foreground font-medium text-background" : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
              pending && "opacity-70",
            )}
          >
            {c.label}
            <span className={cn("tabular text-xs", active ? "text-background/70" : "text-muted-foreground")}>{formatNumber(c.count)}</span>
          </button>
        );
      })}
    </div>
  );
}
