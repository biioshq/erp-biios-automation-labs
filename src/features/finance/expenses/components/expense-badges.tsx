import { Boxes, Landmark, PackageX, PackagePlus, Repeat } from "lucide-react";
import { Money } from "@/components/shared/money";
import { StatusBadge, type Tone } from "@/components/shared/status-badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { EXPENSE_NATURES, PAYMENT_METHODS, PAYMENT_STATUSES, labelOf, type ExpenseNature, type ExpenseSource } from "@/lib/constants";
import { formatDate, formatNumber } from "@/lib/format";
import { isPlaceholderVendor } from "@/lib/vendors";
import type { ExpensePaymentStatus, ExpensePaymentSummary, ExpenseRow } from "../types";

export { isGeneratedExpense, isInventoryExpense } from "../sources";

type Headline = Pick<ExpenseRow, "source" | "vendor" | "description" | "purchase">;

/**
 * The name an expense is listed by. A stock purchase reads by what was bought ("Purchased Items"
 * with the item's name), since its vendor is often the placeholder "Stock purchase"; others by vendor.
 */
export function expenseTitle(row: Headline): string {
  return row.source === "inventory_purchase" && row.description ? row.description : row.vendor;
}

/** The vendor as a name, or null for the placeholder written when a purchase had none. */
export function realVendor(vendor: string): string | null {
  return isPlaceholderVendor(vendor) ? null : vendor;
}

/**
 * The second line of a stock purchase: its real vendor and how much was bought ("5 pcs"), when
 * known. Empty for other expenses, whose description goes there instead.
 */
export function purchaseDetails(row: Headline): string[] {
  if (row.source !== "inventory_purchase") return [];
  const parts: string[] = [];
  const vendor = realVendor(row.vendor);
  if (vendor) parts.push(vendor);
  // Only with the item's unit: without the item the description is the stored "<qty> <unit> <name>" already.
  if (row.purchase?.quantity != null && row.purchase.unit) parts.push(`${formatNumber(row.purchase.quantity)} ${row.purchase.unit}`);
  return parts;
}

const PAYMENT_TONES: Record<ExpensePaymentStatus, Tone> = { paid: "success", partial: "info", unpaid: "warning", overdue: "danger", stock: "neutral" };

/** Paid / Partly paid / Unpaid / Overdue, or "From stock" for stock assignments (no payment of their own). */
export function PaymentStatusBadge({ payment, className }: { payment: Pick<ExpensePaymentSummary, "status">; className?: string }) {
  const label = payment.status === "stock" ? "From stock" : labelOf(PAYMENT_STATUSES, payment.status);
  return (
    <StatusBadge tone={PAYMENT_TONES[payment.status]} className={className}>
      {label}
    </StatusBadge>
  );
}

/** Status words on the Total expenses and Outstanding payments lists: "Outstanding" reads plainer there than "Unpaid". */
const STATE_LABELS: Record<ExpensePaymentStatus, string> = {
  paid: "Paid",
  partial: "Partly paid",
  unpaid: "Outstanding",
  overdue: "Overdue",
  stock: "From stock",
};

/**
 * Where an expense stands: "Paid" with the day it was paid, or "Outstanding", "Partly paid" or
 * "Overdue" with what is still owed. `compact` keeps it on one line for phone cards.
 */
export function PaymentStateCell({
  payment,
  compact = false,
  showOwed = false,
  showMethod = false,
}: {
  payment: ExpensePaymentSummary;
  compact?: boolean;
  /** Also say how much is owed and when it is due (lists that have no Owed column). */
  showOwed?: boolean;
  /** Name the method of the latest payment after the day it was paid. */
  showMethod?: boolean;
}) {
  const badge = (
    <StatusBadge tone={PAYMENT_TONES[payment.status]} className={compact ? "h-5 px-2 text-[11px]" : undefined}>
      {STATE_LABELS[payment.status]}
    </StatusBadge>
  );
  const method = showMethod && payment.lastMethod ? ` · ${labelOf(PAYMENT_METHODS, payment.lastMethod)}` : "";
  const paidOn = payment.status === "paid" && payment.lastPaidOn ? `on ${formatDate(payment.lastPaidOn)}${method}` : null;
  const owed =
    showOwed && payment.status !== "paid" && payment.status !== "stock" && payment.outstanding > 0 ? (
      <>
        <Money value={payment.outstanding} /> owed{payment.dueOn ? ` · due ${formatDate(payment.dueOn)}` : ""}
      </>
    ) : null;
  if (compact) {
    return (
      <span className="inline-flex items-center gap-1.5">
        {badge}
        {paidOn ? <span className="text-[11px] whitespace-nowrap text-muted-foreground">{paidOn}</span> : null}
      </span>
    );
  }
  return (
    <div className="min-w-24 space-y-0.5">
      {badge}
      {paidOn || owed ? <p className="pl-1 text-[11px] whitespace-nowrap text-muted-foreground">{paidOn ?? owed}</p> : null}
    </div>
  );
}

/** A small marker on expenses that came from, or were paid through, a bank statement line. */
export function BankMarker({ className }: { className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex shrink-0">
          <StatusBadge tone="neutral" dot={false} icon={<Landmark className="size-3" aria-hidden />} className={className ?? "h-5 px-1.5 text-[10.5px]"}>
            Bank
          </StatusBadge>
        </span>
      </TooltipTrigger>
      <TooltipContent>From a bank statement line, or paid through one</TooltipContent>
    </Tooltip>
  );
}

/** Direct or Indirect, quietly: it classifies, it does not warn. */
export function NatureBadge({ nature, className }: { nature: ExpenseNature; className?: string }) {
  return (
    <StatusBadge tone={nature === "direct" ? "brand" : "neutral"} dot={false} className={className}>
      {labelOf(EXPENSE_NATURES, nature)}
    </StatusBadge>
  );
}

/**
 * "Recurring", "Stock purchase", "From inventory" or "Stock used, counted at purchase" for generated
 * expenses; nothing for manual ones.
 */
export function ExpenseSourceBadge({
  source,
  countedAtPurchase = false,
  className,
}: {
  source: ExpenseSource;
  /** Stock expensed when it was bought: a project cost, left out of company totals. */
  countedAtPurchase?: boolean;
  className?: string;
}) {
  if (source === "recurring") {
    return (
      <StatusBadge tone="info" dot={false} icon={<Repeat className="size-3" aria-hidden />} className={className}>
        Recurring
      </StatusBadge>
    );
  }
  if (source === "inventory_purchase") {
    return (
      <StatusBadge tone="brand" dot={false} icon={<PackagePlus className="size-3" aria-hidden />} className={className}>
        Stock purchase
      </StatusBadge>
    );
  }
  if (source === "inventory_assignment" && countedAtPurchase) {
    // The tooltip helps on desktop; phones get a visible note on the card and in the detail drawer.
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex">
            <StatusBadge tone="neutral" dot={false} icon={<Boxes className="size-3" aria-hidden />} className={className}>
              Stock used, counted at purchase
            </StatusBadge>
          </span>
        </TooltipTrigger>
        <TooltipContent>Expensed when the stock was bought, so it counts in the project&apos;s spend but not again in company totals</TooltipContent>
      </Tooltip>
    );
  }
  if (source === "inventory_assignment") {
    return (
      <StatusBadge tone="brand" dot={false} icon={<Boxes className="size-3" aria-hidden />} className={className}>
        From inventory
      </StatusBadge>
    );
  }
  if (source === "inventory_wastage") {
    return (
      <StatusBadge tone="neutral" dot={false} icon={<PackageX className="size-3" aria-hidden />} className={className}>
        Stock wastage
      </StatusBadge>
    );
  }
  if (source === "liability_interest") {
    return (
      <StatusBadge tone="info" dot={false} icon={<Landmark className="size-3" aria-hidden />} className={className}>
        Loan interest
      </StatusBadge>
    );
  }
  return null;
}

/**
 * One expense as a phone card: vendor and amount, number and date, then project and badges.
 * `mutedIfCounted`: in a list whose totals leave out stock counted at purchase (the Expenses list),
 * those rows show a muted amount and say they are not in the totals. Not for project views, where they count.
 */
export function ExpenseMobileCard({
  row,
  showProject = true,
  mutedIfCounted = false,
  showPaymentState = false,
}: {
  row: ExpenseRow;
  showProject?: boolean;
  mutedIfCounted?: boolean;
  /** Total expenses: every row says where it stands, "Paid on <day>" included. */
  showPaymentState?: boolean;
}) {
  const muted = mutedIfCounted && row.countedAtPurchase;
  const details = purchaseDetails(row);
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 flex-1 truncate font-medium">{expenseTitle(row)}</p>
        <div className="shrink-0 text-right">
          <Money value={row.amount} className={muted ? "font-semibold text-muted-foreground" : "font-semibold"} />
          {muted ? <p className="text-[11px] text-muted-foreground">Not in totals</p> : null}
        </div>
      </div>
      <p className="truncate text-xs text-muted-foreground">
        <span className="font-mono">{row.number}</span> · {formatDate(row.date)}
      </p>
      {details.length ? <p className="truncate text-xs text-muted-foreground">{details.join(" · ")}</p> : null}
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
        {showProject ? (
          row.project ? (
            <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-xs text-muted-foreground">
              <span className="size-2 shrink-0 rounded-full" style={{ background: row.project.color }} aria-hidden />
              <span className="truncate">{row.project.name}</span>
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">Overhead</span>
          )
        ) : null}
        <ExpenseSourceBadge source={row.source} countedAtPurchase={row.countedAtPurchase} className="h-5 px-2 text-[11px]" />
        {row.fromBank ? <BankMarker /> : null}
        <StatusBadge tone="neutral" dot={false} className="h-5 px-2 text-[11px]">
          {row.categoryLabel}
        </StatusBadge>
        {showPaymentState && row.payment && row.payment.status !== "stock" ? (
          <PaymentStateCell payment={row.payment} compact />
        ) : row.payment && row.payment.status !== "paid" && row.payment.status !== "stock" ? (
          <PaymentStatusBadge payment={row.payment} className="h-5 px-2 text-[11px]" />
        ) : null}
      </div>
    </div>
  );
}
