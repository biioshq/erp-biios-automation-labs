"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { Controller, type Control, type FieldPath, type FieldValues } from "react-hook-form";
import { toast } from "sonner";
import { ChevronsUpDown, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { useFieldId } from "@/components/forms/fields";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { cleanVendorName, vendorKeyOf, VENDOR_NAME_MAX, type VendorOptions } from "@/lib/vendors";
import { cn } from "@/lib/utils";
import { addVendor } from "../actions";
import { vendorNameSchema } from "../schemas";

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });

/** Every word of the search appears in the name (any case or spacing), or in one of its old names. */
function matches(search: string, name: string, formerKeys: readonly string[] = []) {
  const words = vendorKeyOf(search).split(" ").filter(Boolean);
  if (!words.length) return true;
  return [vendorKeyOf(name), ...formerKeys].some((key) => words.every((w) => key.includes(w)));
}

/**
 * The Vendor dropdown: pick a vendor from the saved list or from earlier purchases, or add a new one
 * to the list without leaving the form. The form value is the vendor's name.
 */
export function VendorField<T extends FieldValues>({
  control,
  name,
  label = "Vendor",
  options,
  placeholder = "Choose a vendor",
  description,
  className,
  disabled,
  canAdd,
  pastNote = "Saved to your vendor list when you save this form.",
  onSelected,
}: {
  control: Control<T>;
  name: FieldPath<T>;
  label?: React.ReactNode;
  options: VendorOptions;
  placeholder?: string;
  description?: React.ReactNode;
  className?: string;
  disabled?: boolean;
  /** May add vendors to the list (the server checks the same permission). */
  canAdd: boolean;
  /** Under "From earlier purchases": when a name picked there gets saved to the list. */
  pastNote?: string;
  onSelected?: (name: string | undefined) => void;
}) {
  const fieldId = useFieldId(name);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  /** Vendors added from this field, shown before the page brings the list back with them. */
  const [added, setAdded] = useState<string[]>([]);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const draftRef = useRef<HTMLInputElement | null>(null);

  const lists = useMemo(() => {
    const savedByKey = new Map<string, string>();
    for (const n of [...options.saved, ...added]) {
      const key = vendorKeyOf(n);
      if (key && !savedByKey.has(key)) savedByKey.set(key, n);
    }
    const saved = [...savedByKey.values()].sort(byName);
    const pastByKey = new Map<string, string>();
    for (const n of options.past) {
      const key = vendorKeyOf(n);
      if (key && !savedByKey.has(key) && !pastByKey.has(key)) pastByKey.set(key, n);
    }
    const past = [...pastByKey.values()].sort(byName);
    // Old names of renamed vendors, by the current name's key, so searching an old name finds the vendor.
    const formerKeys = new Map<string, string[]>();
    for (const [oldKey, current] of Object.entries(options.aliases)) {
      const key = vendorKeyOf(current);
      formerKeys.set(key, [...(formerKeys.get(key) ?? []), oldKey]);
    }
    return { saved, savedByKey, past, pastByKey, formerKeys };
  }, [options, added]);

  function openChange(next: boolean) {
    // A save in progress keeps the panel open, so its result (the vendor, or the error) lands where the person is looking.
    if (!next && saving) return;
    setOpen(next);
    if (!next) {
      setSearch("");
      setAdding(false);
      setDraftError(null);
    }
  }

  function startAdding() {
    setDraft(cleanVendorName(search).slice(0, VENDOR_NAME_MAX));
    setDraftError(null);
    setAdding(true);
  }

  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const value = typeof field.value === "string" ? field.value : "";
        const currentKey = vendorKeyOf(value);

        const choose = (picked: string) => {
          field.onChange(picked);
          onSelected?.(picked);
          openChange(false);
        };

        const clear = () => {
          field.onChange("");
          onSelected?.(undefined);
          // The clear button goes away with the value: keep the keyboard on the field.
          triggerRef.current?.focus();
        };

        const save = () => {
          if (saving) return;
          const parsed = vendorNameSchema.safeParse({ name: draft });
          if (!parsed.success) {
            setDraftError(parsed.error.issues[0]?.message ?? "Enter the vendor's name");
            return;
          }
          const clean = parsed.data.name;
          const key = vendorKeyOf(clean);
          // Already on the list, by name or by an old name: pick it, nothing to save.
          const alias = Object.hasOwn(options.aliases, key) ? options.aliases[key] : undefined;
          const known = lists.savedByKey.get(key) ?? (alias ? lists.savedByKey.get(vendorKeyOf(alias)) : undefined);
          if (known) {
            choose(known);
            toast.info(vendorKeyOf(known) === key ? `${known} is already on your vendor list` : `${clean} is on your vendor list as ${known}`);
            return;
          }
          setDraftError(null);
          startSaving(async () => {
            const result = await addVendor({ name: clean });
            if (!result.ok) {
              setDraftError(result.fieldErrors?.name?.[0] ?? result.error);
              // Back in the name box (Save, if clicked, was disabled while saving and lost the focus).
              window.requestAnimationFrame(() => draftRef.current?.focus());
              return;
            }
            const saved = result.data;
            setAdded((list) => [...list, saved.name]);
            choose(saved.name);
            toast.success(
              saved.restored
                ? `${saved.name} was hidden and is shown again`
                : saved.existed
                  ? `${saved.name} is already on your vendor list`
                  : `${saved.name} saved to your vendor list`,
            );
          });
        };

        const saved = lists.saved.filter((n) => matches(search, n, lists.formerKeys.get(vendorKeyOf(n))));
        const past = lists.past.filter((n) => matches(search, n));
        const searchKey = vendorKeyOf(search);
        const searchListed = Boolean(searchKey) && (lists.savedByKey.has(searchKey) || lists.pastByKey.has(searchKey) || Object.hasOwn(options.aliases, searchKey));
        const typed = cleanVendorName(search);

        const row = (n: string) => (
          <CommandItem
            key={n}
            value={n}
            className="min-h-11 md:min-h-0"
            data-checked={vendorKeyOf(n) === currentKey ? "true" : undefined}
            onSelect={() => choose(n)}
          >
            <span className="min-w-0 flex-1 truncate">{n}</span>
          </CommandItem>
        );

        return (
          <Field data-invalid={fieldState.invalid || undefined} className={cn("gap-1.5", className)}>
            <FieldLabel htmlFor={fieldId} className="text-[13px]">
              {label}
            </FieldLabel>
            <Popover open={open} onOpenChange={openChange}>
              <div className="relative">
                <PopoverTrigger asChild>
                  <Button
                    id={fieldId}
                    ref={(el) => {
                      triggerRef.current = el;
                      field.ref(el);
                    }}
                    type="button"
                    variant="outline"
                    role="combobox"
                    aria-expanded={open}
                    aria-haspopup="dialog"
                    disabled={disabled}
                    aria-invalid={fieldState.invalid}
                    onBlur={field.onBlur}
                    className={cn(
                      "h-auto min-h-10 w-full justify-between px-2.5 py-1.5 font-normal md:min-h-9",
                      !value && "text-muted-foreground",
                      value && !disabled && "pr-9",
                    )}
                  >
                    <span className="min-w-0 truncate text-left">{value || placeholder}</span>
                    {/* With a vendor chosen, the clear button takes the chevron's place. */}
                    {value && !disabled ? null : <ChevronsUpDown className="size-4 shrink-0 opacity-50" />}
                  </Button>
                </PopoverTrigger>
                {value && !disabled ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Clear vendor"
                    className="absolute top-1/2 right-1.5 size-7 -translate-y-1/2 text-muted-foreground"
                    onClick={clear}
                  >
                    <X className="size-3.5" />
                  </Button>
                ) : null}
              </div>
              <PopoverContent
                className="w-(--radix-popover-trigger-width) min-w-[min(18rem,calc(100vw-2rem))] p-0"
                align="start"
                onInteractOutside={(event) => {
                  if (saving) event.preventDefault();
                }}
                onEscapeKeyDown={(event) => {
                  // Escape in the add panel goes back to the list; the popover stays open.
                  if (adding) {
                    event.preventDefault();
                    if (!saving) setAdding(false);
                  }
                }}
              >
                {adding ? (
                  // Not a <form>: this sits inside the page's form, and React submit events bubble through portals.
                  <div className="space-y-3 p-3" role="group" aria-label="Add new vendor">
                    <div className="space-y-1.5">
                      <label htmlFor={`${fieldId}-new-vendor`} className="text-[13px] font-medium">
                        Vendor name
                      </label>
                      <Input
                        id={`${fieldId}-new-vendor`}
                        ref={draftRef}
                        autoFocus
                        autoComplete="off"
                        value={draft}
                        maxLength={VENDOR_NAME_MAX}
                        placeholder="Sharma Traders"
                        // Read-only rather than disabled while saving: a disabled box loses the keyboard focus.
                        readOnly={saving}
                        aria-busy={saving || undefined}
                        aria-invalid={draftError ? true : undefined}
                        aria-describedby={`${fieldId}-new-vendor-note`}
                        onChange={(event) => {
                          setDraft(event.target.value);
                          if (draftError) setDraftError(null);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            event.stopPropagation();
                            save();
                          }
                        }}
                      />
                      {draftError ? (
                        <p id={`${fieldId}-new-vendor-note`} role="alert" className="text-xs text-destructive">
                          {draftError}
                        </p>
                      ) : (
                        <p id={`${fieldId}-new-vendor-note`} className="text-xs text-muted-foreground">
                          Saved to your vendor list, so you can pick it on future purchases and items.
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => setAdding(false)}>
                        Cancel
                      </Button>
                      <Button type="button" size="sm" disabled={saving} onClick={save}>
                        {saving ? <Spinner /> : null}
                        Save vendor
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Command shouldFilter={false}>
                    <CommandInput autoFocus value={search} onValueChange={setSearch} placeholder="Search vendors…" />
                    <CommandList>
                      {saved.length ? <CommandGroup heading="Saved vendors">{saved.map(row)}</CommandGroup> : null}
                      {past.length ? (
                        <CommandGroup heading="From earlier purchases">
                          <p className="px-2 pb-1 text-xs text-muted-foreground">{pastNote}</p>
                          {past.map(row)}
                        </CommandGroup>
                      ) : null}
                      {!saved.length && !past.length ? (
                        <p className="px-3 py-4 text-center text-sm text-muted-foreground">
                          {search.trim()
                            ? "No vendor with that name."
                            : canAdd
                              ? "No vendors yet. Add the first one below."
                              : "No vendors yet."}
                        </p>
                      ) : null}
                      {canAdd ? (
                        <>
                          {saved.length || past.length ? <CommandSeparator alwaysRender /> : null}
                          <CommandGroup>
                            <CommandItem value="__add-new-vendor__" className="min-h-11 font-medium md:min-h-0" onSelect={startAdding}>
                              <Plus className="size-4" />
                              <span className="min-w-0 flex-1 truncate">{typed && !searchListed ? `Add "${typed}"` : "Add new vendor"}</span>
                            </CommandItem>
                          </CommandGroup>
                        </>
                      ) : null}
                    </CommandList>
                  </Command>
                )}
              </PopoverContent>
            </Popover>
            {description && !fieldState.error ? <FieldDescription className="text-xs">{description}</FieldDescription> : null}
            <FieldError errors={fieldState.error ? [fieldState.error] : undefined} className="text-xs" />
          </Field>
        );
      }}
    />
  );
}
