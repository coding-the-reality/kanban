import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Project } from "@/server/db/schema";
import { subscribe, type BoardEvent } from "@/server/events";
import type { Notice } from "@/server/notices";
import { FOUNDER } from "@/server/services/core";
import { createTasks, updateTask } from "@/server/services/tasks";
import { addNote, claimNext } from "@/server/services/workflow";
import { freshDb, makeProject } from "./helpers";

let p: Project;
let seen: Notice[][];
let stop: () => void;

beforeEach(() => {
  freshDb();
  p = makeProject();
  seen = [];
  stop = subscribe((e: BoardEvent) => e.type === "notices" && seen.push(e.items));
});
afterEach(() => stop());

describe("notices", () => {
  it("one notice per task per write, with the actor, a readable body and a link", () => {
    createTasks(p, [{ title: "Fix login", status: "ready" }], FOUNDER);
    claimNext(p, "dev");
    addNote(p, "KT-1", "ran tests,\n 42 passed", "dev");
    updateTask(p, "KT-1", { priority: "high", title: "Fix login page" }, FOUNDER);
    const [created, claimed, noted, updated] = seen;
    expect(created).toEqual([expect.objectContaining({ project: p.slug, key: "KT-1", actor: FOUNDER, title: "KT-1 Fix login", body: "created", href: `/p/${p.slug}/t/KT-1` })]);
    expect(claimed![0]!).toMatchObject({ actor: "dev", body: "claimed" });
    expect(noted![0]!.body).toBe("note: ran tests, 42 passed");
    expect(updated![0]!.body).toBe("changed title, priority");
  });

  it("a bulk write is grouped, not one notice per row", () => {
    createTasks(p, Array.from({ length: 30 }, (_, i) => ({ title: `t${i}` })), "planner");
    expect(seen).toHaveLength(1);
    expect(seen[0]).toHaveLength(30); // one per task: each links to its own card
    expect(seen[0]!.every((n) => n.actor === "planner")).toBe(true);
  });
});
