"use client";

/**
 * Edit a saved stock purchase in a sheet: loads it with getPurchaseForEdit, saves with
 * editPurchaseAction after a confirmation listing the changes. Placeholder: the full sheet is built
 * in the purchase-edit branch; this keeps the props other screens use stable.
 */
export type PurchaseEditSheetProps = {
  /** The purchase movement to edit; null keeps the sheet closed. */
  movementId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after a successful save (the sheet also calls emitDataChanged). */
  onSaved?: () => void;
};

export function PurchaseEditSheet(props: PurchaseEditSheetProps) {
  void props;
  return null;
}
