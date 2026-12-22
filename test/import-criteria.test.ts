import { beforeEach, describe, expect, it } from "vitest";
import type { Project } from "@/server/db/schema";
import { createTasks, getTask, listTasks, type CreateTaskInput } from "@/server/services/tasks";
import { freshDb, makeProject } from "./helpers";

let p: Project;

beforeEach(() => {
  freshDb();
  p = makeProject();
});

describe("create_tasks imports criteria already met", () => {
  it("stores a checked criterion with evidence and who ticked it, next to a plain one", () => {
    const [card] = createTasks(p, [{ title: "Done work", status: "done", criteria: [{ text: "A", checked: true, evidence: "E" }, "B"] }], "importer");
    const t = getTask(p, card!.key);
    expect(t.criteria.map(({ position, text, checked, evidence, checkedBy }) => ({ position, text, checked, evidence, checkedBy }))).toEqual([
      { position: 1, text: "A", checked: true, evidence: "E", checkedBy: "importer" },
      { position: 2, text: "B", checked: false, evidence: null, checkedBy: null },
    ]);
    expect(card!.criteriaDone).toBe(1);
    expect(t.activity.filter((a) => a.action === "criterion.checked")).toMatchObject([{ actor: "importer", after: { position: 1, checked: true, evidence: "E" } }]);
  });

  it("refuses the whole batch when a checked criterion has no evidence, naming the task and criterion", () => {
    const batch: CreateTaskInput[] = [{ title: "Fine" }, { title: "Bad", criteria: ["x", { text: "A", checked: true, evidence: "  " }] }];
    expect(() => createTasks(p, batch, "importer")).toThrow('Task 2 ("Bad"): criterion 2 is checked but has no evidence');
    expect(() => createTasks(p, [{ title: "Bad", criteria: [{ text: "A", checked: true }] }], "importer")).toThrow(/criterion 1 is checked/);
    expect(listTasks(p)).toEqual([]);
  });

  it("keeps plain string criteria unchecked, as before", () => {
    const [card] = createTasks(p, [{ title: "T", criteria: ["one", "two"] }, { title: "U", criteria: [{ text: "obj, unchecked" }] }], "importer");
    expect(getTask(p, card!.key).criteria.map((c) => [c.text, c.checked, c.evidence, c.checkedBy])).toEqual([
      ["one", false, null, null],
      ["two", false, null, null],
    ]);
    expect(getTask(p, "KT-2").criteria[0]).toMatchObject({ text: "obj, unchecked", checked: false, checkedBy: null });
  });

  it("takes a 200-task batch with 1 to 16 checked criteria each", () => {
    const batch = Array.from({ length: 200 }, (_, i): CreateTaskInput => ({
      title: `t${i}`,
      status: "done",
      criteria: Array.from({ length: (i % 16) + 1 }, (_, j) => ({ text: `c${j}`, checked: true, evidence: `proof ${i}.${j}` })),
    }));
    const cards = createTasks(p, batch, "importer");
    expect(cards).toHaveLength(200);
    expect(cards.every((c, i) => c.criteriaDone === (i % 16) + 1 && c.criteriaTotal === c.criteriaDone)).toBe(true);
  });
});
