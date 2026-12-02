import { round2 } from "@/lib/format";
import { QTY_EPS, poolsOf, roundPrice, roundQty, type CostState } from "./stock-cost";

/**
 * Editing a saved stock purchase: what a new quantity or unit price does to the item, as pure
 * functions so the edit sheet previews exactly what the ledger will write. No database access here.
 *
 * The purchase is corrected in place. Its units and value change by the difference:
 *   quantity difference d = new quantity − old quantity (added to stock on hand)
 *   value difference    v = new quantity × new price − old quantity × old price
 * Stock on hand absorbs both, so the average cost of what is still in storage moves; units already
 * assigned to projects keep the cost they were assigned at. Stock bought before purchases became
 * expenses (the not-yet-expensed lot) is left alone.
 */

/** Text of a stock purchase's expense: what was bought. */
export const purchaseExpenseDescription = (itemName: string) => `Purchased Items – ${itemName}`;

export type PurchaseLine = { quantity: number; unitCost: number };

export type PurchaseEditPlan =
  | {
      ok: true;
      /** Units added to (or, below zero, taken from) stock on hand. */
      quantityDelta: number;
      /** Value added to (or taken from) stock on hand, net of GST. */
      valueDelta: number;
      /** The purchase's value before and after, net of GST (quantity × unit price). */
      oldTotal: number;
      newTotal: number;
      /** The item's stock on hand and average cost after the edit. */
      available: number;
      unitPrice: number;
    }
  | {
      ok: false;
      reason: string;
      /** The least quantity the purchase can have now, when the quantity is what blocks it. */
      minQuantity?: number;
    };

/**
 * What the edit does to the item, or why it can't be made.
 * `item` is the item as it is now. `lowestBalance` is the least stock on hand recorded by this
 * purchase and any movement after it (its balance snapshots), or null when unknown.
 * `lockedCost`: the purchase's quantity and price can't change (opening stock entered as on hand, or a
 * purchase saved with no expense).
 */
export function planPurchaseEdit(
  item: CostState,
  old: PurchaseLine,
  next: PurchaseLine,
  { lowestBalance = null, lockedCost = false }: { lowestBalance?: number | null; lockedCost?: boolean } = {},
): PurchaseEditPlan {
  const oldQty = roundQty(old.quantity);
  const newQty = roundQty(next.quantity);
  const oldCost = roundPrice(old.unitCost);
  const newCost = roundPrice(next.unitCost);
  const oldTotal = round2(oldQty * oldCost);
  const newTotal = round2(newQty * newCost);
  const quantityDelta = roundQty(newQty - oldQty);
  const valueDelta = round2(newTotal - oldTotal);
  const available = Math.max(0, item.available);

  if (!(newQty > 0)) return { ok: false, reason: "Quantity must be more than zero." };
  if (!(newCost >= 0)) return { ok: false, reason: "Unit price cannot be negative." };
  if (Math.abs(quantityDelta) <= QTY_EPS && Math.abs(newCost - oldCost) < 1e-9) {
    return { ok: true, quantityDelta: 0, valueDelta: 0, oldTotal, newTotal, available, unitPrice: item.unitPrice };
  }
  if (lockedCost) {
    return {
      ok: false,
      reason: "The quantity and price of opening stock, or of a purchase saved with no cost, can't change here. Use Adjust stock on the item to correct the count.",
    };
  }

  // Units of this purchase that are no longer in storage can't be taken back off it.
  const pools = poolsOf(item);
  const room = Math.min(available, pools.tracked ? pools.expensedQty : available, lowestBalance ?? Infinity);
  if (quantityDelta < 0 && -quantityDelta > room + QTY_EPS) {
    const minQuantity = roundQty(Math.max(0, oldQty - room));
    return {
      ok: false,
      reason:
        minQuantity >= oldQty
          ? "All the units of this purchase have been assigned or used since, so its quantity can't go down."
          : `Only ${roundQty(room)} of these units are still unused in storage, so the quantity can go down to ${minQuantity} at least.`,
      minQuantity,
    };
  }

  const newAvailable = roundQty(available + quantityDelta);
  const value = available * item.unitPrice + valueDelta;
  // The units and value of stock bought as an expense (the lot this purchase belongs to), after the edit.
  const expensedQty = roundQty((pools.tracked ? pools.expensedQty : available) + quantityDelta);
  const expensedValue = (pools.tracked ? pools.totalValue - pools.unexpensedValue : pools.totalValue) + valueDelta;
  if (expensedQty <= QTY_EPS) {
    // No such units left to carry the value: a price difference has nowhere to go.
    if (Math.abs(expensedValue) >= 0.005) {
      return {
        ok: false,
        reason: "None of this stock is in storage any more, so its price can't change: the units went out at the cost they had. Record the difference as a separate expense instead.",
      };
    }
    const unitPrice = newAvailable > QTY_EPS ? roundPrice(Math.max(0, value) / newAvailable) : item.unitPrice;
    return { ok: true, quantityDelta, valueDelta, oldTotal, newTotal, available: newAvailable, unitPrice };
  }
  if (expensedValue < -0.005 || value < -0.005) {
    return {
      ok: false,
      reason: "The stock still in storage is worth less than the price would come down by, so this price can't be saved. Record the difference as a separate correction instead.",
    };
  }
  return { ok: true, quantityDelta, valueDelta, oldTotal, newTotal, available: newAvailable, unitPrice: roundPrice(Math.max(0, value) / newAvailable) };
}

/** What a purchase's expense amounts to: the GST invoice total when one with a taxable amount was entered, else quantity × price. */
export function purchaseAmount(total: number, invoiceTotal: number | null | undefined) {
  return round2(invoiceTotal && invoiceTotal > 0 ? invoiceTotal : total);
}

/** A tolerance for comparing money in rupees. */
export const sameMoney = (a: number, b: number) => Math.abs(round2(a) - round2(b)) < 0.005;

/**
 * Whether a purchase's GST invoice is kept: it needs an invoice number, a GSTIN or a taxable amount.
 * An HSN/SAC or a date alone is not an invoice, and is not saved.
 */
export function hasPurchaseInvoice(g: { invoiceNumber?: string | null; gstin?: string | null; taxableAmount?: number | null } | null | undefined) {
  return Boolean(g && ((g.invoiceNumber ?? "").trim() || (g.gstin ?? "").trim() || round2(g.taxableAmount ?? 0) > 0));
}

type InvoiceMoney = { taxableAmount?: number | null; cgst?: number | null; sgst?: number | null; igst?: number | null; cess?: number | null };

/** Whether two GST invoices carry the same amounts (missing, empty and zero alike; no invoice counts as all zero). */
export function sameInvoiceMoney(a: InvoiceMoney | null | undefined, b: InvoiceMoney | null | undefined) {
  return (["taxableAmount", "cgst", "sgst", "igst", "cess"] as const).every((k) => sameMoney(a?.[k] ?? 0, b?.[k] ?? 0));
}

/**
 * The expense amount after an edit. An edit that leaves the quantity, the price and the invoice's
 * amounts alone keeps the amount as saved (older records may differ from today's arithmetic by a
 * paisa, and a vendor or payment mode fix must not move money).
 */
export function editedPurchaseAmount(
  saved: { amount: number; quantity: number; unitCost: number; invoice: InvoiceMoney | null },
  next: { quantity: number; unitCost: number; invoice: InvoiceMoney | null; invoiceTotal: number | null | undefined },
) {
  const total = round2(roundQty(next.quantity) * roundPrice(next.unitCost));
  const unchanged =
    sameMoney(total, round2(roundQty(saved.quantity) * roundPrice(saved.unitCost))) &&
    Boolean(saved.invoice) === Boolean(next.invoice) &&
    sameInvoiceMoney(saved.invoice, next.invoice);
  return unchanged ? saved.amount : purchaseAmount(total, next.invoiceTotal);
}

export { roundPrice, roundQty };
