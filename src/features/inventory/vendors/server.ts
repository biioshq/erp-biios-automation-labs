import "server-only";

import { connectDB } from "@/server/db";
import { isDuplicateKeyError } from "@/server/errors";
import { InventoryItem, InventoryMovement, Vendor } from "@/server/models";
import { requireIndexes } from "@/server/new-indexes";
import { cleanVendorName, isPlaceholderVendor, vendorKeyOf, type VendorOptions } from "@/lib/vendors";

/** How many names from earlier purchases the dropdown offers at most. */
const PAST_LIMIT = 300;

/** The saved vendor with this key, or with it as an old name (hidden ones included). */
export function findVendorByKey(key: string) {
  return Vendor.findOne({ $or: [{ key }, { formerKeys: key }] }).lean();
}

/** Keys of item names and SKUs: a product written in a Vendor column is never offered as a vendor. */
async function productKeys(): Promise<Set<string>> {
  const items = await InventoryItem.find({}, { name: 1, sku: 1 }).lean();
  const keys = new Set<string>();
  for (const item of items) {
    if (item.name) keys.add(vendorKeyOf(item.name));
    if (item.sku) keys.add(vendorKeyOf(item.sku));
  }
  return keys;
}

/**
 * Saves a vendor name a purchase or item was just recorded with, when the list does not have it yet
 * (by name in any case or spacing, or as an old name of a renamed vendor). Never renames or shows a
 * saved vendor again, and never fails the caller: the purchase is already recorded.
 */
export async function rememberVendor(name: string | null | undefined, by: { id: string; name: string }): Promise<void> {
  const clean = cleanVendorName(name);
  const key = vendorKeyOf(clean);
  if (!key || isPlaceholderVendor(clean) || clean.length > 200) return;
  try {
    await connectDB();
    await requireIndexes(Vendor);
    if (await Vendor.exists({ $or: [{ key }, { formerKeys: key }] })) return;
    // A product name in the Vendor box (an import with the columns mixed up) is not a vendor.
    const product = await InventoryItem.exists({ $or: [{ name: clean }, { sku: clean }] }).collation({ locale: "en", strength: 2 });
    if (product) return;
    await Vendor.create({ name: clean, key, source: "used", createdBy: by.id, createdByName: by.name });
  } catch (error) {
    // Saved by another request at the same moment: nothing to do.
    if (!isDuplicateKeyError(error)) console.error("[vendors] could not save a vendor name to the list", error);
  }
}

/** What the Vendor dropdown offers (see VendorOptions). */
export async function getVendorOptions(): Promise<VendorOptions> {
  await connectDB();
  const [vendors, fromPurchases, fromItems, products] = await Promise.all([
    Vendor.find({}, { name: 1, key: 1, formerKeys: 1, hiddenAt: 1 }).lean(),
    InventoryMovement.distinct("vendor", { type: "purchase" }),
    InventoryItem.distinct("vendor"),
    productKeys(),
  ]);

  const saved: string[] = [];
  const aliases: Record<string, string> = {};
  // Every key the list knows, hidden vendors and old names included: none of them comes back as a past name.
  const known = new Set<string>();
  for (const v of vendors) {
    known.add(v.key);
    for (const k of v.formerKeys ?? []) known.add(k);
    if (v.hiddenAt) continue;
    saved.push(v.name);
    for (const k of v.formerKeys ?? []) if (k !== v.key && k !== "__proto__") aliases[k] = v.name;
  }

  const past: string[] = [];
  for (const raw of [...(fromPurchases as unknown[]), ...(fromItems as unknown[])]) {
    if (typeof raw !== "string") continue;
    const name = cleanVendorName(raw);
    const key = vendorKeyOf(name);
    if (!key || known.has(key) || products.has(key) || isPlaceholderVendor(name)) continue;
    known.add(key);
    past.push(name);
  }

  const byName = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });
  saved.sort(byName);
  past.sort(byName);
  return { saved, past: past.slice(0, PAST_LIMIT), aliases };
}

/** Saved vendors for the other forms' suggestions: visible names, and keys to leave out (hidden vendors and old names). */
export async function getSavedVendorNames(): Promise<{ names: string[]; skip: Set<string> }> {
  await connectDB();
  const vendors = await Vendor.find({}, { name: 1, key: 1, formerKeys: 1, hiddenAt: 1 }).sort({ name: 1 }).collation({ locale: "en", strength: 2 }).lean();
  const names: string[] = [];
  const skip = new Set<string>();
  for (const v of vendors) {
    for (const k of v.formerKeys ?? []) if (k !== v.key) skip.add(k);
    if (v.hiddenAt) skip.add(v.key);
    else names.push(v.name);
  }
  return { names, skip };
}
