import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Page, PageHeader } from "@/components/shared/page";
import { NoAccess } from "@/components/shared/no-access";
import { listVendors } from "@/features/inventory/vendors/queries";
import { VendorsView } from "@/features/inventory/vendors/components/vendors-view";
import { can, requireUser } from "@/server/auth/session";

export const metadata: Metadata = { title: "Vendors" };

/** Who may add a vendor: the permissions addVendor accepts (the forms with a Vendor dropdown, and this page). */
const ADD_PERMISSIONS = ["inventory.vendors:create", "inventory.purchase:create", "inventory.items:create", "inventory.items:edit"];

export default async function VendorsPage() {
  // Every page checks the session itself: client navigations can skip the layout's check.
  const user = await requireUser();
  if (!can(user, "inventory.vendors:view") && !can(user, "inventory.purchase:view")) {
    return <NoAccess eyebrow="Inventory" title="Vendors" />;
  }
  const canAdd = ADD_PERMISSIONS.some((p) => can(user, p));
  const canEdit = can(user, "inventory.vendors:edit");
  const rows = await listVendors();
  return (
    <Page>
      <PageHeader
        eyebrow="Inventory"
        title="Vendors"
        description="The vendors offered in the Vendor dropdown when you purchase stock or add an item. Add a vendor once and pick it every time after. Renaming or hiding a vendor does not change past purchases."
        actions={
          canAdd ? (
            <Button asChild className="max-md:h-11">
              <Link href="?new=1" scroll={false}>
                <Plus /> Add vendor
              </Link>
            </Button>
          ) : null
        }
      />
      <VendorsView rows={rows} canAdd={canAdd} canEdit={canEdit} />
    </Page>
  );
}
