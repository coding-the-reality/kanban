import { and, asc, desc, eq, inArray, max } from "drizzle-orm";
import { z } from "zod";
import { QA_RISKS, qaCases, qaConfig, qaCovers, qaItems, qaLinks, qaResults, qaRuns, tasks, type QaCase, type QaCaseSnapshot, type QaResult, type QaRisk, type QaRun } from "../db/schema";
import type { PendingEvent } from "../events";
import { FOUNDER, isHuman, fail, leaseMs, logActivity, read, touchAgent, write, type Actor, type Q, type Scope } from "./core";
import { caseByKey, finalVerdict } from "./qa-cases";
import { caseKey, qaEvents, qaSettings } from "./qa-inventory";
import { insertTasks, taskByKey, taskKey } from "./tasks";

const riskOrder = (r: QaRisk) => QA_RISKS.indexOf(r);
const keyNumber = (key: string) => Number(key.slice(key.lastIndexOf("T") + 1));
const byRisk = (a: { snapshot: QaCaseSnapshot }, b: { snapshot: QaCaseSnapshot }) => riskOrder(a.snapshot.risk) - riskOrder(b.snapshot.risk) || keyNumber(a.snapshot.key) - keyNumber(b.snapshot.key);

/** Deterministic 0-99 bucket per (run, case): the verification sample is fixed at start, before any verdict, and agents can't see it. */
export function bucket(runId: number, caseId: number): number {
  let h = 2166136261;
  for (const ch of `${runId}:${caseId}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0) % 100;
}

export function runByNumber(q: Q, p: Scope, number?: number, openOnly = false): QaRun | null {
  const conds = [eq(qaRuns.projectId, p.id)];
  if (number != null) conds.push(eq(qaRuns.number, number));
  if (openOnly) conds.push(eq(qaRuns.status, "open"));
  return q.select().from(qaRuns).where(and(...conds)).orderBy(desc(qaRuns.number)).get() ?? null;
}

// ---------- start ----------

export const runInput = z.object({
  name: z.string().trim().min(1).max(120),
  build: z.string().trim().min(1).max(200).describe("What is under test: version, commit or deploy URL"),
  domains: z.array(z.string()).optional(),
  risks: z.array(z.enum(QA_RISKS)).optional(),
  cases: z.array(z.string()).optional().describe("Only these case keys"),
});

export interface RunStarted {
  run: number;
  cases: number;
}

/** Snapshots every active case in scope: results are executed against the frozen copy, never a case edited mid-run. */
export function startRun(p: Scope, input: z.input<typeof runInput>, actor: Actor, retestOf: number | null = null): RunStarted {
  const r = runInput.safeParse(input);
  if (!r.success) fail("invalid", r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const d = r.data!;
  return write(
    (q) => {
      // one open run at a time: the gate, claim_test and the Runs badge all read "the current run"
      const open = runByNumber(q, p, undefined, true);
      if (open) fail("conflict", `Run ${open.number} (${open.name}) is still open: close it first with close_run`);
      const only = d.cases ? new Set(d.cases.map((k) => caseByKey(q, p, k).id)) : null;
      const inScope = q
        .select()
        .from(qaCases)
        .where(and(eq(qaCases.projectId, p.id), eq(qaCases.status, "active")))
        .orderBy(asc(qaCases.number))
        .all()
        .filter((c) => (!d.domains?.length || d.domains.includes(c.domain)) && (!d.risks?.length || d.risks.includes(c.risk)) && (!only || only.has(c.id)));
      if (!inScope.length) fail("invalid", "No active cases match that scope");
      const number = (q.select({ n: max(qaRuns.number) }).from(qaRuns).where(eq(qaRuns.projectId, p.id)).get()?.n ?? 0) + 1;
      const run = q.insert(qaRuns).values({ projectId: p.id, number, name: d.name, build: d.build, retestOf, createdBy: actor }).returning().get();
      const rate = qaSettings(p, q).sampleRate * 100;
      for (const c of inScope) {
        const snapshot: QaCaseSnapshot = { key: caseKey(p, c.number), title: c.title, domain: c.domain, risk: c.risk, preconditions: c.preconditions, steps: c.steps, expected: c.expected, version: c.version };
        const sampled = !c.canary && (c.risk === "critical" || bucket(run.id, c.id) < rate);
        q.insert(qaResults).values({ runId: run.id, caseId: c.id, snapshot, sampled }).run();
      }
      logActivity(q, p.id, null, actor, "qa.run.started", null, { run: number, name: d.name, build: d.build, cases: inScope.length, retestOf });
      touchAgent(q, p.id, actor);
      return { run: number, cases: inScope.length };
    },
    qaEvents(p),
  );
}

// ---------- execute ----------

export interface TestAssignment {
  run: number;
  result: number;
  case: Omit<QaCaseSnapshot, "version">;
  sources: { item: number; name: string; kind: string; path: string | null; anchor: string | null; detail: string }[];
  leaseExpiresAt: number;
}

function assignment(q: Q, run: QaRun, r: QaResult, lease: number): TestAssignment {
  const { version: _v, ...snap } = r.snapshot;
  const sources = q
    .selectDistinct({ item: qaItems.id, name: qaItems.name, kind: qaItems.kind, path: qaItems.path, anchor: qaItems.anchor, detail: qaItems.detail })
    .from(qaCovers)
    .innerJoin(qaItems, eq(qaItems.id, qaCovers.itemId))
    .where(eq(qaCovers.caseId, r.caseId))
    .all();
  return { run: run.number, result: r.id, case: snap, sources, leaseExpiresAt: lease };
}

/** Someone (the caller too: claiming again gives the next one) holds it with a live lease. */
const held = (by: string | null, until: number | null, nowMs: number) => by != null && (until ?? 0) >= nowMs;

// ---------- lanes ----------

export const LANE_NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

export const lanesInput = z.record(z.string().regex(LANE_NAME, "Lane names are letters, digits, - or _ (up to 40)"), z.array(z.string().trim().min(1).max(20)).max(10_000));

/** set_qa_lanes (planner): replaces the whole lane map. Every key must be an existing case of this project and sit in one lane only. */
export function setQaLanes(p: Scope, input: z.input<typeof lanesInput>, actor: Actor): Record<string, number> {
  const r = lanesInput.safeParse(input);
  if (!r.success) fail("invalid", r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const lanes = r.data!;
  return write(
    (q) => {
      const known = new Set(q.select({ n: qaCases.number }).from(qaCases).where(eq(qaCases.projectId, p.id)).all().map((c) => caseKey(p, c.n)));
      const seen = new Map<string, string>();
      for (const [lane, keys] of Object.entries(lanes)) {
        for (const key of keys) {
          if (!known.has(key)) fail("not_found", `${key} (lane ${lane}) isn't a test case in ${p.slug}`);
          const other = seen.get(key);
          if (other && other !== lane) fail("invalid", `${key} is in both lane ${other} and lane ${lane}`);
          seen.set(key, lane);
        }
      }
      const clean = Object.fromEntries(Object.entries(lanes).map(([lane, keys]) => [lane, [...new Set(keys)]]));
      const before = qaSettings(p, q);
      const settings = { ...before, lanes: clean };
      q.insert(qaConfig).values({ projectId: p.id, settings }).onConflictDoUpdate({ target: qaConfig.projectId, set: { settings } }).run();
      const counts = Object.fromEntries(Object.entries(clean).map(([lane, keys]) => [lane, keys.length]));
      logActivity(q, p.id, null, actor, "qa.lanes", null, counts);
      return counts;
    },
    qaEvents(p),
  );
}

/** The case keys a lane connection may claim; null when the connection has no lane. */
function laneKeys(q: Q, p: Scope, lane: string | undefined): Set<string> | null {
  return lane ? new Set(qaSettings(p, q).lanes[lane] ?? []) : null;
}

/** claim_test: the next pending result, critical first. A case waits for the cases that set it up, and is blocked when one of them didn't pass. */
export function claimTest(p: Scope, agent: Actor, opts: { run?: number; domain?: string; lane?: string } = {}): { assignment: TestAssignment | null; reason: string | null } {
  if (isHuman(agent)) fail("invalid", "claim_test is for agents");
  return write(
    (q) => {
      touchAgent(q, p.id, agent);
      const run = runByNumber(q, p, opts.run, true);
      if (!run) return { assignment: null, reason: opts.run != null ? `Run ${opts.run} isn't open` : "No open run" };
      const all = q.select().from(qaResults).where(eq(qaResults.runId, run.id)).all();
      const byCase = new Map(all.map((r) => [r.caseId, r]));
      const setups = new Map<number, number[]>();
      const caseIds = all.map((r) => r.caseId);
      for (const l of q.select().from(qaLinks).where(and(eq(qaLinks.kind, "sets_up"), inArray(qaLinks.toCaseId, caseIds))).all()) {
        if (byCase.has(l.fromCaseId)) setups.set(l.toCaseId, [...(setups.get(l.toCaseId) ?? []), l.fromCaseId]);
      }
      const nowMs = Date.now();
      const lane = laneKeys(q, p, opts.lane);
      const pending = all.filter((r) => r.verdict === "pending" && (!opts.domain || r.snapshot.domain === opts.domain) && (!lane || lane.has(r.snapshot.key))).sort(byRisk);
      let heldByOthers = 0;
      let waiting = 0;
      let blockedNow = 0;
      for (const r of pending) {
        if (held(r.executor, r.leaseExpiresAt, nowMs)) {
          heldByOthers++;
          continue;
        }
        const mine = (setups.get(r.caseId) ?? []).map((id) => byCase.get(id)!);
        const bad = mine.find((s) => ["fail", "blocked", "skipped"].includes(finalVerdict(s)));
        if (bad) {
          const why = `Blocked: setup case ${bad.snapshot.key} is ${finalVerdict(bad)}`;
          q.update(qaResults).set({ verdict: "blocked", blockedBy: bad.caseId, notes: why, executor: null, leaseExpiresAt: null, executedAt: nowMs }).where(eq(qaResults.id, r.id)).run();
          byCase.set(r.caseId, { ...r, verdict: "blocked" });
          logActivity(q, p.id, null, agent, "qa.result.blocked", null, { case: r.snapshot.key, run: run.number, by: bad.snapshot.key });
          blockedNow++;
          continue;
        }
        if (mine.some((s) => s.verdict === "pending")) {
          waiting++;
          continue;
        }
        const lease = nowMs + leaseMs(p);
        q.update(qaResults).set({ executor: agent, leaseExpiresAt: lease }).where(eq(qaResults.id, r.id)).run();
        logActivity(q, p.id, null, agent, "qa.result.claimed", null, { case: r.snapshot.key, run: run.number });
        return { assignment: assignment(q, run, r, lease), reason: null };
      }
      const scope = [opts.domain && `in ${opts.domain}`, opts.lane && `in lane ${opts.lane}`].filter(Boolean).join(" ");
      if (pending.length === blockedNow) return { assignment: null, reason: `Nothing to execute in run ${run.number}: no pending results${scope ? ` ${scope}` : ""}` };
      return { assignment: null, reason: `Nothing claimable in run ${run.number}: ${pending.length - blockedNow} pending, of which ${heldByOthers} held (by you or other agents), ${waiting} waiting on their setup cases` };
    },
    qaEvents(p),
  );
}

export const resultInput = z.object({
  result: z.number().int(),
  verdict: z.enum(["pass", "fail", "blocked", "skipped"]),
  evidence: z.string().trim().max(20_000).optional().describe("What proves the verdict: screenshot path, request and response, command output"),
  notes: z.string().trim().max(20_000).optional().describe("For a fail: what actually happened. For blocked/skipped: why"),
  defect: z
    .union([z.string().describe("An existing defect task key this failure belongs to"), z.object({ title: z.string().trim().min(1).max(200).optional(), severity: z.enum(QA_RISKS).optional() })])
    .optional(),
});

const SEVERITY_PRIORITY = { critical: "urgent", high: "high", medium: "medium", low: "low" } as const;

/** A defect task on the board, in the column coders claim from, pointing back at the case's sources. */
function fileDefect(q: Q, p: Scope, run: QaRun, r: QaResult, input: { title?: string; severity?: QaRisk }, actual: string, evidence: string, actor: Actor): number {
  const s = r.snapshot;
  const sections = q
    .selectDistinct({ path: qaItems.path, anchor: qaItems.anchor, name: qaItems.detail })
    .from(qaCovers)
    .innerJoin(qaItems, eq(qaItems.id, qaCovers.itemId))
    .where(and(eq(qaCovers.caseId, r.caseId), eq(qaItems.kind, "section")))
    .all();
  const body = [
    `Found by ${actor} running [**${s.key}**](/p/${p.slug}/qa/cases?case=${s.key}) in [run ${run.number}](/p/${p.slug}/qa/runs?run=${run.number}) (build \`${run.build}\`).`,
    s.preconditions ? `**Preconditions**\n\n${s.preconditions}` : "",
    `**Steps**\n\n${s.steps.map((x, i) => `${i + 1}. ${x}`).join("\n")}`,
    `**Expected**\n\n${s.expected}`,
    `**Actual**\n\n${actual}`,
    `**Evidence**\n\n${evidence}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const [card] = insertTasks(
    q,
    p,
    [
      {
        title: (input.title ?? `Defect: ${s.title}`).slice(0, 255),
        body,
        status: "ready",
        priority: SEVERITY_PRIORITY[input.severity ?? s.risk],
        labels: ["defect", `qa:${s.domain}`],
        criteria: [`${s.key} passes again`],
        refs: sections.map((x) => ({ path: x.path!, anchor: x.anchor!, label: x.name || undefined })),
      },
    ],
    actor,
  );
  return taskByKey(q, p, card!.key).id;
}

function resultIn(q: Q, p: Scope, id: number): { r: QaResult; run: QaRun; c: QaCase } {
  const row = q.select({ r: qaResults, run: qaRuns, c: qaCases }).from(qaResults).innerJoin(qaRuns, eq(qaRuns.id, qaResults.runId)).innerJoin(qaCases, eq(qaCases.id, qaResults.caseId)).where(and(eq(qaResults.id, id), eq(qaRuns.projectId, p.id))).get();
  if (!row) fail("not_found", `Result ${id} doesn't exist in ${p.slug}`);
  if (row!.run.status !== "open") fail("conflict", `Run ${row!.run.number} is closed`);
  return row!;
}

const defectEvents = (p: Scope, keys: (string | null)[]): PendingEvent[] => [
  ...qaEvents(p),
  { type: "tasks", project: p.slug },
  ...keys.filter((k): k is string => !!k).map((key) => ({ type: "task" as const, project: p.slug, key })),
];

/** record_result: pass needs evidence; fail needs evidence and what actually happened, and files (or links) a defect. */
export function recordResult(p: Scope, agent: Actor, input: z.input<typeof resultInput>): { result: number; verdict: string; defect: string | null } {
  const parsed = resultInput.safeParse(input);
  if (!parsed.success) fail("invalid", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const d = parsed.data!;
  if ((d.verdict === "pass" || d.verdict === "fail") && !d.evidence) fail("invalid", `A ${d.verdict} needs evidence`);
  if (d.verdict !== "pass" && !d.notes) fail("invalid", d.verdict === "fail" ? "Say what actually happened (notes)" : `Say why it is ${d.verdict} (notes)`);
  return write(
    (q) => {
      const { r, run, c } = resultIn(q, p, d.result);
      if (r.verdict !== "pending") fail("conflict", `${r.snapshot.key} is already recorded as ${r.verdict} in run ${run.number}`);
      if (!isHuman(agent) && r.executor !== agent) fail("forbidden", r.executor ? `${r.snapshot.key} is held by ${r.executor}` : `Claim ${r.snapshot.key} with claim_test first`);
      let defectId: number | null = null;
      if (d.verdict === "fail") {
        if (typeof d.defect === "string") defectId = taskByKey(q, p, d.defect).id;
        else if (c.canary && c.canaryDefectTaskId) defectId = c.canaryDefectTaskId;
        else defectId = fileDefect(q, p, run, r, d.defect ?? {}, d.notes!, d.evidence!, agent);
      }
      const breach = c.canary && (d.verdict === "pass" || d.verdict === "fail") && d.verdict !== c.canaryVerdict;
      q.update(qaResults)
        .set({ verdict: d.verdict, evidence: d.evidence ?? null, notes: d.notes ?? null, executor: r.executor ?? agent, leaseExpiresAt: null, executedAt: Date.now(), defectTaskId: defectId, canaryBreach: breach })
        .where(eq(qaResults.id, r.id))
        .run();
      const defect = defectId ? taskKey(p, q.select({ n: tasks.number }).from(tasks).where(eq(tasks.id, defectId)).get()!.n) : null;
      logActivity(q, p.id, null, agent, "qa.result.recorded", null, { case: r.snapshot.key, run: run.number, verdict: d.verdict, defect });
      touchAgent(q, p.id, agent);
      return { result: r.id, verdict: d.verdict, defect };
    },
    (res) => defectEvents(p, [res.defect]),
  );
}

// ---------- blind verification ----------

const needsVerify = (r: QaResult) => r.verifyVerdict == null && (r.verdict === "pass" || r.verdict === "fail") && (r.sampled || r.verdict === "fail");

/** claim_verification: a sampled pass or any fail someone else executed, shown blind (no verdict, evidence or executor). */
export function claimVerification(p: Scope, agent: Actor, opts: { run?: number; lane?: string } = {}): { assignment: TestAssignment | null; reason: string | null } {
  if (isHuman(agent)) fail("invalid", "claim_verification is for agents");
  return write(
    (q) => {
      touchAgent(q, p.id, agent);
      const run = runByNumber(q, p, opts.run, true);
      if (!run) return { assignment: null, reason: "No open run" };
      const canaries = new Set(q.select({ id: qaCases.id }).from(qaCases).where(and(eq(qaCases.projectId, p.id), eq(qaCases.canary, true))).all().map((c) => c.id));
      const nowMs = Date.now();
      const lane = laneKeys(q, p, opts.lane);
      const todo = q
        .select()
        .from(qaResults)
        .where(eq(qaResults.runId, run.id))
        .all()
        .filter((r) => needsVerify(r) && !canaries.has(r.caseId) && (!lane || lane.has(r.snapshot.key)))
        .sort(byRisk);
      const pick = todo.find((r) => r.executor !== agent && !held(r.verifier, r.verifyLeaseExpiresAt, nowMs));
      if (!pick) {
        if (!todo.length) return { assignment: null, reason: `Nothing to verify in run ${run.number}${opts.lane ? ` in lane ${opts.lane}` : ""}` };
        const own = todo.filter((r) => r.executor === agent).length;
        return { assignment: null, reason: `Nothing to verify in run ${run.number}: ${todo.length} waiting, of which ${own} executed by you and ${todo.length - own} held by verifiers` };
      }
      const lease = nowMs + leaseMs(p);
      q.update(qaResults).set({ verifier: agent, verifyLeaseExpiresAt: lease }).where(eq(qaResults.id, pick.id)).run();
      logActivity(q, p.id, null, agent, "qa.verify.claimed", null, { case: pick.snapshot.key, run: run.number });
      return { assignment: assignment(q, run, pick, lease), reason: null };
    },
    qaEvents(p),
  );
}

/** release_test: hand back a result you claimed (to execute or to verify) so another agent can take it now, not when the lease runs out. */
export function releaseTest(p: Scope, agent: Actor, input: { result: number; reason: string }): { result: number; released: "execution" | "verification" } {
  const reason = input.reason?.trim();
  if (!reason) fail("invalid", "Say why you are releasing it (reason)");
  return write(
    (q) => {
      const { r, run } = resultIn(q, p, input.result);
      let released: "execution" | "verification";
      if (r.verdict === "pending" && r.executor === agent) {
        q.update(qaResults).set({ executor: null, leaseExpiresAt: null }).where(eq(qaResults.id, r.id)).run();
        released = "execution";
      } else if (r.verifier === agent && !r.verifyVerdict) {
        q.update(qaResults).set({ verifier: null, verifyLeaseExpiresAt: null }).where(eq(qaResults.id, r.id)).run();
        released = "verification";
      } else {
        return fail("forbidden", `You don't hold ${r.snapshot.key} in run ${run.number}: claim_test or claim_verification gives you a result to release`);
      }
      logActivity(q, p.id, null, agent, "qa.result.released", null, { case: r.snapshot.key, run: run.number, released, reason });
      touchAgent(q, p.id, agent);
      return { result: r.id, released };
    },
    qaEvents(p),
  );
}

export const verifyInput = z.object({
  result: z.number().int(),
  verdict: z.enum(["pass", "fail"]),
  evidence: z.string().trim().min(1).max(20_000),
  notes: z.string().trim().max(20_000).optional().describe("For a fail: what actually happened"),
});

/** record_verification: a fail on an executor's pass files a defect and turns the final verdict into fail. */
export function recordVerification(p: Scope, agent: Actor, input: z.input<typeof verifyInput>): { result: number; agree: boolean; final: string; defect: string | null } {
  const parsed = verifyInput.safeParse(input);
  if (!parsed.success) fail("invalid", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const d = parsed.data!;
  if (d.verdict === "fail" && !d.notes) fail("invalid", "Say what actually happened (notes)");
  return write(
    (q) => {
      const { r, run } = resultIn(q, p, d.result);
      if (r.verifier !== agent) fail("forbidden", `Claim it with claim_verification first`);
      if (r.verifyVerdict) fail("conflict", `${r.snapshot.key} is already verified`);
      let defectId = r.defectTaskId;
      if (d.verdict === "fail" && r.verdict === "pass") defectId = fileDefect(q, p, run, r, {}, d.notes!, d.evidence, agent);
      const evidence = d.notes ? `${d.evidence}\n\n${d.notes}` : d.evidence;
      q.update(qaResults).set({ verifyVerdict: d.verdict, verifyEvidence: evidence, verifiedAt: Date.now(), verifyLeaseExpiresAt: null, defectTaskId: defectId }).where(eq(qaResults.id, r.id)).run();
      const agree = d.verdict === r.verdict;
      const defect = defectId && defectId !== r.defectTaskId ? taskKey(p, q.select({ n: tasks.number }).from(tasks).where(eq(tasks.id, defectId)).get()!.n) : null;
      logActivity(q, p.id, null, agent, "qa.result.verified", null, { case: r.snapshot.key, run: run.number, verdict: d.verdict, agree, defect });
      touchAgent(q, p.id, agent);
      return { result: r.id, agree, final: finalVerdict({ verdict: r.verdict, verifyVerdict: d.verdict }), defect };
    },
    (res) => defectEvents(p, [res.defect]),
  );
}

// ---------- read models ----------

export interface ResultRow {
  id: number;
  key: string;
  title: string;
  domain: string;
  risk: QaRisk;
  verdict: QaResult["verdict"];
  final: QaResult["verdict"];
  executor: string | null;
  leaseExpiresAt: number | null;
  verifier: string | null;
  verifyVerdict: "pass" | "fail" | null;
  verifyPending: boolean;
  sampled: boolean;
  evidence: string | null;
  verifyEvidence: string | null;
  notes: string | null;
  defect: string | null;
  blockedBy: string | null;
  stale: boolean;
  canary?: boolean;
  canaryBreach?: boolean;
}

export interface RunSummary {
  number: number;
  name: string;
  build: string;
  status: QaRun["status"];
  retestOf: number | null;
  createdBy: string;
  createdAt: number;
  closedAt: number | null;
  counts: Record<QaResult["verdict"], number>;
  verifyPending: number;
  gate: QaRun["gate"];
}

export function resultRows(q: Q, p: Scope, run: QaRun, founder: boolean): ResultRow[] {
  const rows = q.select({ r: qaResults, c: qaCases, defect: tasks.number }).from(qaResults).innerJoin(qaCases, eq(qaCases.id, qaResults.caseId)).leftJoin(tasks, eq(tasks.id, qaResults.defectTaskId)).where(eq(qaResults.runId, run.id)).all();
  const keyOf = new Map(rows.map((x) => [x.c.id, caseKey(p, x.c.number)]));
  return rows
    .map(({ r, c, defect }) => ({
      id: r.id,
      key: r.snapshot.key,
      title: r.snapshot.title,
      domain: r.snapshot.domain,
      risk: r.snapshot.risk,
      verdict: r.verdict,
      final: finalVerdict(r),
      executor: r.executor,
      leaseExpiresAt: r.leaseExpiresAt,
      verifier: r.verifier,
      verifyVerdict: r.verifyVerdict,
      verifyPending: needsVerify(r) && !c.canary,
      sampled: r.sampled,
      evidence: r.evidence,
      verifyEvidence: r.verifyEvidence,
      notes: r.notes,
      defect: defect != null ? taskKey(p, defect) : null,
      blockedBy: r.blockedBy ? (keyOf.get(r.blockedBy) ?? null) : null,
      stale: r.snapshot.version !== c.version,
      ...(founder ? { canary: c.canary, canaryBreach: r.canaryBreach } : {}),
    }))
    .sort((a, b) => riskOrder(a.risk) - riskOrder(b.risk) || keyNumber(a.key) - keyNumber(b.key));
}

export function listRuns(p: Scope, q: Q = read()): RunSummary[] {
  const canaries = new Set(q.select({ id: qaCases.id }).from(qaCases).where(and(eq(qaCases.projectId, p.id), eq(qaCases.canary, true))).all().map((c) => c.id));
  return q
    .select()
    .from(qaRuns)
    .where(eq(qaRuns.projectId, p.id))
    .orderBy(desc(qaRuns.number))
    .all()
    .map((run) => {
      const rows = q.select().from(qaResults).where(eq(qaResults.runId, run.id)).all();
      const counts = { pending: 0, pass: 0, fail: 0, blocked: 0, skipped: 0 } as Record<QaResult["verdict"], number>;
      for (const r of rows) counts[finalVerdict(r)]++;
      return {
        number: run.number,
        name: run.name,
        build: run.build,
        status: run.status,
        retestOf: run.retestOf ? (q.select({ n: qaRuns.number }).from(qaRuns).where(eq(qaRuns.id, run.retestOf)).get()?.n ?? null) : null,
        createdBy: run.createdBy,
        createdAt: run.createdAt,
        closedAt: run.closedAt,
        counts,
        verifyPending: rows.filter((r) => needsVerify(r) && !canaries.has(r.caseId)).length,
        gate: run.gate,
      };
    });
}
