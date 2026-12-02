/**
 * The vendor list (Inventory > Stock in/out > Vendors). Client-safe: the Vendor dropdown and the
 * server both match names with `vendorKeyOf`, so "Sharma  Traders" and "sharma traders" are one vendor.
 */

export const VENDOR_NAME_MAX = 200;

/** Same words, any case and spacing. Blank: no name. */
export const vendorKeyOf = (name: string | null | undefined) => (name ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** Tidied for saving and showing: trimmed, single spaces. */
export const cleanVendorName = (name: string | null | undefined) => (name ?? "").trim().replace(/\s+/g, " ");

/** Names the app writes when no vendor was given (expenses of stock purchases and assignments); not anyone's name. */
export const PLACEHOLDER_VENDOR_KEYS: ReadonlySet<string> = new Set(["stock purchase", "company stock", "opening stock"]);

export const isPlaceholderVendor = (name: string | null | undefined) => PLACEHOLDER_VENDOR_KEYS.has(vendorKeyOf(name));

/**
 * What the Vendor dropdown offers.
 * - `saved`: the vendor list, A to Z (hidden vendors left out).
 * - `past`: names on earlier purchases and items that are not on the list yet. Recording a purchase
 *   with one of them saves it to the list.
 * - `aliases`: an old name (before a rename) by its key, mapped to the vendor's current name, so a
 *   form filled from an old purchase shows the current name.
 */
export type VendorOptions = {
  saved: string[];
  past: string[];
  aliases: Record<string, string>;
};

export const EMPTY_VENDOR_OPTIONS: VendorOptions = { saved: [], past: [], aliases: {} };

/** The current name for `name`: the saved vendor's name when it was renamed, else `name` as given. */
export function currentVendorName(name: string | null | undefined, options: Pick<VendorOptions, "aliases">): string {
  const key = vendorKeyOf(name);
  if (!key) return "";
  return (Object.hasOwn(options.aliases, key) ? options.aliases[key] : undefined) ?? (name ?? "").trim();
}
