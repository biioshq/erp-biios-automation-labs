import type { MovementType, ProjectStage, ProjectStatus, StockStatus } from "@/lib/constants";

/** An item as the operation forms need it (a superset of the shared item option). */
export type LedgerItem = {
  id: string;
  name: string;
  sku: string;
  unit: string;
  available: number;
  /** In use on projects: allocated less units wasted there. */
  allocated: number;
  /** available + allocated (in use). */
  quantity: number;
  minStock: number;
  /** Average cost per unit of the stock on hand. */
  unitPrice: number;
  /**
   * The not-yet-expensed lot as stored (null on an untracked item: then all stock is not expensed
   * yet). With these the assign form previews the split exactly as the ledger books it (stock-cost.ts).
   */
  unexpensedQty: number | null;
  unexpensedValue: number | null;
  lastPurchasePrice: number | null;
  vendor: string | null;
  /** Where the item is kept, for the wastage and location forms. */
  location: string | null;
  status: StockStatus;
  /** The part's value or rating, to tell same-named parts apart in pickers. */
  variant: string | null;
};

/**
 * What the purchase form fills in when an item is picked, from that item's most recent purchase.
 * `rate` is the GST rate that purchase was taxed at (one of the standard rates), or null.
 */
export type LastPurchase = {
  date: string;
  vendor: string | null;
  gstin: string | null;
  hsnSac: string | null;
  rate: number | null;
};

export type LedgerProject = {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  color: string;
};

/** A row in "recent operations" under each form. */
export type RecentOperation = {
  id: string;
  type: MovementType;
  item: { id: string; name: string; sku: string; unit: string };
  quantity: number;
  project: { id: string; name: string; color: string } | null;
  stage: ProjectStage | null;
  unitCost: number;
  totalCost: number;
  vendor: string | null;
  date: string;
  createdAt: string;
  by: string | null;
};

/** Budget and spend of a project, for the assignment impact preview. */
export type ProjectImpact = {
  budget: number;
  spent: number;
  byStage: Record<string, number>;
  /** Spend leaves out salaries (member view), so the preview says so. */
  salariesHidden: boolean;
};

/** What a project holds of one item and can return, with its assignments (latest first) to price a return. */
export type HeldItem = {
  itemId: string;
  name: string;
  sku: string;
  unit: string;
  /** Units that can be returned (held less wasted). */
  held: number;
  /** What returning all of them would credit. */
  cost: number;
  /**
   * `quantity` is what the assignment's expense is charged on (wasted units included);
   * `returnable` is what can still come back.
   */
  lots: { quantity: number; returnable: number; unitCost: number; stage: ProjectStage; assignedAt: string }[];
};

export type PurchaseResult = {
  itemName: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  total: number;
  available: number;
  status: StockStatus;
  /** The expense the purchase booked (none for a ₹0 purchase). */
  expenseNumber: string | null;
  expenseAmount: number;
};

export type AssignResult = {
  itemName: string;
  unit: string;
  quantity: number;
  projectName: string;
  expenseNumber: string | null;
  total: number;
  /** Of `total`: added to company expenses now (stock not expensed yet). */
  companyCost: number;
  /** Of `total`: moved into the project only, as it was expensed when bought. */
  countedAtPurchaseCost: number;
  available: number;
  status: StockStatus;
};

export type ReturnResult = {
  itemName: string;
  unit: string;
  quantity: number;
  projectName: string;
  credited: number;
  available: number;
};

/**
 * A saved purchase as the edit sheet loads it. Dates are yyyy-mm-dd (India), amounts in rupees.
 * `updatedAt` goes back with the edit, so it applies only to this version of the purchase.
 */
export type PurchaseEditRecord = {
  movementId: string;
  updatedAt: string | null;
  item: {
    id: string;
    name: string;
    sku: string;
    unit: string;
    /** As it is now: what the quantity and price preview starts from. */
    available: number;
    unitPrice: number;
    unexpensedQty: number | null;
    unexpensedValue: number | null;
    minStock: number;
    /** Archived: its quantity and price stay (lockedCost). */
    archived: boolean;
  };
  quantity: number;
  unitPrice: number;
  vendor: string;
  date: string;
  paymentMethod: string;
  invoice: {
    invoiceNumber: string;
    invoiceDate: string | null;
    gstin: string;
    taxableAmount: number | null;
    cgst: number | null;
    sgst: number | null;
    igst: number | null;
    cess: number | null;
    hsnSac: string;
  } | null;
  note: string;
  /** The least stock on hand this purchase and the movements after it recorded (the quantity can go down by at most this). */
  lowestBalance: number | null;
  /** Opening stock already on hand, or a purchase with no expense: quantity and price stay. */
  lockedCost: boolean;
  /** Why the quantity and price stay, for the sheet. */
  lockedCostReason: string | null;
  /** The expense it booked, or null (opening stock, or a purchase saved with no cost). */
  expense: {
    id: string;
    number: string;
    amount: number;
    /** Payments are recorded against it, or it is matched to a bank statement line: the payment mode stays. */
    paymentLocked: boolean;
    /** Matched to a bank statement line: the amount stays too. */
    amountLocked: boolean;
    /** Already paid (recorded payments); the amount can't go below it. */
    paid: number;
    lockReason: string | null;
    /** The account it is paid from when one was chosen, by name (a new payment mode moves it to that mode's default). */
    accountName: string | null;
    /** Payments are recorded against it (its payment mode and account stay). */
    explicitPayments: boolean;
  } | null;
  /** Shown read-only: the receipt kept with the purchase. */
  receipt: { id: string; name: string } | null;
};

/** What editPurchaseAction hands back. */
export type PurchaseEditResult = {
  itemName: string;
  expenseNumber: string | null;
  /** The item after the edit. */
  available: number;
  unitPrice: number;
  unit: string;
};
