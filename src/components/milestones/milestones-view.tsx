"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDown, ChevronUp, Flag, Plus, SquareKanban } from "lucide-react";
import { updateMilestoneAction } from "@/app/actions";
import type { Status } from "@/server/db/schema";
import { Badge, Button, EmptyState, Progress, STATUS_LABEL, StatusIcon } from "@/components/kb";
import { Markdown } from "@/components/markdown";
import { useAction } from "@/components/use-action";
import { cn } from "@/lib/utils";
import { MilestoneSheet, type MilestoneTask } from "./milestone-sheet";

export interface MilestoneRow {
  id: number;
  name: string;
  description: string;
  archived: boolean;
  counts: Record<Status, number>;
}

const iconBtn = "inline-flex size-7 items-center justify-center rounded-sm text-fg-tertiary transition-colors duration-[140ms] hover:bg-surface-1 hover:text-fg-primary disabled:pointer-events-none disabled:opacity-40";

/** Done over everything not canceled, the same count as the board's milestone strip. */
export const progressOf = (counts: Record<Status, number>) => ({
  done: counts.done,
  total: Object.entries(counts).reduce((n, [s, c]) => (s === "canceled" ? n : n + c), 0),
});

export function MilestonesView({ slug, rows, open, openTasks, readOnly }: { slug: string; rows: MilestoneRow[]; open: MilestoneRow | "new" | null; openTasks: MilestoneTask[]; readOnly: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const { run, pending } = useAction();
  const move = (r: MilestoneRow, to: number) => run(() => updateMilestoneAction(slug, r.id, { position: to }));

  return (
    <div className="flex flex-col">
      <div className="flex h-[48px] shrink-0 items-center gap-3 px-6">
        <h1 className="text-h1 text-fg-primary">Milestones</h1>
        <span className="flex-1" />
        {!readOnly && (
          <Button variant="primary" onClick={() => router.replace(`${pathname}?m=new`, { scroll: false })}>
            <Plus strokeWidth={1.5} />
            New milestone
          </Button>
        )}
      </div>
      <div className="flex max-w-[860px] flex-col gap-2 px-6 pt-2 pb-12">
        {rows.length === 0 ? (
          <EmptyState icon={Flag} title="No milestones yet">
            Create one with <b className="font-medium text-fg-secondary">New milestone</b>, or let an agent pass <code className="font-mono text-body-sm">milestones</code> to <code className="font-mono text-body-sm">create_tasks</code>.
          </EmptyState>
        ) : (
          <ol className="flex flex-col gap-2" aria-label="Milestones">
            {rows.map((r, i) => {
              const { done, total } = progressOf(r.counts);
              return (
                <li key={r.id} className={cn("flex items-start gap-3 rounded-lg border border-border bg-canvas px-4 py-3", r.archived && "opacity-70")}>
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <div className="flex items-center gap-2">
                      <Link href={`${pathname}?m=${r.id}`} scroll={false} className="min-w-0 truncate text-body-medium text-fg-primary hover:underline hover:decoration-border-strong hover:underline-offset-2">
                        {r.name}
                      </Link>
                      {r.archived && <Badge>Archived</Badge>}
                      <span className="ml-auto font-mono text-[11px] text-fg-tertiary">
                        {done}/{total} done
                      </span>
                    </div>
                    <Progress done={done} total={total} />
                    <StatusCounts counts={r.counts} />
                    {r.description ? <Markdown className="line-clamp-3 text-body-sm">{r.description}</Markdown> : <p className="text-body-sm text-fg-tertiary">No description</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <Link href={`/p/${slug}/board?milestone=${encodeURIComponent(r.name)}`} className={iconBtn} aria-label={`Open ${r.name} on the board`} title="Open on the board">
                      <SquareKanban className="size-3.5" strokeWidth={1.5} />
                    </Link>
                    {!readOnly && (
                      <>
                        <button type="button" className={iconBtn} disabled={i === 0 || pending} onClick={() => move(r, i - 1)} aria-label={`Move ${r.name} up`} title="Move up">
                          <ChevronUp className="size-3.5" strokeWidth={1.5} />
                        </button>
                        <button type="button" className={iconBtn} disabled={i === rows.length - 1 || pending} onClick={() => move(r, i + 1)} aria-label={`Move ${r.name} down`} title="Move down">
                          <ChevronDown className="size-3.5" strokeWidth={1.5} />
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      {/* no key: after "create" the same sheet keeps going as the editor of the new milestone */}
      {open && <MilestoneSheet slug={slug} milestone={open === "new" ? null : open} tasks={openTasks} readOnly={readOnly} />}
    </div>
  );
}

export function StatusCounts({ counts }: { counts: Record<Status, number> }) {
  const shown = (Object.keys(counts) as Status[]).filter((s) => counts[s] > 0);
  if (!shown.length) return <p className="text-meta text-fg-tertiary">No tasks yet</p>;
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-1 text-meta text-fg-secondary" aria-label="Tasks by status">
      {shown.map((s) => (
        <li key={s} className="inline-flex items-center gap-1">
          <StatusIcon status={s} />
          {counts[s]} {STATUS_LABEL[s].toLowerCase()}
        </li>
      ))}
    </ul>
  );
}
