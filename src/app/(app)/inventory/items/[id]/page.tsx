import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getInventoryCategoryOptions } from "@/server/lookups";
import { getVendorOptions } from "@/features/inventory/vendors/server";
import { VENDOR_ADD_PERMISSIONS } from "@/features/inventory/vendors/permissions";
import { getItemDetail, getItemSubcategories } from "@/features/inventory/items/queries";
import { ItemDetailView } from "@/features/inventory/items/components/item-detail";
import { PurchaseEditHost } from "@/features/inventory/ledger/components/purchase-edit-button";
import { can, getCurrentUser, requireUser } from "@/server/auth/session";
import { NoAccess } from "@/components/shared/no-access";

export async function generateMetadata({ params }: PageProps<"/inventory/items/[id]">): Promise<Metadata> {
  // The item name is only for people who may open the item.
  const user = await getCurrentUser();
  if (!user || !can(user, "inventory.items:view")) return { title: "Item" };
  const { id } = await params;
  const item = await getItemDetail(id);
  return { title: item?.name ?? "Item not found" };
}

export default async function ItemPage({ params }: PageProps<"/inventory/items/[id]">) {
  // Every page checks the session itself: client navigations can skip the layout's check.
  const user = await requireUser();
  if (!can(user, "inventory.items:view")) return <NoAccess eyebrow="Inventory" title="Item" />;
  const { id } = await params;
  const [item, categories, vendorOptions, subcategories] = await Promise.all([
    getItemDetail(id),
    getInventoryCategoryOptions(),
    getVendorOptions(),
    getItemSubcategories(),
  ]);
  if (!item) notFound();
  return (
    <PurchaseEditHost>
      <ItemDetailView
        item={item}
        categories={categories}
        vendorOptions={vendorOptions}
        canAddVendor={VENDOR_ADD_PERMISSIONS.some((p) => can(user, p))}
        canEditPurchases={can(user, "inventory.purchase:edit")}
        subcategories={subcategories}
      />
    </PurchaseEditHost>
  );
}
