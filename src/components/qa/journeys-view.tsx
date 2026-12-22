"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronRight, Route } from "lucide-react";
import { EmptyState } from "@/components/kb";
import { cn } from "@/lib/utils";
import type { Journey } from "@/server/services/qa-cases";
import { ResultPill } from "./shared";
import { RESULT_ORDER, TableHead, byKey, td, useHref, useSorted, type Column } from "./table";

const COLUMNS: Column<Journey>[] = [
  { key: "key", label: "Key", className: "w-[96px]", sort: byKey },
  { key: "title", label: "Journey", className: "w-[36%]", sort: (a, b) => a.title.localeCompare(b.title) },
  { key: "steps", label: "Steps", className: "w-[72px]", sort: (a, b) => a.steps.length - b.steps.length },
  { key: "path", label: "Path" },
  { key: "result", label: "Last result", className: "w-[104px]", sort: (a, b) => (RESULT_ORDER[a.lastVerdict ?? ""] ?? 9) - (RESULT_ORDER[b.lastVerdict ?? ""] ?? 9) },
];

/** Every journey as a sortable table; the journey and each step in its path open the case sheet (?case=). */
export function JourneysView({ journeys, selected }: { journeys: Journey[]; selected: string | null }) {
  const href = useHref();
  const { sorted, sort, toggle } = useSorted(journeys, COLUMNS);
  if (journeys.length === 0) {
    return (
      <div className="max-w-[560px] px-6 pt-2">
        <EmptyState icon={Route} title="No journeys yet">
          A journey is a case whose steps are other cases, in order. Agents link them with link_cases kind &quot;step&quot;.
        </EmptyState>
      </div>
    );
  }
  return (
    <div className="min-h-0 flex-1 overflow-auto px-6 pb-8">
      <table className="w-full min-w-[900px] table-fixed border-separate border-spacing-0 text-body-sm">
        <TableHead columns={COLUMNS} sort={sort} toggle={toggle} />
        <tbody>
          {sorted.map((j) => (
            <tr key={j.key} aria-selected={selected === j.key} className={cn("transition-colors duration-[140ms] hover:bg-surface-1", selected === j.key && "bg-accent-tint/40")}>
              <td className={cn(td, "font-mono text-[11px] text-fg-tertiary")}>{j.key}</td>
              <td className={cn(td, "max-w-0")}>
                <Link href={href({ case: j.key })} scroll={false} data-case-key={j.key} className="block truncate rounded-xs text-body-medium text-fg-primary hover:underline hover:decoration-border-strong hover:underline-offset-2">
                  {j.title}
                </Link>
              </td>
              <td className={cn(td, "font-mono text-[11px] text-fg-secondary")}>{j.steps.length}</td>
              <td className={cn(td, "max-w-0")}>
                {/* one line; the full path is in the title and in the journey's sheet */}
                <span className="flex min-w-0 items-center gap-0.5 overflow-hidden" title={j.steps.map((s) => `${s.key} ${s.title}`).join(" → ")}>
                  {j.steps.map((s, i) => (
                    <React.Fragment key={`${s.key}-${i}`}>
                      {i > 0 && <ChevronRight className="size-3 shrink-0 text-fg-tertiary" strokeWidth={1.5} />}
                      <Link
                        href={href({ case: s.key })}
                        scroll={false}
                        title={s.title}
                        className={cn(
                          "shrink-0 rounded-xs px-1 font-mono text-[11px] hover:bg-surface-2",
                          s.lastVerdict === "fail" ? "text-danger" : s.lastVerdict === "pass" ? "text-success" : "text-fg-secondary",
                          selected === s.key && "bg-surface-2 ring-1 ring-accent",
                        )}
                      >
                        {s.key}
                      </Link>
                    </React.Fragment>
                  ))}
                </span>
              </td>
              <td className={td}>
                <ResultPill verdict={j.lastVerdict} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
