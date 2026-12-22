import { beforeEach, describe, expect, it } from "vitest";
import type { Project } from "@/server/db/schema";
import { FOUNDER } from "@/server/services/core";
import { createTasks, getTask, moveTask, planTasks, updateTask } from "@/server/services/tasks";
import { claimNext } from "@/server/services/workflow";
import { expectError, freshDb, makeProject } from "./helpers";

let p: Project;

beforeEach(() => {
  freshDb();
  p = makeProject();
  createTasks(p, [{ title: "A", criteria: ["one", "two"] }, { title: "B" }], FOUNDER);
});

describe("planner edits (edit_tasks)", () => {
  it("changes priority, milestone, status, assignee, title and criteria of a task it doesn't hold", () => {
    const r = planTasks(
      p,
      [{ key: "KT-1", title: "A2", priority: "urgent", milestone: "M1", status: "ready", assignee: "dev", edit_criteria: [{ position: 1, text: "uno" }], remove_criteria: [2], add_criteria: ["three"] }],
      "planner",
    );
    expect(r).toEqual([{ key: "KT-1", ok: true }]);
    const t = getTask(p, "KT-1");
    expect([t.title, t.priority, t.milestone?.name, t.status, t.assignee]).toEqual(["A2", "urgent", "M1", "ready", "dev"]);
    expect(t.criteria.map((c) => c.text)).toEqual(["uno", "three"]);
    expect(t.activity.every((a) => a.actor !== FOUNDER || a.action === "created")).toBe(true);
    expect(claimNext(p, "dev").task?.key).toBe("KT-1"); // pre-assigned ready task is claimable by its assignee
  });

  it("reports a bad key per task and still applies the others; archives", () => {
    const r = planTasks(p, [{ key: "KT-9", priority: "high" }, { key: "KT-2", archived: true }], "planner");
    expect(r[0]).toMatchObject({ key: "KT-9", ok: false, error: expect.stringMatching(/^not_found/) });
    expect(r[1]).toEqual({ key: "KT-2", ok: true });
    expect(getTask(p, "KT-2").archivedAt).not.toBeNull();
  });

  it("a worker without the role still can't", () => {
    expectError(() => moveTask(p, "KT-1", "ready", undefined, "dev"), "forbidden");
    expectError(() => updateTask(p, "KT-1", { priority: "high" }, "dev"), "invalid");
  });
});
