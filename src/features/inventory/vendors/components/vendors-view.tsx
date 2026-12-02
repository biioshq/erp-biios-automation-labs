"use client";

import { useId, useMemo, useOptimistic, useState, startTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { toast } from "sonner";
import { Eye, EyeOff, MoreHorizontal, Pencil, Plus, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { DataTable, DataTableColumnHeader } from "@/components/data-table";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { emitDataChanged } from "@/lib/events";
import { formatDate, formatNumber } from "@/lib/format";
import { setVendorHidden } from "../actions";
import type { VendorRow } from "../types";
import { VendorDialog } from "./vendor-dialog";

/** Long enough to reach the Undo button, as on the expenses list. */
const UNDO_TOAST_MS = 20_000;

const plural = (n: number, one: string, many: string) => `${formatNumber(n)} ${n === 1 ? one : many}`;

const addedText = (v: VendorRow) =>
  v.source === "used" ? "Saved from a purchase or item" : v.createdByName ? `Added by ${v.createdByName}` : "Added by hand";

/**
 * The saved vendor list with how much each vendor was used. Hidden vendors are left out unless
 * "Show hidden" is on. The add dialog follows ?new=1, the rename dialog ?edit=<id>.
 */
export function VendorsView({ rows: initial, canAdd, canEdit }: { rows: VendorRow[]; canAdd: boolean; canEdit: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const switchId = useId();
  const [rows, setRowHidden] = useOptimistic(initial, (state, change: { id: string; hidden: boolean }) =>
    state.map((r) => (r.id === change.id ? { ...r, hidden: change.hidden } : r)),
  );
  const [showHidden, setShowHidden] = useState(false);

  const hiddenCount = rows.filter((r) => r.hidden).length;
  const data = showHidden ? rows : rows.filter((r) => !r.hidden);

  const editId = searchParams.get("edit");
  const creating = canAdd && searchParams.get("new") === "1";
  // From the full list, so a hidden vendor can be renamed too.
  const editing = canEdit && editId ? (rows.find((r) => r.id === editId) ?? null) : null;

  const closeDialog = () => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("new");
    params.delete("edit");
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  const open = (kind: "new" | "edit", id?: string) => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("new");
    params.delete("edit");
    if (kind === "new") params.set("new", "1");
    else if (id) params.set("edit", id);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  function setHidden(vendor: VendorRow, hidden: boolean) {
    startTransition(async () => {
      setRowHidden({ id: vendor.id, hidden });
      const result = await setVendorHidden({ id: vendor.id, hidden });
      if (!result.ok) {
        toast.error(result.error);
        router.refresh();
        return;
      }
      emitDataChanged();
      if (hidden) {
        toast.success(`${vendor.name} hidden from the Vendor dropdown`, {
          duration: UNDO_TOAST_MS,
          action: { label: "Undo", onClick: () => setHidden(vendor, false) },
        });
      } else {
        toast.success(`${vendor.name} is shown in the Vendor dropdown again`);
      }
    });
  }

  const rowMenu = (v: VendorRow) => (
    <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="max-md:size-11" aria-label={`Actions for ${v.name}`}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem className="max-md:min-h-11" onSelect={() => open("edit", v.id)}>
            <Pencil /> Rename
          </DropdownMenuItem>
          {v.hidden ? (
            <DropdownMenuItem className="max-md:min-h-11" onSelect={() => setHidden(v, false)}>
              <Eye /> Show in the dropdown
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem className="max-md:min-h-11" onSelect={() => setHidden(v, true)}>
              <EyeOff /> Hide from the dropdown
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );

  const nameBlock = (v: VendorRow) => (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-2">
        <p className={v.hidden ? "truncate font-medium text-muted-foreground" : "truncate font-medium"}>{v.name}</p>
        {v.hidden ? <StatusBadge>Hidden</StatusBadge> : null}
      </div>
      {v.formerNames.length ? (
        <p className="text-xs [overflow-wrap:anywhere] text-muted-foreground md:max-w-96 md:truncate">Formerly: {v.formerNames.join(", ")}</p>
      ) : null}
    </div>
  );

  const columns = useMemo<ColumnDef<VendorRow>[]>(
    () => [
      {
        id: "name",
        // Former names are part of the searched text, so a vendor is found by its old name too.
        accessorFn: (r) => [r.name, ...r.formerNames].join(" "),
        sortingFn: (a, b) => a.original.name.localeCompare(b.original.name, "en", { sensitivity: "base" }),
        header: ({ column }) => <DataTableColumnHeader column={column} title="Vendor" />,
        cell: ({ row }) => <div className="min-w-48">{nameBlock(row.original)}</div>,
        enableHiding: false,
      },
      {
        id: "purchases",
        accessorKey: "purchases",
        enableGlobalFilter: false,
        meta: { label: "Purchases", align: "right" },
        header: ({ column }) => <DataTableColumnHeader column={column} title="Purchases" align="right" />,
        cell: ({ row }) =>
          row.original.purchases > 0 ? (
            <span className="tabular font-medium">{formatNumber(row.original.purchases)}</span>
          ) : (
            <span className="tabular text-muted-foreground/60">0</span>
          ),
      },
      {
        id: "lastPurchaseAt",
        accessorFn: (r) => (r.lastPurchaseAt ? new Date(r.lastPurchaseAt).getTime() : 0),
        enableGlobalFilter: false,
        meta: { label: "Last purchase" },
        header: ({ column }) => <DataTableColumnHeader column={column} title="Last purchase" />,
        cell: ({ row }) =>
          row.original.lastPurchaseAt ? (
            <span className="tabular whitespace-nowrap">{formatDate(row.original.lastPurchaseAt)}</span>
          ) : (
            <span className="text-muted-foreground/60">No purchases</span>
          ),
      },
      {
        id: "items",
        accessorKey: "items",
        enableGlobalFilter: false,
        meta: { label: "Items", align: "right" },
        header: ({ column }) => <DataTableColumnHeader column={column} title="Items" align="right" />,
        cell: ({ row }) =>
          row.original.items > 0 ? (
            <span className="tabular font-medium">{formatNumber(row.original.items)}</span>
          ) : (
            <span className="tabular text-muted-foreground/60">0</span>
          ),
      },
      {
        id: "added",
        accessorFn: (r) => r.createdAt,
        enableGlobalFilter: false,
        meta: { label: "Added" },
        header: ({ column }) => <DataTableColumnHeader column={column} title="Added" />,
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="max-w-64 truncate text-sm">{addedText(row.original)}</p>
            <p className="tabular text-xs text-muted-foreground">{formatDate(row.original.createdAt)}</p>
          </div>
        ),
      },
      ...(canEdit
        ? [
            {
              id: "actions",
              meta: { align: "right", className: "w-12" },
              header: () => <span className="sr-only">Actions</span>,
              enableHiding: false,
              enableSorting: false,
              enableGlobalFilter: false,
              cell: ({ row }) => rowMenu(row.original),
            } satisfies ColumnDef<VendorRow>,
          ]
        : []),
    ],
    // rowMenu reads the current search params when it opens the rename dialog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searchParams, canEdit],
  );

  const addButton = canAdd ? (
    <Button onClick={() => open("new")} className="max-md:h-11">
      <Plus /> Add vendor
    </Button>
  ) : null;

  const emptyState =
    rows.length === 0 ? (
      <EmptyState
        icon={Truck}
        title="No vendors yet"
        description="Vendors you add from the Vendor dropdown on Purchase stock, or here, appear in this list. Purchases and items recorded with a vendor name save it here too."
        action={addButton}
      />
    ) : (
      <EmptyState
        icon={EyeOff}
        title={hiddenCount === 1 ? "The only vendor is hidden" : "All vendors are hidden"}
        description={
          canEdit
            ? "Hidden vendors are not offered in the Vendor dropdown. Show them to rename one or offer it again."
            : "Hidden vendors are not offered in the Vendor dropdown."
        }
        action={
          <Button variant="outline" onClick={() => setShowHidden(true)} className="max-md:h-11">
            <Eye /> Show hidden ({formatNumber(hiddenCount)})
          </Button>
        }
      />
    );

  const hiddenToggle =
    hiddenCount > 0 ? (
      <label htmlFor={switchId} className="flex cursor-pointer items-center gap-2 text-sm select-none max-md:min-h-11">
        <Switch id={switchId} checked={showHidden} onCheckedChange={setShowHidden} />
        Show hidden ({formatNumber(hiddenCount)})
      </label>
    ) : null;

  return (
    <>
      {rows.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          {plural(rows.length, "vendor", "vendors")}
          {hiddenCount > 0 ? `, ${formatNumber(hiddenCount)} hidden` : null}
        </p>
      ) : null}
      <DataTable
        id="inventory-vendors"
        columns={columns}
        data={data}
        pageSize={20}
        searchPlaceholder="Search vendors…"
        getRowId={(r) => r.id}
        toolbarActions={hiddenToggle}
        renderMobileRow={(v) => (
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              {nameBlock(v)}
              <p className="tabular flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {v.purchases > 0 ? (
                  <>
                    <span>{plural(v.purchases, "purchase", "purchases")}</span>
                    {v.lastPurchaseAt ? <span>Last on {formatDate(v.lastPurchaseAt)}</span> : null}
                  </>
                ) : (
                  <span>No purchases</span>
                )}
                <span>{plural(v.items, "item", "items")}</span>
              </p>
              <p className="text-xs [overflow-wrap:anywhere] text-muted-foreground">
                {addedText(v)}, {formatDate(v.createdAt)}
              </p>
            </div>
            {canEdit ? <div className="-my-1.5 -mr-2 shrink-0">{rowMenu(v)}</div> : null}
          </div>
        )}
        emptyState={emptyState}
      />

      {creating || editing ? (
        <VendorDialog key={editing?.id ?? "new"} open vendor={editing} onOpenChange={(o) => !o && closeDialog()} />
      ) : null}
    </>
  );
}
