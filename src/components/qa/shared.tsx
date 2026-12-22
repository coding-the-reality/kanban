import * as React from "react";
import type { CellStatus } from "@/server/services/qa-inventory";
import type { GateVerdict } from "@/server/services/qa-gate";
import { cn } from "@/lib/utils";

export const VERDICT_META: Record<GateVerdict, { label: string; tone: string; hint: string }> = {
  GO: { label: "GO", tone: "text-success border-success", hint: "Ship it" },
  GO_WITH_KNOWN_ISSUES: { label: "GO with known issues", tone: "text-warning-fg border-warning", hint: "Ship, listing the open defects" },
  RETEST: { label: "RETEST", tone: "text-warning-fg border-warning", hint: "We don't know enough yet" },
  NO_GO: { label: "NO-GO", tone: "text-danger border-danger", hint: "Known broken" },
  NO_RUN: { label: "No run yet", tone: "text-fg-secondary border-border-strong", hint: "Start a run to get a verdict" },
};

export function VerdictPill({ verdict, className }: { verdict: GateVerdict | string; className?: string }) {
  const m = VERDICT_META[verdict as GateVerdict] ?? VERDICT_META.NO_RUN;
  return <span className={cn("inline-flex h-[20px] items-center rounded-full border px-2 text-[11px] font-semibold whitespace-nowrap", m.tone, className)}>{m.label}</span>;
}

const RESULT_TONE: Record<string, string> = {
  pass: "text-success border-success",
  fail: "text-danger border-danger",
  blocked: "text-warning-fg border-warning",
  skipped: "text-fg-tertiary border-border-strong",
  pending: "text-fg-tertiary border-border border-dashed",
};

export function ResultPill({ verdict }: { verdict: string | null }) {
  if (!verdict) return <span className="text-meta text-fg-tertiary">not run</span>;
  return <span className={cn("inline-flex h-[18px] items-center rounded-full border px-1.5 text-[11px] font-medium", RESULT_TONE[verdict])}>{verdict}</span>;
}

const CELL_TONE: Record<CellStatus, string> = {
  covered: "bg-tint-green-bg text-tint-green-fg border-transparent",
  suspect: "bg-tint-amber-bg text-tint-amber-fg border-transparent",
  waived: "bg-surface-2 text-fg-tertiary border-transparent line-through",
  waiver_pending: "border-dashed border-border-strong text-fg-secondary",
  open: "border-danger text-danger",
};
export const CELL_LABEL: Record<CellStatus, string> = { covered: "covered", suspect: "suspect: its source changed", waived: "waived", waiver_pending: "waiver awaiting approval", open: "open" };

export function CellChip({ label, status, title }: { label: string; status: CellStatus; title?: string }) {
  return <span title={title} className={cn("inline-flex h-[18px] items-center rounded-xs border px-1.5 font-mono text-[10.5px]", CELL_TONE[status])}>{label}</span>;
}

const RISK_TONE: Record<string, string> = { critical: "text-danger", high: "text-warning-fg", medium: "text-fg-secondary", low: "text-fg-tertiary" };

export function RiskText({ risk }: { risk: string }) {
  return <span className={cn("text-meta uppercase", RISK_TONE[risk])}>{risk}</span>;
}

/** A labelled 0-100 meter. */
export function Meter({ label, value, detail }: { label: string; value: number; detail?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline gap-2">
        <span className="text-body-medium text-fg-primary">{label}</span>
        <span className="ml-auto font-mono text-body-sm text-fg-primary">{value}%</span>
      </div>
      <span className="block h-1.5 overflow-hidden rounded-full bg-surface-2" role="meter" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
        <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.min(100, value)}%` }} />
      </span>
      {detail ? <span className="text-body-sm text-fg-tertiary">{detail}</span> : null}
    </div>
  );
}

export function Panel({ title, action, children, className }: { title: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("flex flex-col gap-3 rounded-lg border border-border bg-canvas px-4 py-3", className)}>
      <div className="flex min-h-7 items-center gap-2">
        <h2 className="text-h2 text-fg-primary">{title}</h2>
        <span className="flex-1" />
        {action}
      </div>
      {children}
    </section>
  );
}
