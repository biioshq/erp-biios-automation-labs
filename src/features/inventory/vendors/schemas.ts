import { z } from "zod";
import { objectId, requiredText } from "@/lib/zod";
import { VENDOR_NAME_MAX, cleanVendorName, isPlaceholderVendor } from "@/lib/vendors";

/** A vendor's name: trimmed with single spaces; never one of the placeholders the app writes. */
export const vendorName = requiredText("Vendor name", VENDOR_NAME_MAX)
  .transform(cleanVendorName)
  .refine((name) => !isPlaceholderVendor(name), { message: "Use the supplier's own name" });

export const vendorNameSchema = z.object({ name: vendorName });
export type VendorNameInput = z.input<typeof vendorNameSchema>;
export type VendorNameValues = z.output<typeof vendorNameSchema>;

export const renameVendorSchema = z.object({ id: objectId, name: vendorName });
export type RenameVendorInput = z.input<typeof renameVendorSchema>;

export const vendorVisibilitySchema = z.object({ id: objectId, hidden: z.boolean() });
