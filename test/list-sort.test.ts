import { describe, expect, it } from "vitest";
import { sortTasks } from "@/components/list/sort";
import type { TaskCard } from "@/server/services/tasks";

const card = (key: string, over: Partial<TaskCard> = {}): TaskCard =>
  ({ key, title: key, status: "ready", priority: "none", assignee: null, milestone: null, updatedAt: 0, ...over }) as TaskCard;

describe("sortTasks", () => {
  it("sorts keys numerically, not as text", () => {
    const keys = sortTasks([card("KIO-10"), card("KIO-9"), card("KIO-100")], { key: "key", dir: "asc" }).map((t) => t.key);
    expect(keys).toEqual(["KIO-9", "KIO-10", "KIO-100"]);
  });

  it("keeps empty values last in both directions", () => {
    const tasks = [card("A-1"), card("A-2", { assignee: "dev" }), card("A-3", { assignee: "alice" })];
    expect(sortTasks(tasks, { key: "assignee", dir: "asc" }).map((t) => t.key)).toEqual(["A-3", "A-2", "A-1"]);
    expect(sortTasks(tasks, { key: "assignee", dir: "desc" }).map((t) => t.key)).toEqual(["A-2", "A-3", "A-1"]);
  });

  it("orders priority urgent first and leaves the input untouched", () => {
    const tasks = [card("A-1", { priority: "low" }), card("A-2", { priority: "urgent" }), card("A-3")];
    expect(sortTasks(tasks, { key: "priority", dir: "asc" }).map((t) => t.key)).toEqual(["A-2", "A-1", "A-3"]);
    expect(tasks.map((t) => t.key)).toEqual(["A-1", "A-2", "A-3"]);
  });
});
