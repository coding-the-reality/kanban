"use client";

import { Download, FileSpreadsheet, FileText } from "lucide-react";
import { Button } from "@/components/kb";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/** Downloads what the page lists; `query` carries its filters (cases: domain, status). */
export function ExportMenu({ slug, what, query = "" }: { slug: string; what: "cases" | "journeys"; query?: string }) {
  const href = (format: "md" | "xlsx") => `/p/${slug}/qa/export?what=${what}&format=${format}${query ? `&${query}` : ""}`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="secondary">
          <Download strokeWidth={1.5} />
          Export
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[200px]">
        <DropdownMenuLabel>Export {what}{query ? " (filtered)" : ""}</DropdownMenuLabel>
        <DropdownMenuItem asChild>
          <a href={href("md")} download>
            <FileText strokeWidth={1.5} />
            Markdown (.md)
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href={href("xlsx")} download>
            <FileSpreadsheet strokeWidth={1.5} />
            Excel (.xlsx)
          </a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
