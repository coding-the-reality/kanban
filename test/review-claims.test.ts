import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET } from "@/app/api/events/route";
import { db } from "@/server/db/client";
import { tasks, type Project } from "@/server/db/schema";
import { subscribe, type BoardEvent, type TaskEvent } from "@/server/events";
import { FOUNDER } from "@/server/services/core";
import { createTasks, getTask, moveTask, updateTask } from "@/server/services/tasks";
import { addNote, claimNext, claimReview, expireReviews, releaseReview, review, submitForReview } from "@/server/services/workflow";
import { expectError, freshDb, makeProject } from "./helpers";

let p: Project;
let seen: BoardEvent[];
let stop: () => void;

beforeEach(() => {
  freshDb();
  p = makeProject();
  seen = [];
  stop = subscribe((e) => seen.push(e));
});
afterEach(() => stop());

const taskEvents = (key: string) => seen.filter((e): e is TaskEvent => e.type === "task" && e.key === key);

/** n tasks coded by "dev" and submitted, each with the given labels. */
function submitted(n: number, labels: string[][] = []) {
  createTasks(p, Array.from({ length: n }, (_, i) => ({ title: `t${i}`, status: "ready" as const, labels: labels[i] })), FOUNDER);
  for (let i = 1; i <= n; i++) {
    claimNext(p, "dev");
    submitForReview(p, `KT-${i}`, "done", "dev");
  }
}

function expireReview(key: string) {
  db()
    .update(tasks)
    .set({ reviewLeaseExpiresAt: Date.now() - 60_000 })
    .where(and(eq(tasks.projectId, p.id), eq(tasks.number, Number(key.split("-")[1]))))
    .run();
}

describe("task events carry the task's state", () => {
  it("submit_for_review emits status in_review with statusChanged true; a note after it doesn't change status", () => {
    submitted(1, [["web"]]);
    expect(taskEvents("KT-1").at(-1)).toMatchObject({ status: "in_review", statusChanged: true, labels: ["web"], reviewer: null, archived: false });
    claimReview(p, "rev");
    addNote(p, "KT-1", "looking", "rev");
    expect(taskEvents("KT-1").at(-1)).toMatchObject({ status: "in_review", statusChanged: false, reviewer: "rev" });
  });

  it("a task sent back and resubmitted enters in_review again", () => {
    submitted(1);
    claimReview(p, "rev");
    review(p, "KT-1", "request_changes", "fix it", "rev");
    expect(taskEvents("KT-1").at(-1)).toMatchObject({ status: "in_progress", statusChanged: true, reviewer: null });
    submitForReview(p, "KT-1", "fixed", "dev");
    expect(taskEvents("KT-1").at(-1)).toMatchObject({ status: "in_review", statusChanged: true });
  });
});

describe("claim_review", () => {
  it("two reviewers get different tasks, by priority then column order, never their own", () => {
    submitted(3);
    updateTask(p, "KT-3", { priority: "urgent" }, FOUNDER);
    expect(claimReview(p, "rev-a").task?.key).toBe("KT-3");
    expect(claimReview(p, "rev-b").task?.key).toBe("KT-1");
    expect(claimReview(p, "dev").reason).toBe("Nothing to review: 3 in review, of which 2 claimed by another reviewer, 1 coded by you");
    expect(getTask(p, "KT-3")).toMatchObject({ assignee: "dev", reviewer: "rev-a" });
  });

  it("only the claiming reviewer gives the verdict; the founder overrides; the claim ends either way", () => {
    submitted(2);
    expectError(() => review(p, "KT-1", "approve", "", "rev-b"), "forbidden", /claim_review first/);
    claimReview(p, "rev-a");
    expectError(() => review(p, "KT-1", "approve", "", "rev-b"), "forbidden", /claimed by rev-a/);
    expect(review(p, "KT-1", "approve", "lgtm", "rev-a")).toMatchObject({ status: "done", reviewer: null });
    claimReview(p, "rev-a");
    expect(review(p, "KT-2", "approve", "", FOUNDER)).toMatchObject({ status: "done", reviewer: null });
  });

  it("filters by label and honours exclusions", () => {
    submitted(2, [["web"], ["api"]]);
    expect(claimReview(p, "rev", { label: "api" }).task?.key).toBe("KT-2");
    expect(claimReview(p, "rev2", { excludeLabels: ["web"] }).reason).toBe("Nothing to review: 2 in review, of which 1 claimed by another reviewer, 0 coded by you, 1 excluded by label web");
  });

  it("an expired lease frees the task: the sweep clears it and wakes in_review watchers", () => {
    submitted(1);
    claimReview(p, "rev-a");
    expireReview("KT-1");
    expect(expireReviews()).toBe(1);
    expect(taskEvents("KT-1").at(-1)).toMatchObject({ status: "in_review", statusChanged: false, reviewer: null, reviewOpened: true });
    expect(getTask(p, "KT-1").activity.at(-1)).toMatchObject({ actor: "rev-a", action: "review.expired" });
    expect(claimReview(p, "rev-b").task?.key).toBe("KT-1");
  });

  it("an expired lease is claimable even before the sweep runs; a note renews it", () => {
    submitted(1);
    claimReview(p, "rev-a");
    expireReview("KT-1");
    addNote(p, "KT-1", "still on it", "rev-a");
    expect(claimReview(p, "rev-b").task).toBeNull();
    expireReview("KT-1");
    expect(claimReview(p, "rev-b").task?.key).toBe("KT-1");
  });

  it("release_review gives it back; only the reviewer or the founder can", () => {
    submitted(1);
    claimReview(p, "rev-a");
    expectError(() => releaseReview(p, "KT-1", "no", "rev-b"), "forbidden");
    expect(releaseReview(p, "KT-1", "out of time", "rev-a").reviewer).toBeNull();
    expect(taskEvents("KT-1").at(-1)).toMatchObject({ reviewOpened: true });
  });

  it("moving a task out of in_review drops its reviewer", () => {
    submitted(1);
    claimReview(p, "rev-a");
    expect(moveTask(p, "KT-1", "in_progress").reviewer).toBeNull();
  });
});

describe("GET /api/events filters", () => {
  /** Opens the stream, runs `act`, and returns the data lines that arrived. */
  async function stream(query: string, act: () => void = () => {}): Promise<TaskEvent[]> {
    const ctrl = new AbortController();
    const res = await GET(new Request(`http://x/api/events${query}`, { signal: ctrl.signal }));
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    act();
    ctrl.abort();
    let text = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      text += new TextDecoder().decode(value);
    }
    return text.split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));
  }

  it("sends the unclaimed backlog first, then only tasks entering in_review with a matching label", async () => {
    submitted(3, [["web"], ["api"], ["web"]]);
    claimReview(p, "rev", { label: "web" }); // KT-1 is held, so it's not in the backlog
    createTasks(p, [{ title: "new web", status: "ready", labels: ["web"] }, { title: "new api", status: "ready", labels: ["api"] }], FOUNDER);
    const got = await stream("?project=test&status=in_review&label=web,db", () => {
      claimNext(p, "dev2");
      addNote(p, "KT-4", "progress", "dev2"); // noise: no status change
      submitForReview(p, "KT-4", "done", "dev2");
      claimNext(p, "dev2");
      submitForReview(p, "KT-5", "done", "dev2"); // api: filtered out
      releaseReview(p, "KT-1", "busy", "rev"); // up for grabs again
    });
    expect(got.map((e) => e.key)).toEqual(["KT-3", "KT-4", "KT-1"]);
  });

  it("archived tasks never match", async () => {
    submitted(1);
    const got = await stream("?project=test&status=in_review", () => updateTask(p, "KT-1", { archived: true }, FOUNDER));
    expect(got.map((e) => e.key)).toEqual(["KT-1"]); // the backlog only
  });

  it("no params: every event, as before; bad params are refused", async () => {
    const got = await stream("", () => createTasks(p, [{ title: "x" }], FOUNDER));
    expect(got.some((e) => e.type === "task")).toBe(true);
    expect((await GET(new Request("http://x/api/events?project=test&status=nope"))).status).toBe(400);
    expect((await GET(new Request("http://x/api/events?status=in_review"))).status).toBe(400);
    expect((await GET(new Request("http://x/api/events?project=missing&status=in_review"))).status).toBe(404);
  });
});
