import { Schema, model, models, type InferSchemaType, type Model, type Types } from "mongoose";
import { VENDOR_NAME_MAX } from "@/lib/vendors";

/**
 * The vendor list: names saved once and offered in the Vendor dropdown of stock purchases and items.
 * Kept apart from inventory items. Purchases, items and expenses keep the vendor NAME they were
 * recorded with (a plain string), so renaming or hiding a vendor here never changes past records.
 *
 * `key` is the name lowercased with single spaces (vendorKeyOf), unique, so one vendor is saved once
 * whatever the case or spacing. `formerKeys` are the keys of names it had before a rename: an old
 * name typed again, or filled in from an old purchase, finds this vendor instead of making a new one.
 * Hidden vendors (`hiddenAt`) are left out of the dropdown and stay in the database.
 */
const vendorSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: VENDOR_NAME_MAX },
    key: { type: String, required: true, unique: true },
    formerKeys: { type: [String], default: undefined },
    /** The names it had before, as they were written (for the Vendors page). */
    formerNames: { type: [String], default: undefined },
    /** "manual": added from the dropdown or the Vendors page; "used": saved when a purchase or item was recorded with it. */
    source: { type: String, enum: ["manual", "used"], default: "manual" },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
    createdByName: { type: String, trim: true },
    hiddenAt: { type: Date, default: null },
  },
  { timestamps: true },
);

vendorSchema.index({ formerKeys: 1 });

export type VendorDoc = InferSchemaType<typeof vendorSchema> & { _id: Types.ObjectId };
export const Vendor: Model<VendorDoc> = models.Vendor ?? model<VendorDoc>("Vendor", vendorSchema, "vendors");
