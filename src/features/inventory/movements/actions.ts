"use server";

import { z } from "zod";
import { defineAction } from "@/server/action";
import { can } from "@/server/auth/session";
import { getVendorOptions } from "@/features/inventory/vendors/server";
import { VENDOR_ADD_PERMISSIONS } from "@/features/inventory/vendors/permissions";
import type { VendorOptions } from "@/lib/vendors";

/**
 * The Vendor dropdown of the purchase edit sheet. The sheet opens from pages that don't load vendor
 * options themselves (movements, the expense drawer), so it asks for them when it opens.
 */
export const getPurchaseEditVendorOptions = defineAction(
  z.object({}),
  async (_input, user): Promise<{ options: VendorOptions; canAdd: boolean }> => ({
    options: await getVendorOptions(),
    canAdd: VENDOR_ADD_PERMISSIONS.some((p) => can(user, p)),
  }),
  { permission: "inventory.purchase:edit", readOnly: true },
);
