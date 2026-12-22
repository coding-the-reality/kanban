import { priorityOrder, type Priority } from "@/server/db/schema";

export interface Movable {
  key: string;
  status: string;
  priority?: Priority;
}
export type Columns<T extends Movable> = Record<string, T[]>;

const prio = (t: Movable) => priorityOrder(t.priority ?? "none");

/** Columns keep the server's rank order; Ready is grouped by priority first, the order claim_next takes it in. */
export const group = <T extends Movable>(statuses: readonly string[], tasks: T[]): Columns<T> =>
  Object.fromEntries(
    statuses.map((s) => {
      const col = tasks.filter((t) => t.status === s);
      return [s, s === "ready" ? col.sort((a, b) => prio(a) - prio(b)) : col];
    }),
  );

/**
 * Pure reorder used for the optimistic update; `index` counts positions in the target column without the moved card.
 * In Ready a card stays inside its own priority group: the server clamps the same way (rankAt).
 */
export function moveLocal<T extends Movable>(cols: Columns<T>, key: string, to: string, index: number | "end"): Columns<T> {
  const from = Object.keys(cols).find((s) => cols[s]!.some((c) => c.key === key));
  if (!from || !cols[to]) return cols;
  const card = cols[from]!.find((c) => c.key === key)!;
  const next = { ...cols, [from]: cols[from]!.filter((c) => c.key !== key) };
  const target = next[to]!;
  let lo = 0;
  let hi = target.length;
  if (to === "ready") {
    lo = target.filter((c) => prio(c) < prio(card)).length;
    hi = target.filter((c) => prio(c) <= prio(card)).length;
  }
  const at = index === "end" ? hi : Math.max(lo, Math.min(index, hi));
  if (from === to && at === cols[from]!.indexOf(card)) return cols; // clamped back where it was: nothing to save
  next[to] = [...target.slice(0, at), { ...card, status: to }, ...target.slice(at)];
  return next;
}
