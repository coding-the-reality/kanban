"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, X } from "lucide-react";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Avatar, Button, ColorDot, PRIORITY_LABEL, PriorityGlyph, STATUS_LABEL, StatusIcon, type PriorityName, type StatusName } from "@/components/kb";
import { useMe } from "@/components/shell/me";
import { cn } from "@/lib/utils";
import { NewTask } from "./new-task";

export interface FilterOptions {
  /** Only the List filters by status; the Board's columns already are the statuses. */
  statuses?: readonly StatusName[];
  milestones: string[];
  labels: { name: string; color: string }[];
  assignees: string[];
  priorities: readonly PriorityName[];
  flags: readonly string[];
}

type FilterKey = "status" | "milestone" | "label" | "assignee" | "priority" | "flags";
type FilterState = Partial<Record<FilterKey, string[]>>;

const FLAG_LABEL: Record<string, string> = { blocked: "Blocked", waiting: "Waiting on you", stale: "Stale lease", dependency: "Waiting on a dependency" };

/** Writes one filter back into the URL, keeping every other param (including an open ?task=). */
export function useUrlFilter() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return React.useCallback(
    (key: FilterKey, values: string[] | null) => {
      const next = new URLSearchParams(params.toString());
      if (values?.length) next.set(key, values.join(","));
      else next.delete(key);
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );
}

function FilterMenu({ label, k, selected, items }: { label: string; k: FilterKey; selected: string[]; items: { value: string; label: string; icon?: React.ReactNode }[] }) {
  const setFilter = useUrlFilter();
  const on = selected.length > 0;
  const toggle = (v: string, checked: boolean) => setFilter(k, checked ? [...selected, v] : selected.filter((x) => x !== v));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant={on ? "secondary" : "ghost"} className={cn(on && "text-fg-primary")}>
          {label}
          {on && <span className="font-mono text-[11px] text-fg-tertiary">{selected.length}</span>}
          <ChevronDown strokeWidth={1.5} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-[220px]">
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        {items.length === 0 && <p className="px-2 pb-2 text-body-sm text-fg-tertiary">Nothing to filter by yet.</p>}
        {items.map((it) => (
          <DropdownMenuCheckboxItem key={it.value} checked={selected.includes(it.value)} onCheckedChange={(c) => toggle(it.value, c === true)} onSelect={(e) => e.preventDefault()}>
            {it.icon}
            <span className="min-w-0 truncate">{it.label}</span>
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function BoardToolbar({
  slug,
  title = "Board",
  readOnly,
  filter,
  shown,
  total,
  options,
  extra,
}: {
  slug: string;
  title?: string;
  readOnly: boolean;
  filter: FilterState;
  shown: number;
  total: number;
  options: FilterOptions;
  extra?: React.ReactNode;
}) {
  const me = useMe().name;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const active = Object.values(filter).some((v) => v && v.length);
  // Clear keeps the open task and the List's archived toggle; those aren't filters.
  const clear = () => {
    const next = new URLSearchParams();
    for (const k of ["task", "archived"]) if (params.get(k)) next.set(k, params.get(k)!);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  return (
    <div className="flex h-[48px] shrink-0 items-center gap-1 px-6">
      <h1 className="mr-3 text-h1 text-fg-primary">{title}</h1>
      {options.statuses && (
        <FilterMenu label="Status" k="status" selected={filter.status ?? []} items={options.statuses.map((s) => ({ value: s, label: STATUS_LABEL[s], icon: <StatusIcon status={s} /> }))} />
      )}
      <FilterMenu label="Milestone" k="milestone" selected={filter.milestone ?? []} items={options.milestones.map((m) => ({ value: m, label: m }))} />
      <FilterMenu label="Label" k="label" selected={filter.label ?? []} items={options.labels.map((l) => ({ value: l.name, label: l.name, icon: <ColorDot color={l.color} /> }))} />
      <FilterMenu
        label="Assignee"
        k="assignee"
        selected={filter.assignee ?? []}
        items={[{ value: "unassigned", label: "Unassigned", icon: <Avatar name={null} size={18} /> }, ...options.assignees.map((a) => ({ value: a, label: a === me ? `${a} (you)` : a, icon: <Avatar name={a} size={18} /> }))]}
      />
      <FilterMenu label="Priority" k="priority" selected={filter.priority ?? []} items={options.priorities.map((p) => ({ value: p, label: PRIORITY_LABEL[p], icon: <PriorityGlyph priority={p} /> }))} />
      <FilterMenu label="Flags" k="flags" selected={filter.flags ?? []} items={options.flags.map((f) => ({ value: f, label: FLAG_LABEL[f] ?? f }))} />
      {active && (
        <>
          <Button size="sm" variant="ghost" onClick={clear}>
            <X strokeWidth={1.5} />
            Clear
          </Button>
          <span className="text-meta text-fg-tertiary" aria-live="polite">
            {shown} of {total}
          </span>
        </>
      )}
      <span className="flex-1" />
      <div className="flex items-center gap-2">
        {extra}
        {!readOnly && <NewTask slug={slug} milestones={options.milestones} />}
      </div>
    </div>
  );
}
