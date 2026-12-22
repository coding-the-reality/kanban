import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { openDb, setDb } from "@/server/db/client";
import { createComment, listDecisions, listDocFeedback, readDoc, reindexProject } from "@/server/services/docs";
import { projectBySlug } from "@/server/services/projects";
import { getTask } from "@/server/services/tasks";
import type { Project } from "@/server/db/schema";

const DRIZZLE = path.join(process.cwd(), "drizzle");
const SPEC = "# Work\n\n## W.1 Item\n\nThe item stores team_id.\n";
const TABLE = "| ID | Date | Decision | Rationale | Status |\n|---|---|---|---|---|\n| D-001 | 2026-10-29 | **Ok.** | r | Accepted |\n";

/** The migrations folder as it was before 0003, so the test can build an old-root database. */
function migrationsBefore(tag: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-mig-"));
  const journal = JSON.parse(fs.readFileSync(path.join(DRIZZLE, "meta", "_journal.json"), "utf8"));
  const cut = journal.entries.findIndex((e: { tag: string }) => e.tag === tag);
  journal.entries = journal.entries.slice(0, cut);
  fs.mkdirSync(path.join(dir, "meta"));
  fs.writeFileSync(path.join(dir, "meta", "_journal.json"), JSON.stringify(journal));
  for (const e of journal.entries) fs.copyFileSync(path.join(DRIZZLE, `${e.tag}.sql`), path.join(dir, `${e.tag}.sql`));
  return dir;
}

afterEach(() => {
  delete process.env.KANBAN_PROJECTS_ROOT;
  delete process.env.KANBAN_MIGRATIONS;
});

it("0003 moves stored paths under the wider projects root", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-root-"));
  fs.mkdirSync(path.join(root, "misc/pms/docs/spec/features"), { recursive: true });
  fs.writeFileSync(path.join(root, "misc/pms/docs/spec/features/05-work.md"), SPEC);
  fs.writeFileSync(path.join(root, "misc/pms/docs/spec/decisions.md"), TABLE);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "kanban-test-")), "kanban.db");

  // before: root = <root>/misc, paths start at pms/
  process.env.KANBAN_PROJECTS_ROOT = path.join(root, "misc");
  process.env.KANBAN_MIGRATIONS = migrationsBefore("0003_projects_root_up_one");
  const old = openDb(file);
  setDb(old);
  // raw insert: the project service selects columns that later migrations add
  const docRoots = ["pms/docs/spec/**/*.md"];
  const decisionSource = { type: "table" as const, path: "pms/docs/spec/decisions.md" };
  const now = Date.now();
  const { lastInsertRowid } = old.$client
    .prepare("INSERT INTO project (slug, name, key_prefix, doc_roots, decision_source, created_at, updated_at) VALUES ('kioku', 'kioku', 'KIO', ?, ?, ?, ?)")
    .run(JSON.stringify(docRoots), JSON.stringify(decisionSource), now, now);
  const p: Project = { id: Number(lastInsertRowid), slug: "kioku", name: "kioku", keyPrefix: "KIO", docRoots, decisionSource, decisionFailures: [], defaultLeaseMinutes: 30, defaultReviewRequired: true, messagesPaused: false, archivedAt: null, createdAt: now, updatedAt: now };
  reindexProject(p);
  // raw for the same reason: the task service writes columns that later migrations add
  const task = old.$client.prepare("INSERT INTO task (project_id, number, title, rank, created_at, updated_at) VALUES (?, 1, 'Work', 'a0', ?, ?)").run(p.id, now, now);
  old.$client.prepare("INSERT INTO ref (task_id, path, anchor, created_at) VALUES (?, 'pms/docs/spec/features/05-work.md', 'w1-item', ?)").run(task.lastInsertRowid, now);
  const t = { key: "KIO-1" };
  createComment(p, { path: "pms/docs/spec/features/05-work.md", anchor: "w1-item", quote: "stores team_id", body: "Why?" });
  old.$client.close();

  // after: root = <root>, the real migrations run on open
  process.env.KANBAN_PROJECTS_ROOT = root;
  delete process.env.KANBAN_MIGRATIONS;
  setDb(openDb(file));
  const moved = projectBySlug("kioku");
  expect(moved.docRoots).toEqual(["misc/pms/docs/spec/**/*.md"]);
  expect(moved.decisionSource).toEqual({ type: "table", path: "misc/pms/docs/spec/decisions.md" });
  reindexProject(moved);

  const ref = getTask(moved, t.key).refs[0]!;
  expect(ref.path).toBe("misc/pms/docs/spec/features/05-work.md");
  expect(readDoc(moved, ref.path, ref.anchor!).text).toContain("stores team_id");
  expect(readDoc(moved, "features/05-work.md", "w1-item").path).toBe(ref.path);
  expect(listDecisions(moved).rows.map((r) => [r.code, r.path])).toEqual([["D-001", "misc/pms/docs/spec/decisions.md"]]);
  expect(listDocFeedback(moved)).toEqual([expect.objectContaining({ path: ref.path, outdated: false })]);
});
