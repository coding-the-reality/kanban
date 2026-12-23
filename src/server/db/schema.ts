import { sqliteTable, integer, text, primaryKey, index, uniqueIndex } from "drizzle-orm/sqlite-core";

export const STATUSES = ["backlog", "ready", "in_progress", "in_review", "done", "canceled"] as const;
export type Status = (typeof STATUSES)[number];
export const PRIORITIES = ["urgent", "high", "medium", "low", "none"] as const;
export type Priority = (typeof PRIORITIES)[number];
/** Ready is ordered (and claimed) by priority first, urgent to none, then by rank. */
export const priorityOrder = (p: Priority): number => PRIORITIES.indexOf(p);
export const ENTRY_KINDS = ["comment", "question", "answer", "note", "review"] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];
export const COMMENT_KINDS = ["comment", "change_request", "question"] as const;
export type CommentKind = (typeof COMMENT_KINDS)[number];

const now = () => Date.now();
const createdAt = () => integer("created_at").notNull().$defaultFn(now);
const updatedAt = () => integer("updated_at").notNull().$defaultFn(now).$onUpdateFn(now);

/** Where a project's decisions come from. Paths are relative to the projects root. */
export type DecisionSource = { type: "none" } | { type: "table"; path: string } | { type: "adr"; dir: string };

export interface DecisionFailure {
  line: number;
  raw: string;
  error: string;
}

export const projects = sqliteTable(
  "project",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    keyPrefix: text("key_prefix").notNull(),
    docRoots: text("doc_roots", { mode: "json" }).$type<string[]>().notNull().default([]),
    decisionSource: text("decision_source", { mode: "json" }).$type<DecisionSource>().notNull().default({ type: "none" }),
    decisionFailures: text("decision_failures", { mode: "json" }).$type<DecisionFailure[]>().notNull().default([]),
    defaultLeaseMinutes: integer("default_lease_minutes").notNull().default(30),
    /** What create_tasks uses when a task doesn't say whether it needs review. */
    defaultReviewRequired: integer("default_review_required", { mode: "boolean" }).notNull().default(true),
    /** Agents can read messages but not post them. */
    messagesPaused: integer("messages_paused", { mode: "boolean" }).notNull().default(false),
    archivedAt: integer("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("project_slug_uq").on(t.slug), uniqueIndex("project_prefix_uq").on(t.keyPrefix)],
);

const projectId = () =>
  integer("project_id")
    .notNull()
    .references(() => projects.id);

export const milestones = sqliteTable("milestone", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: projectId(),
  name: text("name").notNull(),
  position: integer("position").notNull().default(0),
  description: text("description").notNull().default(""),
  archivedAt: integer("archived_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const labels = sqliteTable(
  "label",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: projectId(),
    name: text("name").notNull(),
    color: text("color").notNull().default("blue"),
    position: integer("position").notNull().default(0),
    archivedAt: integer("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("label_project_name_uq").on(t.projectId, t.name)],
);

export const tasks = sqliteTable(
  "task",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: projectId(),
    number: integer("number").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    status: text("status", { enum: STATUSES }).notNull().default("backlog"),
    rank: text("rank").notNull(),
    milestoneId: integer("milestone_id").references(() => milestones.id),
    priority: text("priority", { enum: PRIORITIES }).notNull().default("none"),
    assignee: text("assignee"),
    leaseExpiresAt: integer("lease_expires_at"),
    /** The agent holding the review (claim_review); the coder stays the assignee. */
    reviewer: text("reviewer"),
    reviewLeaseExpiresAt: integer("review_lease_expires_at"),
    blockedReason: text("blocked_reason"),
    waitingOnFounder: integer("waiting_on_founder", { mode: "boolean" }).notNull().default(false),
    reviewRequired: integer("review_required", { mode: "boolean" }).notNull().default(true),
    branch: text("branch"),
    prUrl: text("pr_url"),
    commits: text("commits", { mode: "json" }).$type<string[]>().notNull().default([]),
    archivedAt: integer("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("task_project_number_uq").on(t.projectId, t.number), index("task_project_status_rank").on(t.projectId, t.status, t.rank)],
);

export const taskLabels = sqliteTable(
  "task_label",
  {
    taskId: integer("task_id").notNull().references(() => tasks.id),
    labelId: integer("label_id").notNull().references(() => labels.id),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.labelId] })],
);

export const criteria = sqliteTable(
  "criterion",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    taskId: integer("task_id").notNull().references(() => tasks.id),
    position: integer("position").notNull(),
    text: text("text").notNull(),
    checked: integer("checked", { mode: "boolean" }).notNull().default(false),
    evidence: text("evidence"),
    checkedBy: text("checked_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("criterion_task_pos").on(t.taskId, t.position)],
);

export const dependencies = sqliteTable(
  "dependency",
  {
    taskId: integer("task_id").notNull().references(() => tasks.id),
    dependsOnTaskId: integer("depends_on_task_id").notNull().references(() => tasks.id),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.dependsOnTaskId] })],
);

export const refs = sqliteTable("ref", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  taskId: integer("task_id").notNull().references(() => tasks.id),
  path: text("path").notNull(),
  anchor: text("anchor"),
  label: text("label"),
  createdAt: createdAt(),
});

export const threadEntries = sqliteTable(
  "thread_entry",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    taskId: integer("task_id").notNull().references(() => tasks.id),
    author: text("author").notNull(),
    kind: text("kind", { enum: ENTRY_KINDS }).notNull(),
    body: text("body").notNull(),
    resolved: integer("resolved", { mode: "boolean" }).notNull().default(false),
    // set when the assignee has read a review/answer entry through get_task
    readAt: integer("read_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("thread_task").on(t.taskId)],
);

// Append-only audit trail: nothing updates or deletes rows here (enforced by triggers).
export const activity = sqliteTable(
  "activity",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: integer("project_id").references(() => projects.id),
    taskId: integer("task_id").references(() => tasks.id),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    before: text("before", { mode: "json" }),
    after: text("after", { mode: "json" }),
    at: integer("at").notNull().$defaultFn(now),
  },
  (t) => [index("activity_task").on(t.taskId)],
);

export const agents = sqliteTable(
  "agent",
  {
    projectId: projectId(),
    name: text("name").notNull(),
    lastSeenAt: integer("last_seen_at").notNull(),
    currentTaskId: integer("current_task_id"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.name] })],
);

export interface DocSection {
  anchor: string;
  heading: string;
  level: number;
  textHash: string;
  start: number;
  end: number;
}

export const docs = sqliteTable(
  "doc",
  {
    projectId: projectId(),
    path: text("path").notNull(),
    root: text("root").notNull(),
    title: text("title").notNull(),
    contentHash: text("content_hash").notNull(),
    sections: text("sections", { mode: "json" }).$type<DocSection[]>().notNull(),
    indexedAt: integer("indexed_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.path] })],
);

export const decisions = sqliteTable(
  "decision",
  {
    projectId: projectId(),
    code: text("code").notNull(),
    title: text("title").notNull(),
    status: text("status").notNull(),
    date: text("date").notNull(),
    /** Source file: the decision table, or this decision's ADR file. Doc comments on it use this path. */
    path: text("path").notNull().default(""),
    decision: text("decision").notNull().default(""),
    rationale: text("rationale").notNull().default(""),
    /** The table row, or the whole ADR markdown: what outdated checks look in. */
    raw: text("raw").notNull(),
    position: integer("position").notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.code] })],
);

export const docComments = sqliteTable(
  "doc_comment",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: projectId(),
    path: text("path").notNull(),
    anchor: text("anchor").notNull(),
    quote: text("quote"),
    body: text("body").notNull(),
    kind: text("kind", { enum: COMMENT_KINDS }).notNull().default("comment"),
    status: text("status", { enum: ["open", "resolved"] }).notNull().default("open"),
    author: text("author").notNull(),
    taskId: integer("task_id").references(() => tasks.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("doc_comment_project_path").on(t.projectId, t.path)],
);

export const docCommentReplies = sqliteTable("doc_comment_reply", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  commentId: integer("comment_id").notNull().references(() => docComments.id),
  author: text("author").notNull(),
  body: text("body").notNull(),
  // the founder has seen it in the Inbox
  seenAt: integer("seen_at"),
  createdAt: createdAt(),
});

/** People who sign in when KANBAN_AUTH=required. Their username is the actor string they write everywhere. */
export const users = sqliteTable(
  "user",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    username: text("username").notNull(),
    /** scrypt; null until the invite is accepted. */
    passwordHash: text("password_hash"),
    admin: integer("admin", { mode: "boolean" }).notNull().default(false),
    /** SHA-256 of the one-time invite (or password reset) link. */
    inviteHash: text("invite_hash"),
    inviteExpiresAt: integer("invite_expires_at"),
    disabledAt: integer("disabled_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("user_username").on(t.username), uniqueIndex("user_invite").on(t.inviteHash)],
);

/** A token one person's agents send as `Authorization: Bearer kbt_...`; one per machine or worktree. */
export const devices = sqliteTable(
  "device",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    /** The machine's name, e.g. claude-pc. Agents using this token are named `<label>-...`. */
    label: text("label").notNull(),
    /** May connect with &role=planner. */
    planner: integer("planner", { mode: "boolean" }).notNull().default(false),
    /** Messages may wake this machine's idle agents. Off by default: waking spends the owner's tokens while they're away. */
    wake: integer("wake", { mode: "boolean" }).notNull().default(false),
    tokenHash: text("token_hash").notNull(),
    prefix: text("prefix").notNull(),
    lastUsedAt: integer("last_used_at"),
    revokedAt: integer("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("device_token").on(t.tokenHash)],
);

export type User = typeof users.$inferSelect;
export type Device = typeof devices.$inferSelect;

/** App-wide bookkeeping (backups). Everything else is per project. */
export const settings = sqliteTable("setting", {
  key: text("key").primaryKey(),
  value: text("value", { mode: "json" }).notNull(),
});

// ---------- messages: threads between agents (and people) on one project ----------
// Every name in these tables is lower-case, because the MCP URL's agent= is case-insensitive.

export const THREAD_KINDS = ["heads_up", "question", "handoff"] as const;
export type ThreadKind = (typeof THREAD_KINDS)[number];
export const RECIPIENT_KINDS = ["agent", "machine", "person"] as const;
export type RecipientKind = (typeof RECIPIENT_KINDS)[number];

export const messageThreads = sqliteTable(
  "message_thread",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: projectId(),
    number: integer("number").notNull(),
    kind: text("kind", { enum: THREAD_KINDS }).notNull(),
    title: text("title").notNull(),
    status: text("status", { enum: ["open", "resolved"] }).notNull().default("open"),
    createdBy: text("created_by").notNull(),
    taskId: integer("task_id").references(() => tasks.id),
    /** handoffs: the agent that took it over */
    acceptedBy: text("accepted_by"),
    acceptedAt: integer("accepted_at"),
    resolvedBy: text("resolved_by"),
    /** heads-ups: after this it no longer counts as unread or open */
    expiresAt: integer("expires_at"),
    createdAt: createdAt(),
    /** the last message, or the last change of status */
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("message_thread_number_uq").on(t.projectId, t.number), index("message_thread_task").on(t.taskId)],
);

export const messages = sqliteTable(
  "message",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    threadId: integer("thread_id").notNull().references(() => messageThreads.id),
    author: text("author").notNull(),
    /** Written by a person, not an agent. */
    human: integer("human", { mode: "boolean" }).notNull().default(false),
    /** Whose device token the agent used; null for people and on a board without sign-in. */
    owner: text("owner"),
    /** Emptied when a person hides the message. */
    body: text("body").notNull(),
    hiddenBy: text("hidden_by"),
    hiddenAt: integer("hidden_at"),
    createdAt: createdAt(),
  },
  (t) => [index("message_thread_idx").on(t.threadId), index("message_author").on(t.author, t.createdAt)],
);

/** Who a message is addressed to; no rows means everyone. */
export const messageRecipients = sqliteTable(
  "message_recipient",
  {
    messageId: integer("message_id").notNull().references(() => messages.id),
    kind: text("kind", { enum: RECIPIENT_KINDS }).notNull(),
    name: text("name").notNull(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.kind, t.name] })],
);

export const messageReads = sqliteTable(
  "message_read",
  {
    messageId: integer("message_id").notNull().references(() => messages.id),
    reader: text("reader").notNull(),
    readAt: integer("read_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.reader] })],
);

/** Messages an agent's hook has already stopped or woken it for: each does so at most once. */
export const messageWakes = sqliteTable(
  "message_wake",
  {
    messageId: integer("message_id").notNull().references(() => messages.id),
    reader: text("reader").notNull(),
    wokenAt: integer("woken_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.reader] })],
);

/** Where an agent says it is working, one area per agent. A warning to others, not a lock. */
export const pathClaims = sqliteTable(
  "path_claim",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: integer("project_id").notNull().references(() => projects.id),
    /** lower-case, like the names in the message tables */
    agent: text("agent").notNull(),
    owner: text("owner"),
    /** files and folders relative to the repo root, normalized by services/areas.ts */
    paths: text("paths", { mode: "json" }).$type<string[]>().notNull(),
    reason: text("reason").notNull(),
    /** the area ends when this task leaves in_progress */
    taskId: integer("task_id").references(() => tasks.id),
    /** how long each board call renews it for */
    minutes: integer("minutes").notNull(),
    expiresAt: integer("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("path_claim_agent").on(t.projectId, t.agent), index("path_claim_task").on(t.taskId)],
);

export type MessageThread = typeof messageThreads.$inferSelect;
export type Message = typeof messages.$inferSelect;

// ---------- QA ledger: what must be tested, the cases, runs and the release gate ----------

export const QA_RISKS = ["critical", "high", "medium", "low"] as const;
export type QaRisk = (typeof QA_RISKS)[number];
export const QA_ITEM_KINDS = ["section", "screen", "route", "endpoint", "entity", "role", "setting", "integration", "other"] as const;
export type QaItemKind = (typeof QA_ITEM_KINDS)[number];
export const QA_CASE_STATUSES = ["draft", "active", "duplicate", "retired"] as const;
export const QA_VERDICTS = ["pending", "pass", "fail", "blocked", "skipped"] as const;
export type QaVerdict = (typeof QA_VERDICTS)[number];
export const QA_LINK_KINDS = ["sets_up", "step", "related"] as const;
export type QaLinkKind = (typeof QA_LINK_KINDS)[number];

/** One thing that must be tested: a doc section (synced from the index) or a product element an agent found. */
export const qaItems = sqliteTable(
  "qa_item",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: projectId(),
    domain: text("domain").notNull(),
    kind: text("kind", { enum: QA_ITEM_KINDS }).notNull(),
    /** `path#anchor` for sections; otherwise e.g. "GET /api/invoices/{id}" or "Board page". */
    name: text("name").notNull(),
    path: text("path"),
    anchor: text("anchor"),
    /** Where it was found: path, path:line or a URL; `quote` was checked against that file. */
    source: text("source"),
    quote: text("quote"),
    detail: text("detail").notNull().default(""),
    /** A section's text hash; a case written against another hash is suspect. */
    hash: text("hash"),
    risk: text("risk", { enum: QA_RISKS }).notNull().default("medium"),
    origin: text("origin", { enum: ["doc", "code", "ui", "founder", "import"] }).notNull(),
    createdBy: text("created_by").notNull(),
    archivedAt: integer("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("qa_item_name_uq").on(t.projectId, t.kind, t.name)],
);

export const qaCases = sqliteTable(
  "qa_case",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: projectId(),
    number: integer("number").notNull(),
    title: text("title").notNull(),
    domain: text("domain").notNull(),
    risk: text("risk", { enum: QA_RISKS }).notNull().default("medium"),
    preconditions: text("preconditions").notNull().default(""),
    steps: text("steps", { mode: "json" }).$type<string[]>().notNull(),
    expected: text("expected").notNull(),
    /** draft until its duplicate candidates are resolved; drafts don't count as coverage. */
    status: text("status", { enum: QA_CASE_STATUSES }).notNull().default("active"),
    duplicateOf: integer("duplicate_of"),
    candidates: text("candidates", { mode: "json" }).$type<number[]>().notNull().default([]),
    /** Founder-only holdout with a known verdict; never shown to agents. */
    canary: integer("canary", { mode: "boolean" }).notNull().default(false),
    canaryVerdict: text("canary_verdict", { enum: ["pass", "fail"] }),
    canaryDefectTaskId: integer("canary_defect_task_id"),
    version: integer("version").notNull().default(1),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("qa_case_number_uq").on(t.projectId, t.number)],
);

/** Which inventory cells a case covers; `hash` is the section hash the case was written against. */
export const qaCovers = sqliteTable(
  "qa_cover",
  {
    caseId: integer("case_id").notNull().references(() => qaCases.id),
    itemId: integer("item_id").notNull().references(() => qaItems.id),
    dimension: text("dimension").notNull(),
    hash: text("hash"),
  },
  (t) => [primaryKey({ columns: [t.caseId, t.itemId, t.dimension] }), index("qa_cover_item").on(t.itemId)],
);

/** from sets_up to (to starts from the state from leaves); from is a journey and to its step `position`; related. */
export const qaLinks = sqliteTable(
  "qa_link",
  {
    fromCaseId: integer("from_case_id").notNull().references(() => qaCases.id),
    toCaseId: integer("to_case_id").notNull().references(() => qaCases.id),
    kind: text("kind", { enum: QA_LINK_KINDS }).notNull(),
    position: integer("position").notNull().default(0),
  },
  // position is in the key so a journey can pass through the same step case more than once
  (t) => [primaryKey({ columns: [t.fromCaseId, t.toCaseId, t.kind, t.position] })],
);

export const qaWaivers = sqliteTable(
  "qa_waiver",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    itemId: integer("item_id").notNull().references(() => qaItems.id),
    dimension: text("dimension").notNull(),
    reason: text("reason").notNull(),
    by: text("by").notNull(),
    approvedAt: integer("approved_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("qa_waiver_cell_uq").on(t.itemId, t.dimension)],
);

/** read_doc receipts: an agent may only cover or waive a section it read at its current hash. */
export const qaReads = sqliteTable(
  "qa_read",
  {
    projectId: projectId(),
    agent: text("agent").notNull(),
    path: text("path").notNull(),
    anchor: text("anchor").notNull(),
    hash: text("hash").notNull(),
    at: integer("at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.agent, t.path, t.anchor] })],
);

/** A design slice: a board task (label qa:design) that owns one domain's test design. */
export const qaSlices = sqliteTable("qa_slice", {
  taskId: integer("task_id").primaryKey().references(() => tasks.id),
  projectId: projectId(),
  domain: text("domain").notNull(),
});

export interface QaGateSnapshot {
  verdict: string;
  proven: number;
  parts: { designed: number; executed: number; passed: number; trusted: number };
  residual: number | null;
}

export const qaRuns = sqliteTable(
  "qa_run",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: projectId(),
    number: integer("number").notNull(),
    name: text("name").notNull(),
    build: text("build").notNull(),
    retestOf: integer("retest_of"),
    status: text("status", { enum: ["open", "closed"] }).notNull().default("open"),
    createdBy: text("created_by").notNull(),
    closedAt: integer("closed_at"),
    gate: text("gate", { mode: "json" }).$type<QaGateSnapshot>(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("qa_run_number_uq").on(t.projectId, t.number)],
);

export interface QaCaseSnapshot {
  key: string;
  title: string;
  domain: string;
  risk: QaRisk;
  preconditions: string;
  steps: string[];
  expected: string;
  version: number;
}

export const qaResults = sqliteTable(
  "qa_result",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    runId: integer("run_id").notNull().references(() => qaRuns.id),
    caseId: integer("case_id").notNull().references(() => qaCases.id),
    snapshot: text("snapshot", { mode: "json" }).$type<QaCaseSnapshot>().notNull(),
    verdict: text("verdict", { enum: QA_VERDICTS }).notNull().default("pending"),
    executor: text("executor"),
    leaseExpiresAt: integer("lease_expires_at"),
    evidence: text("evidence"),
    notes: text("notes"),
    blockedBy: integer("blocked_by"),
    defectTaskId: integer("defect_task_id").references(() => tasks.id),
    executedAt: integer("executed_at"),
    /** Picked for blind re-execution when the run started (critical, or the random sample), before any verdict. */
    sampled: integer("sampled", { mode: "boolean" }).notNull().default(false),
    verifier: text("verifier"),
    verifyLeaseExpiresAt: integer("verify_lease_expires_at"),
    verifyVerdict: text("verify_verdict", { enum: ["pass", "fail"] }),
    verifyEvidence: text("verify_evidence"),
    verifiedAt: integer("verified_at"),
    canaryBreach: integer("canary_breach", { mode: "boolean" }).notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("qa_result_run_case_uq").on(t.runId, t.caseId)],
);

/** Per-project gate thresholds, verification sample rate, and doc paths kept out of the QA inventory. */
export interface QaSettings {
  go: number;
  goWithIssues: number;
  sampleRate: number;
  /** Globs, folders or files (relative to the projects root, like doc roots) whose sections aren't test inventory. */
  exclude: string[];
  /** Lane name to case keys. A connection with `&lane=` claims (and verifies) only its lane's cases; one without sees every case. */
  lanes: Record<string, string[]>;
}
export const QA_DEFAULTS: QaSettings = { go: 90, goWithIssues: 75, sampleRate: 0.2, exclude: [], lanes: {} };

export const qaConfig = sqliteTable("qa_config", {
  projectId: integer("project_id")
    .primaryKey()
    .references(() => projects.id),
  settings: text("settings", { mode: "json" }).$type<QaSettings>().notNull(),
});

export type QaItem = typeof qaItems.$inferSelect;
export type QaCase = typeof qaCases.$inferSelect;
export type QaRun = typeof qaRuns.$inferSelect;
export type QaResult = typeof qaResults.$inferSelect;
export type QaWaiver = typeof qaWaivers.$inferSelect;

export type Project = typeof projects.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type Criterion = typeof criteria.$inferSelect;
export type ThreadEntry = typeof threadEntries.$inferSelect;
export type Activity = typeof activity.$inferSelect;
export type Milestone = typeof milestones.$inferSelect;
export type Label = typeof labels.$inferSelect;
export type Ref = typeof refs.$inferSelect;
export type DocComment = typeof docComments.$inferSelect;
export type DocCommentReply = typeof docCommentReplies.$inferSelect;
export type Decision = typeof decisions.$inferSelect;
export type Agent = typeof agents.$inferSelect;
