"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FlaskConical } from "lucide-react";
import { Badge, EmptyState } from "@/components/kb";
import { Select } from "@/components/form";
import { cn } from "@/lib/utils";
import type { CaseRow } from "@/server/services/qa-cases";
import { ResultPill, RiskText } from "./shared";
import { RESULT_ORDER, RISK_ORDER, TableHead, byKey, td, useHref, useSorted, type Column } from "./table";

const COLUMNS: Column<CaseRow>[] = [
  { key: "key", label: "Key", className: "w-[96px]", sort: byKey },
  { key: "title", label: "Title", sort: (a, b) => a.title.localeCompare(b.title) },
  { key: "domain", label: "Domain", className: "w-[140px]", sort: (a, b) => a.domain.localeCompare(b.domain) },
  { key: "risk", label: "Risk", className: "w-[96px]", sort: (a, b) => RISK_ORDER[a.risk]! - RISK_ORDER[b.risk]! },
  { key: "status", label: "Status", className: "w-[104px]", sort: (a, b) => a.status.localeCompare(b.status) },
  { key: "covers", label: "Covers", className: "w-[80px]", sort: (a, b) => a.covers - b.covers },
  { key: "result", label: "Last result", className: "w-[104px]", sort: (a, b) => (RESULT_ORDER[a.lastVerdict ?? ""] ?? 9) - (RESULT_ORDER[b.lastVerdict ?? ""] ?? 9) },
];

/** Every test case as a sortable table, like the task List; a row opens the case sheet (?case=). */
export function CasesView({ rows, total, domains, selected }: { rows: CaseRow[]; total: number; domains: string[]; selected: string | null }) {
  const router = useRouter();
  const sp = useSearchParams();
  const href = useHref();
  const { sorted, sort, toggle } = useSorted(rows, COLUMNS);
  const filtered = Boolean(sp.get("domain") || sp.get("status"));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 px-6">
        <Select aria-label="Domain" value={sp.get("domain") ?? ""} onChange={(e) => router.replace(href({ domain: e.target.value || null, case: null }), { scroll: false })} className="h-7 w-[180px]">
          <option value="">All domains</option>
          {domains.map((d) => (
            <option key={d}>{d}</option>
          ))}
        </Select>
        <Select aria-label="Status" value={sp.get("status") ?? ""} onChange={(e) => router.replace(href({ status: e.target.value || null, case: null }), { scroll: false })} className="h-7 w-[130px]">
          <option value="">Any status</option>
          <option value="active">Active</option>
          <option value="draft">Draft</option>
          <option value="duplicate">Duplicate</option>
          <option value="retired">Retired</option>
        </Select>
        {filtered && (
          <Link href={href({ domain: null, status: null })} scroll={false} className="text-label-sm text-fg-secondary hover:underline">
            Clear
          </Link>
        )}
        <span className="ml-auto text-body-sm text-fg-tertiary">{filtered ? `${rows.length} of ${total} cases` : `${total} cases`}</span>
      </div>
      {rows.length === 0 ? (
        <div className="max-w-[560px] px-6 pt-2">
          {filtered ? (
            <EmptyState icon={FlaskConical} title="No cases match these filters">
              <Link href={href({ domain: null, status: null })} scroll={false} className="underline">
                Clear the filters
              </Link>
            </EmptyState>
          ) : (
            <EmptyState icon={FlaskConical} title="No test cases">
              Agents write them with create_test_cases from a design task (Atlas → Plan design tasks).
            </EmptyState>
          )}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto px-6 pb-8">
          <table className="w-full min-w-[900px] border-separate border-spacing-0 text-body-sm">
            <TableHead columns={COLUMNS} sort={sort} toggle={toggle} />
            <tbody>
              {sorted.map((r) => (
                <tr key={r.key} aria-selected={selected === r.key} className={cn("transition-colors duration-[140ms] hover:bg-surface-1", selected === r.key && "bg-accent-tint/40")}>
                  <td className={cn(td, "font-mono text-[11px] text-fg-tertiary")}>{r.key}</td>
                  <td className={cn(td, "max-w-0")}>
                    <span className="flex min-w-0 items-center gap-2">
                      <Link href={href({ case: r.key })} scroll={false} data-case-key={r.key} className="min-w-0 truncate rounded-xs text-body-medium text-fg-primary hover:underline hover:decoration-border-strong hover:underline-offset-2">
                        {r.title}
                      </Link>
                      {r.canary && <Badge tone="accent">canary</Badge>}
                      {r.suspect && <Badge tone="warning">suspect</Badge>}
                    </span>
                  </td>
                  <td className={cn(td, "max-w-0 truncate text-fg-secondary")}>{r.domain}</td>
                  <td className={td}>
                    <RiskText risk={r.risk} />
                  </td>
                  <td className={cn(td, "text-fg-secondary")}>{r.status}</td>
                  <td className={cn(td, "font-mono text-[11px] text-fg-secondary")}>{r.covers}</td>
                  <td className={td}>
                    <ResultPill verdict={r.lastVerdict} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
