import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isOutdated, parseAdr, parseDecisions, parseSections } from "@/server/markdown";
import { FOUNDER } from "@/server/services/core";
import { ROOT_WALK_LIMIT, createComment, docView, indexDoc, listDecisions, listDocFeedback, previewRoots, readDoc, refreshDecisions, reindexProject, replyComment } from "@/server/services/docs";
import { projectBySlug } from "@/server/services/projects";
import { createTasks } from "@/server/services/tasks";
import { expectError, freshDb, makeProject } from "./helpers";

const REAL_DECISIONS = path.resolve(process.cwd(), "..", "docs", "spec", "decisions.md");

const DOC = `# Work items

Intro.

## W.1 Item and key

The item stores \`team_id\` and **number**.

### Details

Nested text.

## W.2 Create

Create flow.
`;

let root: string;
const put = (rel: string, content: string) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), content);
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-projects-"));
  process.env.KANBAN_PROJECTS_ROOT = root;
  freshDb();
});

afterEach(() => {
  delete process.env.KANBAN_PROJECTS_ROOT;
});

describe("sections", () => {
  it("slugs headings like GitHub and nests subsections", () => {
    const { title, sections } = parseSections(DOC);
    expect(title).toBe("Work items");
    expect(sections.map((s) => s.anchor)).toEqual(["work-items", "w1-item-and-key", "details", "w2-create"]);
    const w1 = sections[1]!;
    expect(DOC.slice(w1.start, w1.end)).toContain("Nested text.");
    expect(DOC.slice(w1.start, w1.end)).not.toContain("Create flow");
  });
});

describe("doc roots preview", () => {
  it("skips node_modules and .git, finds docs at any depth, and refuses a root too big to walk", () => {
    put("app/docs/a.md", "# A");
    put("app/docs/deep/b.md", "# B");
    put("app/node_modules/pkg/README.md", "# not a doc");
    put("app/.git/x.md", "# not a doc");
    expect(previewRoots(["app/**/*.md"])).toEqual({ count: 2, sample: ["app/docs/a.md", "app/docs/deep/b.md"] });
    expect(previewRoots(["app/docs"]).count).toBe(2);
    for (let i = 0; i <= ROOT_WALK_LIMIT; i++) put(`big/f${i}.txt`, "");
    expectError(() => previewRoots(["big/"]), "invalid", /"big" holds more than 5,000 files/);
    expectError(() => previewRoots(["**/*.md"]), "invalid", /holds more than/); // a half-typed root walks the whole projects folder
  });
});

describe("rule 10: outdated doc comments", () => {
  const doc = { content: DOC, sections: parseSections(DOC).sections };

  it("is current while the anchor exists and the quote is in its section", () => {
    expect(isOutdated({ anchor: "w1-item-and-key", quote: null }, doc)).toBe(false);
    // rendered selection loses the markdown markers
    expect(isOutdated({ anchor: "w1-item-and-key", quote: "stores team_id and number" }, doc)).toBe(false);
  });

  it("is outdated when the anchor is gone", () => {
    expect(isOutdated({ anchor: "w9-gone", quote: null }, doc)).toBe(true);
    expect(isOutdated({ anchor: "w1-item-and-key", quote: null }, null)).toBe(true);
  });

  it("is outdated when the quote no longer appears in that section", () => {
    expect(isOutdated({ anchor: "w1-item-and-key", quote: "Create flow" }, doc)).toBe(true);
  });

  it("decision comments check the decision row", () => {
    const row = (code: string) => (code === "D-001" ? "| D-001 | 2026-10-29 | **AI-native** | x | Accepted |" : null);
    expect(isOutdated({ anchor: "D-001", quote: "AI-native" }, null, row)).toBe(false);
    expect(isOutdated({ anchor: "D-002", quote: null }, null, row)).toBe(true);
  });

  it("recomputes when the file changes on disk, and keeps the comment", () => {
    const p = makeProject("test", "KT", { docRoots: ["repo/docs/spec/**/*.md"] });
    put("repo/docs/spec/05-work.md", DOC);
    reindexProject(p);
    // agents can use a repo-relative suffix
    createComment(p, { path: "docs/spec/05-work.md", anchor: "w2-create", quote: "Create flow", body: "Which flow?" });
    expect(docView(p, "repo/docs/spec/05-work.md").comments[0]!.outdated).toBe(false);
    expect(readDoc(p, "docs/spec/05-work.md", "w2-create").text).toContain("Create flow.");

    put("repo/docs/spec/05-work.md", DOC.replace("## W.2 Create", "## W.2 Make"));
    indexDoc(p, "repo/docs/spec/05-work.md", "repo/docs/spec/**/*.md");
    const [c] = docView(p, "repo/docs/spec/05-work.md").comments;
    expect(c).toMatchObject({ body: "Which flow?", outdated: true });
  });
});

describe("decision tables", () => {
  // the log grows (244 rows when the brief was written), so count the rows instead of hardcoding
  const realCount = () => fs.readFileSync(REAL_DECISIONS, "utf8").split(/\r?\n/).filter((l) => l.startsWith("| D-")).length;

  it("parses every row of the real decision log", () => {
    const { rows, failures } = parseDecisions(fs.readFileSync(REAL_DECISIONS, "utf8"));
    expect(failures).toEqual([]);
    expect(realCount()).toBeGreaterThanOrEqual(244);
    expect(rows).toHaveLength(realCount());
    expect(rows[0]).toMatchObject({ code: "D-001", date: "2026-10-29", status: "Accepted" });
    expect(rows[0]!.title).toMatch(/^AI-native means two things/);
    expect(rows.find((r) => r.code === "D-009")!.status).toBe("Accepted — refined by D-012");
  });

  it("lists rows that fail to parse instead of dropping them", () => {
    const md = ["| ID | Date | Decision | Rationale | Status |", "|---|---|---|---|---|", "| D-001 | 2026-10-29 | **Ok.** | r | Accepted |", "| D-002 | someday | **Bad date** | r | Accepted |", "| D-003 | 2026-10-29 | missing cells |"].join("\n");
    const { rows, failures } = parseDecisions(md);
    expect(rows.map((r) => r.code)).toEqual(["D-001"]);
    expect(failures.map((f) => f.line)).toEqual([4, 5]);
  });

  it("stores the real log's decisions and failures for a table-source project", () => {
    put("pms/docs/spec/decisions.md", fs.readFileSync(REAL_DECISIONS, "utf8"));
    const p = makeProject("kioku", "KIO", { docRoots: ["pms/docs/spec/**/*.md"], decisionSource: { type: "table", path: "pms/docs/spec/decisions.md" } });
    reindexProject(p);
    const { rows, failures } = listDecisions(projectBySlug("kioku"));
    expect(rows).toHaveLength(realCount());
    expect(rows[0]!.path).toBe("pms/docs/spec/decisions.md");
    expect(failures).toEqual([]);
  });
});

const ADR_1 = `# 1. Use SQLite

Date: 2026-01-02

## Status

Accepted

## Context

One founder, one machine.

## Decision

We use SQLite in WAL mode.
`;

const ADR_2 = `---
status: proposed
date: 2026-02-03
---

# Use Drizzle

## Context and Problem Statement

We need typed queries.

## Decision Outcome

Drizzle.
`;

describe("ADR folders", () => {
  it("parses Nygard and MADR files", () => {
    expect(parseAdr("0001-use-sqlite.md", ADR_1, 0)).toMatchObject({ code: "ADR-001", title: "Use SQLite", status: "Accepted", date: "2026-01-02", decision: "We use SQLite in WAL mode.", rationale: "One founder, one machine." });
    expect(parseAdr("0002-use-drizzle.md", ADR_2, 1)).toMatchObject({ code: "ADR-002", title: "Use Drizzle", status: "proposed", date: "2026-02-03", decision: "Drizzle." });
    expect(parseAdr("notes.md", "# Notes", 2)).toMatchObject({ error: expect.stringMatching(/No ADR number/) });
  });

  it("indexes the folder, reports bad files, and anchors comments to the ADR with outdated checks", () => {
    put("side/adr/0001-use-sqlite.md", ADR_1);
    put("side/adr/0002-use-drizzle.md", ADR_2);
    put("side/adr/notes.md", "# Notes");
    put("side/adr/README.md", "# ADRs");
    const p = makeProject("side", "SD", { docRoots: ["side/docs/**/*.md"], decisionSource: { type: "adr", dir: "side/adr" } });
    reindexProject(p);
    const { rows, failures } = listDecisions(projectBySlug("side"));
    expect(rows.map((r) => [r.code, r.path])).toEqual([
      ["ADR-001", "side/adr/0001-use-sqlite.md"],
      ["ADR-002", "side/adr/0002-use-drizzle.md"],
    ]);
    expect(failures).toEqual([expect.objectContaining({ raw: "side/adr/notes.md" })]);

    const c = createComment(p, { path: "side/adr/0001-use-sqlite.md", anchor: "ADR-001", quote: "SQLite in WAL mode", body: "Still true?" });
    expect(c).toMatchObject({ path: "side/adr/0001-use-sqlite.md", outdated: false, heading: "Use SQLite" });
    put("side/adr/0001-use-sqlite.md", ADR_1.replace("WAL mode", "rollback mode"));
    refreshDecisions(projectBySlug("side"));
    expect(listDocFeedback(p)[0]!.outdated).toBe(true);
  });
});

describe("rule 9: docs and comments stay in their project", () => {
  it("reads only the project's docs and refuses another project's comment ids", () => {
    put("a/docs/x.md", DOC);
    put("b/docs/y.md", DOC);
    const a = makeProject("a", "AA", { docRoots: ["a/docs/**/*.md"] });
    const b = makeProject("b", "BB", { docRoots: ["b/docs/**/*.md"] });
    reindexProject(a);
    reindexProject(b);
    expectError(() => readDoc(b, "a/docs/x.md"), "invalid", /doc roots/);
    expectError(() => createTasks(b, [{ title: "t", refs: [{ path: "a/docs/x.md" }] }], FOUNDER), "invalid");
    const c = createComment(a, { path: "a/docs/x.md", anchor: "w2-create", body: "hi" });
    expectError(() => replyComment(b, c.id, "sneaky", "dev"), "not_found");
    expect(listDocFeedback(b)).toEqual([]);
  });
});
