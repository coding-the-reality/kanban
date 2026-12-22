"use client";

import type { TaskCard } from "@/server/services/tasks";
import { Progress } from "@/components/kb";
import { cn } from "@/lib/utils";
import { useUrlFilter } from "./toolbar";

/** One chip per milestone that has tasks: done/total (canceled tasks don't count). Clicking filters the board to it. */
export function MilestoneProgress({ tasks, milestones, selected }: { tasks: TaskCard[]; milestones: { id: number; name: string }[]; selected: string[] }) {
  const setFilter = useUrlFilter();
  const rows = milestones
    .map((m) => {
      const mine = tasks.filter((t) => t.milestone?.id === m.id && t.status !== "canceled");
      return { ...m, total: mine.length, done: mine.filter((t) => t.status === "done").length };
    })
    .filter((r) => r.total > 0);
  if (rows.length === 0) return null;
  return (
    <div className="flex shrink-0 gap-2 overflow-x-auto px-6 pb-3" aria-label="Milestone progress">
      {rows.map((r) => {
        const on = selected.includes(r.name);
        return (
          <button
            key={r.id}
            type="button"
            aria-pressed={on}
            onClick={() => setFilter("milestone", on ? selected.filter((s) => s !== r.name) : [r.name])}
            className={cn(
              "flex w-[200px] shrink-0 flex-col gap-1.5 rounded-md border border-border bg-canvas px-3 py-2 text-left transition-colors duration-[140ms] hover:border-border-strong",
              on && "border-border-strong bg-surface-1",
            )}
          >
            <span className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate text-body-medium text-fg-primary">{r.name}</span>
              <span className="font-mono text-[11px] text-fg-tertiary">
                {r.done}/{r.total}
              </span>
            </span>
            <Progress done={r.done} total={r.total} />
          </button>
        );
      })}
    </div>
  );
}
