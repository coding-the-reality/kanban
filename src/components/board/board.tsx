"use client";

import * as React from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { dropTargetForElements, monitorForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { extractClosestEdge } from "@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge";
import { SquareKanban } from "lucide-react";
import { moveTaskAction } from "@/app/actions";
import type { TaskCard } from "@/server/services/tasks";
import { EmptyState, STATUS_LABEL, StatusIcon, type StatusName } from "@/components/kb";
import { useAction } from "@/components/use-action";
import { cn } from "@/lib/utils";
import { TaskCardView, isCardData } from "./card";
import { group as groupBy, moveLocal as move_ } from "./move";

type Columns = Record<StatusName, TaskCard[]>;
const group = (statuses: readonly StatusName[], tasks: TaskCard[]) => groupBy(statuses, tasks) as Columns;
const moveLocal = (cols: Columns, key: string, to: StatusName, index: number | "end") => move_(cols, key, to, index) as Columns;

export function Board({ slug, keyPrefix, tasks, statuses, readOnly, filtered, empty }: { slug: string; keyPrefix: string; tasks: TaskCard[]; statuses: readonly StatusName[]; readOnly: boolean; filtered: boolean; empty: boolean }) {
  const [cols, setCols] = React.useState(() => group(statuses, tasks));
  const [announce, setAnnounce] = React.useState("");
  const focusKey = React.useRef<string | null>(null);
  const colsRef = React.useRef(cols);
  colsRef.current = cols;
  const { run } = useAction();
  const pathname = usePathname();
  const params = useSearchParams();

  // Server data wins whenever it arrives (after our own move, or an SSE refresh from an agent).
  React.useEffect(() => setCols(group(statuses, tasks)), [statuses, tasks]);

  React.useEffect(() => {
    if (!focusKey.current) return;
    document.querySelector<HTMLElement>(`[data-card-key="${focusKey.current}"]`)?.focus();
    focusKey.current = null;
  }, [cols]);

  const move = React.useCallback(
    async (key: string, to: StatusName, index: number | "end", keepFocus = false) => {
      const before = colsRef.current;
      const next = moveLocal(before, key, to, index);
      if (next === before) return;
      if (keepFocus) focusKey.current = key;
      setCols(next);
      const at = next[to].findIndex((c) => c.key === key);
      setAnnounce(`${key} moved to ${STATUS_LABEL[to]}, position ${at + 1} of ${next[to].length}`);
      const ok = await run(() => moveTaskAction(slug, key, to, at));
      if (ok === undefined) setCols(group(statuses, tasks));
    },
    [run, slug, statuses, tasks],
  );

  React.useEffect(() => {
    if (readOnly) return;
    return monitorForElements({
      canMonitor: ({ source }) => isCardData(source.data),
      onDrop: ({ source, location }) => {
        const target = location.current.dropTargets[0];
        if (!target || !isCardData(source.data)) return;
        const key = source.data.key;
        const data = target.data;
        if (isCardData(data)) {
          const list = colsRef.current[data.status].filter((c) => c.key !== key);
          const i = list.findIndex((c) => c.key === data.key);
          move(key, data.status, extractClosestEdge(data) === "bottom" ? i + 1 : i);
        } else if (typeof data.status === "string") {
          move(key, data.status as StatusName, "end");
        }
      },
    });
  }, [move, readOnly]);

  const hrefFor = (key: string) => {
    const next = new URLSearchParams(params.toString());
    next.set("task", key);
    return `${pathname}?${next.toString()}`;
  };

  const onCardKey = (card: TaskCard) => (e: React.KeyboardEvent<HTMLAnchorElement>) => {
    const col = cols[card.status];
    const i = col.findIndex((c) => c.key === card.key);
    const s = statuses.indexOf(card.status);
    const arrows = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
    if (!arrows.includes(e.key)) return;
    e.preventDefault();
    if (e.altKey) {
      if (readOnly) return;
      if (e.key === "ArrowUp" && i > 0) move(card.key, card.status, i - 1, true);
      if (e.key === "ArrowDown" && i < col.length - 1) move(card.key, card.status, i + 1, true);
      if (e.key === "ArrowLeft" && s > 0) move(card.key, statuses[s - 1]!, i, true);
      if (e.key === "ArrowRight" && s < statuses.length - 1) move(card.key, statuses[s + 1]!, i, true);
      return;
    }
    // Plain arrows walk the board: up/down within a column, left/right to the nearest card in the next non-empty column.
    const focus = (k?: string) => k && document.querySelector<HTMLElement>(`[data-card-key="${k}"]`)?.focus();
    if (e.key === "ArrowUp") focus(col[i - 1]?.key);
    if (e.key === "ArrowDown") focus(col[i + 1]?.key);
    const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    for (let j = s + step; step && j >= 0 && j < statuses.length; j += step) {
      const other = cols[statuses[j]!];
      if (other.length) return void focus(other[Math.min(i, other.length - 1)]!.key);
    }
  };

  if (empty)
    return (
      <div className="px-6 pt-2">
        <EmptyState icon={SquareKanban} title="No tasks yet">
          Create one with <b className="font-medium text-fg-secondary">New task</b>, or let an agent import them with <code className="font-mono text-body-sm">create_tasks</code>. Keys start at <span className="font-mono">{keyPrefix}-1</span>.
        </EmptyState>
      </div>
    );

  return (
    <>
      <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto px-6 pb-4" role="list" aria-label="Board columns" aria-describedby="board-help">
        {statuses.map((s) => (
          <Column key={s} status={s} cards={cols[s]} readOnly={readOnly} filtered={filtered}>
            {cols[s].map((c) => (
              <TaskCardView key={c.key} card={c} href={hrefFor(c.key)} statuses={statuses} readOnly={readOnly} onMove={(to, index) => move(c.key, to, index)} onKeyDown={onCardKey(c)} />
            ))}
          </Column>
        ))}
      </div>
      <p id="board-help" className="sr-only">
        Arrow keys move between cards. Alt plus arrow keys move the focused card between columns or up and down. Enter opens it.
      </p>
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
    </>
  );
}

function Column({ status, cards, readOnly, filtered, children }: { status: StatusName; cards: TaskCard[]; readOnly: boolean; filtered: boolean; children: React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [over, setOver] = React.useState(false);
  React.useEffect(() => {
    const el = ref.current;
    if (!el || readOnly) return;
    return dropTargetForElements({
      element: el,
      getData: () => ({ kind: "column", status }),
      canDrop: ({ source }) => isCardData(source.data),
      onDragEnter: () => setOver(true),
      onDragLeave: () => setOver(false),
      onDrop: () => setOver(false),
    });
  }, [status, readOnly]);
  return (
    <section ref={ref} role="listitem" aria-label={`${STATUS_LABEL[status]}, ${cards.length} tasks`} className={cn("flex w-[284px] shrink-0 flex-col rounded-[10px] bg-surface-muted p-2 transition-colors duration-[140ms]", over && "bg-surface-2")}>
      <header className="flex h-[38px] shrink-0 items-center gap-2 px-1">
        <StatusIcon status={status} />
        <h2 className="text-label text-fg-primary">{STATUS_LABEL[status]}</h2>
        <span className="font-mono text-[11px] text-fg-tertiary">{cards.length}</span>
      </header>
      <div className="flex min-h-[64px] flex-1 flex-col gap-2 overflow-y-auto">
        {children}
        {cards.length === 0 && <p className="rounded-base border border-dashed border-border-strong px-3 py-4 text-center text-body-sm text-fg-tertiary">{over ? "Drop here" : filtered ? "No matching tasks" : "No tasks"}</p>}
      </div>
    </section>
  );
}
