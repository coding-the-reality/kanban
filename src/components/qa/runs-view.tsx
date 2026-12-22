"use client";

import * as React from "react";
import Link from "next/link";
import { Play } from "lucide-react";
import { closeRunAction, startRunAction } from "@/app/actions";
import { Badge, Button, EmptyState } from "@/components/kb";
import { Input } from "@/components/form";
import { useAction } from "@/components/use-action";
import { cn } from "@/lib/utils";
import type { ResultRow, RunSummary } from "@/server/services/qa-runs";
import { LocalTime } from "./local-time";
import { Panel, ResultPill, RiskText, VerdictPill } from "./shared";

const ORDER = ["pass", "fail", "blocked", "skipped", "pending"] as const;
const BAR: Record<(typeof ORDER)[number], string> = { pass: "bg-success", fail: "bg-danger", blocked: "bg-warning", skipped: "bg-fg-tertiary", pending: "bg-surface-2" };

function Bar({ counts }: { counts: RunSummary["counts"] }) {
  const total = ORDER.reduce((n, k) => n + counts[k], 0) || 1;
  return (
    <span className="flex h-1.5 w-full overflow-hidden rounded-full bg-surface-2" title={ORDER.map((k) => `${counts[k]} ${k}`).join(", ")}>
      {ORDER.map((k) => (counts[k] ? <span key={k} className={BAR[k]} style={{ width: `${(counts[k] / total) * 100}%` }} /> : null))}
    </span>
  );
}

export function RunsView({ slug, runs, selected, rows, openRun, readOnly }: { slug: string; runs: RunSummary[]; selected: RunSummary | null; rows: ResultRow[]; openRun: number | null; readOnly: boolean }) {
  const { run, pending } = useAction();
  const [name, setName] = React.useState("");
  const [build, setBuild] = React.useState("");
  const [confirmForce, setConfirmForce] = React.useState(false);
  const domains = [...new Set(rows.map((r) => r.domain))];
  const busy = selected ? selected.counts.pending + selected.verifyPending : 0;
  return (
    <div className="flex max-w-[1100px] flex-col gap-3 px-6 pt-2 pb-12">
      {!readOnly && (
        <Panel title="Start a run">
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => startRunAction(slug, { name, build }), "Run started").then((r) => r && (setName(""), setBuild("")));
            }}
          >
            <Input aria-label="Run name" placeholder="Name, e.g. Release candidate 3" value={name} disabled={openRun != null} onChange={(e) => setName(e.target.value)} className="h-7 w-[240px]" />
            <Input aria-label="Build" placeholder="Build, e.g. v1.4.2 or a commit" value={build} disabled={openRun != null} onChange={(e) => setBuild(e.target.value)} className="h-7 w-[220px]" />
            <Button type="submit" variant="primary" size="sm" busy={pending} disabled={openRun != null || !name.trim() || !build.trim()}>
              <Play strokeWidth={1.5} />
              Start run
            </Button>
            {openRun != null ? (
              <span className="text-body-sm text-warning-fg">
                Run {openRun} is still open. Close it before starting another:{" "}
                <Link href={`/p/${slug}/qa/runs?run=${openRun}`} scroll={false} className="underline">
                  open run {openRun}
                </Link>
              </span>
            ) : (
              <span className="text-body-sm text-fg-tertiary">Snapshots every active case. Agents execute with claim_test; a sample is re-run blind with claim_verification.</span>
            )}
          </form>
        </Panel>
      )}
      <Panel title="Runs">
        {runs.length === 0 ? (
          <EmptyState title="No runs yet">Start one above, or let an agent call start_run.</EmptyState>
        ) : (
          <ul className="flex flex-col divide-y divide-border-subtle">
            {runs.map((r) => (
              <li key={r.number}>
                <Link href={`/p/${slug}/qa/runs?run=${r.number}`} scroll={false} className={cn("flex items-center gap-3 px-1 py-2 hover:bg-surface-1", selected?.number === r.number && "bg-surface-1")}>
                  <span className="w-[52px] shrink-0 font-mono text-body-sm text-fg-tertiary">Run {r.number}</span>
                  <span className="min-w-0 flex-1 truncate text-body text-fg-primary">
                    {r.name} <span className="font-mono text-body-sm text-fg-tertiary">{r.build}</span>
                    {r.retestOf && <span className="text-body-sm text-fg-tertiary"> · retest of run {r.retestOf}</span>}
                  </span>
                  <span className="w-[200px] shrink-0">
                    <Bar counts={r.counts} />
                  </span>
                  <span className="w-[96px] shrink-0 text-right text-body-sm text-fg-tertiary">{r.verifyPending ? `${r.verifyPending} to verify` : ""}</span>
                  <span className="w-[150px] shrink-0 text-right">{r.gate ? <VerdictPill verdict={r.gate.verdict} /> : <Badge tone="accent">open</Badge>}</span>
                  <LocalTime ms={r.createdAt} className="w-[110px] shrink-0 text-right text-meta text-fg-tertiary" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {selected && (
        <Panel
          title={`Run ${selected.number}: ${selected.name}`}
          action={
            !readOnly &&
            selected.status === "open" &&
            (busy && !confirmForce ? (
              <Button size="sm" onClick={() => setConfirmForce(true)}>
                Close run…
              </Button>
            ) : (
              <span className="flex items-center gap-2">
                {busy > 0 && <span className="text-body-sm text-warning-fg">{busy} still pending: pending results become skipped</span>}
                <Button size="sm" variant={busy ? "danger" : "secondary"} busy={pending} onClick={() => run(() => closeRunAction(slug, selected.number, busy > 0), "Run closed").then(() => setConfirmForce(false))}>
                  {busy ? "Close anyway" : "Close run"}
                </Button>
              </span>
            ))
          }
        >
          {domains.map((d) => (
            <div key={d} className="flex flex-col">
              <span className="text-eyebrow text-fg-tertiary uppercase">{d}</span>
              <ul className="flex flex-col divide-y divide-border-subtle">
                {rows
                  .filter((r) => r.domain === d)
                  .map((r) => (
                    <li key={r.id} className="flex items-center gap-2 py-1.5 text-body">
                      <Link href={`/p/${slug}/qa/cases?case=${r.key}`} className="w-[72px] shrink-0 font-mono text-body-sm text-fg-secondary hover:underline">
                        {r.key}
                      </Link>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-fg-primary">{r.title}</span>
                        {(r.notes || r.evidence || r.verifyEvidence) && (
                          <span className="truncate text-body-sm text-fg-tertiary" title={[r.notes, r.evidence, r.verifyEvidence && `re-run: ${r.verifyEvidence}`].filter(Boolean).join("\n")}>
                            {[r.notes, r.evidence, r.verifyEvidence && `re-run: ${r.verifyEvidence}`].filter(Boolean).join(" · ")}
                          </span>
                        )}
                      </span>
                      {r.canary && <Badge tone="accent">canary{r.canaryBreach ? " failed" : ""}</Badge>}
                      {r.stale && <Badge tone="warning">stale</Badge>}
                      {r.blockedBy && <span className="text-body-sm text-fg-tertiary">blocked by {r.blockedBy}</span>}
                      {r.defect && (
                        <Link href={`/p/${slug}/t/${r.defect}`} className="font-mono text-body-sm text-fg-secondary hover:underline">
                          {r.defect}
                        </Link>
                      )}
                      <span className="w-[100px] shrink-0 truncate text-right text-body-sm text-fg-tertiary">{r.executor ?? ""}</span>
                      <span className="w-[120px] shrink-0 truncate text-right text-body-sm" title={r.verifyEvidence ?? undefined}>
                        {r.verifyVerdict ? (
                          <span className={r.verifyVerdict === r.verdict ? "text-fg-tertiary" : "text-danger"}>
                            {r.verifyVerdict === r.verdict ? "verified" : `verifier: ${r.verifyVerdict}`}
                          </span>
                        ) : r.verifyPending ? (
                          <span className="text-fg-tertiary">to verify</span>
                        ) : null}
                      </span>
                      <span className="w-[56px] shrink-0">
                        <RiskText risk={r.risk} />
                      </span>
                      <span className="w-[56px] shrink-0 text-right">
                        <ResultPill verdict={r.final} />
                      </span>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
          <Link href={`/p/${slug}/qa/gate?run=${selected.number}`} className="text-body-sm text-fg-secondary hover:underline">
            Release gate for this run →
          </Link>
        </Panel>
      )}
    </div>
  );
}
