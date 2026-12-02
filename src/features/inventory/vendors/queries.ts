import "server-only";

import { connectDB } from "@/server/db";
import { InventoryItem, InventoryMovement, Vendor } from "@/server/models";
import { vendorKeyOf } from "@/lib/vendors";
import type { VendorRow } from "./types";

/** Every saved vendor (hidden ones too), A to Z, with how many purchases and items used it. */
export async function listVendors(): Promise<VendorRow[]> {
  await connectDB();
  const [vendors, purchases, items] = await Promise.all([
    Vendor.find({}).sort({ name: 1 }).collation({ locale: "en", strength: 2 }).lean(),
    InventoryMovement.aggregate<{ _id: string | null; n: number; last: Date }>([
      { $match: { type: "purchase", vendor: { $type: "string", $ne: "" } } },
      { $group: { _id: "$vendor", n: { $sum: 1 }, last: { $max: "$date" } } },
    ]),
    InventoryItem.aggregate<{ _id: string | null; n: number }>([
      { $match: { archivedAt: null, vendor: { $type: "string", $ne: "" } } },
      { $group: { _id: "$vendor", n: { $sum: 1 } } },
    ]),
  ]);

  // Stored names differ in case and spacing: fold them by key.
  const purchasesByKey = new Map<string, { n: number; last: Date }>();
  for (const p of purchases) {
    const key = vendorKeyOf(p._id);
    if (!key) continue;
    const prev = purchasesByKey.get(key);
    purchasesByKey.set(key, { n: (prev?.n ?? 0) + p.n, last: prev && prev.last > p.last ? prev.last : p.last });
  }
  const itemsByKey = new Map<string, number>();
  for (const i of items) {
    const key = vendorKeyOf(i._id);
    if (key) itemsByKey.set(key, (itemsByKey.get(key) ?? 0) + i.n);
  }

  return vendors.map((v) => {
    const keys = [...new Set([v.key, ...(v.formerKeys ?? [])])];
    let count = 0;
    let last: Date | null = null;
    let itemCount = 0;
    for (const k of keys) {
      const p = purchasesByKey.get(k);
      if (p) {
        count += p.n;
        if (!last || p.last > last) last = p.last;
      }
      itemCount += itemsByKey.get(k) ?? 0;
    }
    return {
      id: String(v._id),
      name: v.name,
      formerNames: v.formerNames ?? [],
      hidden: Boolean(v.hiddenAt),
      source: v.source === "used" ? "used" : "manual",
      createdByName: v.createdByName ?? null,
      createdAt: (v.createdAt ?? new Date(0)).toISOString(),
      purchases: count,
      lastPurchaseAt: last ? last.toISOString() : null,
      items: itemCount,
    };
  });
}
