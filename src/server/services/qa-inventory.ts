import fs from "node:fs";
import path from "node:path";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import {
  QA_DEFAULTS,
  QA_ITEM_KINDS,
  QA_RISKS,
  docs,
  qaConfig,
  qaCases,
  qaCovers,
  qaItems,
  qaReads,
  qaSlices,
  qaWaivers,
  tasks,
  type QaItem,
  type QaItemKind,
  type QaRisk,
  type QaSettings,
} from "../db/schema";
import { parseSections, sha1 } from "../markdown";
import { FOUNDER, isHuman, fail, logActivity, read, touchAgent, write, type Actor, type Q, type Scope } from "./core";
import { matchesRoots, normalizeRel } from "./docpaths";
import { projectsRoot } from "./projects";
import { insertTasks, type TaskCard } from "./tasks";

export const qaEvents = (p: Scope) => [{ type: "qa" as const, project: p.slug }];

// ---------- what "covered" means per kind of item ----------

/** Test dimensions and the item kinds they apply to (HTSM-style coverage outline). */
export const QA_DIMENSIONS: Record<string, { label: string; kinds: QaItemKind[] }> = {
  happy_path: { label: "Happy path", kinds: ["screen", "route", "endpoint", "entity", "role", "setting", "integration", "other"] },
  validation: { label: "Validation & boundaries", kinds: ["screen", "endpoint", "entity", "setting"] },
  states: { label: "Empty, loading & error states", kinds: ["screen"] },
  permissions: { label: "Permissions", kinds: ["screen", "route", "endpoint", "entity", "role"] },
  transitions: { label: "State transitions", kinds: ["entity"] },
  persistence: { label: "Persistence (reload, second session)", kinds: ["screen", "entity", "setting"] },
  concurrency: { label: "Concurrency & double submit", kinds: ["screen", "endpoint", "entity"] },
  journey: { label: "Part of an end-to-end journey", kinds: ["screen", "route"] },
  accessibility: { label: "Accessibility", kinds: ["screen"] },
  responsive: { label: "Responsive layout", kinds: ["screen"] },
  ux: { label: "UX & copy", kinds: ["screen"] },
  performance: { label: "Performance", kinds: ["screen", "endpoint"] },
  security: { label: "Security hygiene", kinds: ["route", "endpoint", "role", "integration"] },
  resilience: { label: "Failure handling", kinds: ["endpoint", "integration"] },
};
/** A doc section's single cell: traced to at least one case, or waived as informational. */
export const TRACE = "trace";

export const dimensionsOf = (kind: QaItemKind): string[] => (kind === "section" ? [TRACE] : Object.keys(QA_DIMENSIONS).filter((d) => QA_DIMENSIONS[d]!.kinds.includes(kind)));

export const RISK_WEIGHT: Record<QaRisk, number> = { critical: 8, high: 4, medium: 2, low: 1 };

// ---------- doc sections -> inventory ----------

/** Sections with text of their own (container headings are skipped), hashed over that text only. */
export function ownSections(md: string): { anchor: string; heading: string; hash: string; start: number; end: number }[] {
  const { sections } = parseSections(md);
  return sections.flatMap((s, i) => {
    const next = sections[i + 1];
    const own = md.slice(s.start, next && next.start < s.end ? next.start : s.end);
    const nl = own.indexOf("\n");
    if (nl < 0 || !own.slice(nl + 1).trim()) return [];
    return [{ anchor: s.anchor, heading: s.heading, hash: sha1(own), start: s.start, end: s.end }];
  });
}

/** "misc/pms/docs/spec/features/05-work.md" -> "work"; README/index take their folder's name. */
export function defaultDomain(rel: string): string {
  const parts = rel.split("/");
  let base = parts.at(-1)!.replace(/\.md$/i, "");
  if (/^(readme|index)$/i.test(base) && parts.length > 1) base = parts.at(-2)!;
  return base.replace(/^[\d._-]+/, "").toLowerCase() || base.toLowerCase();
}

const readFile = (rel: string): string | null => {
  try {
    return fs.readFileSync(path.join(/*turbopackIgnore: true*/ projectsRoot(), rel), "utf8");
  } catch {
    return null;
  }
};

type Own = ReturnType<typeof ownSections>;
const g = globalThis as unknown as { __qaOwn?: Map<string, { hash: string; own: Own }> };
const ownCache = (g.__qaOwn ??= new Map());

function ownOf(projectId: number, rel: string, contentHash: string): Own {
  const k = `${projectId}:${rel}`;
  const hit = ownCache.get(k);
  if (hit?.hash === contentHash) return hit.own;
  const md = readFile(rel);
  const own = md == null ? [] : ownSections(md);
  ownCache.set(k, { hash: contentHash, own });
  return own;
}

/** Brings the project's section items in line with its doc index: new sections in, changed ones rehashed, gone or excluded ones archived. */
export function syncInventory(p: Scope): void {
  const q = read();
  const { exclude } = qaSettings(p, q);
  const want = new Map<string, { path: string; anchor: string; heading: string; hash: string }>();
  for (const d of q.select({ path: docs.path, hash: docs.contentHash }).from(docs).where(eq(docs.projectId, p.id)).all()) {
    if (matchesRoots(d.path, exclude)) continue;
    for (const s of ownOf(p.id, d.path, d.hash)) want.set(`${d.path}#${s.anchor}`, { path: d.path, anchor: s.anchor, heading: s.heading, hash: s.hash });
  }
  const have = q.select().from(qaItems).where(and(eq(qaItems.projectId, p.id), eq(qaItems.kind, "section"))).all();
  const byName = new Map(have.map((i) => [i.name, i]));
  const inserts = [...want].filter(([n]) => !byName.has(n));
  const updates = have.filter((i) => {
    const w = want.get(i.name);
    return w && (w.hash !== i.hash || w.heading !== i.detail || i.archivedAt != null);
  });
  const gone = have.filter((i) => !want.has(i.name) && i.archivedAt == null);
  if (!inserts.length && !updates.length && !gone.length) return;
  write((q) => {
    for (const [name, w] of inserts) {
      q.insert(qaItems)
        .values({ projectId: p.id, domain: defaultDomain(w.path), kind: "section", name, path: w.path, anchor: w.anchor, detail: w.heading, hash: w.hash, origin: "doc", createdBy: FOUNDER })
        .run();
    }
    for (const i of updates) {
      const w = want.get(i.name)!;
      q.update(qaItems).set({ hash: w.hash, detail: w.heading, archivedAt: null }).where(eq(qaItems.id, i.id)).run();
    }
    for (const i of gone) q.update(qaItems).set({ archivedAt: Date.now() }).where(eq(qaItems.id, i.id)).run();
    if (inserts.length || gone.length) logActivity(q, p.id, null, FOUNDER, "qa.inventory.synced", null, { added: inserts.length, changed: updates.length, archived: gone.length });
  }, qaEvents(p));
}

// ---------- read receipts ----------

/** read_doc by an agent: records every section it saw (a whole doc, or a section and its subsections) at its current hash. */
export function recordRead(p: Scope, agent: Actor, rel: string, anchor: string | null): void {
  if (isHuman(agent)) return;
  const md = readFile(rel);
  if (md == null) return;
  const own = ownSections(md);
  const top = anchor ? own.find((s) => s.anchor === anchor) ?? parseSections(md).sections.find((s) => s.anchor === anchor) : null;
  const seen = top ? own.filter((s) => s.start >= top.start && s.start < top.end) : own;
  if (!seen.length) return;
  const at = Date.now();
  write((q) => {
    for (const s of seen) {
      q.insert(qaReads)
        .values({ projectId: p.id, agent, path: rel, anchor: s.anchor, hash: s.hash, at })
        .onConflictDoUpdate({ target: [qaReads.projectId, qaReads.agent, qaReads.path, qaReads.anchor], set: { hash: s.hash, at } })
        .run();
    }
  });
}

export function hasRead(q: Q, p: Scope, agent: Actor, item: QaItem): boolean {
  if (isHuman(agent) || item.kind !== "section") return true;
  const r = q
    .select({ hash: qaReads.hash })
    .from(qaReads)
    .where(and(eq(qaReads.projectId, p.id), eq(qaReads.agent, agent), eq(qaReads.path, item.path!), eq(qaReads.anchor, item.anchor!)))
    .get();
  return r?.hash === item.hash;
}

export function assertRead(q: Q, p: Scope, agent: Actor, item: QaItem): void {
  if (!hasRead(q, p, agent, item)) fail("forbidden", `Read ${item.path}#${item.anchor} with read_doc first (it is new to you, or changed since you read it)`);
}

export function itemById(q: Q, p: Scope, id: number): QaItem {
  const i = q.select().from(qaItems).where(and(eq(qaItems.id, id), eq(qaItems.projectId, p.id))).get();
  if (!i) fail("not_found", `Inventory item ${id} doesn't exist in ${p.slug}`);
  return i!;
}

// ---------- items found in code or the UI ----------

/** shortcut: quotes are matched with whitespace ignored, not parsed; enough to prove the agent looked at the file. */
export function verifyQuote(source: string, quote: string | undefined): "code" | "ui" {
  if (/^https?:\/\//i.test(source)) return "ui";
  const rel = source.replace(/\\/g, "/").replace(/:\d+(-\d+)?$/, "").replace(/#.*$/, "");
  const root = projectsRoot();
  // turbopackIgnore: a dynamic path here makes dev trace (and watch) the whole project, reloading pages in a loop
  const file = path.resolve(/*turbopackIgnore: true*/ root, rel);
  if (path.isAbsolute(rel) || !file.startsWith(root + path.sep)) fail("invalid", `Source ${source} must be a path relative to the projects root`);
  if (!quote || quote.replace(/\s+/g, "").length < 8) fail("invalid", `Quote at least 8 characters from ${rel} as proof (or give a URL for something seen only in the UI)`);
  let text: string | null = null;
  try {
    const st = fs.statSync(file);
    if (st.isFile() && st.size <= 2_000_000) text = fs.readFileSync(file, "utf8");
  } catch {
    // missing: refused below
  }
  if (text == null) fail("invalid", `${rel} isn't a file under the projects root (or is over 2 MB)`);
  if (!text!.replace(/\s+/g, "").includes(quote!.replace(/\s+/g, ""))) fail("invalid", `The quote isn't in ${rel}; copy it exactly from the file`);
  return "code";
}

export const itemInput = z.union([
  z.object({
    path: z.string().trim().min(1).describe("Doc path of a section item"),
    anchor: z.string().trim().min(1),
    domain: z.string().trim().min(1).max(60).optional(),
    risk: z.enum(QA_RISKS).optional(),
  }),
  z.object({
    kind: z.enum(QA_ITEM_KINDS).exclude(["section"]),
    name: z.string().trim().min(1).max(200).describe('e.g. "GET /api/invoices/{id}", "Board page", "Invoice entity"'),
    domain: z.string().trim().min(1).max(60),
    risk: z.enum(QA_RISKS).optional(),
    source: z.string().trim().min(1).max(500).describe("path[:line] relative to the projects root, or a URL for UI-only findings"),
    quote: z.string().trim().max(2000).optional().describe("Exact text from that file (required for file sources)"),
    detail: z.string().max(5000).optional(),
    move: z.boolean().optional().describe("An item with this kind and name already exists in another domain: true moves it (with its covers and waivers) here"),
  }),
]);
export type ItemInput = z.infer<typeof itemInput>;

/** Adds product elements (upsert by kind + name), or sets a section's domain and risk. */
export function addItems(p: Scope, inputs: ItemInput[], actor: Actor): QaItem[] {
  const parsed = z.array(itemInput).min(1).max(200).safeParse(inputs);
  if (!parsed.success) fail("invalid", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  syncInventory(p);
  const origins = parsed.data!.map((i): QaItem["origin"] | null => ("kind" in i ? (isHuman(actor) && !i.quote ? "founder" : verifyQuote(i.source, i.quote)) : null));
  return write(
    (q) => {
      const out = parsed.data!.map((input, n) => {
        if (!("kind" in input)) {
          const i = q.select().from(qaItems).where(and(eq(qaItems.projectId, p.id), eq(qaItems.kind, "section"), eq(qaItems.name, `${input.path}#${input.anchor}`))).get();
          if (!i) return fail("not_found", `No section item ${input.path}#${input.anchor}; use the full doc path from qa_slice`);
          const set = { domain: input.domain ?? i.domain, risk: input.risk ?? i.risk };
          q.update(qaItems).set(set).where(eq(qaItems.id, i.id)).run();
          logActivity(q, p.id, null, actor, "qa.item.classified", { item: i.id, domain: i.domain, risk: i.risk }, { item: i.id, ...set });
          return { ...i, ...set };
        }
        const row = { domain: input.domain, risk: input.risk ?? "medium", source: input.source, quote: input.quote ?? null, detail: input.detail ?? "", origin: origins[n]!, archivedAt: null };
        const found = q.select().from(qaItems).where(and(eq(qaItems.projectId, p.id), eq(qaItems.kind, input.kind), eq(qaItems.name, input.name))).get();
        if (found && found.archivedAt == null && found.domain !== input.domain && !input.move) {
          fail("conflict", `${input.kind} "${input.name}" already exists in domain ${found.domain} (#${found.id}). Use its domain to update it, a more specific name for a different ${input.kind}, or move: true to move it to ${input.domain}`);
        }
        const item = found
          ? q.update(qaItems).set(row).where(eq(qaItems.id, found.id)).returning().get()
          : q.insert(qaItems).values({ projectId: p.id, kind: input.kind, name: input.name, createdBy: actor, ...row }).returning().get();
        logActivity(q, p.id, null, actor, found ? "qa.item.updated" : "qa.item.added", null, { item: item.id, kind: item.kind, name: item.name, domain: item.domain });
        return item;
      });
      touchAgent(q, p.id, actor);
      return out;
    },
    qaEvents(p),
  );
}

// ---------- waivers ----------

export const waiverInput = z.object({ item: z.number().int(), dimension: z.string(), reason: z.string().trim().min(3).max(2000) });

/** Agents propose (pending until the founder approves); the founder's waivers are approved at once. */
export function waiveCells(p: Scope, inputs: z.input<typeof waiverInput>[], actor: Actor): { waived: number } {
  const parsed = z.array(waiverInput).min(1).max(500).safeParse(inputs);
  if (!parsed.success) fail("invalid", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  syncInventory(p);
  return write(
    (q) => {
      for (const w of parsed.data!) {
        const item = itemById(q, p, w.item);
        if (!dimensionsOf(item.kind).includes(w.dimension)) fail("invalid", `${w.dimension} doesn't apply to ${item.kind} items (use ${dimensionsOf(item.kind).join(", ")})`);
        assertRead(q, p, actor, item);
        const row = { reason: w.reason, by: actor, approvedAt: isHuman(actor) ? Date.now() : null };
        q.insert(qaWaivers).values({ itemId: item.id, dimension: w.dimension, ...row }).onConflictDoUpdate({ target: [qaWaivers.itemId, qaWaivers.dimension], set: row }).run();
        logActivity(q, p.id, null, actor, "qa.waiver.proposed", null, { item: item.id, dimension: w.dimension, reason: w.reason });
      }
      touchAgent(q, p.id, actor);
      return { waived: parsed.data!.length };
    },
    qaEvents(p),
  );
}

/** Founder: approve waivers (all pending ones when `ids` is omitted), or reject one (the cell reopens). */
export function decideWaivers(p: Scope, ids: number[] | "all", approve: boolean, actor: Actor = FOUNDER): { decided: number } {
  if (!isHuman(actor)) fail("forbidden", "Only the founder decides waivers");
  return write((q) => {
    const mine = q
      .select({ id: qaWaivers.id, itemId: qaWaivers.itemId, dimension: qaWaivers.dimension })
      .from(qaWaivers)
      .innerJoin(qaItems, eq(qaItems.id, qaWaivers.itemId))
      .where(and(eq(qaItems.projectId, p.id), ids === "all" ? isNull(qaWaivers.approvedAt) : inArray(qaWaivers.id, ids.length ? ids : [-1])))
      .all();
    for (const w of mine) {
      if (approve) q.update(qaWaivers).set({ approvedAt: Date.now() }).where(eq(qaWaivers.id, w.id)).run();
      else q.delete(qaWaivers).where(eq(qaWaivers.id, w.id)).run();
      logActivity(q, p.id, null, actor, approve ? "qa.waiver.approved" : "qa.waiver.rejected", null, { item: w.itemId, dimension: w.dimension });
    }
    return { decided: mine.length };
  }, qaEvents(p));
}

// ---------- coverage ----------

export type CellStatus = "open" | "covered" | "suspect" | "waived" | "waiver_pending";

export interface CellView {
  dimension: string;
  status: CellStatus;
  cases: string[];
  waiver: { id: number; reason: string; by: string; approved: boolean } | null;
}

export interface ItemView {
  id: number;
  domain: string;
  kind: QaItemKind;
  name: string;
  path: string | null;
  anchor: string | null;
  detail: string;
  risk: QaRisk;
  origin: QaItem["origin"];
  source: string | null;
  cells: CellView[];
}

export const caseKey = (p: Pick<Scope, "keyPrefix">, n: number): string => `${p.keyPrefix}-T${n}`;

/** Every live item with every applicable cell's state. Only active cases count as coverage (canaries too: they are real cases). */
export function coverage(p: Scope, q: Q = read()): ItemView[] {
  const items = q.select().from(qaItems).where(and(eq(qaItems.projectId, p.id), isNull(qaItems.archivedAt))).all();
  if (!items.length) return [];
  const covers = q
    .select({ itemId: qaCovers.itemId, dimension: qaCovers.dimension, hash: qaCovers.hash, number: qaCases.number })
    .from(qaCovers)
    .innerJoin(qaCases, eq(qaCases.id, qaCovers.caseId))
    .where(and(eq(qaCases.projectId, p.id), eq(qaCases.status, "active")))
    .all();
  const waivers = q.select().from(qaWaivers).where(inArray(qaWaivers.itemId, items.map((i) => i.id))).all();
  return items
    .sort((a, b) => a.domain.localeCompare(b.domain) || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))
    .map((i) => ({
      id: i.id,
      domain: i.domain,
      kind: i.kind,
      name: i.name,
      path: i.path,
      anchor: i.anchor,
      detail: i.detail,
      risk: i.risk,
      origin: i.origin,
      source: i.source,
      cells: dimensionsOf(i.kind).map((dimension) => {
        const mine = covers.filter((c) => c.itemId === i.id && c.dimension === dimension);
        const fresh = mine.filter((c) => i.kind !== "section" || c.hash === i.hash);
        const w = waivers.find((x) => x.itemId === i.id && x.dimension === dimension);
        const waiver = w ? { id: w.id, reason: w.reason, by: w.by, approved: w.approvedAt != null } : null;
        const status: CellStatus = fresh.length ? "covered" : mine.length ? "suspect" : waiver ? (waiver.approved ? "waived" : "waiver_pending") : "open";
        return { dimension, status, cases: mine.map((c) => caseKey(p, c.number)), waiver };
      }),
    }));
}

// ---------- design slices: one board task per domain ----------

/** What still stops a design slice from being submitted: open or suspect cells and undecided duplicates. */
export function sliceGaps(q: Q, p: Scope, taskId: number): string[] {
  const s = q.select().from(qaSlices).where(eq(qaSlices.taskId, taskId)).get();
  if (!s) return [];
  const items = coverage(p, q).filter((i) => i.domain === s.domain);
  const open = items.flatMap((i) => i.cells.filter((c) => c.status === "open" || c.status === "suspect").map((c) => `${i.id}:${c.dimension}`));
  const drafts = q.select({ number: qaCases.number }).from(qaCases).where(and(eq(qaCases.projectId, p.id), eq(qaCases.domain, s.domain), eq(qaCases.status, "draft"))).all();
  const gaps: string[] = [];
  if (open.length) gaps.push(`${open.length} open or suspect cells in ${s.domain} (item:dimension ${open.slice(0, 10).join(", ")}${open.length > 10 ? ", ..." : ""}); cover or waive them`);
  if (drafts.length) gaps.push(`${drafts.length} draft cases with undecided duplicates (${drafts.map((d) => caseKey(p, d.number)).join(", ")}); call resolve_duplicate`);
  return gaps;
}

/** Creates a ready qa:design task for every domain with open cells and no unfinished design task. */
export function planQa(p: Scope, actor: Actor): TaskCard[] {
  syncInventory(p);
  return write(
    (q) => {
      const items = coverage(p, q);
      const domains = [...new Set(items.filter((i) => i.cells.some((c) => c.status === "open" || c.status === "suspect")).map((i) => i.domain))];
      const busy = new Set(
        q
          .select({ domain: qaSlices.domain })
          .from(qaSlices)
          .innerJoin(tasks, eq(tasks.id, qaSlices.taskId))
          .where(and(eq(qaSlices.projectId, p.id), ne(tasks.status, "done"), ne(tasks.status, "canceled"), isNull(tasks.archivedAt)))
          .all()
          .map((r) => r.domain),
      );
      const todo = domains.filter((d) => !busy.has(d));
      if (!todo.length) return [];
      const cards = insertTasks(
        q,
        p,
        todo.map((d) => {
          const mine = items.filter((i) => i.domain === d);
          return {
            title: `Design tests: ${d}`,
            status: "ready" as const,
            priority: mine.some((i) => i.risk === "critical") ? ("high" as const) : ("medium" as const),
            labels: ["qa:design"],
            body: `Design the test cases for the **${d}** domain (${mine.length} inventory items). Follow the QA section of AGENT_PROTOCOL.md: \`qa_slice\` with domain "${d}", read every section, add what you find in code and UI, write cases, resolve duplicates, link journeys, waive only with a reason. submit_for_review refuses while cells are open.\n\n[Coverage on the Atlas](/p/${p.slug}/qa/atlas?domain=${encodeURIComponent(d)}) · [Cases](/p/${p.slug}/qa/cases?domain=${encodeURIComponent(d)})`,
            criteria: [
              `Every section in ${d} was read and is traced to cases or waived as informational`,
              `Every applicable cell of the ${d} items is covered or waived with a reason`,
              "Screens, routes, endpoints and states found in code or the UI are in the inventory",
              "No draft cases with undecided duplicates remain",
            ],
          };
        }),
        actor,
      );
      cards.forEach((c, n) => q.insert(qaSlices).values({ taskId: tasksIdOf(q, p, c.key), projectId: p.id, domain: todo[n]! }).run());
      return cards;
    },
    (cards) => [...qaEvents(p), { type: "tasks" as const, project: p.slug }, ...cards.map((c) => ({ type: "task" as const, project: p.slug, key: c.key }))],
  );
}

function tasksIdOf(q: Q, p: Scope, key: string): number {
  const n = Number(key.slice(key.lastIndexOf("-") + 1));
  return q.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.projectId, p.id), eq(tasks.number, n))).get()!.id;
}

export interface SliceView {
  domain: string;
  items: (ItemView & { readByYou: boolean })[];
  cases: { key: string; title: string; status: string; covers: number }[];
  open: number;
  dimensions: Record<string, string>;
}

/** qa_slice: one domain's items with cell states and whether the caller has read each section, plus its cases. */
export function qaSlice(p: Scope, domain: string, agent: Actor): SliceView {
  syncInventory(p);
  const q = read();
  const all = coverage(p, q);
  const items = all.filter((i) => i.domain === domain);
  if (!items.length) fail("not_found", `No inventory items in domain "${domain}". Domains: ${[...new Set(all.map((i) => i.domain))].join(", ") || "none yet"}`);
  const raw = new Map(q.select().from(qaItems).where(inArray(qaItems.id, items.map((i) => i.id))).all().map((i) => [i.id, i]));
  const cases = q.select().from(qaCases).where(and(eq(qaCases.projectId, p.id), eq(qaCases.domain, domain), inArray(qaCases.status, ["active", "draft"]))).all();
  const coverCounts = cases.length ? q.select({ caseId: qaCovers.caseId }).from(qaCovers).where(inArray(qaCovers.caseId, cases.map((c) => c.id))).all() : [];
  return {
    domain,
    items: items.map((i) => ({ ...i, readByYou: hasRead(q, p, agent, raw.get(i.id)!) })),
    cases: cases.map((c) => ({ key: caseKey(p, c.number), title: c.title, status: c.status, covers: coverCounts.filter((x) => x.caseId === c.id).length })),
    open: items.reduce((n, i) => n + i.cells.filter((c) => c.status === "open" || c.status === "suspect").length, 0),
    dimensions: Object.fromEntries(Object.entries(QA_DIMENSIONS).map(([k, v]) => [k, v.label])),
  };
}

// ---------- settings ----------

export function qaSettings(p: Scope, q: Q = read()): QaSettings {
  return { ...QA_DEFAULTS, ...q.select().from(qaConfig).where(eq(qaConfig.projectId, p.id)).get()?.settings };
}

export const qaSettingsPatch = z
  .object({
    go: z.number().min(0).max(100),
    goWithIssues: z.number().min(0).max(100),
    sampleRate: z.number().min(0).max(1),
    exclude: z.array(z.string().trim().min(1).max(300)).max(100),
  })
  .partial()
  .refine((s) => s.go == null || s.goWithIssues == null || s.goWithIssues <= s.go, "The known-issues threshold can't be above the GO threshold");

/** Founder only. Changing `exclude` re-syncs the inventory: excluded sections are archived (with their cells), un-excluded ones come back. */
export function updateQaSettings(p: Scope, patch: z.input<typeof qaSettingsPatch>, actor: Actor = FOUNDER): QaSettings {
  if (!isHuman(actor)) fail("forbidden", "Only the founder changes QA settings");
  const r = qaSettingsPatch.safeParse(patch);
  if (!r.success) fail("invalid", r.error.issues[0]!.message);
  const exclude = r.data!.exclude && [...new Set(r.data!.exclude.map(normalizeRel))];
  const settings = write((q) => {
    const before = qaSettings(p, q);
    const settings = { ...before, ...r.data!, ...(exclude && { exclude }) };
    if (settings.goWithIssues > settings.go) fail("invalid", "The known-issues threshold can't be above the GO threshold");
    q.insert(qaConfig).values({ projectId: p.id, settings }).onConflictDoUpdate({ target: qaConfig.projectId, set: { settings } }).run();
    logActivity(q, p.id, null, actor, "qa.settings", before, settings);
    return settings;
  }, qaEvents(p));
  if (exclude) syncInventory(p);
  return settings;
}

/** How many doc sections the exclude list keeps out of the inventory. */
export function excludedSections(p: Scope, q: Q = read()): number {
  const { exclude } = qaSettings(p, q);
  if (!exclude.length) return 0;
  return q
    .select({ path: qaItems.path })
    .from(qaItems)
    .where(and(eq(qaItems.projectId, p.id), eq(qaItems.kind, "section")))
    .all()
    .filter((i) => i.path && matchesRoots(i.path, exclude)).length;
}

// ---------- importing sqa's qa/requirements.json ----------

const sqaRequirement = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().optional(),
  type: z.string().optional(),
  priority: z.string().optional(),
  area: z.string().optional(),
  sources: z.array(z.object({ ref: z.string(), quote: z.string().optional() })).optional(),
  acceptance: z.array(z.string()).optional(),
  endpoints: z.array(z.string()).optional(),
  routes: z.array(z.string()).optional(),
  retired: z.boolean().optional(),
});
export const sqaRequirements = z.array(sqaRequirement).max(2000);

const PRIORITY_RISK: Record<string, QaRisk> = { P0: "critical", P1: "high", P2: "medium", P3: "low" };

/** Each requirement becomes an item (acceptance in its detail), and each endpoint and route its own item, in the requirement's area. */
export function importRequirements(p: Scope, reqs: z.input<typeof sqaRequirements>, actor: Actor): { items: number } {
  const parsed = sqaRequirements.safeParse(reqs);
  if (!parsed.success) fail("invalid", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return write(
    (q) => {
      let n = 0;
      const upsert = (kind: QaItemKind, name: string, domain: string, risk: QaRisk, source: string | null, quote: string | null, detail: string) => {
        const row = { domain, risk, source, quote, detail, origin: "import" as const, archivedAt: null };
        const found = q.select({ id: qaItems.id }).from(qaItems).where(and(eq(qaItems.projectId, p.id), eq(qaItems.kind, kind), eq(qaItems.name, name))).get();
        if (found) q.update(qaItems).set(row).where(eq(qaItems.id, found.id)).run();
        else q.insert(qaItems).values({ projectId: p.id, kind, name, createdBy: actor, ...row }).run();
        n++;
      };
      for (const r of parsed.data!.filter((r) => !r.retired)) {
        const domain = (r.area ?? "imported").toLowerCase();
        const risk = PRIORITY_RISK[r.priority ?? ""] ?? "medium";
        const kind: QaItemKind = r.type === "api" ? "endpoint" : r.type === "ui" ? "screen" : "other";
        const detail = [r.description, ...(r.acceptance ?? []).map((a) => `- ${a}`)].filter(Boolean).join("\n");
        upsert(kind, `${r.id} ${r.title}`.slice(0, 200), domain, risk, r.sources?.[0]?.ref ?? null, r.sources?.[0]?.quote ?? null, detail);
        for (const e of r.endpoints ?? []) upsert("endpoint", e, domain, risk, r.id, null, "");
        for (const route of r.routes ?? []) upsert("route", route, domain, risk, r.id, null, "");
      }
      logActivity(q, p.id, null, actor, "qa.requirements.imported", null, { requirements: parsed.data!.length, items: n });
      touchAgent(q, p.id, actor);
      return { items: n };
    },
    qaEvents(p),
  );
}
