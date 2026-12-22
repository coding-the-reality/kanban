import { PRIORITIES, STATUSES } from "./db/schema";
import type { TaskFilter } from "./services/tasks";

export const FLAGS = ["blocked", "waiting", "stale", "dependency"] as const;

type SearchParams = Record<string, string | string[] | undefined>;

/** Board and List URL filters are comma lists; unknown enum values are dropped rather than failing the page. */
export function filterFrom(sp: SearchParams): TaskFilter {
  const list = (k: string) => [sp[k]].flat().flatMap((v) => (v ? v.split(",") : [])).filter(Boolean);
  const pick = <T extends string>(k: string, allowed: readonly T[]) => list(k).filter((v): v is T => (allowed as readonly string[]).includes(v));
  return { status: pick("status", STATUSES), milestone: list("milestone"), label: list("label"), assignee: list("assignee"), priority: pick("priority", PRIORITIES), flags: pick("flags", FLAGS) };
}

export const hasFilter = (f: TaskFilter): boolean => Object.values(f).some((v) => Array.isArray(v) && v.length > 0);
