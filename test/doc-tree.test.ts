import { describe, expect, it } from "vitest";
import { buildTree } from "@/components/docs/tree";

describe("buildTree", () => {
  it("drops the shared prefix and nests the rest into folders", () => {
    const tree = buildTree([{ path: "pms/docs/spec/a.md" }, { path: "pms/docs/spec/features/b.md" }, { path: "pms/docs/plan/c.md" }]);
    expect(tree.map((n) => n.name)).toEqual(["spec", "plan"]);
    const spec = tree[0]!;
    expect(spec.children.map((n) => [n.name, !!n.entry])).toEqual([
      ["a.md", true],
      ["features", false],
    ]);
    expect(spec.children[1]!.children[0]!.entry?.path).toBe("pms/docs/spec/features/b.md");
  });

  it("keeps a single file flat and handles an empty list", () => {
    expect(buildTree([{ path: "pms/docs/x.md" }]).map((n) => n.key)).toEqual(["pms/docs/x.md"]);
    expect(buildTree([])).toEqual([]);
  });
});
