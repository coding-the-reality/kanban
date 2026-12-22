"use client";

import * as React from "react";
import Link from "next/link";
import { Check, ListPlus, X } from "lucide-react";
import { decideWaiversAction, planQaAction, qaSettingsAction } from "@/app/actions";
import { Textarea } from "@/components/form";
import { Button, EmptyState, Progress } from "@/components/kb";
import { toast } from "@/components/toast";
import { useAction } from "@/components/use-action";
import { cn } from "@/lib/utils";
import type { QaSummary } from "@/server/services/qa-gate";
import type { ItemView } from "@/server/services/qa-inventory";
import { CELL_LABEL, CellChip, Panel, RiskText } from "./shared";

export function AtlasView({ slug, summary, items, domain, dimensions, readOnly }: { slug: string; summary: QaSummary; items: ItemView[]; domain: string | null; dimensions: Record<string, string>; readOnly: boolean }) {
  const { run, pending } = useAction();
  const waivers = items.flatMap((i) => i.cells.filter((c) => c.status === "waiver_pending").map((c) => ({ item: i, cell: c })));
  const shown = items.filter((i) => i.domain === domain);
  const label = (d: string) => (d === "trace" ? "traced" : (dimensions[d] ?? d));
  return (
    <div className="flex max-w-[1100px] flex-col gap-3 px-6 pt-2 pb-12">
      <Panel
        title="Domains"
        action={
          !readOnly && (
            <Button
              size="sm"
              busy={pending}
              onClick={async () => {
                const n = await run(() => planQaAction(slug));
                if (n != null) toast(n ? `${n} design task${n > 1 ? "s" : ""} created` : "Every domain with open cells already has a design task");
              }}
            >
              <ListPlus strokeWidth={1.5} />
              Plan design tasks
            </Button>
          )
        }
      >
        {summary.domains.length === 0 ? (
          <EmptyState title="Nothing in the inventory yet">Doc sections from this project&apos;s doc roots appear here; agents add screens, routes and endpoints with add_items.</EmptyState>
        ) : (
          <table className="w-full text-body">
            <thead className="text-left text-body-sm text-fg-tertiary">
              <tr>
                <th className="py-1 font-normal">Domain</th>
                <th className="w-[200px] font-normal">Cells covered</th>
                <th className="text-right font-normal">Open</th>
                <th className="text-right font-normal">Cases</th>
                <th className="text-right font-normal">Drafts</th>
                <th className="pl-4 font-normal">Design task</th>
              </tr>
            </thead>
            <tbody>
              {summary.domains.map((d) => (
                <tr key={d.domain} className={cn("border-t border-border-subtle", d.domain === domain && "bg-surface-1")}>
                  <td className="py-1.5">
                    <Link href={`/p/${slug}/qa/atlas?domain=${encodeURIComponent(d.domain)}`} scroll={false} className="text-fg-primary hover:underline">
                      {d.domain}
                    </Link>
                    <span className="ml-2 text-body-sm text-fg-tertiary">{d.items} items</span>
                  </td>
                  <td>
                    <div className="flex items-center gap-2">
                      <Progress done={d.covered + d.waived} total={d.cells} className="flex-1" />
                      <span className="font-mono text-[11px] text-fg-tertiary">
                        {d.covered + d.waived}/{d.cells}
                      </span>
                    </div>
                  </td>
                  <td className={cn("text-right font-mono", d.open ? "text-danger" : "text-fg-tertiary")}>{d.open}</td>
                  <td className="text-right font-mono">{d.cases}</td>
                  <td className={cn("text-right font-mono", d.drafts ? "text-warning-fg" : "text-fg-tertiary")}>{d.drafts}</td>
                  <td className="pl-4">
                    {d.design ? (
                      <Link href={`/p/${slug}/t/${d.design.key}`} className="font-mono text-body-sm text-fg-secondary hover:underline">
                        {d.design.key} · {d.design.status.replace("_", " ")}
                      </Link>
                    ) : (
                      <span className="text-body-sm text-fg-tertiary">none</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>

      <Excluded slug={slug} excluded={summary.excluded} readOnly={readOnly} />

      {waivers.length > 0 && (
        <Panel
          title={`Waivers awaiting you (${waivers.length})`}
          action={
            !readOnly && (
              <Button size="sm" busy={pending} onClick={() => run(() => decideWaiversAction(slug, "all", true), "Waivers approved")}>
                <Check strokeWidth={1.5} />
                Approve all
              </Button>
            )
          }
        >
          <ul className="flex flex-col gap-1.5">
            {waivers.map(({ item, cell }) => (
              <li key={cell.waiver!.id} className="flex items-start gap-2 text-body">
                <CellChip label={label(cell.dimension)} status="waiver_pending" />
                <span className="min-w-0 flex-1">
                  <span className="text-fg-primary">{item.kind === "section" ? item.detail : item.name}</span>
                  <span className="text-fg-tertiary"> · {item.domain} · </span>
                  <span className="text-fg-secondary">“{cell.waiver!.reason}”</span>
                  <span className="text-body-sm text-fg-tertiary"> by {cell.waiver!.by}</span>
                </span>
                {!readOnly && (
                  <span className="flex shrink-0 gap-1">
                    <Button size="icon-sm" variant="ghost" aria-label="Approve waiver" title="Approve" onClick={() => run(() => decideWaiversAction(slug, [cell.waiver!.id], true))}>
                      <Check strokeWidth={1.5} />
                    </Button>
                    <Button size="icon-sm" variant="ghost" aria-label="Reject waiver" title="Reject: the cell reopens" onClick={() => run(() => decideWaiversAction(slug, [cell.waiver!.id], false))}>
                      <X strokeWidth={1.5} />
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {domain && (
        <Panel title={`Coverage: ${domain}`}>
          {shown.length === 0 && (
            <p className="text-body text-fg-tertiary">
              No inventory items in this domain. Its cases cover items in other domains;{" "}
              <Link href={`/p/${slug}/qa/cases?domain=${encodeURIComponent(domain)}`} className="underline">
                see its cases
              </Link>
              .
            </p>
          )}
          <ul className="flex flex-col divide-y divide-border-subtle">
            {shown.map((i) => (
              <li key={i.id} className="flex flex-col gap-1 py-2">
                <div className="flex items-baseline gap-2">
                  <span className="font-mono text-[11px] text-fg-tertiary">#{i.id}</span>
                  <span className="text-meta text-fg-tertiary">{i.kind}</span>
                  {i.kind === "section" && i.path ? (
                    <Link href={`/p/${slug}/docs/${i.path}#${i.anchor}`} className="min-w-0 truncate text-body text-fg-primary hover:underline">
                      {i.detail}
                    </Link>
                  ) : (
                    <span className="min-w-0 truncate text-body text-fg-primary" title={i.source ?? undefined}>
                      {i.name}
                    </span>
                  )}
                  <span className="ml-auto">
                    <RiskText risk={i.risk} />
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {i.cells.map((c) => (
                    <CellChip
                      key={c.dimension}
                      label={label(c.dimension)}
                      status={c.status}
                      title={`${label(c.dimension)}: ${CELL_LABEL[c.status]}${c.cases.length ? ` (${c.cases.join(", ")})` : ""}${c.waiver ? ` — “${c.waiver.reason}”` : ""}`}
                    />
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}

/** Founder-only list of doc paths that aren't product behaviour (build plans, retros, templates): their sections leave the inventory. */
function Excluded({ slug, excluded, readOnly }: { slug: string; excluded: QaSummary["excluded"]; readOnly: boolean }) {
  const { run, pending } = useAction();
  const [text, setText] = React.useState(excluded.paths.join("\n"));
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  return (
    <Panel
      title={`Excluded from QA${excluded.sections ? ` (${excluded.sections} sections)` : ""}`}
      action={
        !readOnly && (
          <Button size="sm" busy={pending} disabled={lines.join("\n") === excluded.paths.join("\n")} onClick={() => run(() => qaSettingsAction(slug, { exclude: lines }), "Exclusions saved")}>
            Save
          </Button>
        )
      }
    >
      <Textarea
        aria-label="Doc paths excluded from QA, one per line"
        rows={Math.min(8, Math.max(2, lines.length + 1))}
        value={text}
        disabled={readOnly}
        onChange={(e) => setText(e.target.value)}
        placeholder={"acme/docs/plans/**\nacme/docs/retros/lessons.md"}
        className="font-mono text-body-sm"
      />
      <p className="text-body-sm text-fg-tertiary">
        One glob, folder or file per line, relative to the projects root like doc roots. Their sections leave the inventory, so no design task, case or waiver is needed for them. Use it for docs about how the product is built, not what it does. Removing a line brings its sections back.
      </p>
    </Panel>
  );
}
