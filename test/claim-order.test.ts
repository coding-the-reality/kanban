import { beforeEach, describe, expect, it } from "vitest";
import { group, moveLocal } from "@/components/board/move";
import type { Project } from "@/server/db/schema";
import { createMilestone, listMilestones } from "@/server/services/catalog";
import { FOUNDER } from "@/server/services/core";
import { updateProject } from "@/server/services/projects";
import { addDependency, createTasks, listTasks, moveTask, type CreateTaskInput } from "@/server/services/tasks";
import { boardSummary, checkCriterion, claimNext, submitForReview } from "@/server/services/workflow";
import { freshDb, makeProject } from "./helpers";

let p: Project;

beforeEach(() => {
  freshDb();
  p = makeProject();
});

const readyColumn = () => group(["ready"], listTasks(p, { status: ["ready"] })).ready!.map((c) => c.key);
const drain = (agent = "dev") => {
  const keys: string[] = [];
  for (let k = claimNext(p, agent).task?.key; k; k = claimNext(p, agent).task?.key) keys.push(k);
  return keys;
};

describe("claim order follows priority, then rank", () => {
  it("claims urgent before an older low task, and the Ready column shows the same order", () => {
    createTasks(p, [{ title: "A", status: "ready", priority: "low" }, { title: "B", status: "ready", priority: "urgent" }, { title: "C", status: "ready", priority: "urgent" }], FOUNDER);
    expect(readyColumn()).toEqual(["KT-2", "KT-3", "KT-1"]);
    expect(drain()).toEqual(["KT-2", "KT-3", "KT-1"]);
  });

  it("skips the top task when its dependency isn't done", () => {
    createTasks(p, [{ title: "A", status: "ready", priority: "low" }, { title: "B", status: "ready", priority: "urgent" }, { title: "C", status: "ready", priority: "urgent" }, { title: "D", status: "backlog" }], FOUNDER);
    addDependency(p, "KT-2", "KT-4", FOUNDER);
    expect(claimNext(p, "dev").task?.key).toBe("KT-3");
  });

  it("matches the column order for a mixed set, with none last", () => {
    const prios = ["none", "medium", "urgent", "low", "high", "medium", "none", "urgent"] as const;
    createTasks(p, prios.map((priority, i): CreateTaskInput => ({ title: `t${i}`, status: "ready", priority })), FOUNDER);
    const shown = readyColumn();
    expect(shown).toEqual(["KT-3", "KT-8", "KT-5", "KT-2", "KT-6", "KT-4", "KT-1", "KT-7"]);
    expect(drain()).toEqual(shown);
  });

  it("a drag in Ready stays inside the card's priority group, on the board and on the server", () => {
    createTasks(p, [{ title: "A", status: "ready", priority: "urgent" }, { title: "B", status: "ready", priority: "urgent" }, { title: "C", status: "ready", priority: "low" }], FOUNDER);
    const cols = group(["ready"], listTasks(p, { status: ["ready"] }));
    const local = (key: string, index: number) => moveLocal(cols, key, "ready", index).ready!.map((c) => c.key);

    // C (low) dropped at the top lands at the top of the low group
    expect(local("KT-3", 0)).toEqual(["KT-1", "KT-2", "KT-3"]);
    expect(moveLocal(cols, "KT-3", "ready", 0)).toBe(cols); // nothing moved, nothing to save
    moveTask(p, "KT-3", "ready", 0);
    expect(readyColumn()).toEqual(["KT-1", "KT-2", "KT-3"]);

    // A (urgent) dropped below C lands at the bottom of the urgent group
    expect(local("KT-1", 2)).toEqual(["KT-2", "KT-1", "KT-3"]);
    moveTask(p, "KT-1", "ready", 2);
    expect(readyColumn()).toEqual(["KT-2", "KT-1", "KT-3"]);
    expect(drain()).toEqual(["KT-2", "KT-1", "KT-3"]);
  });

  it("a card moved into Ready from another column lands inside its group", () => {
    createTasks(p, [{ title: "A", status: "ready", priority: "high" }, { title: "B", status: "ready", priority: "low" }, { title: "C", status: "backlog", priority: "high" }], FOUNDER);
    moveTask(p, "KT-3", "ready", 2); // below B (low): clamped to the end of the high group
    expect(readyColumn()).toEqual(["KT-1", "KT-3", "KT-2"]);
  });
});

describe("exclude_label", () => {
  beforeEach(() => {
    createTasks(p, [{ title: "X", status: "ready", priority: "urgent", labels: ["opus"] }, { title: "Y", status: "ready", priority: "low" }], FOUNDER);
  });

  it("skips tasks with the label; without it the urgent task wins", () => {
    expect(claimNext(p, "sonnet", { excludeLabels: ["opus"] }).task?.key).toBe("KT-2");
    expect(claimNext(p, "opus").task?.key).toBe("KT-1");
  });

  it("says when everything left is excluded, and treats an unknown label as excluding nothing", () => {
    claimNext(p, "dev", { excludeLabels: ["opus"] });
    expect(claimNext(p, "sonnet", { excludeLabels: ["opus", "sonnet"] })).toEqual({
      task: null,
      reason: "Nothing claimable: 1 ready, of which 0 blocked, 0 waiting on the founder, 0 waiting on dependencies, 0 assigned to someone else, 1 excluded by label opus, sonnet",
    });
    expect(claimNext(p, "dev", { excludeLabels: ["no-such-label"] }).task?.key).toBe("KT-1");
  });

  it("combines with label and milestone filters", () => {
    createTasks(p, [{ title: "Z", status: "ready", milestone: "M1", labels: ["go", "opus"] }, { title: "W", status: "ready", milestone: "M1", labels: ["go"] }], FOUNDER);
    expect(claimNext(p, "dev", { milestone: "M1", label: "go", excludeLabels: ["opus"] }).task?.key).toBe("KT-4");
  });
});

describe("project review default", () => {
  const submitOne = (proj: Project, input: Partial<CreateTaskInput> = {}) => {
    const [card] = createTasks(proj, [{ title: "t", status: "ready", criteria: ["works"], ...input }], "importer");
    claimNext(proj, "dev");
    checkCriterion(proj, card!.key, 1, "test passes", "dev");
    return submitForReview(proj, card!.key, "done", "dev").status;
  };

  it("on (the default): a submitted task goes to review", () => {
    expect(p.defaultReviewRequired).toBe(true);
    expect(submitOne(p)).toBe("in_review");
  });

  it("off: a task created without the flag goes straight to done; an explicit true still wins", () => {
    p = updateProject(p.slug, { defaultReviewRequired: false });
    expect(submitOne(p)).toBe("done");
    expect(submitOne(p, { review_required: true })).toBe("in_review");
  });

  it("archiving a project keeps its other settings", () => {
    p = updateProject(p.slug, { docRoots: ["acme/docs/**/*.md"], defaultLeaseMinutes: 120, defaultReviewRequired: false });
    const archived = updateProject(p.slug, { archived: true });
    expect(archived).toMatchObject({ docRoots: ["acme/docs/**/*.md"], defaultLeaseMinutes: 120, defaultReviewRequired: false });
  });
});

describe("board_summary milestone descriptions", () => {
  it("returns each milestone's description, and none for the (none) bucket", () => {
    createMilestone(p, { name: "M20", description: "Goal: billing.\nDemo: a customer pays an invoice." });
    createMilestone(p, { name: "M21" });
    createTasks(p, [{ title: "a", milestone: "M20" }, { title: "b", milestone: "M21" }, { title: "c" }], FOUNDER);
    expect(boardSummary(p, null).byMilestone).toEqual([
      { milestone: "M20", description: "Goal: billing.\nDemo: a customer pays an invoice.", total: 1, done: 0 },
      { milestone: "M21", description: "", total: 1, done: 0 },
      { milestone: "(none)", total: 1, done: 0 },
    ]);
  });

  it("create_tasks creates listed milestones in order with descriptions, and never overwrites one", () => {
    createMilestone(p, { name: "M2", description: "kept" });
    createTasks(p, [{ title: "a", milestone: "M2" }], "import", [
      { name: "M1", description: "Goal one. Demo one." },
      { name: "M2", description: "would overwrite" },
      { name: "M3", description: "No tasks yet." },
    ]);
    expect(listMilestones(p).map((m) => [m.name, m.description])).toEqual([["M2", "kept"], ["M1", "Goal one. Demo one."], ["M3", "No tasks yet."]]);
  });
});
