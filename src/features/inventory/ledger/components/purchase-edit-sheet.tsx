"use client";

import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { AlertTriangle, ArrowDownToLine, Lock, Percent, ReceiptText, StickyNote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { DateField, FieldIdPrefix, FormSection, NumberField, SelectField, TextField, TextareaField } from "@/components/forms/fields";
import { formValidation } from "@/components/forms/form-options";
import { FormSheet, FormSheetBody, FormSheetFooter } from "@/components/shared/form-sheet";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Money } from "@/components/shared/money";
import { applyFieldErrors } from "@/lib/action-result";
import { PAYMENT_METHODS, labelOf, type PaymentMethod } from "@/lib/constants";
import { emitDataChanged } from "@/lib/events";
import { formatCurrency, formatDate, round2 } from "@/lib/format";
import { gstGrandTotal, isInterState, splitGst } from "@/lib/gst";
import { EMPTY_VENDOR_OPTIONS, type VendorOptions } from "@/lib/vendors";
import { GST_RATES } from "@/config/company";
import { VendorField } from "@/features/inventory/vendors/components/vendor-field";
import { getPurchaseEditVendorOptions } from "@/features/inventory/movements/actions";
import { editPurchaseAction, getPurchaseForEdit } from "../actions";
import { editedPurchaseAmount, hasPurchaseInvoice, planPurchaseEdit, roundPrice, roundQty, sameMoney } from "../purchase-edit";
import {
  DEFAULT_PURCHASE_PAYMENT_METHOD,
  PURCHASE_PAYMENT_METHODS,
  purchaseEditSchema,
  type PurchaseEditInput,
  type PurchaseEditValues,
} from "../schemas";
import type { PurchaseEditRecord } from "../types";
import { ImpactRow } from "./operation-layout";

/**
 * Edit a saved stock purchase in a sheet: loads it with getPurchaseForEdit, saves with
 * editPurchaseAction after a confirmation listing the changes. The purchase, its expense and the
 * item's stock change together on the server; nothing new is recorded.
 */
export type PurchaseEditSheetProps = {
  /** The purchase movement to edit; null keeps the sheet closed. */
  movementId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after a successful save (the sheet also calls emitDataChanged). */
  onSaved?: () => void;
};

type Loaded = { record: PurchaseEditRecord; vendors: { options: VendorOptions; canAdd: boolean } };
type LoadState = { key: string } & ({ loaded: Loaded; error?: undefined } | { loaded?: undefined; error: string });

const FORM_ID = "purchase-edit-form";

export function PurchaseEditSheet({ movementId, open, onOpenChange, onSaved }: PurchaseEditSheetProps) {
  /** Bumped on every close and on Retry, so each opening loads the purchase as it is now. */
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<LoadState | null>(null);
  const key = movementId ? `${movementId}:${attempt}` : "";
  const visible = open && Boolean(movementId);

  useEffect(() => {
    if (!visible || !movementId) return;
    let cancelled = false;
    const id = movementId;
    const k = `${id}:${attempt}`;
    Promise.all([getPurchaseForEdit({ movementId: id }), getPurchaseEditVendorOptions({})])
      .then(([record, vendors]) => {
        if (cancelled) return;
        if (!record.ok) {
          setState({ key: k, error: record.error });
          return;
        }
        // Without the vendor list the field still works: it keeps the name the purchase has.
        setState({
          key: k,
          loaded: { record: record.data, vendors: vendors.ok ? vendors.data : { options: EMPTY_VENDOR_OPTIONS, canAdd: false } },
        });
      })
      .catch(() => {
        if (!cancelled) setState({ key: k, error: "The purchase could not be loaded. Check your connection and try again." });
      });
    return () => {
      cancelled = true;
    };
  }, [visible, movementId, attempt]);

  function setOpen(next: boolean) {
    if (!next) setAttempt((a) => a + 1);
    onOpenChange(next);
  }

  // While the sheet slides shut it keeps showing what it had.
  const current = state && (!visible || state.key === key) ? state : null;
  const record = current?.loaded?.record;

  return (
    <FormSheet
      open={visible}
      onOpenChange={setOpen}
      title="Edit purchase"
      description={
        record ? (
          <>
            {record.item.name}.{record.expense ? ` Updates expense ${record.expense.number} too.` : ""}
          </>
        ) : current?.error ? (
          "This purchase could not be opened."
        ) : (
          "Loading the purchase"
        )
      }
    >
      {current?.loaded ? (
        <PurchaseEditForm
          key={`${current.loaded.record.movementId}:${current.loaded.record.updatedAt ?? ""}`}
          {...current.loaded}
          onReload={() => setAttempt((a) => a + 1)}
          onCancel={() => setOpen(false)}
          onSaved={() => {
            onSaved?.();
            setOpen(false);
          }}
        />
      ) : current?.error ? (
        <>
          <FormSheetBody>
            <div role="alert" className="flex items-start gap-3 rounded-xl border border-danger/30 bg-danger/10 p-4">
              <AlertTriangle className="mt-0.5 size-5 shrink-0 text-danger" />
              <p className="text-sm">{current.error}</p>
            </div>
          </FormSheetBody>
          <FormSheetFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Close
            </Button>
            <Button type="button" onClick={() => setAttempt((a) => a + 1)}>
              Try again
            </Button>
          </FormSheetFooter>
        </>
      ) : (
        <FormSheetBody className="space-y-5">
          <span className="sr-only">Loading the purchase</span>
          <Skeleton className="h-16 w-full rounded-xl" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-32 w-full rounded-xl" />
        </FormSheetBody>
      )}
    </FormSheet>
  );
}

/* Values */

const INVOICE_TEXT = ["invoiceNumber", "gstin", "hsnSac"] as const;
const INVOICE_MONEY = ["taxableAmount", "cgst", "sgst", "igst", "cess"] as const;
const PURCHASE_METHOD_VALUES = new Set<string>(PURCHASE_PAYMENT_METHODS.map((m) => m.value));

function emptyInvoice(): PurchaseEditInput["invoice"] {
  return {
    invoiceNumber: "",
    invoiceDate: undefined,
    gstin: "",
    taxableAmount: undefined,
    cgst: undefined,
    sgst: undefined,
    igst: undefined,
    cess: undefined,
    hsnSac: "",
  };
}

/** The form's starting values: the purchase as saved, with nulls as empty fields. */
function defaultsOf(record: PurchaseEditRecord): PurchaseEditInput {
  const inv = record.invoice;
  return {
    movementId: record.movementId,
    expectedUpdatedAt: record.updatedAt,
    quantity: record.quantity,
    unitPrice: record.unitPrice,
    vendor: record.vendor,
    date: record.date,
    // A purchase with no expense still sends one (the schema needs it); the server keeps it unused.
    paymentMethod: (PURCHASE_METHOD_VALUES.has(record.paymentMethod) ? record.paymentMethod : DEFAULT_PURCHASE_PAYMENT_METHOD) as PurchaseEditInput["paymentMethod"],
    invoice: inv
      ? {
          invoiceNumber: inv.invoiceNumber,
          invoiceDate: inv.invoiceDate ?? undefined,
          gstin: inv.gstin,
          taxableAmount: inv.taxableAmount ?? undefined,
          cgst: inv.cgst ?? undefined,
          sgst: inv.sgst ?? undefined,
          igst: inv.igst ?? undefined,
          cess: inv.cess ?? undefined,
          hsnSac: inv.hsnSac,
        }
      : emptyInvoice(),
    note: record.note,
  };
}

type InvoiceShape = {
  invoiceNumber?: string | null;
  invoiceDate?: string | null;
  gstin?: string | null;
  hsnSac?: string | null;
  taxableAmount?: number | null;
  cgst?: number | null;
  sgst?: number | null;
  igst?: number | null;
  cess?: number | null;
};

const text = (v: string | null | undefined) => (v ?? "").trim();
const amount = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? round2(v) : 0);

/** An invoice as compared: trimmed text, missing money as zero, GSTIN in capitals. */
function normalInvoice(inv: InvoiceShape | null | undefined) {
  return {
    invoiceNumber: text(inv?.invoiceNumber),
    invoiceDate: text(inv?.invoiceDate),
    gstin: text(inv?.gstin).toUpperCase(),
    hsnSac: text(inv?.hsnSac),
    taxableAmount: amount(inv?.taxableAmount),
    cgst: amount(inv?.cgst),
    sgst: amount(inv?.sgst),
    igst: amount(inv?.igst),
    cess: amount(inv?.cess),
  };
}
type NormalInvoice = ReturnType<typeof normalInvoice>;
const isEmptyInvoice = (i: NormalInvoice) => INVOICE_TEXT.every((k) => !i[k]) && !i.invoiceDate && INVOICE_MONEY.every((k) => !i[k]);

/** Unit prices are kept to 6 decimals; show what was entered, at least to paise. */
const priceFormat = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 6 });
const formatPrice = (n: number) => priceFormat.format(n);
/** Quantities are kept to 3 decimals; the confirmation shows all of them. */
const qtyFormat = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });
const formatQty = (n: number) => qtyFormat.format(n);

const methodLabel = (m: string) => labelOf(PAYMENT_METHODS, m as PaymentMethod) || m;

const INVOICE_LABELS: Record<keyof NormalInvoice, string> = {
  invoiceNumber: "Invoice number",
  invoiceDate: "Invoice date",
  gstin: "Supplier GSTIN",
  hsnSac: "HSN / SAC",
  taxableAmount: "Taxable amount",
  cgst: "CGST",
  sgst: "SGST",
  igst: "IGST",
  cess: "CESS",
};

/** Each changed field as "Label: old to new", in the order the form shows them. */
function changesOf(record: PurchaseEditRecord, values: PurchaseEditValues, expenseAmount: number): string[] {
  const unit = record.item.unit;
  const lines: string[] = [];
  const none = (v: string) => v || "none";
  if (roundQty(values.quantity) !== roundQty(record.quantity)) {
    lines.push(`Quantity: ${formatQty(record.quantity)} ${unit} to ${formatQty(values.quantity)} ${unit}`);
  }
  if (roundPrice(values.unitPrice) !== roundPrice(record.unitPrice)) {
    lines.push(`Unit price: ${formatPrice(record.unitPrice)} to ${formatPrice(values.unitPrice)}`);
  }
  if (text(values.vendor) !== text(record.vendor)) lines.push(`Vendor: ${none(text(record.vendor))} to ${none(text(values.vendor))}`);
  if (values.date !== record.date) lines.push(`Purchase date: ${formatDate(record.date)} to ${formatDate(values.date)}`);
  if (record.expense && values.paymentMethod !== record.paymentMethod) {
    lines.push(`Payment mode: ${methodLabel(record.paymentMethod)} to ${methodLabel(values.paymentMethod)}`);
    // The server moves the expense to the new mode's default account (as on a new purchase).
    if (record.expense.accountName && !record.expense.explicitPayments) {
      lines.push(`Paid from: ${record.expense.accountName} to the default account for ${methodLabel(values.paymentMethod)}`);
    }
  }

  // The invoice as it will be saved: one with no number, GSTIN or taxable amount is not kept.
  const before = normalInvoice(record.invoice);
  const after = normalInvoice(hasPurchaseInvoice(values.invoice) ? values.invoice : null);
  if (!isEmptyInvoice(before) && isEmptyInvoice(after)) {
    lines.push("GST invoice: removed");
  } else {
    for (const k of Object.keys(INVOICE_LABELS) as (keyof NormalInvoice)[]) {
      const a = before[k];
      const b = after[k];
      if (a === b) continue;
      const show = (v: string | number) =>
        typeof v === "number" ? formatCurrency(v) : k === "invoiceDate" ? (v ? formatDate(v) : "none") : none(v);
      lines.push(`${INVOICE_LABELS[k]}: ${show(a)} to ${show(b)}`);
    }
  }

  if (text(values.note) !== text(record.note)) lines.push(text(values.note) ? (text(record.note) ? "Note: changed" : "Note: added") : "Note: removed");
  if (record.expense && !sameMoney(expenseAmount, record.expense.amount)) {
    lines.push(`Expense ${record.expense.number}: ${formatCurrency(record.expense.amount)} to ${formatCurrency(expenseAmount)}`);
  }
  return lines;
}

/* Form */

function PurchaseEditForm({
  record,
  vendors,
  onReload,
  onCancel,
  onSaved,
}: Loaded & { onReload: () => void; onCancel: () => void; onSaved: () => void }) {
  const [showInvoice, setShowInvoice] = useState(() => record.invoice !== null);
  const [confirm, setConfirm] = useState<{ values: PurchaseEditValues; lines: string[]; stock: string | null } | null>(null);
  const [saving, setSaving] = useState(false);

  const form = useForm<PurchaseEditInput, unknown, PurchaseEditValues>({
    resolver: zodResolver(purchaseEditSchema),
    defaultValues: defaultsOf(record),
    ...formValidation,
  });
  const { control, setValue, getValues } = form;

  const qty = useWatch({ control, name: "quantity" });
  const unitPrice = useWatch({ control, name: "unitPrice" });
  const invoice = useWatch({ control, name: "invoice" });

  const { item, expense } = record;
  const unit = item.unit;
  const quantity = typeof qty === "number" && Number.isFinite(qty) ? qty : NaN;
  const price = typeof unitPrice === "number" && Number.isFinite(unitPrice) ? unitPrice : NaN;
  const entered = quantity > 0 && price >= 0;
  const lineTotal = entered ? round2(quantity * price) : 0;
  const taxable = showInvoice ? (invoice?.taxableAmount ?? 0) : 0;
  // Kept only with a number, GSTIN or taxable amount (as the server decides).
  const invoicePresent = showInvoice && hasPurchaseInvoice(invoice);
  const partialInvoice = showInvoice && !invoicePresent && !isEmptyInvoice(normalInvoice(invoice));
  const invoiceSum = gstGrandTotal(invoice ?? {});
  const interState = isInterState(invoice?.gstin);
  // What the expense will be: the GST invoice total when one with a taxable amount is entered, else
  // quantity × price; as saved when the quantity, price and invoice amounts are unchanged (as the server does).
  const expenseAmount = expense
    ? editedPurchaseAmount(
        { amount: expense.amount, quantity: record.quantity, unitCost: record.unitPrice, invoice: record.invoice },
        { quantity: entered ? quantity : 0, unitCost: entered ? price : 0, invoice: invoicePresent ? (invoice ?? null) : null, invoiceTotal: invoicePresent && taxable > 0 ? invoiceSum : null },
      )
    : lineTotal;

  const plan = entered
    ? planPurchaseEdit(
        item,
        { quantity: record.quantity, unitCost: record.unitPrice },
        { quantity, unitCost: price },
        { lowestBalance: record.lowestBalance, lockedCost: record.lockedCost },
      )
    : null;
  const stockChanges = Boolean(plan?.ok && (plan.quantityDelta !== 0 || !sameMoney(plan.valueDelta, 0)));

  // An invoice that matched the purchase must still match it (the server refuses otherwise).
  const savedTotal = round2(record.quantity * record.unitPrice);
  const staleInvoice =
    entered &&
    showInvoice &&
    taxable > 0 &&
    !sameMoney(lineTotal, savedTotal) &&
    !sameMoney(taxable, lineTotal) &&
    sameMoney(record.invoice?.taxableAmount ?? 0, savedTotal);

  /** What stops the save besides the form's own checks, and which field it belongs to. */
  const blocker: { field: "quantity" | "unitPrice" | "invoice.invoiceNumber"; message: string } | null =
    partialInvoice
      ? {
          field: "invoice.invoiceNumber",
          message: "Enter the invoice number, the supplier GSTIN or the taxable amount, or turn the GST invoice off. Without one of them the invoice is not saved.",
        }
      : plan && !plan.ok
      ? { field: plan.minQuantity !== undefined ? "quantity" : "unitPrice", message: plan.reason }
      : staleInvoice
        ? {
            field: "unitPrice",
            message: `The GST invoice's taxable amount is still ${formatCurrency(taxable, { exact: true })}, but the purchase is now ${formatCurrency(lineTotal, { exact: true })}. Update the invoice too (Use line total), so the expense and the stock agree.`,
          }
      : entered && expense?.amountLocked && !sameMoney(expenseAmount, expense.amount)
        ? { field: "unitPrice", message: `The expense must stay at ${formatCurrency(expense.amount, { exact: true })}. ${expense.lockReason ?? ""}`.trim() }
        : entered && expense && expense.paid > 0 && expenseAmount < expense.paid - 0.005
          ? {
              field: "unitPrice",
              message: `${formatCurrency(expense.paid, { exact: true })} is already paid against ${expense.number}, so the amount can't go below that.`,
            }
          : null;

  const stockLine =
    plan?.ok && stockChanges
      ? `Stock in storage ${formatQty(item.available)} to ${formatQty(plan.available)} ${unit}, average cost ${formatCurrency(item.unitPrice, { exact: true })} to ${formatCurrency(plan.unitPrice, { exact: true })}.`
      : null;

  function applyRate(rate: number) {
    const t = getValues("invoice.taxableAmount") ?? 0;
    if (!t) {
      toast.info("Enter the taxable amount first.");
      return;
    }
    const split = splitGst(t, rate, interState);
    setValue("invoice.cgst", split.cgst || undefined, { shouldDirty: true });
    setValue("invoice.sgst", split.sgst || undefined, { shouldDirty: true });
    setValue("invoice.igst", split.igst || undefined, { shouldDirty: true });
  }

  function toggleInvoice(on: boolean) {
    setShowInvoice(on);
    if (!on) setValue("invoice", emptyInvoice(), { shouldDirty: true });
    // Turned back on: the saved invoice comes back rather than an empty one.
    else if (record.invoice && isEmptyInvoice(normalInvoice(getValues("invoice")))) setValue("invoice", defaultsOf(record).invoice, { shouldDirty: true });
  }

  const onSubmit = form.handleSubmit((values) => {
    // The reason already shows under the field it belongs to.
    if (blocker) {
      form.setFocus(blocker.field);
      return;
    }
    const lines = changesOf(record, values, expenseAmount);
    if (!lines.length) {
      toast.info("Nothing to save");
      return;
    }
    setConfirm({ values, lines, stock: stockLine });
  });

  async function save() {
    if (!confirm) return;
    setSaving(true);
    let result: Awaited<ReturnType<typeof editPurchaseAction>>;
    try {
      result = await editPurchaseAction(confirm.values);
    } catch {
      // Not saved, or not known: the confirmation stays open to try again (a repeat is refused if the first one went through).
      toast.error("The changes could not be saved. Check your connection and try again.");
      return false;
    } finally {
      setSaving(false);
    }
    if (!result.ok) {
      applyFieldErrors(result, form.setError);
      const stale = /changed since you opened it/i.test(result.error);
      toast.error(result.error, stale ? { action: { label: "Reload", onClick: onReload } } : undefined);
      return;
    }
    const r = result.data;
    toast.success(result.message ?? "Purchase updated", {
      description: `${r.expenseNumber ? `Expense ${r.expenseNumber} updated too. ` : ""}${r.itemName}: ${formatQty(r.available)} ${r.unit} in storage.`,
    });
    emitDataChanged();
    onSaved();
  }

  const qtyError = blocker?.field === "quantity" ? blocker.message : null;
  const priceError = blocker?.field === "unitPrice" ? blocker.message : null;
  const fieldAlert = (message: string) => (
    <span role="alert" className="text-destructive">
      {message}
    </span>
  );

  return (
    // Its own field ids: the purchase page's form, under this sheet, has fields of the same names.
    <FieldIdPrefix value="purchase-edit">
      <FormSheetBody>
        <form id={FORM_ID} onSubmit={onSubmit} noValidate className="space-y-5">
          <div className="flex items-start justify-between gap-3 rounded-xl border bg-surface/40 px-4 py-3">
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">Item</p>
              <p className="truncate font-medium">{item.name}</p>
              <p className="truncate font-mono text-[11px] text-muted-foreground">{item.sku}</p>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-xs text-muted-foreground">In storage now</p>
              <p className="tabular font-semibold">
                {formatQty(item.available)} <span className="text-xs font-normal text-muted-foreground">{unit}</span>
              </p>
            </div>
          </div>

          {record.lockedCost && record.lockedCostReason ? (
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <Lock className="mt-0.5 size-3.5 shrink-0" />
              {record.lockedCostReason}
            </p>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <NumberField
              control={control}
              name="quantity"
              label="Quantity"
              required
              suffix={unit}
              step="any"
              disabled={record.lockedCost}
              description={qtyError ? fieldAlert(qtyError) : undefined}
            />
            <NumberField
              control={control}
              name="unitPrice"
              label="Unit price (excl. GST)"
              currency
              step="any"
              required
              disabled={record.lockedCost}
              description={priceError ? fieldAlert(priceError) : expense?.amountLocked && expense.lockReason ? expense.lockReason : undefined}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border bg-surface/40 px-4 py-3">
            <span className="min-w-0 text-sm text-muted-foreground">
              Line total
              {entered ? (
                <span className="tabular ml-2 text-xs">
                  {formatQty(quantity)} × {formatPrice(price)}
                </span>
              ) : null}
            </span>
            <Money value={lineTotal} className="text-lg font-semibold" />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <VendorField
              control={control}
              name="vendor"
              options={vendors.options}
              canAdd={vendors.canAdd}
              placeholder="Who supplied it"
              pastNote="Saved to your vendor list when you save the changes."
            />
            <DateField control={control} name="date" label="Purchase date" required />
          </div>

          {expense ? (
            <SelectField
              control={control}
              name="paymentMethod"
              label="Payment mode"
              required
              options={PURCHASE_PAYMENT_METHODS}
              disabled={expense.paymentLocked}
              description={expense.paymentLocked && expense.lockReason ? expense.lockReason : `Expense ${expense.number} is updated to match.`}
            />
          ) : (
            <p className="rounded-lg border border-dashed px-4 py-3 text-xs text-muted-foreground">
              This purchase booked no expense, so it has no payment mode to change.
            </p>
          )}

          <FormSection
            title="GST invoice"
            description={
              showInvoice
                ? invoice?.gstin
                  ? interState
                    ? "Supplier is in another state: IGST applies."
                    : "Supplier is in your state: CGST + SGST apply."
                  : "Tax paid here counts toward GST input credit."
                : "Add the supplier's tax invoice to claim input credit."
            }
            icon={<Percent />}
            actions={<Switch checked={showInvoice} onCheckedChange={toggleInvoice} aria-label="GST invoice" />}
          >
            {showInvoice ? (
              <>
                {blocker?.field === "invoice.invoiceNumber" ? (
                  <p role="alert" className="text-xs text-destructive">
                    {blocker.message}
                  </p>
                ) : null}
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField control={control} name="invoice.invoiceNumber" label="Invoice number" mono />
                  <DateField control={control} name="invoice.invoiceDate" label="Invoice date" clearable />
                  <TextField
                    control={control}
                    name="invoice.gstin"
                    label="Supplier GSTIN"
                    placeholder="27AAPFU0939F1ZV"
                    mono
                    transform={(v) => v.toUpperCase().replace(/\s/g, "")}
                  />
                  <TextField control={control} name="invoice.hsnSac" label="HSN / SAC" placeholder="8536, 998314" mono />
                  <div className="space-y-1.5">
                    <NumberField control={control} name="invoice.taxableAmount" label="Taxable amount" currency />
                    {lineTotal > 0 && taxable !== lineTotal ? (
                      <button
                        type="button"
                        className="inline-flex min-h-8 items-center text-xs font-medium text-brand-ink hover:underline max-md:min-h-11"
                        onClick={() => setValue("invoice.taxableAmount", lineTotal, { shouldDirty: true, shouldValidate: true })}
                      >
                        Use line total ({formatCurrency(lineTotal)})
                      </button>
                    ) : null}
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-[13px] font-medium">Quick fill GST rate</p>
                    <div className="flex flex-wrap gap-1">
                      {GST_RATES.map((rate) => (
                        <Button key={rate} type="button" variant="outline" size="sm" className="tabular h-8 px-2.5 max-md:h-11" onClick={() => applyRate(rate)}>
                          {rate}%
                        </Button>
                      ))}
                    </div>
                  </div>
                  <NumberField control={control} name="invoice.cgst" label="CGST" currency />
                  <NumberField control={control} name="invoice.sgst" label="SGST" currency />
                  <NumberField control={control} name="invoice.igst" label="IGST" currency />
                  <NumberField control={control} name="invoice.cess" label="CESS" currency />
                </div>
                <div className="flex items-center justify-between rounded-lg border bg-card px-4 py-3">
                  <span className="text-sm text-muted-foreground">Invoice total</span>
                  <Money value={taxable > 0 ? invoiceSum : lineTotal} className="text-lg font-semibold" />
                </div>
                {taxable > 0 && lineTotal > 0 && Math.abs(taxable - lineTotal) > 1 ? (
                  <p className="text-xs text-warning">
                    The taxable amount differs from the line total by {formatCurrency(Math.abs(taxable - lineTotal))}. Stock is costed at the unit price above.
                  </p>
                ) : null}
              </>
            ) : null}
          </FormSection>

          <FormSection title="Note" icon={<StickyNote />}>
            <TextareaField control={control} name="note" rows={2} placeholder="Delivery details, batch, anything worth remembering" />
          </FormSection>

          {record.receipt ? (
            <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <ReceiptText className="size-3.5 shrink-0" />
              <span className="min-w-0 truncate">Receipt kept with this purchase: {record.receipt.name}</span>
            </p>
          ) : null}

          <section className="rounded-xl border bg-card p-4" aria-label="After these changes">
            <p className="eyebrow flex items-center gap-1.5">
              <ArrowDownToLine className="size-3.5" /> After these changes
            </p>
            <div className="mt-2 divide-y">
              <ImpactRow
                label="Stock in storage"
                before={item.available}
                after={plan?.ok ? plan.available : item.available}
                format={(n) => `${formatQty(n)} ${unit}`}
              />
              <ImpactRow
                label="Average cost"
                before={round2(item.unitPrice)}
                after={round2(plan?.ok ? plan.unitPrice : item.unitPrice)}
                format={(n) => formatCurrency(n, { exact: true })}
              />
              {expense ? (
                <ImpactRow
                  label={`Expense ${expense.number}`}
                  before={round2(expense.amount)}
                  after={entered ? expenseAmount : round2(expense.amount)}
                  format={(n) => formatCurrency(n, { exact: true })}
                />
              ) : null}
            </div>
            {stockChanges ? (
              <p className="mt-2 text-xs text-muted-foreground">Units already assigned to projects keep the cost they were assigned at.</p>
            ) : null}
          </section>
        </form>
      </FormSheetBody>
      <FormSheetFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" form={FORM_ID} disabled={saving}>
          {saving ? <Spinner /> : null}
          Save changes
        </Button>
      </FormSheetFooter>

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => {
          if (!o) setConfirm(null);
        }}
        title="Save changes to this purchase?"
        destructive={false}
        confirmLabel="Save changes"
        onConfirm={save}
        description={
          confirm ? (
            <>
              {confirm.lines.map((line) => (
                <span key={line} className="block [overflow-wrap:anywhere]">
                  {line}
                </span>
              ))}
              {confirm.stock ? (
                <>
                  <span className="mt-2 block">{confirm.stock}</span>
                  <span className="block">Units already assigned to projects keep the cost they were assigned at.</span>
                </>
              ) : null}
            </>
          ) : null
        }
      />
    </FieldIdPrefix>
  );
}
