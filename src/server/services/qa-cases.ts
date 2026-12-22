import { and, asc, desc, eq, inArray, like, max, or, sql } from "drizzle-orm";
import { z } from "zod";
import { QA_LINK_KINDS, QA_RISKS, activity, qaCases, qaCovers, qaItems, qaLinks, qaResults, qaRuns, tasks, type Activity, type QaCase, type QaResult, type QaRisk } from "../db/schema";
import { FOUNDER, isHuman, fail, logActivity, read, touchAgent, write, type Actor, type Q, type Scope } from "./core";
import { TRACE, assertRead, caseKey, dimensionsOf, itemById, qaEvents, syncInventory } from "./qa-inventory";
import { taskByKey, taskKey } from "./tasks";

// ---------- keys ----------

export function caseByKey(q: Q, p: Scope, key: string): QaCase {
  const m = /^([a-z]{2,5})-T(\d+)$/i.exec(key.trim());
  if (!m) fail("invalid", `"${key}" isn't a test case key (expected ${p.keyPrefix}-T12)`);
  const c = m![1]!.toUpperCase() === p.keyPrefix ? q.select().from(qaCases).where(and(eq(qaCases.projectId, p.id), eq(qaCases.number, Number(m![2])))).get() : undefined;
  if (!c) fail("not_found", `Test case ${key} doesn't exist in ${p.slug}`);
  return c!;
}

/** The verdict that counts: a verifier's fail overrides the executor's pass. */
export const finalVerdict = (r: Pick<QaResult, "verdict" | "verifyVerdict">): QaResult["verdict"] => (r.verifyVerdict === "fail" ? "fail" : r.verdict);

// ---------- duplicate detection ----------

const STOP = new Set("a an and are as at be by for from has in is it its of on or that the then this to was were when with user page click".split(" "));
const stem = (t: string) => t.replace(/(ing|ed|es|s)$/, "");
export const tokens = (s: string): string[] => (s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((t) => t.length > 1 && !STOP.has(t)).map(stem);
export const caseText = (c: { title: string; steps: string[]; expected: string }): string => [c.title, ...c.steps, c.expected].join(" ");

/**
 * Cosine similarity of TF-IDF vectors against every case in the corpus; returns the closest few at or above `min`.
 * shortcut: in-memory over the project's cases, fine for a few thousand; move to FTS5 or embeddings past that.
 */
export function rankSimilar(corpus: { id: number; text: string }[], text: string, min = 0.5): { id: number; score: number }[] {
  const docs = corpus.map((d) => ({ id: d.id, toks: tokens(d.text) }));
  const mine = tokens(text);
  const df = new Map<string, number>();
  for (const d of [...docs.map((x) => x.toks), mine]) for (const t of new Set(d)) df.set(t, (df.get(t) ?? 0) + 1);
  const n = docs.length + 1;
  const vec = (toks: string[]) => {
    const v = new Map<string, number>();
    for (const t of toks) v.set(t, (v.get(t) ?? 0) + 1);
    for (const [t, tf] of v) v.set(t, tf * (Math.log((n + 1) / ((df.get(t) ?? 0) + 1)) + 1));
    return v;
  };
  const norm = (v: Map<string, number>) => Math.sqrt([...v.values()].reduce((s, x) => s + x * x, 0)) || 1;
  const a = vec(mine);
  const na = norm(a);
  return docs
    .map((d) => {
      const b = vec(d.toks);
      let dot = 0;
      for (const [t, x] of a) dot += x * (b.get(t) ?? 0);
      return { id: d.id, score: Math.round((dot / (na * norm(b))) * 100) / 100 };
    })
    .filter((s) => s.score >= min)
    .sort((x, y) => y.score - x.score)
    .slice(0, 5);
}

// ---------- create ----------

export const coverInput = z.object({
  item: z.number().int().describe("Inventory item id (from qa_slice)"),
  dimensions: z.array(z.string()).optional().describe("Dimensions this case covers for that item; omit for a doc section (it is traced)"),
});

export const caseInput = z.object({
  temp_id: z.string().optional().describe("Temporary id other cases in this batch can reference"),
  title: z.string().trim().min(1).max(255),
  domain: z.string().trim().min(1).max(60),
  risk: z.enum(QA_RISKS).optional().describe("Default: the highest risk among the covered items"),
  preconditions: z.string().max(5000).optional(),
  steps: z.array(z.string().trim().min(1).max(2000)).min(1).max(60),
  expected: z.string().trim().min(1).max(5000),
  covers: z.array(coverInput).min(1).max(60),
  requires: z.array(z.string()).optional().describe("Cases (keys or temp_ids) whose end state this case starts from; it is blocked when they fail"),
  journey_steps: z.array(z.string()).optional().describe("For an end-to-end journey case: its step cases in order"),
  related: z.array(z.string()).optional(),
});
export type CaseInput = z.infer<typeof caseInput>;

const issues = (e: z.ZodError) => e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");

/** Inserts covers after checking each item exists, the dimension applies, and the caller read the section at its current hash. */
function insertCovers(q: Q, p: Scope, caseId: number, covers: z.infer<typeof coverInput>[], actor: Actor): QaRisk[] {
  const risks: QaRisk[] = [];
  for (const c of covers) {
    const item = itemById(q, p, c.item);
    if (item.archivedAt) fail("invalid", `Item ${item.id} (${item.name}) was removed from the inventory`);
    const dims = item.kind === "section" ? [TRACE] : (c.dimensions ?? []);
    if (!dims.length) fail("invalid", `Name the dimensions this case covers for ${item.kind} item ${item.id} (${dimensionsOf(item.kind).join(", ")})`);
    for (const d of dims) if (!dimensionsOf(item.kind).includes(d)) fail("invalid", `${d} doesn't apply to ${item.kind} item ${item.id} (use ${dimensionsOf(item.kind).join(", ")})`);
    assertRead(q, p, actor, item);
    for (const d of dims) q.insert(qaCovers).values({ caseId, itemId: item.id, dimension: d, hash: item.kind === "section" ? item.hash : null }).onConflictDoNothing().run();
    risks.push(item.risk);
  }
  return risks;
}

const highest = (rs: QaRisk[]): QaRisk => QA_RISKS.find((r) => rs.includes(r)) ?? "medium";

function addLink(q: Q, p: Scope, from: number, to: number, kind: (typeof QA_LINK_KINDS)[number], position = 0): void {
  if (from === to) fail("invalid", "A case can't link to itself");
  if (kind === "sets_up") {
    // to must not already (transitively) set up from, or claims would wait on each other forever
    const edges = q.select({ from: qaLinks.fromCaseId, to: qaLinks.toCaseId }).from(qaLinks).where(eq(qaLinks.kind, "sets_up")).all();
    const stack = [to];
    const seen = new Set<number>();
    while (stack.length) {
      const cur = stack.pop()!;
      if (cur === from) fail("invalid", "That setup link would create a cycle");
      if (seen.has(cur)) continue;
      seen.add(cur);
      for (const e of edges) if (e.from === cur) stack.push(e.to);
    }
  }
  q.insert(qaLinks).values({ fromCaseId: from, toCaseId: to, kind, position }).onConflictDoNothing().run();
}

export interface CreatedCase {
  key: string;
  title: string;
  status: QaCase["status"];
  duplicates: { key: string; title: string; score: number }[];
}

/** create_test_cases: one transaction. A case that looks like an existing one is a draft until resolve_duplicate. */
export function createTestCases(p: Scope, inputs: CaseInput[], actor: Actor): CreatedCase[] {
  const parsed = z.array(caseInput).min(1).max(200).safeParse(inputs);
  if (!parsed.success) fail("invalid", issues(parsed.error));
  syncInventory(p);
  return write(
    (q) => {
      const existing = q.select().from(qaCases).where(and(eq(qaCases.projectId, p.id), inArray(qaCases.status, ["active", "draft"]))).all();
      const corpus = existing.map((c) => ({ id: c.id, text: caseText(c) }));
      const titles = new Map(existing.map((c) => [c.id, { key: caseKey(p, c.number), title: c.title }]));
      const temp = new Map<string, number>();
      let next = (q.select({ n: max(qaCases.number) }).from(qaCases).where(eq(qaCases.projectId, p.id)).get()?.n ?? 0) + 1;
      const out: (CreatedCase & { id: number })[] = [];
      for (const input of parsed.data!) {
        const similar = rankSimilar(corpus, caseText(input));
        const row = q
          .insert(qaCases)
          .values({
            projectId: p.id,
            number: next++,
            title: input.title,
            domain: input.domain,
            risk: input.risk ?? "medium",
            preconditions: input.preconditions ?? "",
            steps: input.steps,
            expected: input.expected,
            status: similar.length ? "draft" : "active",
            candidates: similar.map((s) => s.id),
            createdBy: actor,
          })
          .returning()
          .get();
        const risks = insertCovers(q, p, row.id, input.covers, actor);
        if (!input.risk) q.update(qaCases).set({ risk: highest(risks) }).where(eq(qaCases.id, row.id)).run();
        if (input.temp_id) {
          if (temp.has(input.temp_id)) fail("invalid", `temp_id "${input.temp_id}" is used twice`);
          temp.set(input.temp_id, row.id);
        }
        const key = caseKey(p, row.number);
        logActivity(q, p.id, null, actor, "qa.case.created", null, { case: key, title: row.title, status: row.status, duplicates: similar.map((s) => titles.get(s.id)!.key) });
        out.push({ id: row.id, key, title: row.title, status: row.status, duplicates: similar.map((s) => ({ ...titles.get(s.id)!, score: s.score })) });
        corpus.push({ id: row.id, text: caseText(input) });
        titles.set(row.id, { key, title: row.title });
      }
      const ref = (r: string) => temp.get(r) ?? caseByKey(q, p, r).id;
      parsed.data!.forEach((input, i) => {
        const me = out[i]!.id;
        for (const r of input.requires ?? []) addLink(q, p, ref(r), me, "sets_up");
        (input.journey_steps ?? []).forEach((r, pos) => addLink(q, p, me, ref(r), "step", pos + 1));
        for (const r of input.related ?? []) addLink(q, p, me, ref(r), "related");
      });
      touchAgent(q, p.id, actor);
      return out.map(({ id: _id, ...c }) => c);
    },
    qaEvents(p),
  );
}

/** A draft either folds into the case it duplicates (its covers move there) or is confirmed distinct. */
export function resolveDuplicate(p: Scope, key: string, duplicateOf: string | null, reason: string, actor: Actor): CaseDetail {
  const why = z.string().trim().min(3, "Say why").max(2000).safeParse(reason);
  if (!why.success) fail("invalid", why.error.issues[0]!.message);
  return write(
    (q) => {
      const c = caseByKey(q, p, key);
      if (c.status !== "draft") fail("conflict", `${key} is ${c.status}, not a draft`);
      if (duplicateOf) {
        const target = caseByKey(q, p, duplicateOf);
        if (target.id === c.id || target.status !== "active") fail("invalid", `${duplicateOf} must be another active case`);
        for (const cv of q.select().from(qaCovers).where(eq(qaCovers.caseId, c.id)).all()) q.insert(qaCovers).values({ ...cv, caseId: target.id }).onConflictDoNothing().run();
        // move the draft's links to the survivor; a link the survivor already has is dropped, not a key clash
        const mine = q.select().from(qaLinks).where(or(eq(qaLinks.fromCaseId, c.id), eq(qaLinks.toCaseId, c.id))).all();
        for (const l of mine) {
          const moved = { ...l, fromCaseId: l.fromCaseId === c.id ? target.id : l.fromCaseId, toCaseId: l.toCaseId === c.id ? target.id : l.toCaseId };
          if (moved.fromCaseId !== moved.toCaseId) q.insert(qaLinks).values(moved).onConflictDoNothing().run();
        }
        q.delete(qaLinks).where(or(eq(qaLinks.fromCaseId, c.id), eq(qaLinks.toCaseId, c.id))).run();
        q.update(qaCases).set({ status: "duplicate", duplicateOf: target.id, candidates: [] }).where(eq(qaCases.id, c.id)).run();
      } else q.update(qaCases).set({ status: "active", candidates: [] }).where(eq(qaCases.id, c.id)).run();
      logActivity(q, p.id, null, actor, duplicateOf ? "qa.case.folded_as_duplicate" : "qa.case.kept_distinct", { case: key, status: "draft" }, { case: key, status: duplicateOf ? "duplicate" : "active", duplicateOf: duplicateOf?.toUpperCase() ?? null, reason: why.data });
      touchAgent(q, p.id, actor);
      return caseDetail(p, key, isHuman(actor), q);
    },
    qaEvents(p),
  );
}

// ---------- edit ----------

export const casePatch = z
  .object({
    title: z.string().trim().min(1).max(255),
    domain: z.string().trim().min(1).max(60),
    risk: z.enum(QA_RISKS),
    preconditions: z.string().max(5000),
    steps: z.array(z.string().trim().min(1).max(2000)).min(1).max(60),
    expected: z.string().trim().min(1).max(5000),
    covers: z.array(coverInput).min(1).max(60).describe("Replaces the case's covers"),
    confirm: z.boolean().describe("You re-read the changed sections and the case still holds: clears suspect covers"),
    retire: z.boolean().describe("The behaviour is gone; the case stops counting"),
  })
  .partial();

/** Content edits bump the version: runs execute the version they snapshotted, and the gate calls older results stale. */
export function updateTestCase(p: Scope, key: string, patch: z.input<typeof casePatch>, actor: Actor): CaseDetail {
  const parsed = casePatch.strict().safeParse(patch);
  if (!parsed.success) fail("invalid", issues(parsed.error));
  const d = parsed.data!;
  syncInventory(p);
  return write(
    (q) => {
      const c = caseByKey(q, p, key);
      if (c.status === "duplicate" || c.status === "retired") fail("conflict", `${key} is ${c.status}`);
      const content = (["title", "preconditions", "steps", "expected"] as const).filter((k) => d[k] !== undefined && JSON.stringify(d[k]) !== JSON.stringify(c[k]));
      const set: Partial<QaCase> = {};
      for (const k of content) Object.assign(set, { [k]: d[k] });
      if (content.length) set.version = c.version + 1;
      if (d.domain !== undefined) set.domain = d.domain;
      if (d.risk !== undefined) set.risk = d.risk;
      if (d.retire) set.status = "retired";
      if (d.covers) {
        q.delete(qaCovers).where(eq(qaCovers.caseId, c.id)).run();
        insertCovers(q, p, c.id, d.covers, actor);
      }
      if (d.confirm) {
        for (const cv of q.select().from(qaCovers).where(eq(qaCovers.caseId, c.id)).all()) {
          const item = itemById(q, p, cv.itemId);
          if (item.kind !== "section" || cv.hash === item.hash) continue;
          assertRead(q, p, actor, item);
          q.update(qaCovers).set({ hash: item.hash }).where(and(eq(qaCovers.caseId, c.id), eq(qaCovers.itemId, item.id), eq(qaCovers.dimension, cv.dimension))).run();
        }
      }
      if (Object.keys(set).length) q.update(qaCases).set(set).where(eq(qaCases.id, c.id)).run();
      logActivity(q, p.id, null, actor, "qa.case.updated", { case: key, version: c.version }, { case: key, ...set, covers: d.covers ? d.covers.length : undefined, confirmed: d.confirm || undefined });
      touchAgent(q, p.id, actor);
      return caseDetail(p, key, isHuman(actor), q);
    },
    qaEvents(p),
  );
}

export const linkInput = z.object({
  from: z.string(),
  to: z.string(),
  kind: z.enum(QA_LINK_KINDS).describe("sets_up: to starts from the state from leaves; step: from is a journey and to its step at `position`; related"),
  position: z.number().int().min(1).optional().describe("For step links: the step's place in the journey (the same case may sit at several positions)"),
  remove: z.boolean().optional().describe("Remove the link; for a step with a position, only that position"),
});

export function linkCases(p: Scope, links: z.input<typeof linkInput>[], actor: Actor): { linked: number } {
  const parsed = z.array(linkInput).min(1).max(500).safeParse(links);
  if (!parsed.success) fail("invalid", issues(parsed.error));
  return write(
    (q) => {
      for (const l of parsed.data!) {
        const from = caseByKey(q, p, l.from).id;
        const to = caseByKey(q, p, l.to).id;
        if (l.remove) q.delete(qaLinks).where(and(eq(qaLinks.fromCaseId, from), eq(qaLinks.toCaseId, to), eq(qaLinks.kind, l.kind), ...(l.position != null ? [eq(qaLinks.position, l.position)] : []))).run();
        else addLink(q, p, from, to, l.kind, l.position ?? 0);
        logActivity(q, p.id, null, actor, l.remove ? "qa.link.removed" : "qa.link.added", null, { case: l.from.toUpperCase(), to: l.to.toUpperCase(), kind: l.kind });
      }
      touchAgent(q, p.id, actor);
      return { linked: parsed.data!.length };
    },
    qaEvents(p),
  );
}

/** Founder: make a case a hidden holdout with a known verdict (optionally the known defect a fail should link to). */
export function setCanary(p: Scope, key: string, v: { canary: boolean; verdict?: "pass" | "fail"; defect?: string | null }, actor: Actor = FOUNDER): CaseDetail {
  if (!isHuman(actor)) fail("forbidden", "Only the founder sets canaries");
  return write(
    (q) => {
      const c = caseByKey(q, p, key);
      if (v.canary && c.status !== "active") fail("conflict", `${key} is ${c.status}: only active cases are run, so only they can be canaries`);
      const set = { canary: v.canary, canaryVerdict: v.canary ? (v.verdict ?? "fail") : null, canaryDefectTaskId: v.canary && v.defect ? taskByKey(q, p, v.defect).id : null };
      q.update(qaCases).set(set).where(eq(qaCases.id, c.id)).run();
      logActivity(q, p.id, null, actor, v.canary ? "qa.case.canary_set" : "qa.case.canary_removed", { case: key, canary: c.canary }, { case: key, canary: set.canary, verdict: set.canaryVerdict });
      return caseDetail(p, key, true, q);
    },
    qaEvents(p),
  );
}

// ---------- read models ----------

export interface CaseRow {
  key: string;
  title: string;
  domain: string;
  risk: QaRisk;
  status: QaCase["status"];
  version: number;
  covers: number;
  suspect: boolean;
  lastVerdict: QaResult["verdict"] | null;
  canary?: boolean;
}

/** Section covers written against an older section hash, per case id. */
function suspectIds(q: Q, p: Scope): Set<number> {
  const rows = q
    .select({ caseId: qaCovers.caseId })
    .from(qaCovers)
    .innerJoin(qaItems, eq(qaItems.id, qaCovers.itemId))
    .where(and(eq(qaItems.projectId, p.id), eq(qaItems.kind, "section"), sql`${qaCovers.hash} IS NOT ${qaItems.hash}`))
    .all();
  return new Set(rows.map((r) => r.caseId));
}

export function listCases(p: Scope, filter: { domain?: string; status?: QaCase["status"]; text?: string } = {}, founder = false, q: Q = read()): CaseRow[] {
  const rows = q.select().from(qaCases).where(eq(qaCases.projectId, p.id)).orderBy(asc(qaCases.number)).all();
  const counts = new Map<number, number>();
  for (const r of q.select({ caseId: qaCovers.caseId }).from(qaCovers).innerJoin(qaCases, eq(qaCases.id, qaCovers.caseId)).where(eq(qaCases.projectId, p.id)).all()) counts.set(r.caseId, (counts.get(r.caseId) ?? 0) + 1);
  const suspect = suspectIds(q, p);
  const last = new Map<number, QaResult["verdict"]>();
  for (const r of q.select({ caseId: qaResults.caseId, verdict: qaResults.verdict, verifyVerdict: qaResults.verifyVerdict }).from(qaResults).innerJoin(qaRuns, eq(qaRuns.id, qaResults.runId)).where(eq(qaRuns.projectId, p.id)).orderBy(asc(qaResults.id)).all()) last.set(r.caseId, finalVerdict(r));
  const text = filter.text?.trim().toLowerCase();
  return rows
    .filter((c) => (!filter.domain || c.domain === filter.domain) && (!filter.status || c.status === filter.status) && (!text || c.title.toLowerCase().includes(text) || caseKey(p, c.number).toLowerCase() === text))
    .map((c) => ({
      key: caseKey(p, c.number),
      title: c.title,
      domain: c.domain,
      risk: c.risk,
      status: c.status,
      version: c.version,
      covers: counts.get(c.id) ?? 0,
      suspect: suspect.has(c.id),
      lastVerdict: last.get(c.id) ?? null,
      ...(founder ? { canary: c.canary } : {}),
    }));
}

export interface Journey {
  key: string;
  title: string;
  lastVerdict: CaseRow["lastVerdict"];
  steps: { key: string; title: string; lastVerdict: CaseRow["lastVerdict"] }[];
}

/** Every journey case with its steps in order, for the journey map. */
export function listJourneys(p: Scope, q: Q = read()): Journey[] {
  const ids = new Map(q.select({ id: qaCases.id, number: qaCases.number }).from(qaCases).where(eq(qaCases.projectId, p.id)).all().map((c) => [c.id, caseKey(p, c.number)]));
  const rows = new Map(listCases(p, {}, true, q).map((r) => [r.key, r]));
  const links = q.select().from(qaLinks).where(and(eq(qaLinks.kind, "step"), inArray(qaLinks.fromCaseId, [...ids.keys(), -1]))).orderBy(asc(qaLinks.position)).all();
  const out = new Map<string, Journey>();
  for (const l of links) {
    const j = rows.get(ids.get(l.fromCaseId)!);
    const s = rows.get(ids.get(l.toCaseId)!);
    if (!j || !s || j.status !== "active") continue;
    const entry = out.get(j.key) ?? { key: j.key, title: j.title, lastVerdict: j.lastVerdict, steps: [] };
    entry.steps.push({ key: s.key, title: s.title, lastVerdict: s.lastVerdict });
    out.set(j.key, entry);
  }
  return [...out.values()].sort((a, b) => Number(a.key.slice(a.key.lastIndexOf("T") + 1)) - Number(b.key.slice(b.key.lastIndexOf("T") + 1)));
}

export interface CaseDetail extends CaseRow {
  preconditions: string;
  steps: string[];
  expected: string;
  createdBy: string;
  duplicateOf: string | null;
  candidates: { key: string; title: string }[];
  targets: { item: number; name: string; kind: string; dimension: string; path: string | null; anchor: string | null; detail: string; suspect: boolean }[];
  links: { setUpBy: string[]; setsUp: string[]; steps: string[]; journeys: string[]; related: string[] };
  results: { run: number; build: string; verdict: QaResult["verdict"]; final: QaResult["verdict"]; executor: string | null; verifier: string | null; verifyVerdict: string | null; evidence: string | null; notes: string | null; defect: string | null; at: number | null }[];
  canaryVerdict?: string | null;
  canaryDefect?: string | null;
  activity: Activity[];
}

export function caseDetail(p: Scope, key: string, founder = false, q: Q = read()): CaseDetail {
  const c = caseByKey(q, p, key);
  const [row] = listCases(p, { text: caseKey(p, c.number) }, true, q).filter((r) => r.key === caseKey(p, c.number));
  const keyOf = (id: number) => {
    const x = q.select({ number: qaCases.number }).from(qaCases).where(eq(qaCases.id, id)).get();
    return x ? caseKey(p, x.number) : "?";
  };
  const links = q.select().from(qaLinks).where(or(eq(qaLinks.fromCaseId, c.id), eq(qaLinks.toCaseId, c.id))).orderBy(asc(qaLinks.position)).all();
  const pick = (kind: string, dir: "from" | "to") => links.filter((l) => l.kind === kind && (dir === "from" ? l.fromCaseId === c.id : l.toCaseId === c.id)).map((l) => keyOf(dir === "from" ? l.toCaseId : l.fromCaseId));
  const covers = q
    .select({ item: qaItems.id, name: qaItems.name, kind: qaItems.kind, path: qaItems.path, anchor: qaItems.anchor, detail: qaItems.detail, itemHash: qaItems.hash, dimension: qaCovers.dimension, hash: qaCovers.hash })
    .from(qaCovers)
    .innerJoin(qaItems, eq(qaItems.id, qaCovers.itemId))
    .where(eq(qaCovers.caseId, c.id))
    .all();
  const results = q
    .select({ r: qaResults, run: qaRuns.number, build: qaRuns.build, defect: tasks.number })
    .from(qaResults)
    .innerJoin(qaRuns, eq(qaRuns.id, qaResults.runId))
    .leftJoin(tasks, eq(tasks.id, qaResults.defectTaskId))
    .where(eq(qaResults.caseId, c.id))
    .orderBy(desc(qaResults.id))
    .all();
  const k = caseKey(p, c.number);
  const defectKey = c.canaryDefectTaskId ? q.select({ n: tasks.number }).from(tasks).where(eq(tasks.id, c.canaryDefectTaskId)).get() : undefined;
  const { canary: _c, ...base } = row!;
  return {
    ...(founder ? row! : base),
    preconditions: c.preconditions,
    steps: c.steps,
    expected: c.expected,
    createdBy: c.createdBy,
    duplicateOf: c.duplicateOf ? keyOf(c.duplicateOf) : null,
    candidates: c.candidates.map((id) => ({ key: keyOf(id), title: q.select({ t: qaCases.title }).from(qaCases).where(eq(qaCases.id, id)).get()?.t ?? "" })),
    targets: covers.map(({ itemHash, hash, ...cv }) => ({ ...cv, suspect: cv.kind === "section" && hash !== itemHash })),
    links: { setUpBy: pick("sets_up", "to"), setsUp: pick("sets_up", "from"), steps: pick("step", "from"), journeys: [...new Set(pick("step", "to"))].sort((a, b) => Number(a.slice(a.lastIndexOf("T") + 1)) - Number(b.slice(b.lastIndexOf("T") + 1))), related: [...pick("related", "from"), ...pick("related", "to")] },
    results: results.map(({ r, run, build, defect }) => ({
      run,
      build,
      verdict: r.verdict,
      final: finalVerdict(r),
      executor: r.executor,
      verifier: r.verifier,
      verifyVerdict: r.verifyVerdict,
      evidence: r.evidence,
      notes: r.notes,
      defect: defect != null ? taskKey(p, defect) : null,
      at: r.executedAt,
    })),
    ...(founder ? { canaryVerdict: c.canaryVerdict, canaryDefect: defectKey ? taskKey(p, defectKey.n) : null } : {}),
    activity: q
      .select()
      .from(activity)
      .where(and(eq(activity.projectId, p.id), like(activity.action, "qa.%"), or(sql`json_extract(${activity.after}, '$.case') = ${k}`, sql`json_extract(${activity.before}, '$.case') = ${k}`)))
      .orderBy(asc(activity.id))
      .all(),
  };
}
