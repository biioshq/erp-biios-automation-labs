export type { VendorOptions } from "@/lib/vendors";

/** A row of the Vendors page. Purchase and item counts include the names it had before a rename. */
export type VendorRow = {
  id: string;
  name: string;
  /** Names it had before, as they were written. */
  formerNames: string[];
  hidden: boolean;
  /** "manual": added by hand; "used": saved when a purchase or item was recorded with it. */
  source: "manual" | "used";
  createdByName: string | null;
  /** ISO. */
  createdAt: string;
  purchases: number;
  /** ISO; null when no purchase used it. */
  lastPurchaseAt: string | null;
  /** Active items whose vendor is this one. */
  items: number;
};

/** What addVendor hands back: the saved vendor, new or already on the list. */
export type AddVendorResult = {
  id: string;
  name: string;
  /** It was on the list already (same name in any case or spacing, or an old name of it). */
  existed: boolean;
  /** It was hidden and is now shown again. */
  restored: boolean;
};
