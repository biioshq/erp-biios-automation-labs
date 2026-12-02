"use client";

import { useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TextField } from "@/components/forms/fields";
import { formValidation } from "@/components/forms/form-options";
import { applyFieldErrors } from "@/lib/action-result";
import { emitDataChanged } from "@/lib/events";
import { addVendor, renameVendor } from "../actions";
import { vendorNameSchema, type VendorNameInput, type VendorNameValues } from "../schemas";
import type { VendorRow } from "../types";

/** Add a vendor to the list, or rename one (`vendor` set). */
export function VendorDialog({
  open,
  vendor,
  onOpenChange,
}: {
  open: boolean;
  vendor: VendorRow | null;
  onOpenChange: (open: boolean) => void;
}) {
  const isRename = Boolean(vendor);
  const [pending, startTransition] = useTransition();
  const form = useForm<VendorNameInput, unknown, VendorNameValues>({
    resolver: zodResolver(vendorNameSchema),
    defaultValues: { name: vendor?.name ?? "" },
    ...formValidation,
  });

  const onSubmit = form.handleSubmit((values) => {
    // Nothing changed: no need to ask the server.
    if (vendor && values.name === vendor.name) {
      onOpenChange(false);
      return;
    }
    startTransition(async () => {
      if (vendor) {
        const result = await renameVendor({ id: vendor.id, name: values.name });
        if (!result.ok) {
          applyFieldErrors(result, form.setError);
          toast.error(result.error);
          return;
        }
        toast.success(result.message ?? "Vendor renamed");
      } else {
        const result = await addVendor({ name: values.name });
        if (!result.ok) {
          applyFieldErrors(result, form.setError);
          toast.error(result.error);
          return;
        }
        const { name, existed, restored } = result.data;
        toast.success(restored ? `${name} was hidden and is shown again` : existed ? `${name} is already on the list` : `${name} added to your vendors`);
      }
      emitDataChanged();
      onOpenChange(false);
    });
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={onSubmit} noValidate className="space-y-5">
          <DialogHeader>
            <DialogTitle>{isRename ? "Rename vendor" : "Add vendor"}</DialogTitle>
            <DialogDescription>
              {isRename
                ? "Past purchases and items keep the name they were recorded with. The old name still finds this vendor when someone types it or a form fills it in."
                : "The name is saved to your vendor list and offered in the Vendor dropdown from now on."}
            </DialogDescription>
          </DialogHeader>
          <TextField control={form.control} name="name" label="Vendor name" required autoFocus placeholder="Sharma Traders" inputClassName="max-md:h-11" />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={pending} className="max-md:h-11">
              Cancel
            </Button>
            <Button type="submit" disabled={pending} className="max-md:h-11">
              {pending ? <Spinner /> : null}
              {isRename ? "Save name" : "Add vendor"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
