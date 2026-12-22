import { and, desc, eq, inArray, or } from "drizzle-orm";
import { qaCases, qaLinks, qaResults, qaRuns, qaSlices, tasks, type QaGateSnapshot, type QaRun, type QaSettings } from "../db/schema";
import { FOUNDER, isHuman, fail, logActivity, read, write, type Actor, type Q, type Scope } from "./core";
import { listCases } from "./qa-cases";
import { RISK_WEIGHT, caseKey, coverage, excludedSections, qaEvents, qaSettings, syncInventory } from "./qa-inventory";
import { listRuns, resultRows, runByNumber, startRun, type ResultRow, type RunStarted } from "./qa-runs";
import { taskKey } from "./tasks";

/** Lower bound of the Wilson score interval (z=1, about 68%): small samples can't claim full trust. */
export function wilsonLower(k: number, n: number, z = 1): number {
  if (n === 0) return 0;
  const ph = k / n;
  const z2 = z * z;
  return (ph + z2 / (2 * n) - z * Math.sqrt((ph * (1 - ph)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
}

/** Chapman's bias-corrected Lincoln-Petersen estimate of the total from two independent finders' overlap. */
export const chapman = (n1: number, n2: number, m: number): number => ((n1 + 1) * (n2 + 1)) / (m + 1) - 1;

export type GateVerdict = "GO" | "GO_WITH_KNOWN_ISSUES" | "RETEST" | "NO_GO" | "NO_RUN";

export interface Gate {
  run: { number: number; name: string; build: string; status: QaRun["status"] } | null;
  verdict: GateVerdict;
  proven: number;
  parts: QaGateSnapshot["parts"];
  details: {
    cells: { covered: number; total: number; waived: number; pendingWaivers: number; open: number };
    executed: { done: number; total: number };
    verified: { agree: number; total: number; pending: number };
    breaches: string[];
  };
  /** `items` lists everything behind a condition when the text only counts them. */
  conditions: { level: "no_go" | "retest"; text: string; items?: string[] }[];
  defects: { key: string; title: string; priority: string; status: string }[];
  residual: { total: number; byDomain: { domain: string; found: number; estimate: number; residual: number }[] } | null;
  retest: { key: string; title: string; reasons: string[] }[];
  explore: string[];
  settings: QaSettings;
  trend: { run: number; build: string; verdict: string; proven: number; at: number }[];
}

const pct = (x: number) => Math.round(x * 1000) / 10;

/** The release gate for a run (the latest one by default). Pure read: callers sync the inventory first. */
export function gateOf(q: Q, p: Scope, runNumber?: number): Gate {
  const settings = qaSettings(p, q);
  const run = runByNumber(q, p, runNumber);
  const items = coverage(p, q);
  const cell = { covered: 0, total: 0, waived: 0, pendingWaivers: 0, open: 0 };
  let cw = 0;
  let tw = 0;
  const criticalOpen: string[] = [];
  for (const i of items) {
    for (const c of i.cells) {
      if (c.status === "waived") {
        cell.waived++;
        continue;
      }
      const w = RISK_WEIGHT[i.risk];
      cell.total++;
      tw += w;
      if (c.status === "covered") {
        cell.covered++;
        cw += w;
      } else {
        if (c.status === "waiver_pending") cell.pendingWaivers++;
        else cell.open++;
        if (i.risk === "critical") criticalOpen.push(`${i.name} (${c.dimension})`);
      }
    }
  }
  const designed = tw ? cw / tw : 0;
  const trend = q
    .select()
    .from(qaRuns)
    .where(and(eq(qaRuns.projectId, p.id), eq(qaRuns.status, "closed")))
    .orderBy(desc(qaRuns.number))
    .limit(20)
    .all()
    .reverse()
    .map((r) => ({ run: r.number, build: r.build, verdict: r.gate?.verdict ?? "?", proven: r.gate?.proven ?? 0, at: r.closedAt ?? r.createdAt }));
  const base = { settings, trend, details: { cells: cell, executed: { done: 0, total: 0 }, verified: { agree: 0, total: 0, pending: 0 }, breaches: [] as string[] } };
  if (!run) {
    return {
      ...base,
      run: null,
      verdict: "NO_RUN",
      proven: 0,
      parts: { designed: pct(designed), executed: 0, passed: 0, trusted: 0 },
      conditions: [{ level: "retest", text: "No test run yet: start one with start_run" }],
      defects: [],
      residual: null,
      retest: [],
      explore: [],
    };
  }

  const all = resultRows(q, p, run, true);
  const rows = all.filter((r) => !r.canary);
  const suspect = new Set(listCases(p, {}, true, q).filter((c) => c.suspect).map((c) => c.key));
  const breaches = [...new Set(all.filter((r) => r.canaryBreach && r.executor).map((r) => r.executor!))];
  const stale = (r: ResultRow) => r.stale || suspect.has(r.key);
  const untrusted = (r: ResultRow) => r.executor != null && breaches.includes(r.executor) && r.verifyVerdict == null;
  const executed = (r: ResultRow) => (r.final === "pass" || r.final === "fail") && !stale(r) && !untrusted(r);
  const w = (r: ResultRow) => RISK_WEIGHT[r.risk];
  const sum = (xs: ResultRow[]) => xs.reduce((s, r) => s + w(r), 0);
  const done = rows.filter(executed);
  const execShare = sum(rows) ? sum(done) / sum(rows) : 0;
  const passShare = sum(done) ? sum(done.filter((r) => r.final === "pass")) / sum(done) : 0;
  const verified = rows.filter((r) => r.verifyVerdict != null);
  const agree = verified.filter((r) => r.verifyVerdict === r.verdict).length;
  const verifyPending = rows.filter((r) => r.verifyPending).length;
  const trusted = verified.length ? wilsonLower(agree, verified.length) : verifyPending ? 0 : 1;
  const proven = pct(designed * execShare * passShare * trusted);

  // defects found by this run, still open (canary-linked ones are the founder's known bugs, not this run's findings)
  const defectKeys = [...new Set(rows.map((r) => r.defect).filter((k): k is string => !!k))];
  const nums = defectKeys.map((k) => Number(k.slice(k.lastIndexOf("-") + 1)));
  const defectRows = nums.length ? q.select().from(tasks).where(and(eq(tasks.projectId, p.id), inArray(tasks.number, nums))).all() : [];
  const defects = defectRows.map((t) => ({ key: taskKey(p, t.number), title: t.title, priority: t.priority, status: t.status, archived: t.archivedAt != null }));
  const openDefects = defects.filter((d) => d.status !== "done" && d.status !== "canceled" && !d.archived);
  const fixed = new Set(defects.filter((d) => d.status === "done").map((d) => d.key));

  const conditions: Gate["conditions"] = [];
  const crit = rows.filter((r) => r.risk === "critical");
  const urgent = openDefects.filter((d) => d.priority === "urgent");
  if (urgent.length) conditions.push({ level: "no_go", text: `${urgent.length} open critical defect${urgent.length > 1 ? "s" : ""}: ${urgent.map((d) => d.key).join(", ")}` });
  const critFail = crit.filter((r) => r.final === "fail");
  if (critFail.length) conditions.push({ level: "no_go", text: `Critical case${critFail.length > 1 ? "s" : ""} failed: ${critFail.map((r) => r.key).join(", ")}` });
  const pending = rows.filter((r) => r.verdict === "pending");
  if (pending.length) conditions.push({ level: "retest", text: `${pending.length} result${pending.length > 1 ? "s" : ""} not executed yet` });
  if (verifyPending) conditions.push({ level: "retest", text: `${verifyPending} result${verifyPending > 1 ? "s" : ""} waiting for blind verification` });
  const critGaps = crit.filter((r) => r.final === "blocked" || r.final === "skipped" || stale(r) || untrusted(r));
  if (critGaps.length) conditions.push({ level: "retest", text: `Critical case${critGaps.length > 1 ? "s" : ""} blocked, skipped, stale or untrusted: ${critGaps.map((r) => r.key).join(", ")}` });
  if (criticalOpen.length) conditions.push({ level: "retest", text: `${criticalOpen.length} uncovered cell${criticalOpen.length > 1 ? "s" : ""} on critical items`, items: criticalOpen });
  if (breaches.length) conditions.push({ level: "retest", text: `Canary failed by ${breaches.join(", ")}: their unverified results don't count` });
  const disputed = crit.filter((r) => r.verifyVerdict != null && r.verifyVerdict !== r.verdict);
  if (disputed.length) conditions.push({ level: "retest", text: `Executor and verifier disagree on critical case${disputed.length > 1 ? "s" : ""} ${disputed.map((r) => r.key).join(", ")}` });

  let verdict: GateVerdict;
  if (conditions.some((c) => c.level === "no_go")) verdict = "NO_GO";
  else if (conditions.length) verdict = "RETEST";
  else if (proven >= settings.go && !openDefects.some((d) => d.priority === "high")) verdict = "GO";
  else if (proven >= settings.goWithIssues) verdict = "GO_WITH_KNOWN_ISSUES";
  else {
    verdict = "RETEST";
    conditions.push({ level: "retest", text: `Proven ${proven}% is below the ${settings.goWithIssues}% needed to ship with known issues` });
  }

  return {
    ...base,
    run: { number: run.number, name: run.name, build: run.build, status: run.status },
    verdict,
    proven,
    parts: { designed: pct(designed), executed: pct(execShare), passed: pct(passShare), trusted: pct(trusted) },
    details: { cells: cell, executed: { done: done.length, total: rows.length }, verified: { agree, total: verified.length, pending: verifyPending }, breaches },
    conditions,
    defects: openDefects.map(({ archived: _a, ...d }) => d),
    ...residualAndRetest(q, p, run, rows, { stale, untrusted, fixed }),
  };
}

/** Undiscovered-failure estimate from the blind sample, and the cases to run again with the reasons. */
function residualAndRetest(
  q: Q,
  p: Scope,
  run: QaRun,
  rows: ResultRow[],
  f: { stale: (r: ResultRow) => boolean; untrusted: (r: ResultRow) => boolean; fixed: Set<string> },
): Pick<Gate, "residual" | "retest" | "explore"> {
  // strata: (domain, critical or not); critical is sampled fully, the rest at the sample rate
  const strata = new Map<string, { domain: string; total: number; fails: number; n1: number; n2: number; m: number; sampled: number }>();
  for (const r of rows.filter((r) => r.verdict === "pass" || r.verdict === "fail")) {
    const k = `${r.domain}|${r.risk === "critical"}`;
    const s = strata.get(k) ?? { domain: r.domain, total: 0, fails: 0, n1: 0, n2: 0, m: 0, sampled: 0 };
    s.total++;
    if (r.final === "fail") s.fails++;
    // only the random sample estimates the total: fails are always verified, so counting them would bias it
    if (r.sampled && r.verifyVerdict) {
      s.sampled++;
      if (r.verdict === "fail") s.n1++;
      if (r.verifyVerdict === "fail") s.n2++;
      if (r.verdict === "fail" && r.verifyVerdict === "fail") s.m++;
    }
    strata.set(k, s);
  }
  const byDomain = new Map<string, { domain: string; found: number; estimate: number; residual: number }>();
  let any = false;
  for (const s of strata.values()) {
    // found: the failures this run actually has; estimate: the sample's capture-recapture total scaled to the stratum, never below found
    const est = s.sampled ? Math.max(s.fails, chapman(s.n1, s.n2, s.m) * (s.total / s.sampled)) : s.fails;
    if (s.sampled) any = true;
    if (!s.sampled && !s.fails) continue;
    const d = byDomain.get(s.domain) ?? { domain: s.domain, found: 0, estimate: 0, residual: 0 };
    d.found += s.fails;
    d.estimate += est;
    d.residual += est - s.fails;
    byDomain.set(s.domain, d);
  }
  const round = (x: number) => Math.round(x * 10) / 10;
  const domains = [...byDomain.values()].map((d) => ({ domain: d.domain, found: round(d.found), estimate: round(d.estimate), residual: round(d.residual) })).sort((a, b) => b.residual - a.residual);
  const residual = any ? { total: round(domains.reduce((s, d) => s + d.residual, 0)), byDomain: domains } : null;

  const retest = new Map<string, { key: string; title: string; reasons: string[] }>();
  const add = (key: string, title: string, why: string) => {
    const e = retest.get(key) ?? { key, title, reasons: [] };
    if (!e.reasons.includes(why)) e.reasons.push(why);
    retest.set(key, e);
  };
  for (const r of rows) {
    if (r.final === "fail") add(r.key, r.title, r.defect && f.fixed.has(r.defect) ? `failed; ${r.defect} is fixed` : `failed${r.defect ? ` (${r.defect})` : ""}`);
    if (r.final === "blocked") add(r.key, r.title, r.blockedBy ? `blocked by ${r.blockedBy}` : "blocked");
    if (r.final === "skipped") add(r.key, r.title, "skipped");
    if (r.final === "pending") add(r.key, r.title, "not executed");
    if (f.stale(r)) add(r.key, r.title, "the case or its source changed since this run");
    if (f.untrusted(r)) add(r.key, r.title, "executed by an agent that failed a canary");
    if (r.risk === "critical" && r.final === "pass" && !r.verifyVerdict) add(r.key, r.title, "critical pass not verified");
  }
  // neighbours of fixed defects: what they set up, the journeys they are part of, and related cases
  const fixedKeys = rows.filter((r) => r.defect && f.fixed.has(r.defect)).map((r) => r.key);
  if (fixedKeys.length) {
    const cases = q.select({ id: qaCases.id, number: qaCases.number, title: qaCases.title, status: qaCases.status, canary: qaCases.canary }).from(qaCases).where(eq(qaCases.projectId, p.id)).all();
    const byKey = new Map(cases.map((c) => [caseKey(p, c.number), c]));
    const byId = new Map(cases.map((c) => [c.id, c]));
    const ids = fixedKeys.map((k) => byKey.get(k)!.id);
    const links = q.select().from(qaLinks).where(or(inArray(qaLinks.fromCaseId, ids), inArray(qaLinks.toCaseId, ids))).all();
    for (const l of links) {
      const fromFixed = ids.includes(l.fromCaseId);
      const other = byId.get(fromFixed ? l.toCaseId : l.fromCaseId);
      if (!other || other.status !== "active" || other.canary) continue;
      const via = caseKey(p, byId.get(fromFixed ? l.fromCaseId : l.toCaseId)!.number);
      if (l.kind === "sets_up" && !fromFixed) continue; // what set the fixed case up is unaffected
      if (l.kind === "step" && fromFixed) continue; // a fixed journey's own steps were tested on their own
      add(caseKey(p, other.number), other.title, l.kind === "step" ? `journey through ${via}, whose defect is fixed` : `${l.kind === "sets_up" ? "set up by" : "related to"} ${via}, whose defect is fixed`);
    }
  }
  for (const c of q.select().from(qaCases).where(and(eq(qaCases.projectId, p.id), eq(qaCases.status, "active"), eq(qaCases.canary, false))).all()) {
    if (c.createdAt > run.createdAt && !rows.some((r) => r.key === caseKey(p, c.number))) add(caseKey(p, c.number), c.title, "new since this run");
  }
  return { residual, retest: [...retest.values()], explore: domains.filter((d) => d.residual >= 1).map((d) => d.domain) };
}

export function computeGate(p: Scope, runNumber?: number): Gate {
  syncInventory(p);
  return gateOf(read(), p, runNumber);
}

export interface QaSummary {
  domains: { domain: string; items: number; cells: number; covered: number; waived: number; open: number; cases: number; drafts: number; design: { key: string; status: string } | null }[];
  openRun: { number: number; name: string; pending: number; verifyPending: number } | null;
  verdict: GateVerdict;
  proven: number;
  /** Doc paths the founder keeps out of the inventory, and how many sections that hides. */
  excluded: { paths: string[]; sections: number };
}

/** qa_summary: per-domain coverage, design tasks, the open run and the latest gate verdict. */
export function qaSummary(p: Scope, founder = false): QaSummary {
  syncInventory(p);
  const q = read();
  const items = coverage(p, q);
  const cases = listCases(p, {}, founder, q).filter((c) => c.status === "active" || c.status === "draft");
  const slices = q
    .select({ domain: qaSlices.domain, number: tasks.number, status: tasks.status })
    .from(qaSlices)
    .innerJoin(tasks, eq(tasks.id, qaSlices.taskId))
    .where(eq(qaSlices.projectId, p.id))
    .orderBy(qaSlices.taskId)
    .all();
  const names = [...new Set([...items.map((i) => i.domain), ...cases.map((c) => c.domain)])].sort();
  const run = listRuns(p, q).find((r) => r.status === "open");
  const g = gateOf(q, p);
  return {
    domains: names.map((domain) => {
      const cells = items.filter((i) => i.domain === domain).flatMap((i) => i.cells);
      const s = slices.filter((x) => x.domain === domain).at(-1);
      return {
        domain,
        items: items.filter((i) => i.domain === domain).length,
        cells: cells.length,
        covered: cells.filter((c) => c.status === "covered").length,
        waived: cells.filter((c) => c.status === "waived" || c.status === "waiver_pending").length,
        open: cells.filter((c) => c.status === "open" || c.status === "suspect").length,
        cases: cases.filter((c) => c.domain === domain && c.status === "active").length,
        drafts: cases.filter((c) => c.domain === domain && c.status === "draft").length,
        design: s ? { key: taskKey(p, s.number), status: s.status } : null,
      };
    }),
    openRun: run ? { number: run.number, name: run.name, pending: run.counts.pending, verifyPending: run.verifyPending } : null,
    verdict: g.verdict,
    proven: g.proven,
    excluded: { paths: qaSettings(p, q).exclude, sections: excludedSections(p, q) },
  };
}

const snapshotOf = (g: Gate): QaGateSnapshot => ({ verdict: g.verdict, proven: g.proven, parts: g.parts, residual: g.residual?.total ?? null });

/** close_run: refuses while results or verifications are pending; the founder can force (pending results become skipped). */
export function closeRun(p: Scope, runNumber: number | undefined, actor: Actor, force = false): Gate {
  syncInventory(p);
  const g = write(
    (q) => {
      const run = runByNumber(q, p, runNumber, true);
      if (!run) fail("not_found", runNumber != null ? `Run ${runNumber} isn't open` : "No open run");
      const rows = resultRows(q, p, run!, true);
      const pending = rows.filter((r) => r.verdict === "pending").length;
      const verify = rows.filter((r) => r.verifyPending).length;
      if ((pending || verify) && !(force && isHuman(actor))) fail("conflict", `Run ${run!.number} still has ${pending} pending results and ${verify} pending verifications`);
      if (pending) {
        q.update(qaResults)
          .set({ verdict: "skipped", notes: "Skipped: the founder closed the run", executor: null, leaseExpiresAt: null, executedAt: Date.now() })
          .where(and(eq(qaResults.runId, run!.id), eq(qaResults.verdict, "pending")))
          .run();
      }
      const gate = gateOf(q, p, run!.number);
      q.update(qaRuns).set({ status: "closed", closedAt: Date.now(), gate: snapshotOf(gate) }).where(eq(qaRuns.id, run!.id)).run();
      logActivity(q, p.id, null, actor, "qa.run.closed", null, { run: run!.number, verdict: gate.verdict, proven: gate.proven, forced: force && pending + verify > 0 });
      return gate;
    },
    qaEvents(p),
  );
  return { ...g, run: { ...g.run!, status: "closed" } };
}

/** start_retest: a new run of the gate's retest list for a new build, with the project's canaries mixed back in. */
export function startRetest(p: Scope, build: string, runNumber: number | undefined, actor: Actor): RunStarted {
  const g = computeGate(p, runNumber);
  if (!g.run) fail("conflict", "No run to retest");
  const q = read();
  const canaries = q.select({ number: qaCases.number }).from(qaCases).where(and(eq(qaCases.projectId, p.id), eq(qaCases.status, "active"), eq(qaCases.canary, true))).all();
  const keys = [...g.retest.map((r) => r.key), ...canaries.map((c) => caseKey(p, c.number))];
  if (!g.retest.length) fail("conflict", `Nothing to retest from run ${g.run!.number}`);
  const from = runByNumber(q, p, g.run!.number)!;
  return startRun(p, { name: `Retest of run ${from.number}`, build, cases: keys }, actor, from.id);
}
