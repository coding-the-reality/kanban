import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { ServiceError, type Scope } from "../services/core";
import { listDocFeedback, readDoc, replyComment, setCommentStatus } from "../services/docs";
import { minutesLeft, workingAreas } from "../services/areas";
import { recordRead } from "../services/qa-inventory";
import { messageSummary, reminder, threadsOfTask } from "../services/messages";
import { registerMessageTools } from "./message-tools";
import { registerQaTools } from "./qa-tools";
import { agentTaskPatch, createTaskInput, createTasks, listTasks, milestoneDef, planEdit, planTasks, taskFilter, updateTask } from "../services/tasks";
import {
  VERDICTS,
  addNote,
  ask,
  block,
  boardSummary,
  checkCriterion,
  claimNext,
  claimReview,
  getTaskForAgent,
  release,
  releaseReview,
  review,
  submitForReview,
} from "../services/workflow";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

/** Every tool is a thin adapter: call the service, return JSON, turn rule violations into tool errors. */
function answerWith(fn: () => unknown): ToolResult {
  try {
    const value = fn();
    return { content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 1) }] };
  } catch (e) {
    if (e instanceof ServiceError) return { content: [{ type: "text", text: `${e.code}: ${e.message}` }], isError: true };
    console.error("[kanban] MCP tool failed:", e);
    return { content: [{ type: "text", text: "internal error: the board logged the details" }], isError: true };
  }
}

/** Drops the audit log from task payloads to keep agent context small. */
function forAgent<T extends { activity?: unknown }>(t: T): Omit<T, "activity"> {
  const { activity: _activity, ...rest } = t;
  return rest;
}

/** Set by the MCP URL, so a session can't drop it: `&exclude_label=opus` (repeat or comma-separate for more). */
export interface Binding {
  excludeLabels: string[];
  /** `&role=planner`: adds edit_tasks, founder-level edits of any task, and set_qa_lanes. */
  planner?: boolean;
  /** `&lane=app`: claim_test and claim_verification give only that QA lane's cases. */
  lane?: string;
  /** The person whose device token this connection sent; null without sign-in. */
  owner?: string | null;
  /** Sign-in is on, but this call came without a token (rollout window): no messages. */
  anonymous?: boolean;
}

/** Registers the §7 tools bound to one project (rule 9): every call is scoped to `p`. */
export function registerTools(server: McpServer, p: Scope, agent: string, binding: Binding = { excludeLabels: [] }): void {
  /** A tool's own result first and unchanged; then, as a separate block, a line when messages wait for this agent. */
  const respond = (fn: () => unknown): ToolResult => {
    const r = answerWith(fn);
    if (binding.anonymous) return r;
    try {
      const line = reminder(p, agent);
      if (line) r.content.push({ type: "text", text: line });
    } catch (e) {
      console.error("[kanban] message reminder failed:", e); // never costs the agent its result
    }
    return r;
  };

  const key = z.string().describe(`Task key, e.g. ${p.keyPrefix}-12`);
  const excludeLabel = z
    .union([z.string(), z.array(z.string())])
    .optional()
    .describe("Skip tasks with this label (or any of these labels), e.g. opus. A label that doesn't exist excludes nothing.");

  server.registerTool(
    "board_summary",
    { description: `Project ${p.slug}: counts per status and per milestone (with each milestone's description), your current tasks, your open questions, the messages waiting for you, and where each agent is working.` },
    async () => respond(() => ({ ...boardSummary(p, agent), ...(binding.anonymous ? {} : { messages: messageSummary(p, agent), workingAreas: workingAreas(p).map((a) => ({ agent: a.agent, paths: a.paths, task: a.task, minutesLeft: minutesLeft(a.expiresAt) })) }) })),
  );

  server.registerTool(
    "list_tasks",
    {
      description: "List tasks (cards without bodies). All filters are optional; values in one filter are OR-ed.",
      inputSchema: taskFilter,
    },
    async (filter) => respond(() => listTasks(p, filter)),
  );

  server.registerTool(
    "get_task",
    {
      description: "Full task: body, criteria, refs, dependencies, thread, linked message threads, plus `unread` review entries and answers (marked read when you hold the task).",
      inputSchema: z.object({ key }),
    },
    async ({ key: k }) => respond(() => ({ ...forAgent(getTaskForAgent(p, k, agent)), messageThreads: threadsOfTask(p, k).map((t) => ({ thread: t.thread, kind: t.kind, status: t.status })) })),
  );

  server.registerTool(
    "claim_next",
    {
      description:
        "Atomically claim the next ready task: highest priority first (urgent > high > medium > low > none), then Ready-column order. Skips tasks that are blocked, waiting on the founder, have unfinished dependencies, are assigned to someone else (tasks assigned to you are claimable), or carry an excluded label. Sets you as assignee with a lease; any write you make renews it. Returns the task, or the reason nothing is claimable." +
        (binding.excludeLabels.length ? ` This connection always excludes label ${binding.excludeLabels.join(", ")}.` : ""),
      inputSchema: z.object({
        milestone: z.string().optional().describe("Milestone name"),
        label: z.string().optional().describe("Only tasks with this label"),
        exclude_label: excludeLabel,
      }),
    },
    async ({ milestone, label, exclude_label }) =>
      respond(() => {
        const r = claimNext(p, agent, { milestone, label, excludeLabels: [...binding.excludeLabels, ...[exclude_label ?? []].flat()] });
        return r.task ? { task: forAgent(r.task), ...(binding.anonymous ? {} : { beforeYouEdit: `Call claim_paths with the files you'll change and task ${r.task.key}. It tells you who else is working there.` }) } : { task: null, reason: r.reason };
      }),
  );

  server.registerTool(
    "update_task",
    {
      description: "Set branch, pr_url, append commits, or replace the body of a task you hold.",
      inputSchema: z.object({ key, fields: agentTaskPatch.strict() }),
    },
    async ({ key: k, fields }) => respond(() => forAgent(updateTask(p, k, fields, agent))),
  );

  server.registerTool(
    "add_note",
    { description: 'Add a work-log entry, e.g. "ran tests, 42 passed".', inputSchema: z.object({ key, text: z.string() }) },
    async ({ key: k, text }) => respond(() => forAgent(addNote(p, k, text, agent))),
  );

  server.registerTool(
    "check_criterion",
    {
      description: "Tick one acceptance criterion of a task you hold, with evidence (a test name, a command and its output summary, a screenshot path).",
      inputSchema: z.object({ key, position: z.number().int().min(1).describe("1-based criterion position"), evidence: z.string() }),
    },
    async ({ key: k, position, evidence }) => respond(() => forAgent(checkCriterion(p, k, position, evidence, agent))),
  );

  server.registerTool(
    "ask",
    {
      description: "Ask the founder a question instead of guessing. Flags the task waiting on the founder; it stays yours. The answer arrives in get_task `unread`.",
      inputSchema: z.object({ key, question: z.string() }),
    },
    async ({ key: k, question }) => respond(() => forAgent(ask(p, k, question, agent))),
  );

  server.registerTool(
    "submit_for_review",
    {
      description: "Submit a task you hold. Fails unless every criterion is checked with evidence. Moves it to in_review (or done when review isn't required).",
      inputSchema: z.object({ key, summary: z.string() }),
    },
    async ({ key: k, summary }) => respond(() => forAgent(submitForReview(p, k, summary, agent))),
  );

  server.registerTool(
    "claim_review",
    {
      description:
        "Atomically claim the next in_review task to review: highest priority first, then column order. Skips tasks another reviewer holds, tasks you coded (you're the assignee), and tasks with an excluded label. Sets you as reviewer with a lease; add_note on the task renews it, and when it runs out the review is freed for others. Then call review. Returns the task, or the reason nothing is claimable." +
        (binding.excludeLabels.length ? ` This connection always excludes label ${binding.excludeLabels.join(", ")}.` : ""),
      inputSchema: z.object({ label: z.string().optional().describe("Only tasks with this label"), exclude_label: excludeLabel }),
    },
    async ({ label, exclude_label }) =>
      respond(() => {
        const r = claimReview(p, agent, { label, excludeLabels: [...binding.excludeLabels, ...[exclude_label ?? []].flat()] });
        return r.task ? { task: forAgent(r.task) } : { task: null, reason: r.reason };
      }),
  );

  server.registerTool(
    "review",
    {
      description: "Give your verdict on a task whose review you claimed with claim_review. approve -> done; request_changes -> back to its coder in in_progress with your notes. Either way your claim ends.",
      inputSchema: z.object({ key, verdict: z.enum(VERDICTS), notes: z.string().default("") }),
    },
    async ({ key: k, verdict, notes }) => respond(() => forAgent(review(p, k, verdict, notes, agent))),
  );

  server.registerTool(
    "release_review",
    { description: "Give back a review you claimed, with a reason, so another reviewer can take it.", inputSchema: z.object({ key, reason: z.string() }) },
    async ({ key: k, reason }) => respond(() => forAgent(releaseReview(p, k, reason, agent))),
  );

  server.registerTool(
    "release",
    { description: "Hand a task you hold back to ready, with a reason.", inputSchema: z.object({ key, reason: z.string() }) },
    async ({ key: k, reason }) => respond(() => forAgent(release(p, k, reason, agent))),
  );

  server.registerTool(
    "block",
    { description: "Flag a task as blocked, with a reason. Blocked tasks can't be claimed.", inputSchema: z.object({ key, reason: z.string() }) },
    async ({ key: k, reason }) => respond(() => forAgent(block(p, k, reason, agent))),
  );

  server.registerTool(
    "create_tasks",
    {
      description:
        "Bulk-create tasks in one transaction. Milestones and labels are named and created if missing. depends_on takes task keys or temp_ids from the same batch. status defaults to backlog; review_required defaults to the project's setting. A criterion is a string, or { text, checked, evidence } to import one already met: checked needs evidence, else the whole batch is refused.",
      inputSchema: z.object({
        tasks: z.array(createTaskInput).min(1).max(200),
        milestones: z.array(milestoneDef).max(200).optional().describe("Milestones to create first, in this order, with descriptions. One that already exists is left unchanged."),
      }),
    },
    async ({ tasks, milestones }) => respond(() => createTasks(p, tasks, agent, milestones)),
  );

  if (binding.planner) {
    server.registerTool(
      "edit_tasks",
      {
        description:
          "Planner only: change any task, held or not, like the founder can: title, body, priority, status, assignee, milestone, archived, and criteria text (add, edit, remove; ticking stays with check_criterion). Up to 200 tasks per call. Each task is applied on its own and reported as ok or with its error, so fix and resend only the failed ones. Every change is logged under your name.",
        inputSchema: z.object({ edits: z.array(planEdit).min(1).max(200) }),
      },
      async ({ edits }) => respond(() => planTasks(p, edits, agent)),
    );
  }

  server.registerTool(
    "read_doc",
    {
      description:
        "Read one section of a doc (or the whole doc without an anchor). Paths are relative to the projects root (misc/pms/docs/spec/features/05-work.md) or a unique suffix of one (docs/spec/features/05-work.md); anchors are GitHub heading slugs.",
      inputSchema: z.object({ path: z.string(), anchor: z.string().optional() }),
    },
    async ({ path, anchor }) =>
      respond(() => {
        const doc = readDoc(p, path, anchor);
        recordRead(p, agent, doc.path, doc.anchor); // QA read receipts
        return doc;
      }),
  );

  server.registerTool(
    "list_doc_feedback",
    {
      description: "The founder's comments on docs and decisions, with replies and an `outdated` flag (its section or quote changed).",
      inputSchema: z.object({ status: z.enum(["open", "resolved"]).optional(), path: z.string().optional() }),
    },
    async (f) => respond(() => listDocFeedback(p, f)),
  );

  server.registerTool(
    "reply_doc_comment",
    { description: "Reply to a doc comment. The founder sees it in the Inbox.", inputSchema: z.object({ id: z.number().int(), body: z.string() }) },
    async ({ id, body }) => respond(() => replyComment(p, id, body, agent)),
  );

  server.registerTool(
    "resolve_doc_comment",
    {
      description: "Resolve a doc comment, optionally with a closing note (e.g. which doc change addressed it).",
      inputSchema: z.object({ id: z.number().int(), note: z.string().optional() }),
    },
    async ({ id, note }) => respond(() => setCommentStatus(p, id, "resolved", agent, note)),
  );

  registerMessageTools(server, p, agent, respond, binding);
  registerQaTools(server, p, agent, respond, binding);
}
