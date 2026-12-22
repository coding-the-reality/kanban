"use client";

import { X } from "lucide-react";
import { Button, PRIORITY_LABEL, PriorityGlyph, STATUS_LABEL, StatusIcon } from "@/components/kb";
import { cn } from "@/lib/utils";
import { kindOf, steps, type GraphTask } from "./layout";
import s from "./graph.module.css";

interface ChainPanelProps {
  task: GraphTask;
  byKey: Map<string, GraphTask>;
  /** Links between the tasks the panel may list (unfinished ones only in "Work left"). */
  ins: Map<string, string[]>;
  outs: Map<string, string[]>;
  workLeft: boolean;
  milestoneName: (id: number) => string;
  onClose: () => void;
  onOpen: () => void;
  onZoom: () => void;
  onGo: (key: string) => void;
}

/** The pinned task's whole chain, as a timeline from the first step before it to the last after it. */
export function ChainPanel({ task: t, byKey, ins, outs, workLeft, milestoneName, onClose, onOpen, onZoom, onGo }: ChainPanelProps) {
  const before = steps(t.key, ins).reverse();
  const after = steps(t.key, outs);
  const count = (l: string[][]) => l.reduce((a, x) => a + x.length, 0);
  const kind = kindOf(t);
  const row = (key: string, me = false) => {
    const x = byKey.get(key)!;
    return (
      <li key={key}>
        <button type="button" onClick={() => onGo(key)} className={cn(s.chainRow, me && s.me)}>
          <StatusIcon status={x.status} />
          <span className="font-mono text-[10.5px] text-fg-tertiary">{key}</span>
          <span className={cn("min-w-0 flex-1 truncate", me ? "font-semibold text-accent-tint-fg" : "text-fg-primary")}>{x.title}</span>
        </button>
      </li>
    );
  };
  const level = (keys: string[], label: string) => [
    <li key={label} className={s.stepHead}>
      {label}
    </li>,
    ...[...keys].sort((a, b) => byKey.get(a)!.n - byKey.get(b)!.n).map((k) => row(k)),
  ];
  const plural = (n: number) => `${n} ${n === 1 ? "step" : "steps"}`;

  return (
    <aside data-panel aria-label={`Chain of ${t.key}`} className={cn(s.panel, "animate-sheet")}>
      <header className="px-[18px] pt-4 pb-3.5">
        <div className="flex items-center gap-2 text-[12px] text-fg-tertiary">
          <StatusIcon status={t.status} />
          <span className="font-mono">{t.key}</span>
          <span>{STATUS_LABEL[t.status]}</span>
          <button type="button" onClick={onClose} aria-label="Close (Esc)" title="Close (Esc)" className="ml-auto inline-flex size-7 items-center justify-center rounded-sm hover:bg-surface-1 hover:text-fg-primary">
            <X className="size-3.5" strokeWidth={1.5} />
          </button>
        </div>
        <h2 className="mt-2 mb-3 text-[17px] leading-[1.3] font-semibold tracking-[-0.01em] text-fg-primary">{t.title}</h2>
        <div className="flex flex-wrap gap-1.5">
          {kind === "can" && <span className={cn(s.tag, "bg-tint-green-bg text-tint-green-fg")}>Can start now</span>}
          {kind === "wait" && <span className={s.tag}>Waiting on {t.waitingOn}</span>}
          {t.blocked && (
            <span className={cn(s.tag, "bg-tint-pink-bg text-danger")} title={t.blocked}>
              Blocked
            </span>
          )}
          {t.waitingOnFounder && <span className={cn(s.tag, "bg-tint-amber-bg text-tint-amber-fg")}>Waiting on you</span>}
          <span className={s.tag}>
            <PriorityGlyph priority={t.priority} />
            {PRIORITY_LABEL[t.priority]}
          </span>
          {t.milestoneId != null && <span className={s.tag}>{milestoneName(t.milestoneId)}</span>}
          <span className={s.tag}>{t.assignee ?? "Unassigned"}</span>
        </div>
      </header>
      <div className="flex gap-2 border-b border-border-subtle px-[18px] pb-3.5">
        <Button variant="primary" onClick={onOpen}>
          Open task
        </Button>
        <Button onClick={onZoom}>Zoom to chain</Button>
      </div>
      <div className="overflow-y-auto px-[18px] pt-4 pb-5">
        <h3 className="mb-2.5 text-eyebrow text-fg-tertiary uppercase">
          Its chain · {count(before)} before, {count(after)} after
        </h3>
        <ul className={s.chain}>
          {before.flatMap((l, i) => level(l, `${plural(before.length - i)} before`))}
          <li className={s.stepHead}>This task</li>
          {row(t.key, true)}
          {after.flatMap((l, i) => level(l, `${plural(i + 1)} after`))}
        </ul>
        {!before.length && !after.length && <p className="text-fg-tertiary">Nothing {workLeft ? "unfinished " : ""}comes before or after it.</p>}
      </div>
    </aside>
  );
}
