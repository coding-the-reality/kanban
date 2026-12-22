import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { tasks, type Project } from "@/server/db/schema";
import { FOUNDER } from "@/server/services/core";
import { listLabels, listMilestones } from "@/server/services/catalog";
import { activeProject, updateProject } from "@/server/services/projects";
import { addDependency, createTasks, editCriterion, getTask, listTasks, moveTask, updateTask } from "@/server/services/tasks";
import { answer, ask, block, checkCriterion, claimNext, claimReview, getTaskForAgent, release, review, submitForReview } from "@/server/services/workflow";
import { expectError, freshDb, makeProject } from "./helpers";

const run = promisify(execFile);

let p: Project;

function expire(key: string) {
  db()
    .update(tasks)
    .set({ leaseExpiresAt: Date.now() - 5 * 60_000 })
    .where(and(eq(tasks.projectId, p.id), eq(tasks.number, Number(key.split("-")[1]))))
    .run();
}

beforeEach(() => {
  freshDb();
  p = makeProject();
});

describe("rule 1: atomic claim", () => {
  it("claims the highest-ranked ready, unarchived, unblocked task and starts a 30-minute lease", () => {
    createTasks(
      p,
      [
        { title: "backlog", status: "backlog" },
        { title: "blocked", status: "ready" },
        { title: "waiting", status: "ready" },
        { title: "archived", status: "ready" },
        { title: "first claimable", status: "ready" },
        { title: "second", status: "ready" },
      ],
      FOUNDER,
    );
    block(p, "KT-2", "needs a key", FOUNDER);
    updateTask(p, "KT-3", { waitingOnFounder: true }, FOUNDER);
    updateTask(p, "KT-4", { archived: true }, FOUNDER);
    const before = Date.now();
    const { task } = claimNext(p, "development");
    expect(task?.key).toBe("KT-5");
    expect(task?.status).toBe("in_progress");
    expect(task?.assignee).toBe("development");
    expect(task!.leaseExpiresAt! - before).toBeGreaterThanOrEqual(30 * 60_000 - 1000);
    expect(task!.activity.at(-1)).toMatchObject({ actor: "development", action: "claimed" });
  });

  it("filters by milestone and label", () => {
    createTasks(
      p,
      [
        { title: "m0", status: "ready", milestone: "M0" },
        { title: "slice db", status: "ready", milestone: "Slice", labels: ["db"] },
        { title: "slice web", status: "ready", milestone: "Slice", labels: ["web"] },
      ],
      FOUNDER,
    );
    expect(claimNext(p, "a", { milestone: "Slice", label: "web" }).task?.key).toBe("KT-3");
    expect(claimNext(p, "a", { milestone: "Slice" }).task?.key).toBe("KT-2");
  });

  it("explains why nothing is claimable", () => {
    expect(claimNext(p, "a").reason).toMatch(/no ready tasks/);
    createTasks(p, [{ title: "x", status: "ready" }, { title: "y", status: "ready" }], FOUNDER);
    block(p, "KT-1", "b", FOUNDER);
    ask(p, "KT-2", "which one?", "a");
    expect(claimNext(p, "a")).toEqual({ task: null, reason: expect.stringMatching(/2 ready, of which 1 blocked, 1 waiting on the founder, 0 waiting on dependencies/) });
  });

  it("skips ready tasks assigned to someone else; the named agent can still claim its own", () => {
    createTasks(
      p,
      [
        { title: "for docs", status: "ready", assignee: "documentation" },
        { title: "for founder", status: "ready", assignee: "founder" },
        { title: "open", status: "ready" },
      ],
      FOUNDER,
    );
    expect(claimNext(p, "development").task?.key).toBe("KT-3");
    expect(claimNext(p, "development")).toEqual({ task: null, reason: expect.stringMatching(/2 ready, .* 2 assigned to someone else/) });
    expect(claimNext(p, "documentation").task).toMatchObject({ key: "KT-1", assignee: "documentation" });
  });

  it("two processes claiming at the same moment never get the same task", async () => {
    const file = freshDb();
    p = makeProject();
    createTasks(p, Array.from({ length: 30 }, (_, i) => ({ title: `t${i}`, status: "ready" as const })), FOUNDER);
    const tsx = path.join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
    const worker = path.join(process.cwd(), "test", "claim-worker.ts");
    const startAt = String(Date.now() + 2500);
    const results = await Promise.all(
      ["alpha", "beta"].map((agent) => run(process.execPath, [tsx, worker, file, p.slug, agent, startAt, "20"], { cwd: process.cwd() })),
    );
    const claimed = results.flatMap((r) => JSON.parse(r.stdout) as (string | null)[]).filter((k): k is string => k != null);
    expect(claimed).toHaveLength(30);
    expect(new Set(claimed).size).toBe(30);
    const holders = listTasks(p, { status: ["in_progress"] }).map((t) => t.assignee);
    expect(new Set(holders)).toEqual(new Set(["alpha", "beta"]));
  }, 60_000);
});

describe("rule 2: lease", () => {
  it("renews on any write by the assignee, goes stale without being released, and only the founder or holder releases", () => {
    createTasks(p, [{ title: "x", status: "ready", criteria: ["works"] }], FOUNDER);
    claimNext(p, "dev");
    expire("KT-1");
    const stale = listTasks(p)[0]!;
    expect(stale.stale).toBe(true);
    expect(stale.staleMinutes).toBeGreaterThanOrEqual(4);
    expect(stale.status).toBe("in_progress");
    expect(stale.assignee).toBe("dev");

    expectError(() => checkCriterion(p, "KT-1", 1, "npm test: 1 passed", "intruder"), "forbidden");
    checkCriterion(p, "KT-1", 1, "npm test: 1 passed", "dev"); // the same agent resumes
    expect(listTasks(p)[0]!.stale).toBe(false);

    expire("KT-1");
    const released = release(p, "KT-1", "agent crashed", FOUNDER);
    expect(released).toMatchObject({ status: "ready", assignee: null, leaseExpiresAt: null });
  });

  it("uses the project's lease length", () => {
    p = updateProject(p.slug, { defaultLeaseMinutes: 5 });
    createTasks(p, [{ title: "x", status: "ready" }], FOUNDER);
    const before = Date.now();
    const { task } = claimNext(p, "dev");
    expect(task!.leaseExpiresAt! - before).toBeLessThanOrEqual(5 * 60_000 + 1000);
  });
});

describe("rule 3: ready means unblocked", () => {
  it("keeps a task with unfinished dependencies unclaimable and reports what it waits on", () => {
    createTasks(
      p,
      [
        { temp_id: "a", title: "dep", status: "ready" },
        { temp_id: "b", title: "needs dep", status: "ready", depends_on: ["a"] },
      ],
      FOUNDER,
    );
    // KT-2 is ranked below KT-1 anyway; move it to the top to prove gating, not ordering
    moveTask(p, "KT-2", "ready", 0);
    expect(listTasks(p).find((t) => t.key === "KT-2")!.waitingOn).toEqual(["KT-1"]);
    expect(claimNext(p, "dev").task?.key).toBe("KT-1");
    expect(claimNext(p, "dev2").task).toBeNull();
    moveTask(p, "KT-1", "done", undefined);
    expect(claimNext(p, "dev2").task?.key).toBe("KT-2");
  });

  it("rejects cycles, including indirect ones and ones inside a batch", () => {
    createTasks(p, [{ title: "a" }, { title: "b" }, { title: "c" }], FOUNDER);
    addDependency(p, "KT-2", "KT-1");
    addDependency(p, "KT-3", "KT-2");
    expectError(() => addDependency(p, "KT-1", "KT-3"), "invalid", /cycle/);
    expectError(() => addDependency(p, "KT-1", "KT-1"), "invalid", /itself/);
    expectError(
      () =>
        createTasks(
          p,
          [
            { temp_id: "x", title: "x", depends_on: ["y"] },
            { temp_id: "y", title: "y", depends_on: ["x"] },
          ],
          FOUNDER,
        ),
      "invalid",
      /cycle/,
    );
    expect(listTasks(p)).toHaveLength(3); // the failed batch rolled back
  });
});

describe("rule 4: submit for review", () => {
  it("refuses until every criterion is checked with evidence", () => {
    createTasks(p, [{ title: "x", status: "ready", criteria: ["one", "two"] }], FOUNDER);
    claimNext(p, "dev");
    checkCriterion(p, "KT-1", 1, "unit test passes", "dev");
    expectError(() => submitForReview(p, "KT-1", "done", "dev"), "conflict", /criteria 2/);
    editCriterion(p, "KT-1", 2, { checked: true }); // founder ticks without evidence: still not enough
    expectError(() => submitForReview(p, "KT-1", "done", "dev"), "conflict", /criteria 2/);
    expectError(() => checkCriterion(p, "KT-1", 2, "  ", "dev"), "invalid");
    checkCriterion(p, "KT-1", 2, "screenshot at shots/2.png", "dev");
    const t = submitForReview(p, "KT-1", "all green", "dev");
    expect(t.status).toBe("in_review");
    expect(t.thread.at(-1)).toMatchObject({ kind: "note", body: "Submitted for review: all green" });
  });

  it("goes straight to done when review isn't required", () => {
    createTasks(p, [{ title: "x", status: "ready", review_required: false }], FOUNDER);
    claimNext(p, "dev");
    expect(submitForReview(p, "KT-1", "ok", "dev").status).toBe("done");
  });
});

describe("rule 5: review", () => {
  function inReview() {
    createTasks(p, [{ title: "x", status: "ready" }], FOUNDER);
    claimNext(p, "dev");
    submitForReview(p, "KT-1", "ready", "dev");
  }

  it("approve moves to done", () => {
    inReview();
    expect(review(p, "KT-1", "approve", "", FOUNDER).status).toBe("done");
  });

  it("request changes moves back to in_progress and the agent reads it once on get_task", () => {
    inReview();
    claimReview(p, "reviewer");
    const t = review(p, "KT-1", "request_changes", "add an empty state", "reviewer");
    expect(t.status).toBe("in_progress");
    expect(t.assignee).toBe("dev");
    expect(getTaskForAgent(p, "KT-1", "dev").unread).toEqual([expect.objectContaining({ kind: "review", body: "Changes requested: add an empty state" })]);
    expect(getTaskForAgent(p, "KT-1", "dev").unread).toEqual([]);
  });

  it("the reviewer must not be the assignee", () => {
    inReview();
    expectError(() => review(p, "KT-1", "approve", "", "dev"), "forbidden", /assignee/);
  });
});

describe("rule 6: questions", () => {
  it("ask sets waiting_on_founder; the founder's answer clears it and resolves the question; the task stays with its agent", () => {
    createTasks(p, [{ title: "x", status: "ready" }], FOUNDER);
    claimNext(p, "dev");
    const asked = ask(p, "KT-1", "Postgres 17 or 18?", "dev");
    expect(asked.waitingOnFounder).toBe(true);
    const answered = answer(p, "KT-1", "18");
    expect(answered.waitingOnFounder).toBe(false);
    expect(answered.thread.find((e) => e.kind === "question")!.resolved).toBe(true);
    expect(answered).toMatchObject({ status: "in_progress", assignee: "dev" });
    expect(getTaskForAgent(p, "KT-1", "dev").unread).toEqual([expect.objectContaining({ kind: "answer", body: "18" })]);
  });
});

describe("rule 7: founder overrides are logged", () => {
  it("logs moves, unchecks and edits with actor and before/after", () => {
    createTasks(p, [{ title: "x", status: "ready", criteria: ["c"] }], FOUNDER);
    claimNext(p, "dev");
    checkCriterion(p, "KT-1", 1, "proof", "dev");
    moveTask(p, "KT-1", "done", undefined);
    editCriterion(p, "KT-1", 1, { checked: false });
    updateTask(p, "KT-1", { title: "renamed", priority: "high" }, FOUNDER);
    const log = getTask(p, "KT-1").activity.filter((a) => a.actor === FOUNDER);
    expect(log.map((a) => a.action)).toEqual(["created", "status", "criterion.unchecked", "updated"]);
    expect(log[1]).toMatchObject({ before: { status: "in_progress", assignee: "dev" }, after: { status: "done" } });
    expect(log[3]).toMatchObject({ before: { title: "x", priority: "none" }, after: { title: "renamed", priority: "high" } });
  });

  it("a criterion-only edit bumps the task's updatedAt", () => {
    createTasks(p, [{ title: "x", criteria: ["c"] }], FOUNDER);
    db().update(tasks).set({ updatedAt: 1 }).where(eq(tasks.projectId, p.id)).run();
    editCriterion(p, "KT-1", 1, { text: "sharper c" });
    expect(getTask(p, "KT-1").updatedAt).toBeGreaterThan(1);
  });

  it("agents can't use founder-only fields", () => {
    createTasks(p, [{ title: "x", status: "ready" }], FOUNDER);
    claimNext(p, "dev");
    expectError(() => updateTask(p, "KT-1", { title: "mine now" }, "dev"), "invalid");
    expect(updateTask(p, "KT-1", { branch: "kt-1-x", commits: ["abc123"] }, "dev")).toMatchObject({ branch: "kt-1-x", commits: ["abc123"] });
  });
});

describe("rule 8: archive, never delete", () => {
  it("archives tasks and the activity log refuses updates and deletes", () => {
    createTasks(p, [{ title: "x" }], FOUNDER);
    updateTask(p, "KT-1", { archived: true }, FOUNDER);
    expect(listTasks(p)).toHaveLength(0);
    expect(listTasks(p, { archived: true })).toHaveLength(1);
    expect(() => db().$client.exec("DELETE FROM activity")).toThrow(/append-only/);
    expect(() => db().$client.exec("UPDATE activity SET actor = 'x'")).toThrow(/append-only/);
  });
});

describe("rule 9: project isolation", () => {
  it("numbers keys per project and never shows one project's tasks in another", () => {
    const other = makeProject("other", "OT");
    createTasks(p, [{ title: "mine", status: "ready", milestone: "M1", labels: ["db"] }], FOUNDER);
    createTasks(other, [{ title: "theirs", status: "ready", milestone: "M1", labels: ["db"] }], FOUNDER);
    expect(listTasks(p).map((t) => t.key)).toEqual(["KT-1"]);
    expect(listTasks(other).map((t) => t.key)).toEqual(["OT-1"]);
    // same names, separate rows
    expect(listMilestones(p)[0]!.id).not.toBe(listMilestones(other)[0]!.id);
    expect(listLabels(p)[0]!.id).not.toBe(listLabels(other)[0]!.id);
    expect(claimNext(other, "dev").task?.key).toBe("OT-1");
    expect(claimNext(other, "dev").task).toBeNull(); // KT-1 is still ready, but not in this project
  });

  it("refuses another project's keys everywhere, including dependencies", () => {
    const other = makeProject("other", "OT");
    createTasks(p, [{ title: "mine" }], FOUNDER);
    createTasks(other, [{ title: "theirs" }], FOUNDER);
    expectError(() => getTask(other, "KT-1"), "not_found");
    expectError(() => updateTask(other, "KT-1", { title: "x" }, FOUNDER), "not_found");
    expectError(() => addDependency(p, "KT-1", "OT-1"), "not_found");
    expectError(() => createTasks(p, [{ title: "x", depends_on: ["OT-1"] }], FOUNDER), "not_found");
    expect(listTasks(p)).toHaveLength(1);
  });

  it("refuses unknown and archived projects", () => {
    expectError(() => activeProject("nope"), "not_found");
    updateProject(p.slug, { archived: true });
    expectError(() => activeProject(p.slug), "forbidden", /archived/);
  });
});
