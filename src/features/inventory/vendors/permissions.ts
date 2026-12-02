/**
 * Who may add a vendor from the Vendor dropdown: the same permissions addVendor checks (see
 * actions.ts). Pages use it to show or hide the "Add new vendor" row; the server checks again.
 */
export const VENDOR_ADD_PERMISSIONS = [
  "inventory.vendors:create",
  "inventory.purchase:create",
  "inventory.items:create",
  "inventory.items:edit",
] as const;
