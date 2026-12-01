"use client";

import { useState } from "react";
import { CalendarClock, History, Inbox, MessageSquare, RefreshCcw } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Section } from "@/components/shared/page";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AuditChanges } from "@/features/finance/audit/components/audit-parts";
import type { ActivityItem, ActivityKind } from "../types";
import { formatDateTimeIST } from "./parts";

const META: Record<ActivityKind, { icon: LucideIcon; tone: string }> = {
  received: { icon: Inbox, tone: "bg-success/12 text-success" },
  status: { icon: RefreshCcw, tone: "bg-brand/12 text-brand-ink" },
  interview: { icon: CalendarClock, tone: "bg-chart-4/12 text-chart-4" },
  communication: { icon: MessageSquare, tone: "bg-info/12 text-info" },
  audit: { icon: History, tone: "bg-muted text-foreground" },
};

const FIRST = 25;

/** Everything that happened on this candidate, newest first. */
export function ActivitySection({ items }: { items: ActivityItem[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, FIRST);

  return (
    <Section title="Activity" description="Applications, status changes, interviews, communication and changes to the profile, newest first.">
      {items.length ? (
        <>
          <ol>
            {shown.map((item, i) => (
              <ActivityRow key={item.id} item={item} last={i === shown.length - 1} />
            ))}
          </ol>
          {items.length > FIRST ? (
            <div className="mt-4 flex justify-center">
              <Button variant="outline" size="sm" onClick={() => setAll((v) => !v)}>
                {all ? "Show fewer" : `Show all ${items.length}`}
              </Button>
            </div>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>
      )}
    </Section>
  );
}

function ActivityRow({ item, last }: { item: ActivityItem; last: boolean }) {
  const meta = META[item.kind];
  const Icon = meta.icon;
  return (
    <li className="relative flex gap-3 pb-5 last:pb-0">
      {!last ? <span className="absolute top-8 bottom-0 left-4 w-px -translate-x-1/2 bg-border" aria-hidden /> : null}
      <span className={cn("relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full", meta.tone)}>
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-0.5">
        <p className="text-sm font-medium [overflow-wrap:anywhere]">{item.title}</p>
        {item.detail ? <p className="line-clamp-3 text-xs whitespace-pre-line text-muted-foreground [overflow-wrap:anywhere]">{item.detail}</p> : null}
        <AuditChanges changes={item.changes} />
        <p className="text-xs text-muted-foreground">
          {formatDateTimeIST(item.at)}
          {item.byName ? ` · ${item.byName}` : ""}
        </p>
      </div>
    </li>
  );
}
