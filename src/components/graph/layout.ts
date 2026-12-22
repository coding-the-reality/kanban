import type { DependencyLink, TaskCard } from "@/server/services/tasks";

/** Card size and gaps of the graph view, in world pixels. */
export const CARD_W = 260;
export const CARD_H = 60;
export const GAP_X = 72;
export const GAP_Y = 14;
export const LANE_GAP = 64;
export const LANE_HEAD = 34;

export interface GraphTask {
  key: string;
  n: number;
  title: string;
  status: TaskCard["status"];
  priority: TaskCard["priority"];
  assignee: string | null;
  milestoneId: number | null;
  blocked: string | null;
  waitingOnFounder: boolean;
  /** Unfinished direct dependencies, as the board counts them. */
  waitingOn: number;
}

export interface GraphFilter {
  /** Hide done and canceled tasks: they no longer hold anything up. */
  workLeft: boolean;
  /** "all", "none" or a milestone id. */
  milestone: string;
  /** "all", "none" or an assignee name. */
  assignee: string;
}

/** What a card's left rail says: can start, in progress, in review, blocked, waiting, or finished. */
export type Kind = "can" | "wip" | "review" | "block" | "wait" | "done";

/** A heading above a chain, or above the packed "short chains" block. */
export interface Lane {
  y: number;
  short: boolean;
  chains: number;
  tasks: number;
  canStart: number;
  milestones: number[];
}

export interface Point {
  x: number;
  y: number;
}

export interface Graph {
  /** Keys in dependency order. */
  order: string[];
  pos: Map<string, Point>;
  /** Links drawn: a link a longer chain already implies is left out. */
  wires: DependencyLink[];
  ins: Map<string, string[]>;
  outs: Map<string, string[]>;
  /** The longest chain, start to end. */
  critical: string[];
  lanes: Lane[];
  /** Tasks that match the filter but have no link to another match. */
  loose: number;
  chains: number;
  width: number;
  height: number;
}

const PRI = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 } as const;

export const isFinished = (s: TaskCard["status"]): boolean => s === "done" || s === "canceled";

export function kindOf(t: GraphTask): Kind {
  if (isFinished(t.status)) return "done";
  if (t.blocked) return "block";
  if (t.status === "in_progress") return "wip";
  if (t.status === "in_review") return "review";
  return t.waitingOn ? "wait" : "can";
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const list = m.get(k);
  if (list) list.push(v);
  else m.set(k, [v]);
}

/** Everything reachable from `start` (not including it). */
export function reach(start: string, next: Map<string, string[]>): Set<string> {
  const seen = new Set<string>();
  const stack = [start];
  while (stack.length) for (const n of next.get(stack.pop()!) ?? []) if (!seen.has(n) && n !== start) (seen.add(n), stack.push(n));
  return seen;
}

/** Tasks reachable from `start`, grouped by how many steps away they first appear. */
export function steps(start: string, next: Map<string, string[]>): string[][] {
  const out: string[][] = [];
  const seen = new Set([start]);
  let frontier = [start];
  while (frontier.length) {
    const nx: string[] = [];
    for (const v of frontier) for (const u of next.get(v) ?? []) if (!seen.has(u)) (seen.add(u), nx.push(u));
    if (nx.length) out.push(nx);
    frontier = nx;
  }
  return out;
}

interface Chain {
  keys: string[];
  local: Map<string, Point>;
  w: number;
  h: number;
  milestones: number[];
  canStart: number;
}

/** Lays one chain out left to right: a column per layer, rows ordered to cut crossings, columns centred. */
function layoutChain(keys: string[], layer: Map<string, number>, ins: Map<string, string[]>, outs: Map<string, string[]>, byKey: Map<string, GraphTask>, msRank: Map<number, number>): Chain {
  const base = Math.min(...keys.map((k) => layer.get(k)!));
  const cols = new Map<number, string[]>();
  for (const k of keys) push(cols, layer.get(k)! - base, k);
  const rank0 = (a: string, b: string) => PRI[byKey.get(a)!.priority] - PRI[byKey.get(b)!.priority] || byKey.get(a)!.n - byKey.get(b)!.n;
  for (const list of cols.values()) list.sort(rank0);
  const local = new Map<string, Point>();
  const place = () => {
    for (const [c, list] of cols) list.forEach((k, i) => local.set(k, { x: c * (CARD_W + GAP_X), y: i * (CARD_H + GAP_Y) }));
  };
  place();
  // barycenter sweeps: order each column by where its neighbours sit, alternating direction
  for (let pass = 0; pass < 8; pass++) {
    const nb = pass % 2 ? outs : ins;
    for (const list of cols.values()) {
      const score = new Map(
        list.map((k, i) => {
          const ys = (nb.get(k) ?? []).map((u) => local.get(u)!.y);
          return [k, ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : local.get(k)!.y + i * 0.01] as const;
        }),
      );
      list.sort((a, b) => score.get(a)! - score.get(b)!);
    }
    place();
  }
  const tallest = Math.max(...[...cols.values()].map((l) => l.length));
  for (const list of cols.values()) {
    const off = ((tallest - list.length) * (CARD_H + GAP_Y)) / 2;
    for (const k of list) local.set(k, { x: local.get(k)!.x, y: local.get(k)!.y + off });
  }
  const ms = [...new Set(keys.map((k) => byKey.get(k)!.milestoneId).filter((m): m is number => m != null))];
  return {
    keys,
    local,
    w: cols.size * (CARD_W + GAP_X) - GAP_X,
    h: tallest * (CARD_H + GAP_Y) - GAP_Y,
    milestones: ms.sort((a, b) => (msRank.get(a) ?? 0) - (msRank.get(b) ?? 0)),
    canStart: keys.filter((k) => kindOf(byKey.get(k)!) === "can").length,
  };
}

/**
 * The graph view's model. Only tasks linked to another matching task are drawn; they're split into
 * separate chains (connected groups), biggest first, and chains of up to 3 tasks are packed together.
 * shortcut: implied-link pruning keeps an ancestor set per task (O(n²) memory); fine for a few
 * thousand linked tasks, switch to a bitset or skip pruning past that.
 */
export function layoutGraph(all: GraphTask[], links: DependencyLink[], f: GraphFilter, milestoneOrder: number[]): Graph {
  const byKey = new Map(all.map((t) => [t.key, t]));
  const msRank = new Map(milestoneOrder.map((id, i) => [id, i]));
  const pool = new Set(
    all
      .filter(
        (t) =>
          (!f.workLeft || !isFinished(t.status)) &&
          (f.milestone === "all" || String(t.milestoneId ?? "none") === f.milestone) &&
          (f.assignee === "all" || (t.assignee ?? "none") === f.assignee),
      )
      .map((t) => t.key),
  );
  const edges = links.filter((l) => pool.has(l.from) && pool.has(l.to));
  const ins = new Map<string, string[]>();
  const outs = new Map<string, string[]>();
  for (const e of edges) (push(ins, e.to, e.from), push(outs, e.from, e.to));
  const keys = new Set(edges.flatMap((e) => [e.from, e.to]));

  // dependency order (Kahn); the board refuses cycles, but a task is never dropped if one slips in
  const indeg = new Map([...keys].map((k) => [k, ins.get(k)?.length ?? 0]));
  const order = [...keys].filter((k) => !indeg.get(k));
  for (let i = 0; i < order.length; i++)
    for (const w of outs.get(order[i]!) ?? []) {
      indeg.set(w, indeg.get(w)! - 1);
      if (!indeg.get(w)) order.push(w);
    }
  if (order.length < keys.size) {
    const seen = new Set(order);
    for (const k of keys) if (!seen.has(k)) order.push(k);
  }
  const layer = new Map<string, number>();
  for (const v of order) layer.set(v, Math.max(0, ...(ins.get(v) ?? []).map((u) => (layer.get(u) ?? 0) + 1)));

  const anc = new Map<string, Set<string>>();
  for (const v of order) {
    const s = new Set<string>();
    for (const u of ins.get(v) ?? []) {
      s.add(u);
      for (const a of anc.get(u) ?? []) s.add(a);
    }
    anc.set(v, s);
  }
  const wires = edges.filter((e) => !(ins.get(e.to) ?? []).some((w) => w !== e.from && anc.get(w)?.has(e.from)));

  // longest chain by task count
  const dist = new Map<string, number>();
  const prev = new Map<string, string | null>();
  for (const v of order) {
    let best = 0;
    let p: string | null = null;
    for (const u of ins.get(v) ?? []) if ((dist.get(u) ?? 0) > best) (best = dist.get(u)!), (p = u);
    dist.set(v, best + 1);
    prev.set(v, p);
  }
  let end: string | null = null;
  for (const v of order) if (end == null || dist.get(v)! > dist.get(end)!) end = v;
  const critical: string[] = [];
  for (let v = end; v != null; v = prev.get(v) ?? null) critical.unshift(v);

  // connected groups
  const comp = new Map<string, number>();
  const groups: string[][] = [];
  for (const v of order) {
    if (comp.has(v)) continue;
    const g: string[] = [];
    const stack = [v];
    comp.set(v, groups.length);
    while (stack.length) {
      const x = stack.pop()!;
      g.push(x);
      for (const y of [...(ins.get(x) ?? []), ...(outs.get(x) ?? [])]) if (!comp.has(y)) (comp.set(y, groups.length), stack.push(y));
    }
    groups.push(g);
  }
  const minN = (g: string[]) => Math.min(...g.map((k) => byKey.get(k)!.n));
  groups.sort((a, b) => b.length - a.length || minN(a) - minN(b));

  const pos = new Map<string, Point>();
  const lanes: Lane[] = [];
  const small: Chain[] = [];
  let y = 0;
  let width = 0;
  for (const g of groups) {
    const c = layoutChain(g, layer, ins, outs, byKey, msRank);
    if (g.length <= 3) {
      small.push(c);
      continue;
    }
    lanes.push({ y, short: false, chains: 1, tasks: g.length, canStart: c.canStart, milestones: c.milestones });
    for (const k of g) pos.set(k, { x: c.local.get(k)!.x, y: y + LANE_HEAD + c.local.get(k)!.y });
    y += LANE_HEAD + c.h + LANE_GAP;
    width = Math.max(width, c.w);
  }
  if (small.length) {
    const maxW = Math.max(width, 6 * (CARD_W + GAP_X));
    lanes.push({ y, short: true, chains: small.length, tasks: small.reduce((a, c) => a + c.keys.length, 0), canStart: small.reduce((a, c) => a + c.canStart, 0), milestones: [] });
    let x = 0;
    let top = y + LANE_HEAD;
    let rowH = 0;
    for (const c of small) {
      if (x > 0 && x + c.w > maxW) (x = 0), (top += rowH + GAP_Y * 2), (rowH = 0);
      for (const k of c.keys) pos.set(k, { x: x + c.local.get(k)!.x, y: top + c.local.get(k)!.y });
      x += c.w + GAP_X * 1.4;
      rowH = Math.max(rowH, c.h);
    }
    y = top + rowH;
    width = Math.max(width, maxW);
  }
  return { order, pos, wires, ins, outs, critical, lanes, loose: pool.size - keys.size, chains: groups.length, width, height: y };
}
