"use server";

import { defineAction } from "@/server/action";
import { AppError, isDuplicateKeyError, notFound } from "@/server/errors";
import { Vendor } from "@/server/models";
import { requireIndexes } from "@/server/new-indexes";
import { vendorKeyOf } from "@/lib/vendors";
import { renameVendorSchema, vendorNameSchema, vendorVisibilitySchema } from "./schemas";
import { findVendorByKey } from "./server";
import type { AddVendorResult } from "./types";

const REVALIDATE: [string, "layout"][] = [["/inventory", "layout"]];

/**
 * Adding a vendor: on the Vendors page, and from the Vendor dropdown of every form that has one
 * (purchasing stock, adding or editing an item), so whoever fills those forms can add one.
 */
const ADD_PERMISSIONS = ["inventory.vendors:create", "inventory.purchase:create", "inventory.items:create", "inventory.items:edit"];

/**
 * Saves a vendor to the list. A name already on it (any case or spacing, or an old name of a renamed
 * vendor) is not added twice: the saved vendor comes back, shown again if it was hidden.
 */
export const addVendor = defineAction(
  vendorNameSchema,
  async ({ name }, user): Promise<AddVendorResult> => {
    await requireIndexes(Vendor);
    const key = vendorKeyOf(name);
    const existing = await findVendorByKey(key);
    if (existing) {
      const restored = Boolean(existing.hiddenAt);
      if (restored) await Vendor.updateOne({ _id: existing._id }, { $set: { hiddenAt: null } });
      return { id: String(existing._id), name: existing.name, existed: true, restored };
    }
    try {
      const created = await Vendor.create({ name, key, source: "manual", createdBy: user.id, createdByName: user.name });
      return { id: String(created._id), name: created.name, existed: false, restored: false };
    } catch (error) {
      // Someone saved the same name a moment ago: theirs is the one.
      if (isDuplicateKeyError(error)) {
        const winner = await findVendorByKey(key);
        if (winner) return { id: String(winner._id), name: winner.name, existed: true, restored: false };
      }
      throw error;
    }
  },
  { permission: ADD_PERMISSIONS, revalidate: REVALIDATE },
);

const takenMessage = (name: string, hidden: boolean) =>
  new AppError(`${name} is already on the vendor list${hidden ? " (hidden)" : ""}.`, "conflict", { name: ["Already on the vendor list"] });

/**
 * Renames a vendor on the list. Past purchases, items and expenses keep the name they were recorded
 * with; the old name is remembered, so it finds this vendor if it is typed or filled in again.
 */
export const renameVendor = defineAction(
  renameVendorSchema,
  async ({ id, name }) => {
    await requireIndexes(Vendor);
    const vendor = await Vendor.findById(id).lean();
    if (!vendor) throw notFound("The vendor");
    const key = vendorKeyOf(name);
    if (key === vendor.key) {
      // Only the case or spacing changed.
      if (name !== vendor.name) await Vendor.updateOne({ _id: vendor._id }, { $set: { name } });
      return { id, name };
    }
    const clash = await Vendor.findOne({ _id: { $ne: vendor._id }, $or: [{ key }, { formerKeys: key }] }).lean();
    if (clash) throw takenMessage(clash.name, Boolean(clash.hiddenAt));

    // Renamed back to an old name: it stops being an old name.
    const formerKeys = [...(vendor.formerKeys ?? []).filter((k) => k !== key && k !== vendor.key), vendor.key];
    const formerNames = [...(vendor.formerNames ?? []).filter((n) => vendorKeyOf(n) !== key && vendorKeyOf(n) !== vendor.key), vendor.name];
    try {
      const result = await Vendor.updateOne({ _id: vendor._id, key: vendor.key }, { $set: { name, key, formerKeys, formerNames } });
      if (result.matchedCount === 0) throw new AppError("This vendor was changed by someone else just now. Reload the page and try again.", "conflict");
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        const winner = await findVendorByKey(key);
        throw takenMessage(winner?.name ?? name, Boolean(winner?.hiddenAt));
      }
      throw error;
    }
    return { id, name };
  },
  { permission: "inventory.vendors:edit", revalidate: REVALIDATE, message: "Vendor renamed" },
);

/** Hides a vendor from the dropdown, or shows it again. Nothing is deleted. */
export const setVendorHidden = defineAction(
  vendorVisibilitySchema,
  async ({ id, hidden }) => {
    const result = await Vendor.updateOne({ _id: id }, { $set: { hiddenAt: hidden ? new Date() : null } });
    if (result.matchedCount === 0) throw notFound("The vendor");
    return { id, hidden };
  },
  { permission: "inventory.vendors:edit", revalidate: REVALIDATE },
);
