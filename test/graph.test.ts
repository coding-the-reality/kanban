import { beforeEach, describe, expect, it } from "vitest";
import { CARD_W, layoutGraph, steps, type GraphFilter, type GraphTask } from "@/components/graph/layout";
import { FOUNDER } from "@/server/services/core";
import { createTasks, listDependencyLinks, updateTask } from "@/server/services/tasks";
import { freshDb, makeProject } from "./helpers";

const task = (n: number, over: Partial<GraphTask> = {}): GraphTask => ({
  key: `K-${n}`,
  n,
  title: `t${n}`,
  status: "ready",
  priority: "none",
  assignee: null,
  milestoneId: null,
  blocked: null,
  waitingOnFounder: false,
  waitingOn: 0,
  ...over,
});
const link = (from: number, to: number) => ({ from: `K-${from}`, to: `K-${to}` });
const ALL: GraphFilter = { workLeft: false, milestone: "all", assignee: "all" };

describe("graph layout", () => {
  it("lays a chain out left to right and drops a link a longer chain implies", () => {
    // 1 -> 2 -> 3, plus the implied 1 -> 3; 4 -> 5 is a separate short chain; 6 has no links
    const g = layoutGraph([1, 2, 3, 4, 5, 6].map((n) => task(n)), [link(1, 2), link(2, 3), link(1, 3), link(4, 5)], ALL, []);
    expect(g.order).toHaveLength(5);
    expect(g.loose).toBe(1);
    expect(g.chains).toBe(2);
    expect(g.wires).toEqual([link(1, 2), link(2, 3), link(4, 5)]);
    expect(g.pos.get("K-2")!.x).toBeGreaterThanOrEqual(g.pos.get("K-1")!.x + CARD_W);
    expect(g.pos.get("K-3")!.x).toBeGreaterThan(g.pos.get("K-2")!.x);
    expect(g.critical).toEqual(["K-1", "K-2", "K-3"]);
  });

  it("puts big chains first, each under its own heading, and packs short chains together", () => {
    const tasks = Array.from({ length: 9 }, (_, i) => task(i + 1, { milestoneId: i < 4 ? 2 : 1 }));
    const g = layoutGraph(tasks, [link(5, 6), link(1, 2), link(2, 3), link(3, 4), link(8, 9)], ALL, [2, 1]);
    expect(g.lanes.map((l) => [l.short, l.tasks])).toEqual([
      [false, 4],
      [true, 4],
    ]);
    expect(g.lanes[0]!.milestones).toEqual([2]);
    expect(g.pos.get("K-5")!.y).toBeGreaterThan(g.pos.get("K-1")!.y);
  });

  it("hides finished work in 'work left' and applies the milestone and assignee filters", () => {
    const tasks = [task(1, { status: "done" }), task(2, { assignee: "dev", milestoneId: 7 }), task(3, { milestoneId: 7 }), task(4)];
    const links = [link(1, 2), link(2, 3), link(3, 4)];
    expect(layoutGraph(tasks, links, { ...ALL, workLeft: true }, []).order.sort()).toEqual(["K-2", "K-3", "K-4"]);
    expect(layoutGraph(tasks, links, { ...ALL, milestone: "7" }, []).order.sort()).toEqual(["K-2", "K-3"]);
    const none = layoutGraph(tasks, links, { ...ALL, assignee: "dev" }, []);
    expect([none.order.length, none.loose]).toEqual([0, 1]);
  });

  it("groups a task's chain by steps away", () => {
    const outs = new Map([
      ["a", ["b", "c"]],
      ["b", ["d"]],
      ["c", ["d"]],
    ]);
    expect(steps("a", outs)).toEqual([["b", "c"], ["d"]]);
  });
});

describe("listDependencyLinks", () => {
  beforeEach(() => freshDb());

  it("returns links between live tasks only, dependency first", () => {
    const p = makeProject();
    createTasks(
      p,
      [
        { temp_id: "a", title: "a" },
        { temp_id: "b", title: "b", depends_on: ["a"] },
        { title: "c", depends_on: ["b"] },
      ],
      FOUNDER,
    );
    expect(listDependencyLinks(p)).toEqual(
      expect.arrayContaining([
        { from: "KT-1", to: "KT-2" },
        { from: "KT-2", to: "KT-3" },
      ]),
    );
    updateTask(p, "KT-3", { archived: true }, FOUNDER);
    expect(listDependencyLinks(p)).toEqual([{ from: "KT-1", to: "KT-2" }]);
    expect(listDependencyLinks(makeProject("other", "OT"))).toEqual([]);
  });
});
