"use client";

import * as React from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUp } from "lucide-react";
import { cn } from "@/lib/utils";

/** Shared by the Cases and Journeys tables: the List page's look (sticky header, sortable columns, 40px rows). */

export type Column<T> = { key: string; label: string; className?: string; sort?: (a: T, b: T) => number };
type Sort = { key: string; dir: "asc" | "desc" } | null;

export const RISK_ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
export const RESULT_ORDER: Record<string, number> = { fail: 0, blocked: 1, pending: 2, skipped: 3, pass: 4 };
/** KIO-T12 sorts after KIO-T9. */
export const byKey = (a: { key: string }, b: { key: string }) => a.key.localeCompare(b.key, undefined, { numeric: true });

export function useSorted<T>(rows: T[], columns: Column<T>[]) {
  const [sort, setSort] = React.useState<Sort>(null);
  const sorted = React.useMemo(() => {
    const cmp = columns.find((c) => c.key === sort?.key)?.sort;
    if (!sort || !cmp) return rows;
    return [...rows].sort((a, b) => (sort.dir === "asc" ? cmp(a, b) : cmp(b, a)));
  }, [rows, columns, sort]);
  const toggle = (key: string) => setSort((s) => (s?.key !== key ? { key, dir: "asc" } : s.dir === "asc" ? { key, dir: "desc" } : null));
  return { sorted, sort, toggle };
}

export function TableHead<T>({ columns, sort, toggle }: { columns: Column<T>[]; sort: Sort; toggle: (key: string) => void }) {
  return (
    <thead className="sticky top-0 z-1 bg-canvas">
      <tr className="text-left text-label-sm text-fg-tertiary">
        {columns.map((c) => (
          <th key={c.key} scope="col" aria-sort={sort?.key === c.key ? (sort.dir === "asc" ? "ascending" : "descending") : undefined} className={cn("h-8 border-b border-border px-1 font-medium", c.className)}>
            {c.sort ? (
              <button type="button" onClick={() => toggle(c.key)} className="inline-flex h-6 items-center gap-1 rounded-sm px-1 transition-colors duration-[140ms] hover:bg-surface-1 hover:text-fg-primary">
                {c.label}
                {sort?.key === c.key && (sort.dir === "asc" ? <ArrowUp className="size-3" strokeWidth={1.5} /> : <ArrowDown className="size-3" strokeWidth={1.5} />)}
              </button>
            ) : (
              <span className="px-1">{c.label}</span>
            )}
          </th>
        ))}
      </tr>
    </thead>
  );
}

export const td = "h-10 border-b border-border-subtle px-2";

/** The current URL with some query params changed; null removes one. */
export function useHref() {
  const pathname = usePathname();
  const sp = useSearchParams();
  return (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
    const qs = next.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  };
}
