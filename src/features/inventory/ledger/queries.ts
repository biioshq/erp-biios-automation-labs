import "server-only";

import { Types } from "mongoose";
import { connectDB } from "@/server/db";
import { BankAccount, Expense, FileModel, InventoryAllocation, InventoryItem, InventoryMovement, Project } from "@/server/models";
import { purchaseVendorShown } from "@/server/services/inventory-ledger";
import { toDateInput } from "@/lib/dates";
import { isOpeningOnHand } from "@/lib/inventory-opening";
import { getProjectOptions } from "@/server/lookups";
import { returnableOf, roundQty } from "@/server/services/inventory-ledger";
import { projectSpend } from "@/server/services/metrics";
import { iso } from "@/server/serialize";
import { round2 } from "@/lib/format";
import { getStockStatus } from "@/lib/stock-status";
import { GST_RATES } from "@/config/company";
import type { MovementType, ProjectStage } from "@/lib/constants";
import { variantHint } from "@/features/inventory/items/attributes";
import type { HeldItem, LastPurchase, LedgerItem, LedgerProject, ProjectImpact, PurchaseEditRecord, RecentOperation } from "./types";

/**
 * Units wasted on projects, per item. They stay in `item.allocated` (and `quantity`) for good, as
 * the projects bore their cost, but are no longer in use: lists show allocated less these.
 */
export async function wastedInUseByItem(itemIds?: Types.ObjectId[]): Promise<Map<string, number>> {
  const rows = await InventoryAllocation.aggregate<{ _id: Types.ObjectId; wasted: number }>([
    { $match: { quantity: { $gt: 0 }, quantityWasted: { $gt: 0 }, ...(itemIds ? { item: { $in: itemIds } } : {}) } },
    { $group: { _id: "$item", wasted: { $sum: { $min: ["$quantityWasted", "$quantity"] } } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), roundQty(r.wasted)]));
}

/** Units in use on projects: allocated less what was wasted there. */
export const inUseOf = (allocated: number, wasted = 0) => roundQty(Math.max(0, allocated - wasted));

export async function getLedgerItems(): Promise<LedgerItem[]> {
  await connectDB();
  const [items, wasted] = await Promise.all([InventoryItem.find({ archivedAt: null }).sort({ name: 1 }).lean(), wastedInUseByItem()]);
  // Rounded to the ledger's 3 decimals so float drift stored by older writes
  // (0.19999999999999998 kg) does not make the forms refuse the 0.2 they show.
  return items.map((i) => {
    const allocated = inUseOf(i.allocated, wasted.get(String(i._id)));
    return {
      id: String(i._id),
      name: i.name,
      sku: i.sku,
      unit: i.unit ?? "pcs",
      available: roundQty(i.available),
      allocated,
      quantity: roundQty(roundQty(i.available) + allocated),
      minStock: i.minStock,
      unitPrice: i.unitPrice,
      unexpensedQty: typeof i.unexpensedQty === "number" ? i.unexpensedQty : null,
      unexpensedValue: typeof i.unexpensedValue === "number" ? i.unexpensedValue : null,
      lastPurchasePrice: i.lastPurchasePrice ?? null,
      vendor: i.vendor ?? null,
      location: i.location?.trim() || null,
      status: getStockStatus(roundQty(i.available), i.minStock),
      variant: variantHint({ attributes: i.attributes, subcategory: null }, 30),
    };
  });
}

type StoredInvoice = { gstin?: string | null; hsnSac?: string | null; taxableAmount?: number | null; cgst?: number | null; sgst?: number | null; igst?: number | null };

/** The standard GST rate a bill was taxed at, or null when there is no tax base or it matches no standard rate. */
export function gstRateOf(invoice: StoredInvoice | null | undefined): number | null {
  const taxable = invoice?.taxableAmount ?? 0;
  if (!(taxable > 0)) return null;
  const percent = (((invoice?.cgst ?? 0) + (invoice?.sgst ?? 0) + (invoice?.igst ?? 0)) / taxable) * 100;
  // Within a quarter percent: suppliers round each head to the rupee or paisa.
  const rate = GST_RATES.find((r) => Math.abs(r - percent) <= 0.25);
  return rate ?? null;
}

/** Each item's most recent purchase (latest date, then latest entry), for the purchase form to fill from. */
export async function getLastPurchases(): Promise<Record<string, LastPurchase>> {
  await connectDB();
  const rows = await InventoryMovement.aggregate<{ _id: Types.ObjectId; date: Date; vendor?: string | null; invoice?: StoredInvoice | null }>([
    { $match: { type: "purchase" } },
    { $sort: { item: 1, date: -1, _id: -1 } },
    { $group: { _id: "$item", date: { $first: "$date" }, vendor: { $first: "$vendor" }, invoice: { $first: "$invoice" } } },
  ]);
  const out: Record<string, LastPurchase> = {};
  for (const r of rows) {
    out[String(r._id)] = {
      date: iso(r.date)!,
      vendor: r.vendor?.trim() || null,
      gstin: r.invoice?.gstin?.trim() || null,
      hsnSac: r.invoice?.hsnSac?.trim() || null,
      rate: gstRateOf(r.invoice),
    };
  }
  return out;
}

export async function getLedgerProjects(): Promise<LedgerProject[]> {
  const options = await getProjectOptions();
  return options.map((p) => ({ id: p.value, name: p.label, description: p.description, status: p.status, color: p.color }));
}

type PopulatedItem = { _id: Types.ObjectId; name: string; sku: string; unit?: string } | null;
type PopulatedProject = { _id: Types.ObjectId; name: string; color?: string } | null;
type PopulatedUser = { _id: Types.ObjectId; name?: string } | null;

export async function getRecentOperations(type: MovementType, limit = 8): Promise<RecentOperation[]> {
  await connectDB();
  const docs = await InventoryMovement.find({ type })
    .sort({ date: -1, _id: -1 })
    .limit(limit)
    .populate("item", "name sku unit")
    .populate("project", "name color")
    .populate("createdBy", "name")
    .lean();
  return docs.map((m) => {
    const item = m.item as unknown as PopulatedItem;
    const project = m.project as unknown as PopulatedProject;
    const by = m.createdBy as unknown as PopulatedUser;
    return {
      id: String(m._id),
      type: m.type as MovementType,
      item: item?._id
        ? { id: String(item._id), name: item.name, sku: item.sku, unit: item.unit ?? "pcs" }
        : { id: "", name: "Deleted item", sku: "", unit: "pcs" },
      quantity: m.quantity,
      project: project?._id ? { id: String(project._id), name: project.name, color: project.color ?? "#4a82cc" } : null,
      stage: (m.stage as ProjectStage | undefined) ?? null,
      unitCost: m.unitCost ?? 0,
      totalCost: m.totalCost ?? 0,
      vendor: m.vendor ?? null,
      date: iso(m.date)!,
      createdAt: iso(m.createdAt as Date)!,
      by: by?.name ?? null,
    };
  });
}

/**
 * Items a project currently holds and can return, with the assignments to price a return (latest
 * first). Units wasted on the project are left out of `held` and `cost`: they cannot come back.
 */
export async function getHeldItems(projectId: string): Promise<HeldItem[]> {
  if (!Types.ObjectId.isValid(projectId)) return [];
  await connectDB();
  const allocations = await InventoryAllocation.find({ project: new Types.ObjectId(projectId), quantity: { $gt: 0 } })
    .sort({ assignedAt: -1, _id: -1 })
    .populate("item", "name sku unit archivedAt")
    .lean();
  const byItem = new Map<string, HeldItem>();
  for (const a of allocations) {
    const item = a.item as unknown as (PopulatedItem & { archivedAt?: Date | null }) | null;
    if (!item?._id || item.archivedAt) continue;
    const returnable = returnableOf(a);
    if (returnable <= 0) continue;
    const id = String(item._id);
    const entry =
      byItem.get(id) ?? { itemId: id, name: item.name, sku: item.sku, unit: item.unit ?? "pcs", held: 0, cost: 0, lots: [] };
    entry.held = roundQty(entry.held + returnable);
    // What returning all of the lot credits (its expense drops to the wasted units' share),
    // rounded as the expense is, so this matches "Credit to project" for everything.
    entry.cost = round2(entry.cost + round2(a.quantity * a.unitCost) - round2(roundQty(a.quantity - returnable) * a.unitCost));
    entry.lots.push({ quantity: a.quantity, returnable, unitCost: a.unitCost, stage: a.stage as ProjectStage, assignedAt: iso(a.assignedAt)! });
    byItem.set(id, entry);
  }
  return [...byItem.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function getProjectImpact(projectId: string): Promise<ProjectImpact | null> {
  if (!Types.ObjectId.isValid(projectId)) return null;
  await connectDB();
  const [project, spend] = await Promise.all([Project.findById(projectId, { budget: 1 }).lean(), projectSpend([projectId])]);
  if (!project) return null;
  const s = spend.get(projectId);
  return { budget: project.budget, spent: s?.spent ?? 0, byStage: s?.byStage ?? {}, salariesHidden: s?.salariesHidden ?? false };
}

/** A saved purchase for the edit sheet, or null when it is not a purchase (or is gone). */
export async function getPurchaseEdit(movementId: string): Promise<PurchaseEditRecord | null> {
  if (!Types.ObjectId.isValid(movementId)) return null;
  await connectDB();
  const movement = await InventoryMovement.findById(movementId).lean();
  if (!movement || movement.type !== "purchase") return null;
  const [item, expense, span, receipt] = await Promise.all([
    InventoryItem.findById(movement.item).lean(),
    movement.expense ? Expense.findById(movement.expense).lean() : Promise.resolve(null),
    InventoryMovement.aggregate<{ lowest: number | null }>([
      { $match: { item: movement.item, _id: { $gte: movement._id } } },
      { $group: { _id: null, lowest: { $min: "$balance.available" } } },
    ]),
    movement.receipt ? FileModel.findById(movement.receipt, { name: 1 }).lean() : Promise.resolve(null),
  ]);
  if (!item) return null;
  const opening = isOpeningOnHand(movement);
  const archived = Boolean(item.archivedAt);
  const account = expense?.account ? await BankAccount.findById(expense.account, { name: 1 }).lean() : null;
  const explicit = Boolean(expense && Array.isArray(expense.payments));
  const bankMatched = Boolean(expense && !explicit && expense.bankTransaction);
  const paid = expense && explicit ? round2((expense.payments ?? []).reduce((sum, p) => sum + (p.amount ?? 0), 0)) : 0;
  const inv = movement.invoice;
  const num = (v: number | null | undefined) => (typeof v === "number" && v > 0 ? v : null);
  return {
    movementId: String(movement._id),
    updatedAt: movement.updatedAt ? new Date(movement.updatedAt).toISOString() : null,
    item: {
      id: String(item._id),
      name: item.name,
      sku: item.sku,
      unit: item.unit ?? "pcs",
      available: roundQty(item.available ?? 0),
      unitPrice: item.unitPrice ?? 0,
      unexpensedQty: typeof item.unexpensedQty === "number" ? item.unexpensedQty : null,
      unexpensedValue: typeof item.unexpensedValue === "number" ? item.unexpensedValue : null,
      minStock: item.minStock ?? 0,
      archived,
    },
    quantity: movement.quantity,
    unitPrice: movement.unitCost ?? 0,
    vendor: purchaseVendorShown(movement, expense),
    date: toDateInput(movement.date),
    paymentMethod: expense?.paymentMethod ?? "bank_transfer",
    invoice: inv
      ? {
          invoiceNumber: inv.number ?? "",
          invoiceDate: inv.date ? toDateInput(inv.date) : null,
          gstin: inv.gstin ?? "",
          taxableAmount: num(inv.taxableAmount),
          cgst: num(inv.cgst),
          sgst: num(inv.sgst),
          igst: num(inv.igst),
          cess: num(inv.cess),
          hsnSac: inv.hsnSac ?? "",
        }
      : null,
    note: movement.note ?? "",
    lowestBalance: typeof span[0]?.lowest === "number" ? span[0].lowest : null,
    lockedCost: opening || !expense || archived,
    lockedCostReason: archived
      ? `${item.name} is archived, so this purchase's quantity and price stay as saved. Its vendor, date, payment mode, invoice and note can still be corrected.`
      : opening
      ? "Opening stock entered as already on hand: no expense was booked for it, so its quantity and price stay. Use Adjust stock on the item to correct the count."
      : !expense
        ? "This purchase was saved with no cost, so it booked no expense and its quantity and price stay. Use Adjust stock on the item to correct the count."
        : null,
    expense: expense
      ? {
          id: String(expense._id),
          number: expense.number,
          amount: expense.amount,
          paymentLocked: explicit || bankMatched,
          amountLocked: bankMatched,
          paid,
          lockReason: bankMatched
            ? `${expense.number} is matched to a bank statement line, so its payment mode and amount stay. Unmatch it in Bank statements to change them.`
            : explicit
              ? `Payments are recorded against ${expense.number}, so its payment mode stays. Change the payments in Expenses.`
              : null,
          accountName: account?.name ?? null,
          explicitPayments: explicit,
        }
      : null,
    receipt: receipt ? { id: String(receipt._id), name: receipt.name } : null,
  };
}
