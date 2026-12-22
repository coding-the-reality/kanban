import { describe, expect, it } from "vitest";
import { group, moveLocal } from "@/components/board/move";

const t = (key: string, status: string) => ({ key, status });
const keys = (cols: Record<string, { key: string }[]>) => Object.fromEntries(Object.entries(cols).map(([s, l]) => [s, l.map((c) => c.key)]));

describe("board optimistic move", () => {
  const cols = group(["ready", "done"], [t("A", "ready"), t("B", "ready"), t("C", "ready"), t("D", "done")]);

  it("reorders inside a column (index excludes the moved card)", () => {
    expect(keys(moveLocal(cols, "A", "ready", 2))).toEqual({ ready: ["B", "C", "A"], done: ["D"] });
    expect(keys(moveLocal(cols, "C", "ready", 0))).toEqual({ ready: ["C", "A", "B"], done: ["D"] });
  });

  it("moves across columns, clamps the index and sets the status", () => {
    const next = moveLocal(cols, "B", "done", 99);
    expect(keys(next)).toEqual({ ready: ["A", "C"], done: ["D", "B"] });
    expect(next.done!.at(-1)!.status).toBe("done");
    expect(keys(moveLocal(cols, "B", "done", "end"))).toEqual(keys(next));
  });

  it("leaves the input untouched and ignores unknown keys", () => {
    moveLocal(cols, "A", "done", 0);
    expect(keys(cols)).toEqual({ ready: ["A", "B", "C"], done: ["D"] });
    expect(moveLocal(cols, "ZZ", "done", 0)).toBe(cols);
  });
});
