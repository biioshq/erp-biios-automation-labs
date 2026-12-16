"use client";

import { createContext, useCallback, useContext, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useCan } from "@/components/current-user";
import { cn } from "@/lib/utils";
import { PurchaseEditSheet } from "./purchase-edit-sheet";

/** Who may correct a saved purchase (the edit actions check the same permission). */
export const PURCHASE_EDIT_PERMISSION = "inventory.purchase:edit";

/** Shown where a purchase could be edited but the person's role lacks PURCHASE_EDIT_PERMISSION. */
export const PURCHASE_EDIT_PERMISSION_HINT =
  "Editing a purchase needs “Purchase stock: Edit” in your role. An admin can tick it in Settings > Roles and permissions.";

const EditHostContext = createContext<((movementId: string) => void) | null>(null);

/**
 * One edit sheet for a whole page. Rows come and go as lists refresh (a new purchase pushes the
 * oldest out of Recent purchases); the sheet lives here, so an edit in progress stays open.
 */
export function PurchaseEditHost({ children }: { children: React.ReactNode }) {
  const canEdit = useCan(PURCHASE_EDIT_PERMISSION);
  const [movementId, setMovementId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const openEdit = useCallback((id: string) => {
    setMovementId(id);
    setOpen(true);
  }, []);
  return (
    <EditHostContext.Provider value={canEdit ? openEdit : null}>
      {children}
      {canEdit && movementId ? <PurchaseEditSheet movementId={movementId} open={open} onOpenChange={setOpen} /> : null}
    </EditHostContext.Provider>
  );
}

/**
 * The Edit button of a purchase row. Opens the page's PurchaseEditHost sheet, or a sheet of its own
 * where there is no host. Shows nothing to people who may not edit purchases.
 */
export function PurchaseEditButton({
  movementId,
  itemName,
  description,
  label,
  className,
}: {
  movementId: string;
  itemName: string;
  /** Tells this purchase apart for screen readers ("10 pcs on 17 Mar 2026"). */
  description?: string;
  /** Shown next to the pencil; without it the button is the icon alone (it keeps an accessible name). */
  label?: string;
  className?: string;
}) {
  const canEdit = useCan(PURCHASE_EDIT_PERMISSION);
  const host = useContext(EditHostContext);
  const [open, setOpen] = useState(false);
  // The sheet mounts on first use only, so a long list doesn't carry one closed sheet per row.
  const [used, setUsed] = useState(false);
  if (!canEdit) return null;
  return (
    <>
      <Button
        type="button"
        variant={label ? "outline" : "ghost"}
        size={label ? "sm" : "icon-sm"}
        className={cn(label ? "max-md:h-11" : "text-muted-foreground hover:text-foreground max-md:size-11", className)}
        aria-label={description ? `Edit purchase of ${itemName}, ${description}` : `Edit purchase of ${itemName}`}
        title={label ? undefined : "Edit purchase"}
        onClick={() => {
          if (host) {
            host(movementId);
            return;
          }
          setUsed(true);
          setOpen(true);
        }}
      >
        <Pencil />
        {label ?? null}
      </Button>
      {!host && used ? <PurchaseEditSheet movementId={movementId} open={open} onOpenChange={setOpen} /> : null}
    </>
  );
}

/**
 * Opens the edit sheet for /inventory/purchase?edit=<movementId> (links from expenses and elsewhere).
 * Closing it takes the parameter off the address, so a reload doesn't open it again.
 */
export function PurchaseEditFromLink() {
  const canEdit = useCan(PURCHASE_EDIT_PERMISSION);
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const linked = searchParams.get("edit");
  const movementId = linked && /^[a-f\d]{24}$/i.test(linked) ? linked : null;
  const [closed, setClosed] = useState(false);
  // A new link (or the same one again after it was closed) opens the sheet again.
  const [linkedTo, setLinkedTo] = useState(movementId);
  if (linkedTo !== movementId) {
    setLinkedTo(movementId);
    setClosed(false);
  }

  if (!canEdit || !movementId) return null;

  function dropParam() {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("edit");
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  return (
    <PurchaseEditSheet
      movementId={movementId}
      open={!closed}
      onOpenChange={(next) => {
        if (next) return;
        setClosed(true);
        dropParam();
      }}
    />
  );
}
