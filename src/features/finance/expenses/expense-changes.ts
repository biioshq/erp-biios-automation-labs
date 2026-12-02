import { DEPARTMENTS, PAYMENT_METHODS, PROJECT_STAGES, labelOf, type Department, type PaymentMethod, type ProjectStage } from "@/lib/constants";
import { keepsGst } from "@/lib/gst";
import { toDateInput } from "@/lib/dates";
import { formatCurrency, formatDate, round2 } from "@/lib/format";
import type { ExpenseFormValues, ExpensePaymentMode } from "./schemas";
import type { ExpenseDetail } from "./types";

/**
 * What saving the edit form would change on an expense, as lines "Label: old to new", for the
 * confirmation before saving. Client-safe and pure. Every field the form can change is compared, so
 * an empty list really means nothing changed. Payment fields the server keeps (payments recorded one
 * by one, or matched to a bank line) are left out.
 */

export type ExpenseChangeLabels = {
  /** Category value to its current name. */
  category: (value: string) => string;
  /** Project id to its name. */
  project: (id: string) => string;
  /** Account id to its name. */
  account: (id: string) => string;
};

const NOT_SET = "Not set";
const MAX_TEXT = 60;

/** As saved: the schema trims text. Any other difference, a new line included, is a change. */
const text = (v: string | null | undefined) => (v ?? "").trim();
const shown = (v: string | null | undefined) => {
  const t = text(v).replace(/\s+/g, " ");
  if (!t) return NOT_SET;
  return t.length > MAX_TEXT ? `"${t.slice(0, MAX_TEXT - 1)}…"` : `"${t}"`;
};
const money = (v: number | null | undefined) => round2(v ?? 0);
const showMoney = (v: number | null | undefined) => formatCurrency(v ?? 0, { exact: true });
const day = (v: string | Date | null | undefined) => (v ? toDateInput(v) : "");
const showDay = (v: string) => (v ? formatDate(v) : NOT_SET);

/** How the payment reads: "Not paid yet", "Cash", or "Partly paid, ₹500.00 by Cash". */
function paymentText(mode: ExpensePaymentMode, method: string, paid?: number) {
  if (mode === "none") return "Not paid yet";
  const how = labelOf(PAYMENT_METHODS, method as PaymentMethod);
  return mode === "partial" ? `Partly paid, ${showMoney(paid)} by ${how}` : how;
}

function projectText(name: string | null, stage: string | undefined) {
  if (!name) return "Company overhead";
  return stage ? `${name} (${labelOf(PROJECT_STAGES, stage as ProjectStage)})` : name;
}

function prepaidText(from: string, to: string) {
  return from && to ? `${formatDate(from)} until ${formatDate(to)}` : NOT_SET;
}

export function expenseChanges(expense: ExpenseDetail, v: ExpenseFormValues, labels: ExpenseChangeLabels): string[] {
  const lines: string[] = [];
  // Text that differs only in line breaks or past the shortened part reads the same: say it changed.
  const add = (label: string, from: string, to: string) => lines.push(from === to ? `${label}: changed` : `${label}: ${from} to ${to}`);

  if (text(expense.vendor) !== text(v.vendor)) add("Vendor", shown(expense.vendor), shown(v.vendor));
  if (money(expense.amount) !== money(v.amount)) add("Amount", showMoney(expense.amount), showMoney(v.amount));
  if (day(expense.date) !== day(v.date)) add("Date", showDay(day(expense.date)), showDay(day(v.date)));
  if (expense.category !== v.category) add("Category", expense.categoryLabel, labels.category(v.category));
  if ((expense.department ?? "") !== (v.department ?? "")) {
    add(
      "Department",
      expense.department ? labelOf(DEPARTMENTS, expense.department) : NOT_SET,
      v.department ? labelOf(DEPARTMENTS, v.department as Department) : NOT_SET,
    );
  }
  if (text(expense.description) !== text(v.description)) add("Description", shown(expense.description), shown(v.description));

  // Payment: what the form sends only when the server applies it (see updateExpense).
  const explicit = expense.payment.explicit;
  if (!explicit && !expense.bankMatched) {
    const oldMode: ExpensePaymentMode = expense.paymentMethod === "credit" ? "none" : "full";
    const newMode: ExpensePaymentMode = v.payment ?? (v.paymentMethod === "credit" ? "none" : "full");
    const from = paymentText(oldMode, expense.paymentMethod);
    const to = paymentText(newMode, v.paymentMethod, v.paidAmount);
    if (from !== to) add("Payment mode", from, to);
    if (newMode !== "none" && (expense.account?.id ?? "") !== (v.accountId ?? "")) {
      const defaultAccount = "Default for the method";
      add("Paid from", expense.account?.name ?? defaultAccount, v.accountId ? labels.account(v.accountId) : defaultAccount);
    }
    // An old "On credit" expense without a due date is due on its own date, as the form shows it.
    const oldDue = day(expense.dueDate ?? (oldMode === "none" ? expense.date : null));
    if (newMode !== "full" && oldDue !== day(v.dueDate)) add("Due on", showDay(oldDue), showDay(day(v.dueDate)));
  } else if (explicit && day(expense.dueDate) !== day(v.dueDate)) {
    add("Rest due on", showDay(day(expense.dueDate)), showDay(day(v.dueDate)));
  }

  const oldProject = expense.project?.id;
  const oldStage = oldProject ? (expense.stage ?? undefined) : undefined;
  const newStage = v.projectId ? v.stage : undefined;
  if ((oldProject ?? "") !== (v.projectId ?? "") || (oldStage ?? "") !== (newStage ?? "")) {
    add("Project", projectText(expense.project?.name ?? null, oldStage), projectText(v.projectId ? labels.project(v.projectId) : null, newStage));
  }

  const g = expense.gst;
  // The GST section as it will be saved: without a GSTIN, invoice number, taxable value or tax it is dropped whole.
  const ng: Partial<typeof v.gst> = keepsGst(v.gst) ? v.gst : {};
  const gstText: [string, string | null | undefined, string | undefined][] = [
    ["GSTIN", g?.gstin, ng.gstin],
    ["Invoice number", g?.invoiceNumber, ng.invoiceNumber],
    ["HSN / SAC", g?.hsnSac, ng.hsnSac],
  ];
  for (const [label, from, to] of gstText) {
    if (text(from) !== text(to)) add(label, shown(from), shown(to));
  }
  if (day(g?.invoiceDate) !== day(ng.invoiceDate)) add("Invoice date", showDay(day(g?.invoiceDate)), showDay(day(ng.invoiceDate)));
  const gstMoney: [string, number | undefined, number | undefined][] = [
    ["Taxable amount", g?.taxableAmount, ng.taxableAmount],
    ["CGST", g?.cgst, ng.cgst],
    ["SGST", g?.sgst, ng.sgst],
    ["IGST", g?.igst, ng.igst],
    ["CESS", g?.cess, ng.cess],
  ];
  for (const [label, from, to] of gstMoney) {
    if (money(from) !== money(to)) add(label, showMoney(from), showMoney(to));
  }
  if (text(expense.vendorAddress) !== text(v.vendorAddress)) add("Vendor address", shown(expense.vendorAddress), shown(v.vendorAddress));

  const oldPrepaid = prepaidText(day(expense.prepaid?.from), day(expense.prepaid?.to));
  const newPrepaid = prepaidText(day(v.prepaidFrom), day(v.prepaidTo));
  if (oldPrepaid !== newPrepaid) add("Prepaid for", oldPrepaid, newPrepaid);

  const oldReceipt = expense.receipt?.id ?? "";
  const newReceipt = v.receiptId ?? "";
  if (oldReceipt !== newReceipt) lines.push(`Receipt: ${!oldReceipt ? "added" : !newReceipt ? "removed" : "replaced"}`);

  if (text(expense.notes) !== text(v.notes)) add("Remarks", shown(expense.notes), shown(v.notes));
  return lines;
}
