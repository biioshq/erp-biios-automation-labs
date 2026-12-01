"use client";

import { toast } from "sonner";

/** The full address of a public careers page on this site: "/careers" or "/careers/<slug>". */
export function careersUrl(slug?: string): string {
  return `${window.location.origin}/careers${slug ? `/${encodeURIComponent(slug)}` : ""}`;
}

/** Copies a link and says so. When the browser refuses, the toast shows the link to copy by hand. */
export async function copyLink(url: string, note?: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(url);
    toast.success("Link copied", { description: note });
  } catch {
    toast.error("Could not copy the link", { description: url });
  }
}
