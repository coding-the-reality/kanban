import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/app/mcp/route";
import type { Project } from "@/server/db/schema";
import { casesMarkdown, casesXlsx, exportCases, exportJourneys, journeysMarkdown, journeysXlsx } from "@/server/qa-export";
import { FOUNDER } from "@/server/services/core";
import { reindexProject } from "@/server/services/docs";
import { caseDetail, createTestCases, listJourneys, rankSimilar, resolveDuplicate, setCanary, updateTestCase, type CaseInput } from "@/server/services/qa-cases";
import { chapman, closeRun, computeGate, qaSummary, startRetest, wilsonLower } from "@/server/services/qa-gate";
import { addItems, coverage, decideWaivers, importRequirements, planQa, qaSlice, recordRead, syncInventory, updateQaSettings, waiveCells } from "@/server/services/qa-inventory";
import { claimTest, claimVerification, recordResult, recordVerification, releaseTest, setQaLanes, startRun } from "@/server/services/qa-runs";
import { getTask, moveTask } from "@/server/services/tasks";
import { checkCriterion, claimNext, submitForReview } from "@/server/services/workflow";
import { expectError, freshDb, makeProject } from "./helpers";

const DOC = "app/docs/02-billing.md";
const MD = `# Billing

Billing covers invoices and fees.

## Invoices

Members create invoices with a due date 1-90 days out.

## Late fees

### Calculation

A late fee applies after 30 days.
`;

let root: string;
let p: Project;

function write(rel: string, content: string) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), content);
}

beforeEach(() => {
  freshDb();
  root = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-qa-"));
  process.env.KANBAN_PROJECTS_ROOT = root;
  write(DOC, MD);
  write("app/src/invoice.ts", "export function createInvoice(dueDays: number) {\n  if (dueDays > 90) throw new Error('too far');\n}\n");
  p = makeProject("test", "KT", { docRoots: ["app/docs/**/*.md"] });
  reindexProject(p);
});
afterEach(() => delete process.env.KANBAN_PROJECTS_ROOT);

const item = (anchor: string) => {
  syncInventory(p);
  return coverage(p).find((i) => i.anchor === anchor)!;
};
const readAll = (agent = "designer") => recordRead(p, agent, DOC, null);
const tc = (title: string, anchor: string, extra: Partial<CaseInput> = {}): CaseInput => ({
  title,
  domain: "billing",
  steps: [`do ${title}`],
  expected: `${title} works`,
  covers: [{ item: item(anchor).id }],
  ...extra,
});
/** One case per section so the inventory is fully covered. */
function designAll(agent = "designer") {
  readAll(agent);
  return createTestCases(p, [tc("Overview tour of billing", "billing"), tc("Invoice due date window", "invoices"), tc("Late fee threshold", "calculation")], agent);
}
function runAll(agent: string, verdicts: Record<string, "pass" | "fail"> = {}) {
  for (;;) {
    const { assignment: a } = claimTest(p, agent);
    if (!a) return;
    const v = verdicts[a.case.key] ?? "pass";
    recordResult(p, agent, { result: a.result, verdict: v, evidence: `ran ${a.case.key}`, notes: v === "fail" ? "it broke" : undefined });
  }
}

describe("inventory", () => {
  it("syncs sections with text of their own into the domain named after the doc", () => {
    syncInventory(p);
    const items = coverage(p);
    expect(items.map((i) => [i.anchor, i.domain, i.cells.map((c) => c.dimension)])).toEqual([
      ["billing", "billing", ["trace"]],
      ["calculation", "billing", ["trace"]],
      ["invoices", "billing", ["trace"]],
    ]);
  });

  it("refuses to cover a section the agent hasn't read at its current version, and a changed section makes its cases suspect", () => {
    expectError(() => createTestCases(p, [tc("Invoice due date window", "invoices")], "designer"), "forbidden", /read_doc first/);
    readAll();
    const [c] = createTestCases(p, [tc("Invoice due date window", "invoices")], "designer");
    expect(item("invoices").cells[0]).toMatchObject({ status: "covered", cases: [c!.key] });

    write(DOC, MD.replace("1-90", "1-60"));
    reindexProject(p);
    expect(item("invoices").cells[0]!.status).toBe("suspect");
    expect(item("billing").cells[0]!.status).toBe("open"); // its own text didn't change
    expectError(() => updateTestCase(p, c!.key, { confirm: true }, "designer"), "forbidden", /changed since you read it/);
    readAll();
    updateTestCase(p, c!.key, { expected: "Due dates 1-60 days out are accepted", confirm: true }, "designer");
    expect(item("invoices").cells[0]!.status).toBe("covered");
    expect(caseDetail(p, c!.key).version).toBe(2);
  });

  it("checks quotes from code against the file, accepts URLs for UI findings, and applies dimensions by kind", () => {
    expectError(() => addItems(p, [{ kind: "endpoint", name: "POST /invoices", domain: "billing", source: "app/src/invoice.ts:1", quote: "function makeInvoice(" }], "designer"), "invalid", /isn't in/);
    expectError(() => addItems(p, [{ kind: "endpoint", name: "POST /invoices", domain: "billing", source: "../outside.ts", quote: "whatever text" }], "designer"), "invalid");
    const [e, s] = addItems(
      p,
      [
        { kind: "endpoint", name: "POST /invoices", domain: "billing", source: "app/src/invoice.ts:1", quote: "export function createInvoice(dueDays: number)", risk: "critical" },
        { kind: "screen", name: "Invoice list", domain: "billing", source: "http://localhost:3000/invoices" },
      ],
      "designer",
    );
    expect([e!.origin, s!.origin]).toEqual(["code", "ui"]);
    const endpoint = coverage(p).find((i) => i.id === e!.id)!;
    expect(endpoint.cells.map((c) => c.dimension)).toEqual(["happy_path", "validation", "permissions", "concurrency", "performance", "security", "resilience"]);
    expectError(() => createTestCases(p, [{ ...tc("x", "invoices"), covers: [{ item: e!.id, dimensions: ["accessibility"] }] }], "designer"), "invalid", /doesn't apply/);
  });

  it("waivers wait for the founder; a rejected one reopens the cell", () => {
    readAll();
    waiveCells(p, [{ item: item("billing").id, dimension: "trace", reason: "background only" }], "designer");
    expect(item("billing").cells[0]!.status).toBe("waiver_pending");
    decideWaivers(p, "all", true);
    expect(item("billing").cells[0]!.status).toBe("waived");
    decideWaivers(p, [item("billing").cells[0]!.waiver!.id], false);
    expect(item("billing").cells[0]!.status).toBe("open");
  });

  it("an item with the same name in another domain isn't silently moved", () => {
    const [screen] = addItems(p, [{ kind: "screen", name: "Invoice list", domain: "billing", source: "http://localhost/invoices" }], "designer");
    expectError(() => addItems(p, [{ kind: "screen", name: "Invoice list", domain: "invoices", source: "http://localhost/x" }], "designer"), "conflict", /already exists in domain billing/);
    expect(addItems(p, [{ kind: "screen", name: "Invoice list", domain: "invoices", source: "http://localhost/x", move: true }], "designer")[0]).toMatchObject({ id: screen!.id, domain: "invoices" });
  });

  it("the founder's exclude list takes a doc's sections out of the inventory and back", () => {
    write("app/docs/plans/m1.md", "# Build plan\n\nStep one.\n");
    reindexProject(p);
    syncInventory(p);
    expect(coverage(p).some((i) => i.domain === "m1")).toBe(true);
    expectError(() => updateQaSettings(p, { exclude: ["app/docs/plans"] }, "designer"), "forbidden");
    expect(updateQaSettings(p, { exclude: ["./app/docs/plans", "app\\docs\\plans"] }).exclude).toEqual(["app/docs/plans"]);
    expect(coverage(p).some((i) => i.domain === "m1")).toBe(false);
    expect(qaSummary(p).excluded).toEqual({ paths: ["app/docs/plans"], sections: 1 });
    expect(item("billing")).toBeDefined(); // other docs stay
    updateQaSettings(p, { exclude: [] });
    expect(coverage(p).some((i) => i.domain === "m1")).toBe(true);
  });

  it("imports sqa requirements with their endpoints and routes", () => {
    importRequirements(p, [{ id: "REQ-012", title: "Members see only their invoices", type: "security", priority: "P0", area: "Invoices", acceptance: ["403 for others"], endpoints: ["GET /api/invoices/{id}"], routes: ["/invoices"] }], FOUNDER);
    const mine = coverage(p).filter((i) => i.domain === "invoices");
    expect(mine.map((i) => [i.kind, i.name, i.risk])).toEqual([
      ["endpoint", "GET /api/invoices/{id}", "critical"],
      ["other", "REQ-012 Members see only their invoices", "critical"],
      ["route", "/invoices", "critical"],
    ]);
  });
});

describe("cases", () => {
  it("scores paraphrases as similar and unrelated cases as not", () => {
    const corpus = [
      { id: 1, text: "Create an invoice due in 30 days. Open the invoices list. Create invoice due in 30 days. Invoice is saved with due date 30 days out" },
      { id: 2, text: "Late fee after day 31. Move the clock past due. A late fee is added to the invoice" },
    ];
    const hits = rankSimilar(corpus, "Creating an invoice due 30 days later. Open invoices. Create an invoice due in 30 days. The invoice saves with a due date 30 days out");
    expect(hits.map((h) => h.id)).toEqual([1]);
  });

  it("a likely duplicate is a draft until resolved; folding it moves its covers to the survivor", () => {
    readAll();
    const [a] = createTestCases(p, [{ ...tc("Create invoice due in 30 days", "invoices"), steps: ["Open the invoices list", "Create an invoice due in 30 days"], expected: "Invoice saved with due date 30 days out" }], "designer");
    const [b] = createTestCases(p, [{ ...tc("Creating an invoice due 30 days later", "billing"), steps: ["Open invoices", "Create an invoice due in 30 days"], expected: "The invoice is saved with a due date 30 days out" }], "designer");
    expect(b).toMatchObject({ status: "draft", duplicates: [expect.objectContaining({ key: a!.key })] });
    expect(item("billing").cells[0]!.status).toBe("open"); // drafts don't count
    resolveDuplicate(p, b!.key, a!.key, "same check", "designer");
    expect(item("billing").cells[0]).toMatchObject({ status: "covered", cases: [a!.key] });
    expectError(() => resolveDuplicate(p, b!.key, null, "again", "designer"), "conflict");
  });

  it("exports cases and journeys as Markdown and Excel, without canary flags", async () => {
    readAll();
    const made = createTestCases(
      p,
      [
        { ...tc("Overview tour of billing", "billing"), temp_id: "tour", preconditions: "Signed in" },
        { ...tc("Invoice due date window", "invoices"), temp_id: "due" },
        { ...tc("Late fee threshold", "calculation"), journey_steps: ["tour", "due"], steps: ["start", "finish"], expected: "journey holds" },
      ],
      "designer",
    );
    setCanary(p, made[1]!.key, { canary: true, verdict: "pass" });
    const cases = exportCases(p, { domain: "billing" });
    expect(cases.map((c) => c.key)).toEqual(made.map((c) => c!.key));
    expect(cases[0]).toMatchObject({ preconditions: "Signed in", lastResult: "not run", covers: [expect.stringContaining("02-billing.md#billing")] });
    expect(JSON.stringify(cases)).not.toMatch(/canary/i);
    const md = casesMarkdown("Test", cases, { domain: "billing" });
    expect(md).toContain(`### ${made[0]!.key}: Overview tour of billing`);
    expect(md).toContain("**Preconditions**\n\nSigned in");
    expect(md).not.toMatch(/canary/i);
    expect(journeysMarkdown("Test", exportJourneys(p))).toContain(`1. ${made[0]!.key}: Overview tour of billing (not run)`);
    for (const buf of [await casesXlsx(cases), await journeysXlsx(exportJourneys(p))]) expect(buf.subarray(0, 2).toString()).toBe("PK"); // a zip, i.e. an .xlsx
    expect(exportCases(p, { domain: "nope" })).toEqual([]);
  });

  it("a journey can pass through the same step twice, and journeys list in key order", () => {
    readAll();
    const made = createTestCases(
      p,
      [
        { ...tc("Overview tour of billing", "billing"), temp_id: "tour" },
        { ...tc("Invoice due date window", "invoices"), temp_id: "due" },
        { ...tc("Late fee threshold", "calculation"), journey_steps: ["tour", "due", "tour"], steps: ["start", "middle", "back"], expected: "journey holds" },
      ],
      "designer",
    );
    const journey = made[2]!.key;
    expect(listJourneys(p)).toEqual([expect.objectContaining({ key: journey, steps: [made[0], made[1], made[0]].map((c) => expect.objectContaining({ key: c!.key })) })]);
    expect(caseDetail(p, journey).links.steps).toEqual([made[0]!.key, made[1]!.key, made[0]!.key]);
    expect(caseDetail(p, made[0]!.key).links.journeys).toEqual([journey]);
  });

  it("only an active case can be a canary; the timeline tells set and removed apart", () => {
    readAll();
    const [a, b] = createTestCases(p, [tc("Overview tour of billing", "billing"), tc("Overview tour of the billing page", "billing")], "designer");
    expect(b!.status).toBe("draft");
    resolveDuplicate(p, b!.key, a!.key, "same tour", "designer");
    expectError(() => setCanary(p, b!.key, { canary: true, verdict: "pass" }), "conflict", /only active cases/);
    setCanary(p, a!.key, { canary: true, verdict: "pass" });
    setCanary(p, a!.key, { canary: false });
    expect(caseDetail(p, a!.key, true).activity.map((x) => x.action)).toEqual(["qa.case.created", "qa.case.canary_set", "qa.case.canary_removed"]);
    expect(caseDetail(p, b!.key).activity.map((x) => x.action)).toContain("qa.case.folded_as_duplicate");
  });

  it("a design slice can't be submitted while its domain has open cells", () => {
    const [task] = planQa(p, FOUNDER);
    expect(task).toMatchObject({ title: "Design tests: billing", status: "ready", labels: [expect.objectContaining({ name: "qa:design" })] });
    expect(planQa(p, FOUNDER)).toEqual([]); // already planned
    const t = claimNext(p, "designer", { label: "qa:design" }).task!;
    for (let i = 1; i <= t.criteria.length; i++) checkCriterion(p, t.key, i, "qa_slice shows it", "designer");
    expectError(() => submitForReview(p, t.key, "done", "designer"), "conflict", /3 open or suspect cells in billing/);
    designAll();
    expect(qaSlice(p, "billing", "designer")).toMatchObject({ open: 0 });
    expect(submitForReview(p, t.key, "done", "designer").status).toBe("in_review");
  });
});

describe("runs", () => {
  it("claims critical first, waits for setup cases and blocks what a failed setup feeds", () => {
    readAll();
    addItems(p, [{ path: DOC, anchor: "calculation", risk: "critical" }], FOUNDER);
    const [, , fee] = createTestCases(
      p,
      [
        { ...tc("Overview tour of billing", "billing"), temp_id: "tour" },
        { ...tc("Invoice due date window", "invoices"), requires: ["tour"] },
        tc("Late fee threshold", "calculation"),
      ],
      "designer",
    );
    startRun(p, { name: "r1", build: "v1" }, FOUNDER);
    const first = claimTest(p, "runner").assignment!;
    expect(first.case).toMatchObject({ key: fee!.key, risk: "critical" });
    expect(first.sources[0]).toMatchObject({ path: DOC, anchor: "calculation" });
    const tour = claimTest(p, "runner").assignment!;
    expect(claimTest(p, "other").reason).toMatch(/2 held \(by you or other agents\), 1 waiting on their setup cases/);
    expectError(() => recordResult(p, "runner", { result: tour.result, verdict: "pass" }), "invalid", /evidence/);
    expectError(() => recordResult(p, "other", { result: tour.result, verdict: "fail", evidence: "x", notes: "y" }), "forbidden");
    const r = recordResult(p, "runner", { result: tour.result, verdict: "fail", evidence: "screenshot.png", notes: "the page is blank" });
    const defect = getTask(p, r.defect!);
    expect(defect).toMatchObject({ status: "ready", priority: "medium", labels: expect.arrayContaining([expect.objectContaining({ name: "defect" })]) });
    expect(defect.body).toContain("the page is blank");
    expect(claimTest(p, "runner").reason).toMatch(/1 pending, of which 1 held/); // the step was blocked by its failed setup
    expect(caseDetail(p, "KT-T2").results[0]).toMatchObject({ verdict: "blocked" });
  });

  it("verification is blind, never by the executor, and a verifier's fail overrides a pass and files a defect", () => {
    updateQaSettings(p, { sampleRate: 1 });
    designAll();
    startRun(p, { name: "r1", build: "v1" }, FOUNDER);
    runAll("runner");
    expect(claimVerification(p, "runner").reason).toMatch(/3 executed by you/);
    const v = claimVerification(p, "checker").assignment!;
    expect(JSON.stringify(v)).not.toMatch(/runner|ran KT/);
    const res = recordVerification(p, "checker", { result: v.result, verdict: "fail", evidence: "video.mp4", notes: "wrong total" });
    expect(res).toMatchObject({ agree: false, final: "fail", defect: expect.stringMatching(/^KT-\d+$/) });
    expect(computeGate(p).details.verified).toEqual({ agree: 0, total: 1, pending: 2 });
  });

  it("a lane connection claims and verifies only its lane's cases, and release_test hands a claim back", () => {
    updateQaSettings(p, { sampleRate: 1 });
    designAll();
    expectError(() => setQaLanes(p, { ui: ["KT-T99"] }, "planner"), "not_found", /KT-T99 \(lane ui\)/);
    expectError(() => setQaLanes(p, { ui: ["KT-T1"], api: ["KT-T1"] }, "planner"), "invalid", /both lane ui and lane api/);
    expect(setQaLanes(p, { ui: ["KT-T1", "KT-T1"], api: ["KT-T2", "KT-T3"] }, "planner")).toEqual({ ui: 1, api: 2 });
    updateQaSettings(p, { go: 80 }); // the founder's settings keep the lanes
    startRun(p, { name: "r1", build: "v1" }, FOUNDER);

    const ui = claimTest(p, "ui-1", { lane: "ui" }).assignment!;
    expect(ui.case.key).toBe("KT-T1");
    expect(claimTest(p, "ui-1", { lane: "ui" }).reason).toMatch(/1 pending, of which 1 held/);
    expect(claimTest(p, "x", { lane: "nope" }).reason).toMatch(/no pending results in lane nope/);
    expectError(() => releaseTest(p, "api-1", { result: ui.result, reason: "not mine" }), "forbidden", /You don't hold KT-T1/);
    expectError(() => releaseTest(p, "ui-1", { result: ui.result, reason: " " }), "invalid", /reason/);
    expect(releaseTest(p, "ui-1", { result: ui.result, reason: "batch ended" }).released).toBe("execution");
    const again = claimTest(p, "ui-2", { lane: "ui" }).assignment!;
    expect(again.case.key).toBe("KT-T1");
    recordResult(p, "ui-2", { result: again.result, verdict: "pass", evidence: "shot.png" });
    for (let a = claimTest(p, "api-1", { lane: "api" }).assignment; a; a = claimTest(p, "api-1", { lane: "api" }).assignment) {
      expect(a.case.key).not.toBe("KT-T1");
      recordResult(p, "api-1", { result: a.result, verdict: "pass", evidence: "curl" });
    }

    expect(claimVerification(p, "api-1", { lane: "api" }).reason).toMatch(/2 executed by you/);
    const v = claimVerification(p, "v-ui", { lane: "ui" }).assignment!;
    expect(v.case.key).toBe("KT-T1");
    expect(claimVerification(p, "v-ui", { lane: "ui" }).reason).toMatch(/held by verifiers/);
    expect(releaseTest(p, "v-ui", { result: v.result, reason: "emulator crashed" }).released).toBe("verification");
    expect(claimVerification(p, "v-ui-2", { lane: "ui" }).assignment!.case.key).toBe("KT-T1");
  });
});

describe("MCP", () => {
  async function rpc(method: string, params: Record<string, unknown> = {}) {
    const res = await POST(
      new Request("http://localhost:4400/mcp?project=test&agent=designer", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }),
    );
    const raw = await res.text();
    return JSON.parse(raw.includes("data:") ? raw.split("\n").find((l) => l.startsWith("data:"))!.slice(5) : raw).result;
  }

  it("read_doc leaves a read receipt, the QA tools are listed, and a canary looks like any other case", async () => {
    const names = (await rpc("tools/list")).tools.map((t: { name: string }) => t.name);
    expect(names).toEqual(expect.arrayContaining(["qa_slice", "create_test_cases", "claim_test", "record_result", "claim_verification", "release_gate", "start_retest"]));
    await rpc("tools/call", { name: "read_doc", arguments: { path: DOC, anchor: "late-fees" } });
    const made = await rpc("tools/call", { name: "create_test_cases", arguments: { cases: [tc("Late fee threshold", "calculation")] } });
    const [c] = JSON.parse(made.content[0].text);
    setCanary(p, c.key, { canary: true, verdict: "fail" });
    const got = JSON.parse((await rpc("tools/call", { name: "get_test_case", arguments: { key: c.key } })).content[0].text);
    expect(got.key).toBe(c.key);
    expect(got).not.toHaveProperty("canary");
    expect(got).not.toHaveProperty("canaryVerdict");
  });

  it("&lane= binds claims to a lane, set_qa_lanes is planner-only, and a bad lane name is refused", async () => {
    const list = async (query: string) => {
      const res = await POST(
        new Request(`http://localhost:4400/mcp?project=test&agent=a1${query}`, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
        }),
      );
      const raw = await res.text();
      if (res.status !== 200) return { status: res.status, raw };
      const tools = JSON.parse(raw.includes("data:") ? raw.split("\n").find((l) => l.startsWith("data:"))!.slice(5) : raw).result.tools as { name: string; description: string }[];
      return { status: 200, tools };
    };
    const plain = await list("");
    expect(plain.tools!.map((t) => t.name)).toContain("release_test");
    expect(plain.tools!.map((t) => t.name)).not.toContain("set_qa_lanes");
    const laned = await list("&lane=app&role=planner");
    expect(laned.tools!.map((t) => t.name)).toContain("set_qa_lanes");
    expect(laned.tools!.find((t) => t.name === "claim_test")!.description).toContain('QA lane "app"');
    expect((await list("&lane=../x")).status).toBe(400);
  });
});

describe("release gate", () => {
  it("GO when everything is designed, run and passing; a version bump makes results stale", () => {
    updateQaSettings(p, { sampleRate: 0 });
    const [first] = designAll();
    startRun(p, { name: "r1", build: "v1" }, FOUNDER);
    expect(computeGate(p)).toMatchObject({ verdict: "RETEST", conditions: [{ level: "retest", text: "3 results not executed yet" }] });
    runAll("runner");
    expect(computeGate(p)).toMatchObject({ verdict: "GO", proven: 100, parts: { designed: 100, executed: 100, passed: 100, trusted: 100 } });
    updateTestCase(p, first!.key, { steps: ["a different step"] }, "designer");
    const g = computeGate(p);
    expect(g.parts.executed).toBeCloseTo(66.7);
    expect(g.retest).toEqual([expect.objectContaining({ key: first!.key, reasons: ["the case or its source changed since this run"] })]);
  });

  it("NO_GO on a failed critical case; after the fix the retest covers the case and what it sets up", () => {
    updateQaSettings(p, { sampleRate: 0 });
    readAll();
    addItems(p, [{ path: DOC, anchor: "invoices", risk: "critical" }], FOUNDER);
    const [crit, next] = createTestCases(p, [{ ...tc("Invoice due date window", "invoices"), temp_id: "c" }, { ...tc("Late fee threshold", "calculation"), requires: ["c"] }, tc("Overview tour of billing", "billing")], "designer");
    startRun(p, { name: "r1", build: "v1" }, FOUNDER);
    runAll("runner", { [crit!.key]: "fail" });
    const g = computeGate(p);
    expect(g.verdict).toBe("NO_GO");
    expect(g.conditions.map((c) => c.text)).toEqual([expect.stringMatching(/1 open critical defect: KT-\d+/), `Critical case failed: ${crit!.key}`, "1 result waiting for blind verification"]);
    expectError(() => closeRun(p, undefined, "runner"), "conflict", /1 pending verifications/);
    closeRun(p, undefined, FOUNDER, true);
    moveTask(p, g.defects[0]!.key, "done");
    const after = computeGate(p);
    expect(after.retest.map((r) => [r.key, r.reasons])).toEqual([
      [crit!.key, [`failed; ${g.defects[0]!.key} is fixed`]],
      [next!.key, [`blocked by ${crit!.key}`, `set up by ${crit!.key}, whose defect is fixed`]],
    ]);
    expect(startRetest(p, "v2", undefined, FOUNDER)).toEqual({ run: 2, cases: 2 });
    expect(after.trend).toEqual([expect.objectContaining({ run: 1, verdict: "NO_GO" })]);
  });

  it("a canary passed by an agent forces RETEST and voids that agent's unverified results", () => {
    updateQaSettings(p, { sampleRate: 0 });
    const [canary] = designAll();
    setCanary(p, canary!.key, { canary: true, verdict: "fail" });
    expect(caseDetail(p, canary!.key)).not.toHaveProperty("canary"); // agents can't tell
    startRun(p, { name: "r1", build: "v1" }, FOUNDER);
    runAll("lazy");
    const g = computeGate(p);
    expect(g.verdict).toBe("RETEST");
    expect(g.details.breaches).toEqual(["lazy"]);
    expect(g.parts.executed).toBe(0);
    expect(g.retest.every((r) => r.reasons.includes("executed by an agent that failed a canary"))).toBe(true);
  });

  it("close_run refuses while anything is pending unless the founder forces it", () => {
    designAll();
    startRun(p, { name: "r1", build: "v1" }, FOUNDER);
    expectError(() => closeRun(p, undefined, "runner"), "conflict", /3 pending results/);
    const g = closeRun(p, undefined, FOUNDER, true);
    expect(g).toMatchObject({ verdict: "RETEST", run: { status: "closed" } });
    expect(g.retest.map((r) => r.reasons)).toEqual([["skipped"], ["skipped"], ["skipped"]]);
  });

  it("one open run at a time; a retest needs the open run closed", () => {
    designAll();
    startRun(p, { name: "r1", build: "v1" }, FOUNDER);
    expectError(() => startRun(p, { name: "r2", build: "v2" }, FOUNDER), "conflict", /Run 1 \(r1\) is still open/);
    expectError(() => startRetest(p, "v2", 1, FOUNDER), "conflict", /still open/);
    closeRun(p, undefined, FOUNDER, true);
    expect(startRun(p, { name: "r2", build: "v2" }, FOUNDER).run).toBe(2);
  });

  it("Found counts every failure the run has, not only those in the random re-run sample", () => {
    // critical cases are always in the sample; the medium fail is verified (every fail is) but sits outside it
    updateQaSettings(p, { sampleRate: 0 });
    readAll();
    addItems(p, [{ path: DOC, anchor: "billing", risk: "critical" }], FOUNDER);
    const [, medium] = designAll();
    startRun(p, { name: "r1", build: "v1" }, FOUNDER);
    runAll("runner", { [medium!.key]: "fail" });
    for (let a = claimVerification(p, "checker").assignment; a; a = claimVerification(p, "checker").assignment) {
      const fails = a.case.key === medium!.key;
      recordVerification(p, "checker", { result: a.result, verdict: fails ? "fail" : "pass", evidence: "re-ran", notes: fails ? "same failure" : undefined });
    }
    expect(computeGate(p).residual!.byDomain).toEqual([{ domain: "billing", found: 1, estimate: 1, residual: 0 }]);
  });

  it("estimators: Chapman and the Wilson lower bound", () => {
    expect(chapman(0, 0, 0)).toBe(0);
    expect(chapman(2, 2, 0)).toBe(8);
    expect(chapman(4, 4, 4)).toBe(4);
    expect(wilsonLower(0, 0)).toBe(0);
    expect(wilsonLower(10, 10)).toBeCloseTo(0.909, 3);
  });
});
