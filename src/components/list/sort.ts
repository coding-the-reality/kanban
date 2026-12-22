import type { TaskCard } from "@/server/services/tasks";

export const SORT_KEYS = ["key", "title", "status", "priority", "assignee", "milestone", "updated"] as const;
export type SortKey = (typeof SORT_KEYS)[number];
export interface Sort {
  key: SortKey;
  dir: "asc" | "desc";
}

const STATUS_ORDER = ["backlog", "ready", "in_progress", "in_review", "done", "canceled"];
const PRIORITY_ORDER = ["urgent", "high", "medium", "low", "none"];
const keyNumber = (k: string) => Number(k.slice(k.lastIndexOf("-") + 1));

/** Empty values (no assignee, no milestone) always sort last, whichever the direction. */
function value(t: TaskCard, key: SortKey): string | number | null {
  switch (key) {
    case "key":
      return keyNumber(t.key);
    case "title":
      return t.title.toLowerCase();
    case "status":
      return STATUS_ORDER.indexOf(t.status);
    case "priority":
      return t.priority === "none" ? null : PRIORITY_ORDER.indexOf(t.priority);
    case "assignee":
      return t.assignee?.toLowerCase() ?? null;
    case "milestone":
      return t.milestone?.name.toLowerCase() ?? null;
    case "updated":
      return t.updatedAt;
  }
}

/** Stable: ties keep the server's order (status, then board rank). */
export function sortTasks(tasks: TaskCard[], sort: Sort | null): TaskCard[] {
  if (!sort) return tasks;
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...tasks].sort((a, b) => {
    const x = value(a, sort.key);
    const y = value(b, sort.key);
    if (x === y) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return (x < y ? -1 : 1) * sign;
  });
}
