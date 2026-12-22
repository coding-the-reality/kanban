"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, OctagonX, RotateCcw } from "lucide-react";
import { qaSettingsAction, startRetestAction } from "@/app/actions";
import { Button, EmptyState, PRIORITY_LABEL, PriorityGlyph, type PriorityName } from "@/components/kb";
import { Input } from "@/components/form";
import { useAction } from "@/components/use-action";
import type { Gate } from "@/server/services/qa-gate";
import { Meter, Panel, VERDICT_META, VerdictPill } from "./shared";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function GateView({ slug, gate, latestRun, openRun, readOnly }: { slug: string; gate: Gate; latestRun: number | null; openRun: number | null; readOnly: boolean }) {
  const router = useRouter();
  const { run, pending } = useAction();
  const [build, setBuild] = React.useState("");
  const m = VERDICT_META[gate.verdict];
  const d = gate.details;
  const old = gate.run != null && latestRun != null && gate.run.number !== latestRun;
  return (
    <div className="flex max-w-[980px] flex-col gap-3 px-6 pt-2 pb-12">
      {old && (
        <p className="rounded-md border border-border bg-surface-1 px-3 py-2 text-body text-fg-secondary" role="status">
          You&apos;re looking at run {gate.run!.number}. The verdict and percentage in the header are for the latest run, run {latestRun}.{" "}
          <Link href={`/p/${slug}/qa/gate`} className="text-fg-primary underline">
            Show run {latestRun}
          </Link>
        </p>
      )}
      <section className="flex flex-wrap items-center gap-4 rounded-lg border border-border bg-canvas px-5 py-4" aria-label="Release verdict">
        <div className="flex flex-col gap-1">
          <VerdictPill verdict={gate.verdict} className="h-7 self-start px-3 text-label" />
          <span className="text-body-sm text-fg-tertiary">{m.hint}</span>
        </div>
        <div className="flex flex-col">
          <span className="font-mono text-h1 text-fg-primary">{gate.proven}%</span>
          <span className="text-body-sm text-fg-tertiary">proven: designed × executed × passed × trusted</span>
        </div>
        <span className="flex-1" />
        {gate.run && (
          <span className="text-body-sm text-fg-secondary">
            Run {gate.run.number} · {gate.run.name} · build <code className="font-mono">{gate.run.build}</code> · {gate.run.status}
          </span>
        )}
      </section>

      {gate.conditions.length > 0 && (
        <Panel title="Why">
          <ul className="flex flex-col gap-1.5">
            {gate.conditions.map((c) => (
              <li key={c.text} className="flex items-start gap-2 text-body text-fg-primary">
                {c.level === "no_go" ? <OctagonX className="mt-0.5 size-3.5 shrink-0 text-danger" strokeWidth={1.5} /> : <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" strokeWidth={1.5} />}
                {c.items?.length ? (
                  <details className="min-w-0 flex-1">
                    <summary className="cursor-pointer">
                      {c.text} <span className="text-body-sm text-fg-tertiary">(show all)</span>
                    </summary>
                    <ul className="mt-1 columns-2 gap-4 text-body-sm text-fg-secondary">
                      {c.items.map((x) => (
                        <li key={x}>{x}</li>
                      ))}
                    </ul>
                  </details>
                ) : (
                  c.text
                )}
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        <Panel title="Score">
          <Meter label="Designed" value={gate.parts.designed} detail={`${d.cells.covered} of ${d.cells.total} cells covered, ${d.cells.open} open, ${plural(d.cells.pendingWaivers, "waiver")} awaiting you, ${d.cells.waived} waived`} />
          <Meter label="Executed" value={gate.parts.executed} detail={`${d.executed.done} of ${d.executed.total} results count (stale, skipped, blocked and untrusted don't)`} />
          <Meter label="Passed" value={gate.parts.passed} detail="Risk-weighted share of executed results that pass" />
          <Meter label="Trusted" value={gate.parts.trusted} detail={`${d.verified.agree} of ${d.verified.total} blind re-runs agree, ${d.verified.pending} waiting${d.breaches.length ? `; canary failed by ${d.breaches.join(", ")}` : ""}`} />
        </Panel>
        <Panel title="Not found yet">
          {gate.residual ? (
            <>
              <p className="text-body text-fg-secondary">
                About <b className="font-mono text-fg-primary">{gate.residual.total}</b> {gate.residual.total === 1 ? "failure" : "failures"} nobody has found yet, estimated from how often the executor and the blind verifier caught the same ones in the random re-run sample (capture-recapture).
              </p>
              <table className="w-full text-body-sm">
                <thead className="text-left text-fg-tertiary">
                  <tr>
                    <th className="font-normal">Domain</th>
                    <th className="text-right font-normal">Found</th>
                    <th className="text-right font-normal">Estimated</th>
                    <th className="text-right font-normal">Missed</th>
                  </tr>
                </thead>
                <tbody>
                  {gate.residual.byDomain.map((r) => (
                    <tr key={r.domain} className={r.residual >= 1 ? "text-warning-fg" : "text-fg-primary"}>
                      <td>{r.domain}</td>
                      <td className="text-right font-mono">{r.found}</td>
                      <td className="text-right font-mono">{r.estimate}</td>
                      <td className="text-right font-mono">{r.residual}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {gate.explore.length > 0 && <p className="text-body-sm text-fg-secondary">Worth an exploratory pass: {gate.explore.join(", ")}.</p>}
            </>
          ) : (
            <p className="text-body text-fg-tertiary">Needs blind re-runs: the estimate comes from comparing an executor's and a verifier's findings.</p>
          )}
        </Panel>
      </div>

      <Panel title={`Open defects (${gate.defects.length})`}>
        {gate.defects.length ? (
          <ul className="flex flex-col gap-1">
            {gate.defects.map((x) => (
              <li key={x.key} className="flex items-center gap-2 text-body">
                <PriorityGlyph priority={x.priority as PriorityName} />
                <Link href={`/p/${slug}/t/${x.key}`} className="font-mono text-body-sm text-fg-secondary hover:underline">
                  {x.key}
                </Link>
                <span className="truncate text-fg-primary">{x.title}</span>
                <span className="ml-auto text-meta text-fg-tertiary">{PRIORITY_LABEL[x.priority as PriorityName]}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-body text-fg-tertiary">None from this run.</p>
        )}
      </Panel>

      <Panel
        title={`Retest list (${gate.retest.length})`}
        action={
          !readOnly && gate.retest.length > 0 ? (
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                run(() => startRetestAction(slug, build, gate.run?.number), "Retest run started").then((r) => {
                  if (!r) return;
                  setBuild("");
                  router.push(`/p/${slug}/qa/runs?run=${r.run}`);
                });
              }}
            >
              {openRun != null && <span className="text-body-sm text-warning-fg">Run {openRun} is still open; close it first</span>}
              <Input aria-label="Build to retest" placeholder="Build, e.g. v1.4.2" value={build} disabled={openRun != null} onChange={(e) => setBuild(e.target.value)} className="h-7 w-[180px]" />
              <Button type="submit" variant="primary" size="sm" busy={pending} disabled={openRun != null || !build.trim()}>
                <RotateCcw strokeWidth={1.5} />
                Start retest run
              </Button>
            </form>
          ) : null
        }
      >
        {gate.retest.length ? (
          <ul className="flex flex-col gap-1">
            {gate.retest.map((r) => (
              <li key={r.key} className="flex items-baseline gap-2 text-body">
                <Link href={`/p/${slug}/qa/cases?case=${r.key}`} className="shrink-0 font-mono text-body-sm text-fg-secondary hover:underline">
                  {r.key}
                </Link>
                <span className="min-w-0 truncate text-fg-primary">{r.title}</span>
                <span className="ml-auto shrink-0 text-body-sm text-fg-tertiary">{r.reasons.join("; ")}</span>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="Nothing to retest">Every in-scope case ran on the current version and passed, or there is no run yet.</EmptyState>
        )}
      </Panel>

      <div className="grid gap-3 md:grid-cols-2">
        <Panel title="Trend">
          {gate.trend.length ? (
            <ol className="flex items-end gap-2" aria-label="Proven % per closed run">
              {gate.trend.map((t) => (
                <li key={t.run} className="flex w-10 flex-col items-center gap-1" title={`Run ${t.run} (${t.build}): ${t.verdict}, ${t.proven}%`}>
                  <span className="font-mono text-[10px] text-fg-secondary">{Math.round(t.proven)}%</span>
                  {/* a fixed 0-100% track so one short bar still reads against the scale */}
                  <span className="flex h-20 w-6 items-end rounded-xs bg-surface-2">
                    <span className="w-full rounded-xs bg-accent" style={{ height: `${Math.max(2, t.proven)}%` }} />
                  </span>
                  <span className="font-mono text-[10px] text-fg-tertiary">Run {t.run}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-body text-fg-tertiary">Closed runs appear here.</p>
          )}
        </Panel>
        <Settings slug={slug} gate={gate} readOnly={readOnly} />
      </div>
    </div>
  );
}

function Settings({ slug, gate, readOnly }: { slug: string; gate: Gate; readOnly: boolean }) {
  const { run, pending } = useAction();
  const [s, setS] = React.useState({ go: gate.settings.go, goWithIssues: gate.settings.goWithIssues, sampleRate: gate.settings.sampleRate });
  const field = (k: keyof typeof s, label: string, step: number, max: number) => (
    <label className="flex items-center gap-2 text-body text-fg-secondary">
      <span className="w-[150px]">{label}</span>
      <Input type="number" min={0} max={max} step={step} value={s[k]} disabled={readOnly} onChange={(e) => setS({ ...s, [k]: Number(e.target.value) })} className="h-7 w-[90px]" />
    </label>
  );
  return (
    <Panel
      title="Thresholds"
      action={
        !readOnly && (
          <Button size="sm" busy={pending} onClick={() => run(() => qaSettingsAction(slug, s), "Saved")}>
            Save
          </Button>
        )
      }
    >
      {field("go", "GO at Proven ≥", 1, 100)}
      {field("goWithIssues", "Known issues at ≥", 1, 100)}
      {field("sampleRate", "Blind re-run sample", 0.05, 1)}
      <p className="text-body-sm text-fg-tertiary">Critical results and every fail are always re-run blind; the sample applies to other passes, from the next run.</p>
    </Panel>
  );
}
