"use client";

import { TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { emitDataChanged } from "@/lib/events";
import { formatCurrency } from "@/lib/format";
import { saveAdjustment } from "../actions";
import { monthLabel, type LeftOutAdjustment } from "../types";

const amounts = (a: LeftOutAdjustment) =>
  [a.additions ? `bonus ${formatCurrency(a.additions)}` : "", a.deductions ? `deductions ${formatCurrency(a.deductions)}` : ""].filter(Boolean).join(", ");

/** Bonuses and deductions saved for people without days in the month: they are in no salary until entered elsewhere. */
export function LeftOutAdjustments({ month, items, canRemove }: { month: string; items: LeftOutAdjustment[]; canRemove: boolean }) {
  const label = monthLabel(month);
  return (
    <div role="status" className="flex items-start gap-2.5 rounded-lg border border-warning/30 bg-warning/8 px-3 py-2.5 text-sm">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
      <div className="min-w-0 flex-1 space-y-1.5">
        <p>
          Saved for {label}, but not in any salary: {items.length === 1 ? "this person has" : "these people have"} no days in this month. Enter the amount in
          a month they are paid for, then remove it here.
        </p>
        <ul className="space-y-1">
          {items.map((a) => (
            <li key={a.employeeId} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="tabular">
                <span className="font-medium">{a.name}</span>: {amounts(a)}
              </span>
              {canRemove ? (
                <ConfirmDialog
                  trigger={
                    <Button variant="outline" size="sm" aria-label={`Remove the adjustment of ${a.name}`}>
                      Remove
                    </Button>
                  }
                  title={`Remove the adjustment of ${a.name}?`}
                  description={`${a.name}, ${label}: ${amounts(a)}. It is deleted from this month. Expenses do not change.`}
                  confirmLabel="Remove"
                  onConfirm={async () => {
                    const result = await saveAdjustment({ employeeId: a.employeeId, month, additions: 0, deductions: 0, note: "" });
                    if (!result.ok) {
                      toast.error(result.error);
                      return false;
                    }
                    toast.success("Adjustment removed");
                    emitDataChanged();
                  }}
                />
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
