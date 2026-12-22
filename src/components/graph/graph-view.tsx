"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import { Avatar, Kbd, PriorityGlyph, STATUS_LABEL, StatusIcon } from "@/components/kb";
import { Select } from "@/components/form";
import { toast } from "@/components/toast";
import { cn } from "@/lib/utils";
import type { DependencyLink } from "@/server/services/tasks";
import { ChainPanel } from "./chain-panel";
import { CARD_H, CARD_W, LANE_HEAD, isFinished, kindOf, layoutGraph, reach, type GraphFilter, type GraphTask, type Kind, type Point } from "./layout";
import s from "./graph.module.css";

export interface GraphViewProps {
  tasks: GraphTask[];
  links: DependencyLink[];
  milestones: { id: number; name: string }[];
  assignees: string[];
}

const MIN_K = 0.15;
const MAX_K = 1.5;
/** Width the chain panel takes from the stage, with its margin. */
const PANEL_W = 392;
const STATE: Record<Exclude<Kind, "wait" | "done">, string> = { can: "Can start", wip: "In progress", review: "In review", block: "Blocked" };

const stateText = (t: GraphTask, k: Kind): string => (k === "wait" ? `Waiting on ${t.waitingOn}` : k === "done" ? STATUS_LABEL[t.status] : STATE[k]);
const wirePath = (a: Point, b: Point): string => {
  const x1 = a.x + CARD_W, y1 = a.y + CARD_H / 2, x2 = b.x, y2 = b.y + CARD_H / 2;
  const dx = Math.max(30, (x2 - x1) * 0.55);
  return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
};

/** The dependency graph: chains of tasks laid out left to right, with a pinned chain in a side panel. */
export function GraphView({ tasks, links, milestones, assignees }: GraphViewProps) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [filter, setFilter] = React.useState<GraphFilter>({ workLeft: true, milestone: "all", assignee: "all" });
  const [sel, setSel] = React.useState<string | null>(null);
  const [hover, setHover] = React.useState<string | null>(null);
  const [crit, setCrit] = React.useState(false);
  const [found, setFound] = React.useState<string | null>(null);
  const [pct, setPct] = React.useState(100);
  const [panning, setPanning] = React.useState(false);

  const msOrder = React.useMemo(() => milestones.map((m) => m.id), [milestones]);
  const msName = React.useMemo(() => new Map(milestones.map((m) => [m.id, m.name])), [milestones]);
  const byKey = React.useMemo(() => new Map(tasks.map((t) => [t.key, t])), [tasks]);
  const g = React.useMemo(() => layoutGraph(tasks, links, filter, msOrder), [tasks, links, filter, msOrder]);
  const linked = React.useMemo(() => {
    const keys = new Set(links.flatMap((l) => [l.from, l.to]));
    return tasks.filter((t) => keys.has(t.key));
  }, [tasks, links]);
  // the panel's chain: every link, or only links between unfinished tasks in "Work left"
  const chainMaps = React.useMemo(() => {
    const ins = new Map<string, string[]>(), outs = new Map<string, string[]>();
    for (const l of links) {
      const a = byKey.get(l.from), b = byKey.get(l.to);
      if (!a || !b || (filter.workLeft && (isFinished(a.status) || isFinished(b.status)))) continue;
      ins.set(l.to, [...(ins.get(l.to) ?? []), l.from]);
      outs.set(l.from, [...(outs.get(l.from) ?? []), l.to]);
    }
    return { ins, outs };
  }, [links, byKey, filter.workLeft]);

  // ---------- pan and zoom (applied to the DOM directly, so panning never re-renders the graph) ----------
  const stage = React.useRef<HTMLDivElement>(null);
  const world = React.useRef<HTMLDivElement>(null);
  const view = React.useRef({ k: 1, tx: 0, ty: 0 });
  const drag = React.useRef<{ x: number; y: number; tx: number; ty: number; moved: boolean } | null>(null);
  const moved = React.useRef(false);
  const pending = React.useRef<string | null>(null);

  const apply = React.useCallback((anim = false) => {
    const el = world.current;
    if (!el) return;
    const v = view.current;
    el.style.transition = anim ? "transform 420ms var(--ease-out)" : "none";
    el.style.transform = `translate(${v.tx}px,${v.ty}px) scale(${v.k})`;
    setPct(Math.round(v.k * 100));
  }, []);
  const zoomAt = React.useCallback(
    (k: number, cx: number, cy: number, anim = false) => {
      const v = view.current;
      const nk = Math.min(MAX_K, Math.max(MIN_K, k));
      view.current = { k: nk, tx: cx - ((cx - v.tx) * nk) / v.k, ty: cy - ((cy - v.ty) * nk) / v.k };
      apply(anim);
    },
    [apply],
  );
  const freeW = (panelOpen = sel != null) => (stage.current?.clientWidth ?? 0) - (panelOpen ? PANEL_W : 0);
  const stageH = () => stage.current?.clientHeight ?? 0;
  const frame = (x0: number, y0: number, x1: number, y1: number, panelOpen = sel != null) => {
    const w = x1 - x0, h = y1 - y0, fw = freeW(panelOpen), fh = stageH();
    const k = Math.max(MIN_K, Math.min(1, (fw - 96) / w, (fh - 96) / h));
    view.current = { k, tx: (fw - w * k) / 2 - x0 * k, ty: Math.max(40, (fh - h * k) / 2) - y0 * k };
    apply(true);
  };
  /** Whole graph in view; `readable` instead starts top left at a size where cards can be read. */
  const fit = (readable = false) => {
    if (!g.order.length) return;
    const k = Math.min(1, (freeW() - 96) / g.width, (stageH() - 96) / g.height);
    if (readable && k < 0.62) {
      view.current = { k: 0.8, tx: 44, ty: 36 };
      apply(true);
    } else frame(0, -LANE_HEAD, g.width, g.height);
  };
  const zoomTo = (keys: string[], panelOpen: boolean) => {
    const ps = keys.flatMap((k) => g.pos.get(k) ?? []);
    if (ps.length) frame(Math.min(...ps.map((p) => p.x)), Math.min(...ps.map((p) => p.y)), Math.max(...ps.map((p) => p.x)) + CARD_W, Math.max(...ps.map((p) => p.y)) + CARD_H, panelOpen);
  };
  const centerOn = (key: string, panelOpen: boolean) => {
    const p = g.pos.get(key);
    if (!p) return;
    const k = Math.max(view.current.k, 0.8);
    const fw = freeW(panelOpen);
    view.current = { k, tx: fw / 2 - (p.x + CARD_W / 2) * k, ty: stageH() / 2 - (p.y + CARD_H / 2) * k };
    apply(true);
  };

  // refit when the filter changes (not on live refreshes, which only swap the data)
  React.useEffect(() => fit(true), [filter]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    const key = pending.current;
    if (key == null) return;
    pending.current = null;
    centerOn(key, true);
    setFound(key);
  }, [g]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    if (!found) return;
    const t = setTimeout(() => setFound(null), 2400);
    return () => clearTimeout(t);
  }, [found]);
  // a pinned task that leaves the view (finished, unlinked, archived) unpins
  React.useEffect(() => {
    if (sel && !g.pos.has(sel)) setSel(null);
  }, [g, sel]);

  React.useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as Element).closest("[data-panel]")) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      // ctrl/cmd (and pinch) or a mouse wheel zooms; a trackpad's two-finger scroll pans
      if (e.ctrlKey || e.metaKey || (Math.abs(e.deltaY) > 40 && !e.deltaX)) zoomAt(view.current.k * Math.exp(-e.deltaY * 0.0016), e.clientX - r.left, e.clientY - r.top);
      else {
        view.current = { ...view.current, tx: view.current.tx - e.deltaX, ty: view.current.ty - e.deltaY };
        apply();
      }
    };
    const onMove = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.moved && Math.abs(dx) + Math.abs(dy) > 3) (d.moved = true), setPanning(true);
      if (!d.moved) return;
      view.current = { ...view.current, tx: d.tx + dx, ty: d.ty + dy };
      apply();
    };
    const onUp = () => {
      moved.current = drag.current?.moved ?? false;
      drag.current = null;
      setPanning(false);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      el.removeEventListener("wheel", onWheel);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [apply, zoomAt]);

  const openTask = (key: string) => {
    const next = new URLSearchParams(params.toString());
    next.set("task", key);
    router.push(`${pathname}?${next.toString()}`, { scroll: false });
  };
  const goTo = (key: string) => {
    const t = byKey.get(key);
    if (!t) return;
    setSel(key);
    if (g.pos.has(key)) {
      centerOn(key, true);
      setFound(key);
      return;
    }
    // filtered out: widen the view, then centre on it once it's laid out
    pending.current = key;
    setFilter({ workLeft: filter.workLeft && !isFinished(t.status), milestone: "all", assignee: "all" });
  };
  const toggleCrit = () => {
    setSel(null);
    setCrit(!crit);
    if (!crit) zoomTo(g.critical, false);
  };

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as Element;
      if (t.closest("input, select, textarea, [role=dialog], [contenteditable=true]") || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Escape") {
        if (sel) setSel(null);
        else if (crit) setCrit(false);
      } else if (e.key === "f" || e.key === "F") fit();
      else if (e.key === "/") {
        e.preventDefault();
        document.getElementById("graph-find")?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ---------- highlight ----------
  const focus = sel ?? hover;
  const on = focus != null && g.pos.has(focus);
  const up = on ? reach(focus, g.ins) : new Set<string>();
  const down = on ? reach(focus, g.outs) : new Set<string>();
  const inChain = (k: string) => !on || k === focus || up.has(k) || down.has(k);
  const critIdx = new Map(g.critical.map((k, i) => [k, i]));
  const showCrit = crit && !on;
  const wires = g.wires.map((e) => {
    const hot = on && ((up.has(e.from) && (e.to === focus || up.has(e.to))) || ((e.from === focus || down.has(e.from)) && down.has(e.to)));
    const isCrit = showCrit && critIdx.has(e.from) && critIdx.get(e.to) === critIdx.get(e.from)! + 1;
    return { e, hot, isCrit, dim: (on && !hot) || (showCrit && !isCrit) };
  });
  // highlighted wires last, so they're drawn on top
  wires.sort((a, b) => Number(a.hot || a.isCrit) - Number(b.hot || b.isCrit));

  const open = g.order.map((k) => byKey.get(k)!).filter((t) => !isFinished(t.status));
  const selTask = sel ? byKey.get(sel) : undefined;

  return (
    <div className={s.root}>
      <div className="flex shrink-0 flex-col gap-3 px-6 pt-4 pb-3">
        <div className="flex items-center gap-2">
          <h1 className="text-h1 text-fg-primary">Graph</h1>
          <span className="ml-1 text-body text-fg-tertiary">What has to happen before what</span>
          <div className={s.seg} role="group" aria-label="Which tasks">
            {[true, false].map((v) => (
              <button key={String(v)} type="button" aria-pressed={filter.workLeft === v} onClick={() => (setSel(null), setFilter({ ...filter, workLeft: v }))}>
                {v ? "Work left" : "Everything"}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Select aria-label="Milestone" value={filter.milestone} onChange={(e) => (setSel(null), setFilter({ ...filter, milestone: e.target.value }))} className="h-7 w-auto rounded-full">
            <option value="all">All milestones</option>
            {milestones.map((m) => (
              <option key={m.id} value={String(m.id)}>
                {m.name}
              </option>
            ))}
            <option value="none">No milestone</option>
          </Select>
          <Select aria-label="Assignee" value={filter.assignee} onChange={(e) => (setSel(null), setFilter({ ...filter, assignee: e.target.value }))} className="h-7 w-auto rounded-full">
            <option value="all">Everyone</option>
            {assignees.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
            <option value="none">Unassigned</option>
          </Select>
          <button type="button" className={s.pill} aria-pressed={crit} onClick={toggleCrit} title="The longest chain of unfinished tasks: it sets the fewest steps left">
            <span className={s.swatch} />
            Critical path
          </button>
          <form
            className="ml-auto flex h-7 w-[250px] items-center gap-2 rounded-full bg-canvas px-2.5 text-fg-tertiary elev-sm"
            onSubmit={(e) => {
              e.preventDefault();
              const input = e.currentTarget.elements.namedItem("q") as HTMLInputElement;
              const v = input.value.trim().toLowerCase();
              if (!v) return;
              const t = linked.find((x) => x.key.toLowerCase() === v) ?? linked.find((x) => x.title.toLowerCase().includes(v));
              if (t) goTo(t.key);
              else toast(`No task in a chain matches “${input.value}”`, "error");
              input.value = "";
              input.blur();
            }}
          >
            <Search className="size-3.5 shrink-0" strokeWidth={1.5} />
            <input
              id="graph-find"
              name="q"
              list="graph-keys"
              placeholder="Find a task"
              autoComplete="off"
              className="w-full bg-transparent text-body text-fg-primary outline-none placeholder:text-fg-tertiary"
              onChange={(e) => {
                const hit = linked.find((x) => x.key === e.target.value);
                if (hit) (goTo(hit.key), (e.target.value = ""), e.target.blur());
              }}
            />
            <Kbd>/</Kbd>
            <datalist id="graph-keys">
              {linked.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.title}
                </option>
              ))}
            </datalist>
          </form>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <div className={s.kpi}>
            <b>{g.order.length}</b>
            tasks in {g.chains} {g.chains === 1 ? "chain" : "chains"}
          </div>
          <div className={s.kpi}>
            <i className="bg-success" />
            <b>{open.filter((t) => kindOf(t) === "can").length}</b>
            can start now
          </div>
          <div className={s.kpi}>
            <i className="bg-warning" />
            <b>{open.filter((t) => t.status === "in_progress" || t.status === "in_review").length}</b>
            in progress or review
          </div>
          <div className={s.kpi}>
            <i style={{ background: "var(--crit)" }} />
            <b>{g.critical.filter((k) => !isFinished(byKey.get(k)!.status)).length}</b>
            steps on the longest chain
          </div>
          {g.loose > 0 && (
            <div className={s.kpi}>
              <b>{g.loose}</b>
              more with no dependencies
            </div>
          )}
        </div>
      </div>

      <div
        ref={stage}
        className={cn(s.stage, panning && s.panning)}
        onPointerDown={(e) => {
          if ((e.target as Element).closest("[data-panel],[data-float]") || e.button !== 0) return;
          drag.current = { x: e.clientX, y: e.clientY, tx: view.current.tx, ty: view.current.ty, moved: false };
          moved.current = false;
        }}
        onClick={(e) => {
          if (!moved.current && !(e.target as Element).closest("[data-node],[data-panel],[data-float]")) setSel(null);
        }}
      >
        <div ref={world} className={s.world}>
          {g.lanes.map((l) => (
            <div key={l.y} className={s.laneHead} style={{ top: l.y }}>
              {l.short ? (
                <>
                  <b>Short chains</b>
                  {l.chains} chains · {l.tasks} tasks
                </>
              ) : (
                <>
                  <b>{l.tasks} tasks</b>
                  {l.milestones.map((m, i) => (
                    <React.Fragment key={m}>
                      {i > 0 && <span className="opacity-50">→</span>}
                      <span className={s.ms}>{msName.get(m)}</span>
                    </React.Fragment>
                  ))}
                  {l.canStart > 0 && <span>· {l.canStart} can start</span>}
                </>
              )}
            </div>
          ))}
          <svg aria-hidden className={s.wires} width={g.width} height={g.height}>
            {wires.map(({ e, hot, isCrit, dim }) => (
              <path
                key={`${e.from}>${e.to}`}
                d={wirePath(g.pos.get(e.from)!, g.pos.get(e.to)!)}
                className={cn(s.wire, isFinished(byKey.get(e.from)!.status) && s.met, hot && s.hot, isCrit && s.crit, dim && s.dim)}
              />
            ))}
          </svg>
          {g.order.map((k) => {
            const t = byKey.get(k)!;
            const p = g.pos.get(k)!;
            const kind = kindOf(t);
            const ci = critIdx.get(k);
            return (
              <button
                key={k}
                type="button"
                data-node
                aria-label={`${k} ${t.title}`}
                aria-pressed={sel === k}
                title={t.title}
                style={{ left: p.x, top: p.y, width: CARD_W, height: CARD_H }}
                className={cn(
                  s.node,
                  s[`k-${kind}`],
                  sel === k && s.sel,
                  on && k !== focus && inChain(k) && s.hot,
                  ((on && !inChain(k)) || (showCrit && ci == null)) && s.dim,
                  showCrit && ci != null && s.crit,
                  found === k && s.found,
                )}
                onMouseEnter={() => setHover(k)}
                onMouseLeave={() => setHover((h) => (h === k ? null : h))}
                onClick={() => {
                  if (moved.current) return;
                  setSel(sel === k ? null : k);
                }}
                onDoubleClick={() => openTask(k)}
              >
                {(g.ins.get(k)?.length ?? 0) > 0 && <span className={cn(s.port, s.in)} />}
                {(g.outs.get(k)?.length ?? 0) > 0 && <span className={cn(s.port, s.out)} />}
                {showCrit && ci != null && <span className={s.critNo}>{ci + 1}</span>}
                <span className="flex min-w-0 items-center gap-2">
                  <StatusIcon status={t.status} />
                  <span className={s.title}>{t.title}</span>
                </span>
                <span className={s.meta}>
                  <span className="font-mono text-[10.5px]">{k}</span>
                  <span className={cn("font-medium", s[`s-${kind}`])}>{stateText(t, kind)}</span>
                  <span className="ml-auto flex items-center gap-[7px]">
                    {t.milestoneId != null && <span>{msName.get(t.milestoneId)}</span>}
                    {t.priority !== "none" && <PriorityGlyph priority={t.priority} />}
                    {t.assignee && <Avatar name={t.assignee} size={18} />}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        {!g.order.length && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
            <div>
              <b className="mb-1 block text-label text-fg-primary">Nothing to draw</b>
              {g.loose ? `${g.loose} tasks match, but none of them depend on each other.` : "No task with dependencies matches these filters."}
            </div>
          </div>
        )}

        <div data-float className={cn(s.float, s.hint)}>
          <span>
            <Kbd>Click</Kbd> trace a chain
          </span>
          <span>
            <Kbd>Esc</Kbd> clear
          </span>
          <span>
            <Kbd>F</Kbd> fit
          </span>
        </div>
        <div data-float className={cn(s.float, s.zoom)} style={{ right: selTask ? PANEL_W + 4 : 16 }}>
          <button type="button" aria-label="Zoom out" onClick={() => zoomAt(view.current.k / 1.25, freeW() / 2, stageH() / 2, true)}>
            −
          </button>
          <button type="button" title="Actual size" className="min-w-[50px] text-[12px] text-fg-tertiary tabular-nums" onClick={() => zoomAt(1, freeW() / 2, stageH() / 2, true)}>
            {pct}%
          </button>
          <button type="button" aria-label="Zoom in" onClick={() => zoomAt(view.current.k * 1.25, freeW() / 2, stageH() / 2, true)}>
            +
          </button>
          <span className="mx-0.5 h-4 w-px bg-border" />
          <button type="button" title="Fit (F)" onClick={() => fit()}>
            Fit
          </button>
        </div>

        {selTask && (
          <ChainPanel
            task={selTask}
            byKey={byKey}
            ins={chainMaps.ins}
            outs={chainMaps.outs}
            workLeft={filter.workLeft}
            milestoneName={(id) => msName.get(id) ?? ""}
            onClose={() => setSel(null)}
            onOpen={() => openTask(selTask.key)}
            onZoom={() => zoomTo([selTask.key, ...reach(selTask.key, g.ins), ...reach(selTask.key, g.outs)], true)}
            onGo={goTo}
          />
        )}
      </div>
    </div>
  );
}
