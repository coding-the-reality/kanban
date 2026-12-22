import fs from "node:fs";
import path from "node:path";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  COMMENT_KINDS,
  decisions,
  docCommentReplies,
  docComments,
  docs,
  projects,
  refs,
  tasks,
  type DecisionFailure,
  type DecisionSource,
  type DocComment,
  type DocCommentReply,
  type DocSection,
  type Project,
} from "../db/schema";
import { DECISION_CODE, isOutdated, parseAdr, parseDecisions, parseSections, sectionText, sha1, type ParsedDecision } from "../markdown";
import type { BoardEvent } from "../events";
import { FOUNDER, isHuman, ServiceError, fail, logActivity, read, touchAgent, write, type Actor, type Q, type Scope } from "./core";
import { globBase, hasGlob, matchesRoots, normalizeRel, resolveDocPath } from "./docpaths";
import { listProjects, projectsRoot } from "./projects";
import { createTasks, taskByKey, taskKey, type TaskCard } from "./tasks";

const toPosix = (p: string) => p.split(path.sep).join("/");
const abs = (rel: string) => path.join(projectsRoot(), rel);
const SKIP = /(^|\/)(node_modules|\.git)(\/|$)/;

const docEvents = (p: Scope, rel: string): BoardEvent[] => [
  { type: "doc", project: p.slug, path: rel },
  { type: "comments", project: p.slug, path: rel },
];

/**
 * Files under `base` (relative to the projects root), never descending into node_modules or .git.
 * Stops with an error past `limit` entries: the walk is synchronous, and a root like `mkt/` on a
 * Windows bind mount can hold hundreds of thousands of files, which would freeze the whole board.
 */
function walk(base: string, limit: number): string[] {
  const out: string[] = [];
  const stack = [base === "." ? "" : base];
  let seen = 0;
  while (stack.length) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(abs(dir), { withFileTypes: true });
    } catch {
      continue; // unreadable or gone mid-walk
    }
    for (const e of entries) {
      if (++seen > limit) fail("invalid", `"${base}" holds more than ${limit.toLocaleString("en")} files. Narrow the root to the docs folder, e.g. ${base === "." ? "" : `${base}/`}docs/**/*.md`);
      if (e.name === "node_modules" || e.name === ".git") continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) stack.push(rel);
      else out.push(rel);
    }
  }
  return out;
}

/** Files under the given roots, relative to the projects root. A directory root takes its .md files. `limit` caps each root's walk. */
export function listDocFiles(roots: string[], limit = Infinity): { path: string; root: string }[] {
  const found = new Map<string, string>();
  for (const root of roots) {
    const base = hasGlob(root) ? globBase(root) : root.replace(/\/$/, "");
    let entries: string[];
    try {
      entries = fs.statSync(abs(base)).isDirectory() ? walk(base, limit) : [base];
    } catch (e) {
      if (e instanceof ServiceError) throw e;
      continue; // root doesn't exist (yet)
    }
    for (const rel of entries) {
      if (SKIP.test(rel) || found.has(rel)) continue;
      if (!hasGlob(root) && rel !== base && !rel.endsWith(".md")) continue;
      if (matchesRoots(rel, [root])) found.set(rel, root);
    }
  }
  return [...found].map(([p, root]) => ({ path: p, root })).sort((a, b) => a.path.localeCompare(b.path));
}

// ---------- indexing ----------

/** (Re)indexes one doc of one project from disk. Returns false when the content hash is unchanged. */
export function indexDoc(p: Scope, rel: string, root: string): boolean {
  let content: string;
  try {
    content = fs.readFileSync(abs(rel), "utf8");
  } catch {
    removeDoc(p, rel);
    return true;
  }
  const hash = sha1(content);
  const existing = read().select({ hash: docs.contentHash }).from(docs).where(and(eq(docs.projectId, p.id), eq(docs.path, rel))).get();
  if (existing?.hash === hash) return false;
  const { title, sections } = parseSections(content);
  const row = { projectId: p.id, path: rel, root, title: title ?? path.posix.basename(rel, ".md"), contentHash: hash, sections, indexedAt: Date.now() };
  write((q) => q.insert(docs).values(row).onConflictDoUpdate({ target: [docs.projectId, docs.path], set: row }).run(), docEvents(p, rel));
  return true;
}

export function removeDoc(p: Scope, rel: string): void {
  write((q) => q.delete(docs).where(and(eq(docs.projectId, p.id), eq(docs.path, rel))).run(), docEvents(p, rel));
}

function adrFiles(dir: string): string[] {
  try {
    return fs
      .readdirSync(abs(dir))
      .filter((f) => f.toLowerCase().endsWith(".md") && !/^(readme|index|template)/i.test(f))
      .sort();
  } catch {
    return [];
  }
}

/** Reads the project's decision source from disk and replaces its stored decisions. */
export function refreshDecisions(p: Pick<Project, "id" | "slug" | "decisionSource">): void {
  const src = p.decisionSource;
  let rows: (ParsedDecision & { path: string })[] = [];
  let failures: DecisionFailure[] = [];
  if (src.type === "table") {
    try {
      const parsed = parseDecisions(fs.readFileSync(abs(src.path), "utf8"));
      rows = parsed.rows.map((r) => ({ ...r, path: src.path }));
      failures = parsed.failures;
    } catch {
      failures = [{ line: 0, raw: src.path, error: "Decision table file not found" }];
    }
  } else if (src.type === "adr") {
    const seen = new Set<string>();
    for (const f of adrFiles(src.dir)) {
      const rel = path.posix.join(src.dir, f);
      const r = parseAdr(f, fs.readFileSync(abs(rel), "utf8"), rows.length);
      if ("error" in r) failures.push({ ...r, raw: rel });
      else if (seen.has(r.code)) failures.push({ line: 1, raw: rel, error: `${r.code} appears twice` });
      else {
        seen.add(r.code);
        rows.push({ ...r, path: rel });
      }
    }
  }
  write(
    (q) => {
      q.delete(decisions).where(eq(decisions.projectId, p.id)).run();
      for (const r of rows) {
        q.insert(decisions)
          .values({ projectId: p.id, code: r.code, title: r.title, status: r.status, date: r.date, path: r.path, decision: r.decision, rationale: r.rationale, raw: r.rawRow, position: r.position })
          .run();
      }
      q.update(projects).set({ decisionFailures: failures }).where(eq(projects.id, p.id)).run();
    },
    [{ type: "comments", project: p.slug, path: "" }, { type: "settings" }],
  );
}

/** Is `rel` part of this decision source (the table file, or a .md in the ADR folder)? */
export function inDecisionSource(src: DecisionSource, rel: string): boolean {
  if (src.type === "table") return rel === src.path;
  if (src.type === "adr") return path.posix.dirname(rel) === src.dir.replace(/\/$/, "") && rel.toLowerCase().endsWith(".md");
  return false;
}

/** Full reindex of one project against its current roots; drops docs that left the roots. */
export function reindexProject(p: Project): { indexed: number } {
  const files = listDocFiles(p.docRoots);
  const keep = new Set(files.map((f) => f.path));
  for (const f of files) indexDoc(p, f.path, f.root);
  for (const d of read().select({ path: docs.path }).from(docs).where(eq(docs.projectId, p.id)).all()) if (!keep.has(d.path)) removeDoc(p, d.path);
  refreshDecisions(p);
  return { indexed: files.length };
}

/** Watcher callback: a file under the projects root changed (or was removed). Only unarchived projects care. */
export function onFileChanged(rel: string): void {
  for (const p of listProjects()) {
    const root = matchesRoots(rel, p.docRoots);
    if (root && (hasGlob(root) || rel.endsWith(".md") || rel === root)) indexDoc(p, rel, root);
    if (inDecisionSource(p.decisionSource, rel)) refreshDecisions(p);
  }
}

/** Paths (relative to the projects root) the watcher polls: every unarchived project's root bases and decision sources. */
export function watchTargets(): string[] {
  const out = new Set<string>();
  for (const p of listProjects()) {
    for (const r of p.docRoots) out.add(hasGlob(r) ? globBase(r) : r.replace(/\/$/, ""));
    if (p.decisionSource.type === "table") out.add(p.decisionSource.path);
    if (p.decisionSource.type === "adr") out.add(p.decisionSource.dir.replace(/\/$/, ""));
  }
  return [...out].sort();
}

/**
 * A root whose folder holds more than this (node_modules and .git not counted) is refused in Settings: it is almost
 * always a half-typed path. The walk is synchronous and a Windows bind mount reads ~3,000 entries a second, so this
 * bounds the stall to about 2 s. shortcut: a real docs tree bigger than this is refused too; make the walk async if one turns up.
 */
export const ROOT_WALK_LIMIT = 5_000;

/** Settings preview: how many files a set of roots would index. */
export function previewRoots(roots: string[]): { count: number; sample: string[] } {
  const files = listDocFiles(roots.map((r) => normalizeRel(r)), ROOT_WALK_LIMIT);
  return { count: files.length, sample: files.slice(0, 10).map((f) => f.path) };
}

// ---------- reading ----------

interface LoadedDoc {
  content: string;
  sections: DocSection[];
  title: string;
  root: string;
}

function loadDoc(q: Q, p: Scope, rel: string): LoadedDoc | null {
  const row = q.select().from(docs).where(and(eq(docs.projectId, p.id), eq(docs.path, rel))).get();
  if (!row) return null;
  try {
    const content = fs.readFileSync(abs(rel), "utf8");
    // the watcher may lag the disk by a poll; recompute sections if the file moved on
    const sections = sha1(content) === row.contentHash ? row.sections : parseSections(content).sections;
    return { content, sections, title: row.title, root: row.root };
  } catch {
    return null;
  }
}

export interface DocTreeEntry {
  path: string;
  title: string;
  root: string;
  openComments: number;
}

export function docTree(p: Scope): DocTreeEntry[] {
  const q = read();
  const open = q.select({ path: docComments.path }).from(docComments).where(and(eq(docComments.projectId, p.id), eq(docComments.status, "open"))).all();
  return q
    .select({ path: docs.path, title: docs.title, root: docs.root })
    .from(docs)
    .where(eq(docs.projectId, p.id))
    .orderBy(asc(docs.path))
    .all()
    .map((d) => ({ ...d, openComments: open.filter((o) => o.path === d.path).length }));
}

/** read_doc: one section (or the whole doc) as markdown. Only this project's indexed docs can be read. */
export function readDoc(p: Scope, rel: string, anchor?: string): { path: string; anchor: string | null; heading: string | null; text: string } {
  const q = read();
  const docPath = resolveDocPath(q, p, rel);
  const doc = loadDoc(q, p, docPath);
  if (!doc) fail("not_found", `${docPath} isn't an indexed doc of ${p.slug}`);
  if (!anchor) return { path: docPath, anchor: null, heading: doc!.title, text: doc!.content };
  const a = anchor.replace(/^#/, "");
  const text = sectionText(doc!.content, doc!.sections, a);
  if (text == null) {
    const near = doc!.sections.map((s) => s.anchor).filter((s) => s.includes(a.slice(0, 6))).slice(0, 5);
    fail("not_found", `${docPath} has no section #${a}${near.length ? `. Close matches: ${near.join(", ")}` : ""}`);
  }
  return { path: docPath, anchor: a, heading: doc!.sections.find((s) => s.anchor === a)!.heading, text: text! };
}

export interface CommentView extends DocComment {
  outdated: boolean;
  replies: DocCommentReply[];
  taskKey: string | null;
  heading: string | null;
}

function commentViews(q: Q, p: Scope, rows: DocComment[]): CommentView[] {
  if (!rows.length) return [];
  const replies = q.select().from(docCommentReplies).where(inArray(docCommentReplies.commentId, rows.map((r) => r.id))).orderBy(asc(docCommentReplies.id)).all();
  const taskIds = rows.map((r) => r.taskId).filter((x): x is number => x != null);
  const keys = new Map(taskIds.length ? q.select({ id: tasks.id, n: tasks.number }).from(tasks).where(inArray(tasks.id, taskIds)).all().map((t) => [t.id, taskKey(p, t.n)]) : []);
  const decs = new Map(q.select({ code: decisions.code, raw: decisions.raw, title: decisions.title }).from(decisions).where(eq(decisions.projectId, p.id)).all().map((d) => [d.code, d]));
  const docsCache = new Map<string, LoadedDoc | null>();
  return rows.map((c) => {
    if (!docsCache.has(c.path)) docsCache.set(c.path, loadDoc(q, p, c.path));
    const doc = docsCache.get(c.path)!;
    return {
      ...c,
      outdated: isOutdated(c, doc, (code) => decs.get(code)?.raw ?? null),
      replies: replies.filter((r) => r.commentId === c.id),
      taskKey: c.taskId != null ? (keys.get(c.taskId) ?? null) : null,
      heading: doc?.sections.find((s) => s.anchor === c.anchor)?.heading ?? decs.get(c.anchor)?.title ?? null,
    };
  });
}

export interface DocView {
  path: string;
  title: string;
  content: string;
  sections: DocSection[];
  comments: CommentView[];
  backlinks: Record<string, { key: string; title: string; status: string }[]>;
}

export function docView(p: Scope, rel: string): DocView {
  const q = read();
  const docPath = resolveDocPath(q, p, rel);
  const doc = loadDoc(q, p, docPath);
  if (!doc) fail("not_found", `${docPath} isn't an indexed doc of ${p.slug}`);
  const comments = commentViews(q, p, q.select().from(docComments).where(and(eq(docComments.projectId, p.id), eq(docComments.path, docPath))).orderBy(desc(docComments.id)).all());
  const links = q
    .select({ anchor: refs.anchor, number: tasks.number, title: tasks.title, status: tasks.status })
    .from(refs)
    .innerJoin(tasks, eq(tasks.id, refs.taskId))
    .where(and(eq(tasks.projectId, p.id), eq(refs.path, docPath), isNull(tasks.archivedAt)))
    .all();
  const backlinks: DocView["backlinks"] = {};
  for (const l of links) {
    const a = l.anchor ?? "";
    backlinks[a] = [...(backlinks[a] ?? []), { key: taskKey(p, l.number), title: l.title, status: l.status }];
  }
  return { path: docPath, title: doc!.title, content: doc!.content, sections: doc!.sections, comments, backlinks };
}

// ---------- comments ----------

export const newCommentInput = z.object({
  path: z.string().trim().min(1),
  anchor: z.string().trim().min(1),
  quote: z.string().trim().max(5000).optional().nullable(),
  body: z.string().trim().min(1, "Write a comment").max(20_000),
  kind: z.enum(COMMENT_KINDS).default("comment"),
});

/** Where a comment lands: a decision (its source file + code) or a section of an indexed doc of this project. */
function commentTarget(q: Q, p: Scope, rel: string, anchor: string): string {
  if (DECISION_CODE.test(anchor)) {
    const d = q.select({ path: decisions.path }).from(decisions).where(and(eq(decisions.projectId, p.id), eq(decisions.code, anchor))).get();
    if (!d) fail("not_found", `${p.slug} has no decision ${anchor}`);
    return d!.path;
  }
  const docPath = resolveDocPath(q, p, rel);
  if (!loadDoc(q, p, docPath)) fail("not_found", `${docPath} isn't an indexed doc of ${p.slug}`);
  return docPath;
}

export function createComment(p: Scope, input: z.input<typeof newCommentInput>, author: Actor = FOUNDER): CommentView {
  const r = newCommentInput.safeParse(input);
  if (!r.success) fail("invalid", r.error.issues[0]!.message);
  const c = r.data!;
  return write(
    (q) => {
      const docPath = commentTarget(q, p, c.path, c.anchor);
      const row = q.insert(docComments).values({ projectId: p.id, path: docPath, anchor: c.anchor, quote: c.quote || null, body: c.body, kind: c.kind, author }).returning().get();
      logActivity(q, p.id, null, author, "doc_comment.created", null, { id: row.id, path: docPath, anchor: c.anchor, kind: c.kind });
      return commentViews(q, p, [row])[0]!;
    },
    (v) => [{ type: "comments", project: p.slug, path: v.path }],
  );
}

/** Comment ids are global, so lookups always check the project (rule 9). */
function commentById(q: Q, p: Scope, id: number): DocComment {
  const c = q.select().from(docComments).where(and(eq(docComments.id, id), eq(docComments.projectId, p.id))).get();
  if (!c) fail("not_found", `Doc comment ${id} doesn't exist in ${p.slug}`);
  return c!;
}

export function replyComment(p: Scope, id: number, body: string, author: Actor): CommentView {
  const b = z.string().trim().min(1, "Write a reply").max(20_000).safeParse(body);
  if (!b.success) fail("invalid", b.error.issues[0]!.message);
  return write(
    (q) => {
      const c = commentById(q, p, id);
      // the founder's own replies don't need to show up in their Inbox
      q.insert(docCommentReplies).values({ commentId: id, author, body: b.data!, seenAt: isHuman(author) ? Date.now() : null }).run();
      logActivity(q, p.id, null, author, "doc_comment.replied", null, { id, path: c.path });
      touchAgent(q, p.id, author);
      return commentViews(q, p, [commentById(q, p, id)])[0]!;
    },
    (v) => [{ type: "comments", project: p.slug, path: v.path }],
  );
}

export function setCommentStatus(p: Scope, id: number, status: "open" | "resolved", actor: Actor, note?: string): CommentView {
  return write(
    (q) => {
      const c = commentById(q, p, id);
      if (note?.trim()) q.insert(docCommentReplies).values({ commentId: id, author: actor, body: note.trim(), seenAt: isHuman(actor) ? Date.now() : null }).run();
      q.update(docComments).set({ status }).where(eq(docComments.id, id)).run();
      logActivity(q, p.id, null, actor, status === "resolved" ? "doc_comment.resolved" : "doc_comment.reopened", { id, status: c.status }, { id, status });
      touchAgent(q, p.id, actor);
      return commentViews(q, p, [commentById(q, p, id)])[0]!;
    },
    (v) => [{ type: "comments", project: p.slug, path: v.path }],
  );
}

/** Inbox "seen" for agent replies; the Inbox spans projects, so this does too. */
export function markRepliesSeen(ids: number[]): void {
  if (!ids.length) return;
  const affected = read()
    .select({ slug: projects.slug, path: docComments.path })
    .from(docCommentReplies)
    .innerJoin(docComments, eq(docComments.id, docCommentReplies.commentId))
    .innerJoin(projects, eq(projects.id, docComments.projectId))
    .where(inArray(docCommentReplies.id, ids))
    .all();
  write(
    (q) => q.update(docCommentReplies).set({ seenAt: Date.now() }).where(inArray(docCommentReplies.id, ids)).run(),
    affected.map((a) => ({ type: "comments" as const, project: a.slug, path: a.path })),
  );
}

/** "Make task": a backlog task with a ref to the comment's section. */
export function commentToTask(p: Scope, id: number, actor: Actor = FOUNDER): TaskCard {
  const q0 = read();
  const c = commentById(q0, p, id);
  if (c.taskId) fail("conflict", "This comment already has a task");
  const [view] = commentViews(q0, p, [c]);
  const firstLine = c.body.split("\n")[0]!.slice(0, 200);
  const body = [c.quote ? `> ${c.quote.replace(/\n/g, "\n> ")}` : "", c.body, `From a doc comment on \`${c.path}#${c.anchor}\`.`].filter(Boolean).join("\n\n");
  // decision files outside the doc roots can't be refs; the body still names them
  const isDoc = !!loadDoc(q0, p, c.path);
  const [card] = createTasks(p, [{ title: firstLine, body, refs: isDoc ? [{ path: c.path, anchor: c.anchor, label: view?.heading ?? c.anchor }] : [] }], actor);
  write(
    (q) => {
      q.update(docComments).set({ taskId: taskByKey(q, p, card!.key).id }).where(eq(docComments.id, id)).run();
      logActivity(q, p.id, null, actor, "doc_comment.task", null, { id, task: card!.key });
    },
    [{ type: "comments", project: p.slug, path: c.path }],
  );
  return card!;
}

export function listDocFeedback(p: Scope, filter: { status?: "open" | "resolved"; path?: string } = {}): CommentView[] {
  const q = read();
  const conds = [eq(docComments.projectId, p.id)];
  if (filter.status) conds.push(eq(docComments.status, filter.status));
  if (filter.path) conds.push(eq(docComments.path, resolveDocPath(q, p, filter.path)));
  return commentViews(q, p, q.select().from(docComments).where(and(...conds)).orderBy(asc(docComments.id)).all());
}

// ---------- decisions ----------

export interface DecisionRow {
  code: string;
  title: string;
  status: string;
  date: string;
  decision: string;
  rationale: string;
  path: string;
  openComments: number;
}

export function listDecisions(p: Pick<Project, "id" | "decisionSource" | "decisionFailures">): { source: DecisionSource; rows: DecisionRow[]; failures: DecisionFailure[] } {
  const q = read();
  const open = q.select({ anchor: docComments.anchor }).from(docComments).where(and(eq(docComments.projectId, p.id), eq(docComments.status, "open"))).all();
  const rows = q
    .select()
    .from(decisions)
    .where(eq(decisions.projectId, p.id))
    .orderBy(asc(decisions.position))
    .all()
    .map((d) => ({
      code: d.code,
      title: d.title,
      status: d.status,
      date: d.date,
      decision: d.decision,
      rationale: d.rationale,
      path: d.path,
      openComments: open.filter((o) => o.anchor === d.code).length,
    }));
  // failures live on the project row, which callers may hold from before the last refresh
  const failures = q.select({ f: projects.decisionFailures }).from(projects).where(eq(projects.id, p.id)).get()?.f ?? p.decisionFailures;
  return { source: p.decisionSource, rows, failures };
}

/** One decision's source text and its comment thread (comments anchor on the code). */
export function decisionDetail(p: Scope, code: string): { raw: string; comments: CommentView[] } {
  const q = read();
  const d = q.select({ raw: decisions.raw }).from(decisions).where(and(eq(decisions.projectId, p.id), eq(decisions.code, code))).get();
  if (!d) fail("not_found", `${p.slug} has no decision ${code}`);
  const rows = q.select().from(docComments).where(and(eq(docComments.projectId, p.id), eq(docComments.anchor, code))).orderBy(desc(docComments.id)).all();
  return { raw: d!.raw, comments: commentViews(q, p, rows) };
}
