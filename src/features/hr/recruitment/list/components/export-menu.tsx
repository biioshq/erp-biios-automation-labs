"use client";

import { useSearchParams } from "next/navigation";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/** The export link for the list as it is filtered and sorted now (paging and open panels left out). */
export function candidateExportHref(searchParams: URLSearchParams, format: "xlsx" | "csv") {
  const params = new URLSearchParams(searchParams.toString());
  ["new", "page", "size"].forEach((k) => params.delete(k));
  params.set("format", format);
  return `/api/hr/candidates/export?${params.toString()}`;
}

/** Export dropdown: the filtered candidates as Excel or CSV. */
export function CandidateExportMenu() {
  const searchParams = useSearchParams();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline">
          <Download className="opacity-70" /> Export
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="text-xs">Filtered candidates, up to 5,000</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <a href={candidateExportHref(searchParams, "xlsx")}>Excel (.xlsx)</a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href={candidateExportHref(searchParams, "csv")}>CSV</a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
