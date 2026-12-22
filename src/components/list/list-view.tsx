"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, ChevronDown, ListTodo, X } from "lucide-react";
import { bulkUpdateAction } from "@/app/actions";
import type { TaskCard } from "@/server/services/tasks";
import { Avatar, Button, ColorDot, EmptyState, LabelChip, PRIORITY_LABEL, PriorityGlyph, STATUS_LABEL, StatusIcon, absTime, relTime, type StatusName } from "@/components/kb";
import { useAction } from "@/components/use-action";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { sortTasks, type Sort, type SortKey } from "./sort";

interface Option {
  id: number;
  name: string;
}

const COLUMNS: { key: SortKey; label: string; className: string }[] = [
  { key: "key", label: "Key", className: "w-[84px]" },
  { key: "title", label: "Title", className: "" },
  { key: "status", label: "Status", className: "w-[132px]" },
  { key: "priority", label: "Priority", className: "w-[112px]" },
  { key: "assignee", label: "Assignee", className: "w-[148px]" },
  { key: "milestone", label: "Milestone", className: "w-[148px]" },
  { key: "updated", label: "Updated", className: "w-[96px]" },
];

function BulkMenu({ label, items, onPick }: { label: string; items: { id: string; label: string; icon?: React.ReactNode }[]; onPick: (id: string) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="ghost">
          {label}
          <ChevronDown strokeWidth={1.5} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-[220px]">
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        {items.length === 0 && <p className="px-2 pb-2 text-body-sm text-fg-tertiary">None yet.</p>}
        {items.map((it) => (
          <DropdownMenuItem key={it.id} onSelect={() => onPick(it.id)}>
            {it.icon}
            <span className="min-w-0 truncate">{it.label}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Every task as a sortable table; rows open the task sheet, checkboxes drive bulk edits. */
export function ListView({
  slug,
  tasks,
  statuses,
  milestones,
  labels,
  archived,
  readOnly,
  empty,
}: {
  slug: string;
  tasks: TaskCard[];
  statuses: readonly StatusName[];
  milestones: Option[];
  labels: (Option & { color: string })[];
  archived: boolean;
  readOnly: boolean;
  /** The project has no tasks at all (not just none matching). */
  empty: boolean;
}) {
  const { run, pending } = useAction();
  const pathname = usePathname();
  const params = useSearchParams();
  const [sort, setSort] = React.useState<Sort | null>(null);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const rows = React.useMemo(() => sortTasks(tasks, sort), [tasks, sort]);

  // Drop selections that a filter or a live update removed.
  React.useEffect(() => {
    setSelected((s) => {
      const keep = new Set([...s].filter((k) => tasks.some((t) => t.key === k)));
      return keep.size === s.size ? s : keep;
    });
  }, [tasks]);

  const taskHref = (key: string) => {
    const next = new URLSearchParams(params.toString());
    next.set("task", key);
    return `${pathname}?${next.toString()}`;
  };
  const toggleSort = (key: SortKey) => setSort((s) => (s?.key !== key ? { key, dir: "asc" } : s.dir === "asc" ? { key, dir: "desc" } : null));
  const toggle = (key: string, on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const allOn = rows.length > 0 && rows.every((t) => selected.has(t.key));
  const someOn = selected.size > 0 && !allOn;
  const keys = [...selected];
  const bulk = async (patch: Parameters<typeof bulkUpdateAction>[2], done: string) => {
    const r = await run(() => bulkUpdateAction(slug, keys, patch), `${done} ${keys.length} ${keys.length === 1 ? "task" : "tasks"}`);
    if (r) setSelected(new Set());
  };

  if (rows.length === 0) {
    return (
      <div className="px-6 pt-2">
        <div className="max-w-[560px]">
          <EmptyState icon={ListTodo} title={empty ? "No tasks yet" : archived ? "No archived tasks" : "No matching tasks"}>
            {empty ? "Create one with New task (C), or let an agent seed them with create_tasks." : archived ? "Archived tasks show up here, ready to restore." : "Nothing matches these filters. Clear them to see every task."}
          </EmptyState>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!readOnly && selected.size > 0 && (
        <div role="toolbar" aria-label="Bulk edit" className="mx-6 mb-2 flex h-9 shrink-0 items-center gap-1 rounded-md bg-surface-1 px-2">
          <span className="mr-2 text-label-sm text-fg-primary">{selected.size} selected</span>
          <BulkMenu label="Status" items={statuses.map((s) => ({ id: s, label: STATUS_LABEL[s], icon: <StatusIcon status={s} /> }))} onPick={(s) => bulk({ status: s as StatusName }, "Moved")} />
          <BulkMenu
            label="Milestone"
            items={[{ id: "none", label: "No milestone" }, ...milestones.map((m) => ({ id: String(m.id), label: m.name }))]}
            onPick={(id) => bulk({ milestoneId: id === "none" ? null : Number(id) }, "Updated")}
          />
          <BulkMenu label="Add label" items={labels.map((l) => ({ id: String(l.id), label: l.name, icon: <ColorDot color={l.color} /> }))} onPick={(id) => bulk({ addLabel: Number(id) }, "Labeled")} />
          {archived ? (
            <Button size="sm" variant="ghost" busy={pending} onClick={() => bulk({ archived: false }, "Restored")}>
              <ArchiveRestore strokeWidth={1.5} />
              Restore
            </Button>
          ) : (
            <Button size="sm" variant="ghost" busy={pending} onClick={() => bulk({ archived: true }, "Archived")}>
              <Archive strokeWidth={1.5} />
              Archive
            </Button>
          )}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setSelected(new Set())}>
            <X strokeWidth={1.5} />
            Clear selection
          </Button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto px-6 pb-8">
        <table className="w-full min-w-[980px] border-separate border-spacing-0 text-body-sm">
          <thead className="sticky top-0 z-1 bg-canvas">
            <tr className="text-left text-label-sm text-fg-tertiary">
              <th scope="col" className="h-8 w-[36px] border-b border-border px-2">
                {!readOnly && (
                  <input
                    type="checkbox"
                    aria-label={allOn ? "Deselect all" : "Select all shown"}
                    className="size-3.5 accent-(--color-accent)"
                    checked={allOn}
                    ref={(el) => {
                      if (el) el.indeterminate = someOn;
                    }}
                    onChange={(e) => setSelected(e.target.checked ? new Set(rows.map((t) => t.key)) : new Set())}
                  />
                )}
              </th>
              {COLUMNS.map((c) => (
                <th key={c.key} scope="col" aria-sort={sort?.key === c.key ? (sort.dir === "asc" ? "ascending" : "descending") : undefined} className={cn("h-8 border-b border-border px-1 font-medium", c.className)}>
                  <button type="button" onClick={() => toggleSort(c.key)} className="inline-flex h-6 items-center gap-1 rounded-sm px-1 transition-colors duration-[140ms] hover:bg-surface-1 hover:text-fg-primary">
                    {c.label}
                    {sort?.key === c.key && (sort.dir === "asc" ? <ArrowUp className="size-3" strokeWidth={1.5} /> : <ArrowDown className="size-3" strokeWidth={1.5} />)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => {
              const on = selected.has(t.key);
              return (
                <tr key={t.key} aria-selected={on} className={cn("transition-colors duration-[140ms] hover:bg-surface-1", on && "bg-accent-tint/40")}>
                  <td className="h-10 border-b border-border-subtle px-2">
                    {!readOnly && <input type="checkbox" aria-label={`Select ${t.key}`} className="size-3.5 accent-(--color-accent)" checked={on} onChange={(e) => toggle(t.key, e.target.checked)} />}
                  </td>
                  <td className="h-10 border-b border-border-subtle px-2 font-mono text-[11px] text-fg-tertiary">{t.key}</td>
                  <td className="h-10 max-w-0 border-b border-border-subtle px-2">
                    <span className="flex min-w-0 items-center gap-2">
                      <Link href={taskHref(t.key)} scroll={false} data-card-key={t.key} className="min-w-0 truncate rounded-xs text-body-medium text-fg-primary hover:underline hover:decoration-border-strong hover:underline-offset-2">
                        {t.title}
                      </Link>
                      {t.labels.slice(0, 2).map((l) => (
                        <LabelChip key={l.id} name={l.name} color={l.color} />
                      ))}
                    </span>
                  </td>
                  <td className="h-10 border-b border-border-subtle px-2">
                    <span className="inline-flex items-center gap-1.5 text-fg-secondary">
                      <StatusIcon status={t.status} />
                      {STATUS_LABEL[t.status]}
                    </span>
                  </td>
                  <td className="h-10 border-b border-border-subtle px-2">
                    <span className="inline-flex items-center gap-1.5 text-fg-secondary">
                      <PriorityGlyph priority={t.priority} />
                      {PRIORITY_LABEL[t.priority]}
                    </span>
                  </td>
                  <td className="h-10 max-w-0 border-b border-border-subtle px-2">
                    <span className="flex min-w-0 items-center gap-1.5 text-fg-secondary">
                      <Avatar name={t.assignee} size={18} />
                      <span className="truncate">{t.assignee ?? "—"}</span>
                    </span>
                  </td>
                  <td className="h-10 max-w-0 truncate border-b border-border-subtle px-2 text-fg-secondary">{t.milestone?.name ?? "—"}</td>
                  <td className="h-10 border-b border-border-subtle px-2 text-meta text-fg-tertiary">
                    <time dateTime={new Date(t.updatedAt).toISOString()} title={absTime(t.updatedAt)}>
                      {relTime(t.updatedAt)}
                    </time>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
