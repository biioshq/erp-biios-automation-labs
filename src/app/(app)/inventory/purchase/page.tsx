import { Suspense } from "react";
import type { Metadata } from "next";
import { Page, PageHeader } from "@/components/shared/page";
import { getVendorOptions } from "@/features/inventory/vendors/server";
import { VENDOR_ADD_PERMISSIONS } from "@/features/inventory/vendors/permissions";
import { getLastPurchases, getLedgerItems, getRecentOperations } from "@/features/inventory/ledger/queries";
import { PurchaseView } from "@/features/inventory/ledger/components/purchase-view";
import { RecentOperations } from "@/features/inventory/ledger/components/recent-operations";
import { PurchaseEditFromLink, PurchaseEditHost } from "@/features/inventory/ledger/components/purchase-edit-button";
import { can, requireUser } from "@/server/auth/session";
import { NoAccess } from "@/components/shared/no-access";

export const metadata: Metadata = { title: "Purchase Stock" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function PurchaseStockPage({ searchParams }: PageProps<"/inventory/purchase">) {
  // Every page checks the session itself: client navigations can skip the layout's check.
  const user = await requireUser();
  if (!can(user, "inventory.purchase:view")) return <NoAccess eyebrow="Inventory" title="Purchase stock" />;
  const sp = await searchParams;
  const [items, vendorOptions, recent, lastPurchases] = await Promise.all([
    getLedgerItems(),
    getVendorOptions(),
    getRecentOperations("purchase"),
    getLastPurchases(),
  ]);
  const quantity = Number(one(sp.quantity));

  return (
    <Page>
      <PageHeader
        eyebrow="Inventory"
        title="Purchase stock"
        description="Record stock you bought. Quantity goes into available stock and the average cost is updated. A GST invoice adds to your input credit."
      />
      {/* One edit sheet for the page: a refresh that drops a row from Recent purchases keeps an open edit. */}
      <PurchaseEditHost>
        <PurchaseView
          key={`${one(sp.item) ?? ""}:${one(sp.quantity) ?? ""}`}
          items={items}
          lastPurchases={lastPurchases}
          vendorOptions={vendorOptions}
          canAddVendor={VENDOR_ADD_PERMISSIONS.some((p) => can(user, p))}
          defaultItemId={one(sp.item)}
          defaultQuantity={Number.isFinite(quantity) && quantity > 0 ? quantity : undefined}
          recent={<RecentOperations title="Recent purchases" type="purchase" operations={recent} emptyText="No purchases yet. The first one you record shows up here." />}
        />
      </PurchaseEditHost>
      {/* ?edit=<purchase id> opens that purchase's edit sheet. */}
      <Suspense fallback={null}>
        <PurchaseEditFromLink />
      </Suspense>
    </Page>
  );
}
