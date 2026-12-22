import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { QA_CASE_STATUSES } from "../db/schema";
import type { Scope } from "../services/core";
import { casePatch, caseInput, caseDetail, createTestCases, linkCases, linkInput, listCases, resolveDuplicate, updateTestCase } from "../services/qa-cases";
import { closeRun, computeGate, qaSummary, startRetest } from "../services/qa-gate";
import { addItems, importRequirements, itemInput, planQa, qaSlice, sqaRequirements, waiveCells, waiverInput } from "../services/qa-inventory";
import { claimTest, claimVerification, lanesInput, recordResult, recordVerification, releaseTest, resultInput, runInput, setQaLanes, startRun, verifyInput } from "../services/qa-runs";
import type { Binding } from "./tools";

export type Respond = (fn: () => unknown) => { content: { type: "text"; text: string }[]; isError?: boolean };

/** The QA ledger tools (see the QA section of AGENT_PROTOCOL.md). Canary cases never appear in anything an agent gets. */
export function registerQaTools(server: McpServer, p: Scope, agent: string, respond: Respond, binding: Pick<Binding, "planner" | "lane"> = {}): void {
  const laneNote = binding.lane ? ` This connection is bound to QA lane "${binding.lane}": only that lane's cases are handed out.` : "";
  const caseKey = z.string().describe(`Test case key, e.g. ${p.keyPrefix}-T12`);
  const run = z.number().int().min(1).optional().describe("Run number; default the latest open run");

  server.registerTool(
    "qa_summary",
    { description: "QA ledger overview: per domain its inventory cells (covered, waived, open), cases, drafts and design task; the open run; the latest release verdict." },
    async () => respond(() => qaSummary(p)),
  );

  server.registerTool(
    "plan_qa",
    { description: 'Create one ready "Design tests: <domain>" task (label qa:design) for every domain with open cells and no unfinished design task. Claim them with claim_next label "qa:design".' },
    async () => respond(() => planQa(p, agent)),
  );

  server.registerTool(
    "qa_slice",
    {
      description:
        "One domain's inventory: every item (doc sections and product elements) with each applicable cell's state (open, covered, suspect, waived, waiver_pending), whether you have read each section at its current version (readByYou), and the domain's existing cases. Start every design task here.",
      inputSchema: z.object({ domain: z.string() }),
    },
    async ({ domain }) => respond(() => qaSlice(p, domain, agent)),
  );

  server.registerTool(
    "add_items",
    {
      description:
        "Add product elements found in code or the UI (screen, route, endpoint, entity, role, setting, integration, other) with a source: path[:line] relative to the projects root plus an exact quote from that file (the board checks it), or a URL for UI-only findings. Same kind + name updates the item; if it lives in another domain the call is refused unless move: true. Also sets a doc section's domain or risk: pass { path, anchor, domain, risk }.",
      inputSchema: z.object({ items: z.array(itemInput).min(1).max(200) }),
    },
    async ({ items }) => respond(() => addItems(p, items, agent)),
  );

  server.registerTool(
    "import_requirements",
    {
      description: "Import the `requirements` array of an sqa qa/requirements.json: each requirement, endpoint and route becomes an inventory item in its area (P0 critical ... P3 low).",
      inputSchema: z.object({ requirements: sqaRequirements }),
    },
    async ({ requirements }) => respond(() => importRequirements(p, requirements, agent)),
  );

  server.registerTool(
    "create_test_cases",
    {
      description:
        "Create up to 200 test cases in one transaction. Each covers inventory cells: { item, dimensions } (a doc section takes no dimensions; you must have read it with read_doc at its current version). A case that resembles an existing one comes back as a draft with `duplicates`: call resolve_duplicate for it; drafts don't count as coverage. requires: cases whose end state this one starts from (it waits for them and is blocked when they fail). journey_steps: for an end-to-end journey case, its step cases in order (a case may appear more than once).",
      inputSchema: z.object({ cases: z.array(caseInput).min(1).max(200) }),
    },
    async ({ cases }) => respond(() => createTestCases(p, cases, agent)),
  );

  server.registerTool(
    "resolve_duplicate",
    {
      description: "Decide a draft case: duplicate_of an active case (its covers and links move there) or null when it is distinct, with your reason.",
      inputSchema: z.object({ key: caseKey, duplicate_of: z.string().nullable(), reason: z.string() }),
    },
    async ({ key, duplicate_of, reason }) => respond(() => resolveDuplicate(p, key, duplicate_of, reason, agent)),
  );

  server.registerTool(
    "update_test_case",
    {
      description:
        "Edit a case. Changing title, preconditions, steps or expected bumps its version (results on older versions count as stale). covers replaces its covers. confirm: true after re-reading changed sections clears suspect covers. retire: true when the behaviour no longer exists.",
      inputSchema: z.object({ key: caseKey, fields: casePatch.strict() }),
    },
    async ({ key, fields }) => respond(() => updateTestCase(p, key, fields, agent)),
  );

  server.registerTool(
    "get_test_case",
    { description: "One case: steps, covers (with suspect flags), links (setUpBy, setsUp, steps, journeys, related), result history and timeline.", inputSchema: z.object({ key: caseKey }) },
    async ({ key }) => respond(() => caseDetail(p, key)),
  );

  server.registerTool(
    "list_test_cases",
    {
      description: "List cases (no steps) with covers count, suspect flag and last verdict.",
      inputSchema: z.object({ domain: z.string().optional(), status: z.enum(QA_CASE_STATUSES).optional(), text: z.string().optional() }),
    },
    async (f) => respond(() => listCases(p, f)),
  );

  server.registerTool(
    "link_cases",
    { description: "Add (or remove: true) links between cases: sets_up, step (journey -> step at position), related.", inputSchema: z.object({ links: z.array(linkInput).min(1).max(500) }) },
    async ({ links }) => respond(() => linkCases(p, links, agent)),
  );

  server.registerTool(
    "waive_cells",
    {
      description:
        'Mark cells as deliberately not tested, each with a reason (e.g. a doc section that is only background: dimension "trace"). Your waivers wait for the founder\'s approval and count as open in the release gate until then.',
      inputSchema: z.object({ waivers: z.array(waiverInput).min(1).max(500) }),
    },
    async ({ waivers }) => respond(() => waiveCells(p, waivers, agent)),
  );

  server.registerTool(
    "start_run",
    {
      description: "Start a test run for a build: snapshots every active case in scope (optional domains, risks or case keys). Results execute that frozen copy. Critical results and a random sample of the rest are marked for blind verification. Only one run is open at a time: close_run the open one first.",
      inputSchema: runInput,
    },
    async (input) => respond(() => startRun(p, input, agent)),
  );

  server.registerTool(
    "claim_test",
    {
      description:
        "Claim the next pending result of the open run (critical first) with a lease. Cases wait for the cases that set them up and are recorded blocked when one of those didn't pass. Execute it exactly as written, then record_result (or release_test if you can't). Returns the case and its sources, or the reason nothing is claimable." +
        laneNote,
      inputSchema: z.object({ run, domain: z.string().optional() }),
    },
    async (o) => respond(() => claimTest(p, agent, { ...o, lane: binding.lane })),
  );

  server.registerTool(
    "release_test",
    {
      description:
        "Hand back a result you claimed with claim_test or claim_verification, with the reason (e.g. this connection can't run it, or your batch ended), so another agent can take it now instead of when your lease runs out.",
      inputSchema: z.object({ result: z.number().int(), reason: z.string().min(1).max(2000) }),
    },
    async (input) => respond(() => releaseTest(p, agent, input)),
  );

  if (binding.planner) {
    server.registerTool(
      "set_qa_lanes",
      {
        description:
          'Planner only: replace the QA lane map, lane name -> case keys (e.g. {"api": ["LF-T1", ...], "app": [...]}). A connection with &lane=<name> in its MCP URL then claims and verifies only that lane\'s cases; connections without a lane see every case. Each key must exist and sit in one lane. Returns the case count per lane.',
        inputSchema: z.object({ lanes: lanesInput }),
      },
      async ({ lanes }) => respond(() => setQaLanes(p, lanes, agent)),
    );
  }

  server.registerTool(
    "record_result",
    {
      description:
        "Record the verdict of a result you claimed. pass needs evidence; fail needs evidence and notes (what actually happened) and files a defect task (label defect) unless you name an existing one in `defect`; blocked and skipped need notes. Skipped counts as not executed.",
      inputSchema: resultInput,
    },
    async (input) => respond(() => recordResult(p, agent, input)),
  );

  server.registerTool(
    "claim_verification",
    {
      description: "Claim a result someone else executed, to re-run it blind: you get the case, not their verdict or evidence. Then record_verification with what you observed." + laneNote,
      inputSchema: z.object({ run }),
    },
    async (o) => respond(() => claimVerification(p, agent, { ...o, lane: binding.lane })),
  );

  server.registerTool(
    "record_verification",
    { description: "Your independent verdict on a result you claimed with claim_verification, with evidence (and notes for a fail).", inputSchema: verifyInput },
    async (input) => respond(() => recordVerification(p, agent, input)),
  );

  server.registerTool(
    "close_run",
    { description: "Close the open run once nothing is pending (results and verifications). Stores its release gate for the trend.", inputSchema: z.object({ run }) },
    async ({ run: n }) => respond(() => closeRun(p, n, agent)),
  );

  server.registerTool(
    "release_gate",
    {
      description:
        "The release verdict for a run (default the latest): GO, GO_WITH_KNOWN_ISSUES, RETEST (we don't know enough) or NO_GO (known broken), the conditions behind it, Proven % = designed x executed x passed x trusted, open defects, the estimate of failures nobody found yet, and the retest list with reasons.",
      inputSchema: z.object({ run: z.number().int().min(1).optional() }),
    },
    async ({ run: n }) => respond(() => computeGate(p, n)),
  );

  server.registerTool(
    "start_retest",
    { description: "Start a run of the release gate's retest list for a new build.", inputSchema: z.object({ build: z.string(), run: z.number().int().min(1).optional().describe("Run to retest; default the latest") }) },
    async ({ build, run: n }) => respond(() => startRetest(p, build, n, agent)),
  );
}
