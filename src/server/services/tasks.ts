import { and, asc, eq, inArray, isNull, max } from "drizzle-orm";
import { generateKeyBetween } from "fractional-indexing";
import { z } from "zod";
import {
  PRIORITIES,
  STATUSES,
  activity,
  criteria,
  dependencies,
  labels,
  milestones,
  priorityOrder,
  refs,
  taskLabels,
  tasks,
  threadEntries,
  type Activity,
  type Criterion,
  type Label,
  type Milestone,
  type Ref,
  type Status,
  type Task,
  type ThreadEntry,
} from "../db/schema";
import { FOUNDER, isHuman, ServiceError, fail, leaseMs, logActivity, read, touchAgent, write, type Actor, type Q, type Scope } from "./core";
import { resolveDocPath } from "./docpaths";

// ---------- keys (numbered per project, rule 9) ----------

export const taskKey = (p: Pick<Scope, "keyPrefix">, n: number): string => `${p.keyPrefix}-${n}`;

export function parseKey(p: Scope, key: string): number {
  const m = /^([a-z]{2,5})-(\d+)$/i.exec(key.trim());
  if (!m) fail("invalid", `"${key}" isn't a task key (expected ${p.keyPrefix}-12)`);
  // another project's key reads as "doesn't exist", never as that project's task
  if (m![1]!.toUpperCase() !== p.keyPrefix) fail("not_found", `Task ${key} doesn't exist in ${p.slug}`);
  return Number(m![2]);
}

export function taskByKey(q: Q, p: Scope, key: string): Task {
  const t = q
    .select()
    .from(tasks)
    .where(and(eq(tasks.projectId, p.id), eq(tasks.number, parseKey(p, key))))
    .get();
  if (!t) fail("not_found", `Task ${key} doesn't exist in ${p.slug}`);
  return t!;
}

const ev = (p: Scope, key?: string) => [
  { type: "tasks" as const, project: p.slug },
  ...(key ? [{ type: "task" as const, project: p.slug, key: key.toUpperCase() }] : []),
  { type: "agents" as const, project: p.slug },
];

// ---------- read models ----------

export interface LabelChip {
  id: number;
  name: string;
  color: string;
}

export interface TaskCard {
  key: string;
  title: string;
  status: Status;
  rank: string;
  priority: Task["priority"];
  assignee: string | null;
  /** The agent holding this task's review (claim_review). */
  reviewer: string | null;
  milestone: { id: number; name: string } | null;
  labels: LabelChip[];
  criteriaDone: number;
  criteriaTotal: number;
  blockedReason: string | null;
  waitingOnFounder: boolean;
  reviewRequired: boolean;
  /** Lease ran out while in progress (rule 2). */
  stale: boolean;
  staleMinutes: number;
  leaseExpiresAt: number | null;
  /** Keys of unfinished dependencies (rule 3). */
  waitingOn: string[];
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface TaskDetail extends TaskCard {
  body: string;
  branch: string | null;
  prUrl: string | null;
  commits: string[];
  criteria: Criterion[];
  refs: Ref[];
  dependsOn: { key: string; title: string; status: Status }[];
  blocks: { key: string; title: string; status: Status }[];
  thread: ThreadEntry[];
  activity: Activity[];
}

export function isStale(t: Pick<Task, "status" | "leaseExpiresAt">, nowMs = Date.now()): boolean {
  return t.status === "in_progress" && t.leaseExpiresAt != null && t.leaseExpiresAt < nowMs;
}

// shortcut: loads a project's board into memory and filters in JS; fine for a single-user board of
// a few thousand tasks per project, switch to SQL filters if it grows past that.
function buildCards(q: Q, p: Scope, rows: Task[]): TaskCard[] {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const ms = new Map(q.select().from(milestones).where(eq(milestones.projectId, p.id)).all().map((m) => [m.id, m]));
  const labelRows = q
    .select({ taskId: taskLabels.taskId, id: labels.id, name: labels.name, color: labels.color })
    .from(taskLabels)
    .innerJoin(labels, eq(labels.id, taskLabels.labelId))
    .where(inArray(taskLabels.taskId, ids))
    .orderBy(asc(labels.position), asc(labels.name))
    .all();
  const crit = q.select({ taskId: criteria.taskId, checked: criteria.checked }).from(criteria).where(inArray(criteria.taskId, ids)).all();
  const deps = q
    .select({ taskId: dependencies.taskId, number: tasks.number, status: tasks.status })
    .from(dependencies)
    .innerJoin(tasks, eq(tasks.id, dependencies.dependsOnTaskId))
    .where(inArray(dependencies.taskId, ids))
    .all();
  const nowMs = Date.now();
  return rows.map((t) => {
    const c = crit.filter((x) => x.taskId === t.id);
    const m = t.milestoneId != null ? ms.get(t.milestoneId) : undefined;
    const stale = isStale(t, nowMs);
    return {
      key: taskKey(p, t.number),
      title: t.title,
      status: t.status,
      rank: t.rank,
      priority: t.priority,
      assignee: t.assignee,
      reviewer: t.reviewer,
      milestone: m ? { id: m.id, name: m.name } : null,
      labels: labelRows.filter((l) => l.taskId === t.id).map(({ id, name, color }) => ({ id, name, color })),
      criteriaDone: c.filter((x) => x.checked).length,
      criteriaTotal: c.length,
      blockedReason: t.blockedReason,
      waitingOnFounder: t.waitingOnFounder,
      reviewRequired: t.reviewRequired,
      stale,
      staleMinutes: stale ? Math.floor((nowMs - t.leaseExpiresAt!) / 60_000) : 0,
      leaseExpiresAt: t.leaseExpiresAt,
      waitingOn: deps.filter((d) => d.taskId === t.id && d.status !== "done").map((d) => taskKey(p, d.number)),
      archivedAt: t.archivedAt,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    };
  });
}

export const cardOf = (q: Q, p: Scope, t: Task): TaskCard => buildCards(q, p, [t])[0]!;

export const taskFilter = z
  .object({
    status: z.array(z.enum(STATUSES)),
    milestone: z.array(z.string()).describe("Milestone names"),
    label: z.array(z.string()).describe("Label names"),
    assignee: z.array(z.string()).describe('Agent names, "founder" or "unassigned"'),
    priority: z.array(z.enum(PRIORITIES)),
    flags: z.array(z.enum(["blocked", "waiting", "stale", "dependency"])),
    archived: z.boolean(),
    text: z.string().describe("Matches title or exact key"),
  })
  .partial();
export type TaskFilter = z.infer<typeof taskFilter>;

export function listTasks(p: Scope, filter: TaskFilter = {}, q: Q = read()): TaskCard[] {
  const rows = q.select().from(tasks).where(eq(tasks.projectId, p.id)).orderBy(asc(tasks.rank)).all();
  const text = filter.text?.trim().toLowerCase();
  return buildCards(q, p, rows).filter((c) => {
    if (!filter.archived && c.archivedAt != null) return false;
    if (filter.archived && c.archivedAt == null) return false;
    if (filter.status?.length && !filter.status.includes(c.status)) return false;
    if (filter.milestone?.length && !filter.milestone.some((m) => m === c.milestone?.name || m === String(c.milestone?.id ?? "none"))) return false;
    if (filter.label?.length && !filter.label.some((l) => c.labels.some((x) => x.name === l))) return false;
    if (filter.assignee?.length && !filter.assignee.includes(c.assignee ?? "unassigned")) return false;
    if (filter.priority?.length && !filter.priority.includes(c.priority)) return false;
    if (filter.flags?.length) {
      const has = { blocked: c.blockedReason != null, waiting: c.waitingOnFounder, stale: c.stale, dependency: c.waitingOn.length > 0 };
      if (!filter.flags.some((f) => has[f])) return false;
    }
    if (text && !c.title.toLowerCase().includes(text) && c.key.toLowerCase() !== text) return false;
    return true;
  });
}

/** A dependency between two live tasks: `from` has to finish before `to` can start. */
export interface DependencyLink {
  from: string;
  to: string;
}

/** Every dependency between the project's unarchived tasks (the graph view's edges). */
export function listDependencyLinks(p: Scope, q: Q = read()): DependencyLink[] {
  const live = new Map(
    q
      .select({ id: tasks.id, number: tasks.number })
      .from(tasks)
      .where(and(eq(tasks.projectId, p.id), isNull(tasks.archivedAt)))
      .all()
      .map((t) => [t.id, taskKey(p, t.number)]),
  );
  return q
    .select({ taskId: dependencies.taskId, dependsOn: dependencies.dependsOnTaskId })
    .from(dependencies)
    .innerJoin(tasks, eq(tasks.id, dependencies.taskId))
    .where(eq(tasks.projectId, p.id))
    .all()
    .flatMap((d) => {
      const from = live.get(d.dependsOn), to = live.get(d.taskId);
      return from && to ? [{ from, to }] : [];
    });
}

export function getTask(p: Scope, key: string, q: Q = read()): TaskDetail {
  const t = taskByKey(q, p, key);
  type DepCol = typeof dependencies.taskId | typeof dependencies.dependsOnTaskId;
  const depOf = (col: DepCol, other: DepCol) =>
    q
      .select({ number: tasks.number, title: tasks.title, status: tasks.status })
      .from(dependencies)
      .innerJoin(tasks, eq(tasks.id, other))
      .where(eq(col, t.id))
      .all()
      .map((r) => ({ key: taskKey(p, r.number), title: r.title, status: r.status }));
  return {
    ...cardOf(q, p, t),
    body: t.body,
    branch: t.branch,
    prUrl: t.prUrl,
    commits: t.commits,
    criteria: q.select().from(criteria).where(eq(criteria.taskId, t.id)).orderBy(asc(criteria.position)).all(),
    refs: q.select().from(refs).where(eq(refs.taskId, t.id)).orderBy(asc(refs.id)).all(),
    dependsOn: depOf(dependencies.taskId, dependencies.dependsOnTaskId),
    blocks: depOf(dependencies.dependsOnTaskId, dependencies.taskId),
    thread: q.select().from(threadEntries).where(eq(threadEntries.taskId, t.id)).orderBy(asc(threadEntries.id)).all(),
    activity: q.select().from(activity).where(eq(activity.taskId, t.id)).orderBy(asc(activity.id)).all(),
  };
}

// ---------- ranks ----------

/**
 * Rank that places a task at `index` within its project's status column (end when omitted).
 * Ready shows priority groups, so there `index` counts in that order and stays inside the task's own group.
 */
export function rankAt(q: Q, p: Scope, status: Status, index?: number, excludeId?: number): string {
  const rows = q
    .select({ id: tasks.id, rank: tasks.rank, priority: tasks.priority })
    .from(tasks)
    .where(and(eq(tasks.projectId, p.id), eq(tasks.status, status), isNull(tasks.archivedAt)))
    .orderBy(asc(tasks.rank))
    .all()
    .filter((r) => r.id !== excludeId);
  let col = rows.map((r) => r.rank);
  let i = index;
  const own = status === "ready" && index != null && excludeId != null ? q.select({ priority: tasks.priority }).from(tasks).where(eq(tasks.id, excludeId)).get() : undefined;
  if (own && i != null) {
    const ahead = rows.filter((r) => priorityOrder(r.priority) < priorityOrder(own.priority)).length;
    col = rows.filter((r) => r.priority === own.priority).map((r) => r.rank);
    i -= ahead;
  }
  const at = i == null ? col.length : Math.max(0, Math.min(i, col.length));
  return generateKeyBetween(col[at - 1] ?? null, col[at] ?? null);
}

// ---------- shared helpers ----------

export function renewLease(q: Q, p: Scope, t: Task, actor: Actor): void {
  if (t.status === "in_progress" && t.assignee === actor && !isHuman(actor)) {
    q.update(tasks).set({ leaseExpiresAt: Date.now() + leaseMs(p) }).where(eq(tasks.id, t.id)).run();
  }
  if (t.status === "in_review" && t.reviewer === actor) {
    q.update(tasks).set({ reviewLeaseExpiresAt: Date.now() + leaseMs(p) }).where(eq(tasks.id, t.id)).run();
  }
}

/** Agents may only write to tasks they hold; the founder can change anything (rule 7). */
export function assertHolder(p: Scope, t: Task, actor: Actor): void {
  if (isHuman(actor)) return;
  if (t.assignee !== actor) fail("forbidden", `${taskKey(p, t.number)} is assigned to ${t.assignee ?? "nobody"}, not ${actor}`);
}

/** Finds the milestone, or creates it (with `description`) at the end. An existing one is never changed. */
function milestoneByName(q: Q, p: Scope, name: string, description = ""): Milestone {
  const found = q.select().from(milestones).where(and(eq(milestones.projectId, p.id), eq(milestones.name, name))).get();
  if (found) return found;
  const position = (q.select({ m: max(milestones.position) }).from(milestones).where(eq(milestones.projectId, p.id)).get()?.m ?? -1) + 1;
  return q.insert(milestones).values({ projectId: p.id, name, description, position }).returning().get();
}

function labelByName(q: Q, p: Scope, name: string): Label {
  const found = q.select().from(labels).where(and(eq(labels.projectId, p.id), eq(labels.name, name))).get();
  if (found) return found;
  const position = (q.select({ m: max(labels.position) }).from(labels).where(eq(labels.projectId, p.id)).get()?.m ?? -1) + 1;
  const COLORS = ["blue", "green", "amber", "purple", "pink", "teal", "indigo"];
  return q.insert(labels).values({ projectId: p.id, name, position, color: COLORS[position % COLORS.length]! }).returning().get();
}

/** Rejects self-dependencies and cycles: adding task -> dependsOn must not let dependsOn reach task. */
export function assertNoCycle(q: Q, taskId: number, dependsOnId: number): void {
  if (taskId === dependsOnId) fail("invalid", "A task can't depend on itself");
  const edges = q.select().from(dependencies).all();
  const seen = new Set<number>();
  const stack = [dependsOnId];
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === taskId) fail("invalid", "That dependency would create a cycle");
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const e of edges) if (e.taskId === cur) stack.push(e.dependsOnTaskId);
  }
}

// ---------- create ----------

export const refInput = z.object({
  path: z.string().trim().min(1).describe("Doc path, e.g. docs/spec/features/05-work.md"),
  anchor: z.string().trim().min(1).optional().describe("Heading slug, e.g. w2-create"),
  label: z.string().trim().min(1).optional().describe("Short label, e.g. W.2 Create"),
});

export const createTaskInput = z.object({
  temp_id: z.string().optional().describe("Temporary id other tasks in this batch can depend on"),
  title: z.string().trim().min(1).max(255),
  body: z.string().max(100_000).optional(),
  status: z.enum(STATUSES).optional(),
  priority: z.enum(PRIORITIES).optional(),
  milestone: z.string().trim().min(1).optional().describe("Milestone name; created if missing"),
  labels: z.array(z.string().trim().min(1)).optional().describe("Label names; created if missing"),
  assignee: z.string().trim().min(1).optional(),
  review_required: z.boolean().optional(),
  criteria: z
    .array(
      z.union([
        z.string().trim().min(1),
        z.object({ text: z.string().trim().min(1), checked: z.boolean().optional(), evidence: z.string().trim().max(10_000).optional().describe("Required when checked") }),
      ]),
    )
    .optional()
    .describe('Strings, or { text, checked, evidence } to import a criterion already met (checked needs evidence)'),
  refs: z.array(refInput).optional(),
  depends_on: z.array(z.string()).optional().describe("Task keys (KIO-3) or temp_ids from this batch"),
});
export type CreateTaskInput = z.infer<typeof createTaskInput>;

export const milestoneDef = z.object({ name: z.string().trim().min(1).max(80), description: z.string().max(5000) });
export type MilestoneDef = z.infer<typeof milestoneDef>;

/** `milestones` creates the missing ones first, in that order and with their descriptions; existing milestones are left as they are. */
export function createTasks(p: Scope, inputs: CreateTaskInput[], actor: Actor, milestoneDefs: MilestoneDef[] = []): TaskCard[] {
  const parsed = z.array(createTaskInput).min(1).max(200).safeParse(inputs);
  if (!parsed.success) fail("invalid", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const defs = z.array(milestoneDef).max(200).safeParse(milestoneDefs);
  if (!defs.success) fail("invalid", defs.error.issues.map((i) => `milestones.${i.path.join(".")}: ${i.message}`).join("; "));
  // the same rule check_criterion enforces: a checked criterion carries evidence
  parsed.data!.forEach((t, i) =>
    (t.criteria ?? []).forEach((c, j) => {
      if (typeof c !== "string" && c.checked && !c.evidence) fail("invalid", `Task ${i + 1} ("${t.title}"): criterion ${j + 1} is checked but has no evidence`);
    }),
  );
  return write(
    (q) => insertTasks(q, p, parsed.data!, actor, defs.data!),
    (cards) => [...ev(p), ...cards.map((c) => ({ type: "task" as const, project: p.slug, key: c.key }))],
  );
}

/** createTasks inside a caller's write (validated input); the caller emits the task events. */
export function insertTasks(q: Q, p: Scope, inputs: CreateTaskInput[], actor: Actor, milestoneDefs: MilestoneDef[] = []): TaskCard[] {
  for (const m of milestoneDefs) milestoneByName(q, p, m.name, m.description);
  const temp = new Map<string, number>();
  const created: Task[] = [];
  let next = (q.select({ n: max(tasks.number) }).from(tasks).where(eq(tasks.projectId, p.id)).get()?.n ?? 0) + 1;
  for (const input of inputs) {
    const status = input.status ?? "backlog";
    const t = q
      .insert(tasks)
      .values({
        projectId: p.id,
        number: next++,
        title: input.title,
        body: input.body ?? "",
        status,
        rank: rankAt(q, p, status),
        priority: input.priority ?? "none",
        milestoneId: input.milestone ? milestoneByName(q, p, input.milestone).id : null,
        assignee: input.assignee ?? null,
        reviewRequired: input.review_required ?? p.defaultReviewRequired,
        leaseExpiresAt: status === "in_progress" && input.assignee && !isHuman(input.assignee) ? Date.now() + leaseMs(p) : null,
      })
      .returning()
      .get();
    if (input.temp_id) {
      if (temp.has(input.temp_id)) fail("invalid", `temp_id "${input.temp_id}" is used twice`);
      temp.set(input.temp_id, t.id);
    }
    logActivity(q, p.id, t.id, actor, "created", null, { title: t.title, status: t.status });
    for (const name of input.labels ?? []) q.insert(taskLabels).values({ taskId: t.id, labelId: labelByName(q, p, name).id }).onConflictDoNothing().run();
    (input.criteria ?? []).forEach((c, i) => {
      const { text, checked = false, evidence = null } = typeof c === "string" ? { text: c } : c;
      q.insert(criteria).values({ taskId: t.id, position: i + 1, text, checked, evidence, checkedBy: checked ? actor : null }).run();
      if (checked) logActivity(q, p.id, t.id, actor, "criterion.checked", { position: i + 1, checked: false, evidence: null }, { position: i + 1, checked: true, evidence });
    });
    for (const r of input.refs ?? []) q.insert(refs).values({ taskId: t.id, path: resolveDocPath(q, p, r.path), anchor: r.anchor ?? null, label: r.label ?? null }).run();
    created.push(t);
  }
  // dependencies after all tasks exist, so temp_ids can point forward; keys resolve inside this project only
  inputs.forEach((input, i) => {
    for (const ref of input.depends_on ?? []) {
      const depId = temp.get(ref) ?? taskByKey(q, p, ref).id;
      assertNoCycle(q, created[i]!.id, depId);
      q.insert(dependencies).values({ taskId: created[i]!.id, dependsOnTaskId: depId }).onConflictDoNothing().run();
      logActivity(q, p.id, created[i]!.id, actor, "dependency.added", null, { dependsOn: temp.has(ref) ? taskKey(p, created.find((c) => c.id === depId)!.number) : ref.toUpperCase() });
    }
  });
  touchAgent(q, p.id, actor);
  return buildCards(q, p, created);
}

// ---------- update ----------

/** Fields an agent may set on a task it holds (update_task). */
export const agentTaskPatch = z
  .object({
    branch: z.string().trim().max(255).nullable(),
    pr_url: z.string().trim().url().max(2000).nullable(),
    commits: z.array(z.string().trim().min(1).max(100)).max(200).describe("Appended to the task's commit list"),
    body: z.string().max(100_000),
  })
  .partial();

/** Everything the founder can change from the UI (rule 7). */
export const founderTaskPatch = agentTaskPatch
  .extend({
    title: z.string().trim().min(1).max(255),
    priority: z.enum(PRIORITIES),
    assignee: z.string().trim().min(1).nullable(),
    milestoneId: z.number().int().nullable(),
    labels: z.array(z.number().int()),
    reviewRequired: z.boolean(),
    blockedReason: z.string().trim().min(1).max(2000).nullable(),
    waitingOnFounder: z.boolean(),
    archived: z.boolean(),
  })
  .partial();
export type FounderTaskPatch = z.infer<typeof founderTaskPatch>;

/** `planner`: an agent whose MCP URL carries role=planner edits like the founder, logged under its own name. */
export function updateTask(p: Scope, key: string, patch: FounderTaskPatch, actor: Actor, planner = false): TaskDetail {
  const schema = isHuman(actor) || planner ? founderTaskPatch.strict() : agentTaskPatch.strict();
  const parsed = schema.safeParse(patch);
  if (!parsed.success) fail("invalid", parsed.error.issues.map((i) => `${i.path.join(".") || "fields"}: ${i.message}`).join("; "));
  const d = parsed.data as FounderTaskPatch;
  return write(
    (q) => {
      const t = taskByKey(q, p, key);
      if (!planner) assertHolder(p, t, actor);
      const set: Partial<Task> = {};
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      const change = <K extends keyof Task>(k: K, v: Task[K]) => {
        if (JSON.stringify(t[k]) === JSON.stringify(v)) return;
        before[k] = t[k];
        after[k] = v;
        set[k] = v;
      };
      if (d.title !== undefined) change("title", d.title);
      if (d.body !== undefined) change("body", d.body);
      if (d.branch !== undefined) change("branch", d.branch);
      if (d.pr_url !== undefined) change("prUrl", d.pr_url);
      if (d.commits !== undefined) change("commits", [...t.commits, ...d.commits.filter((c) => !t.commits.includes(c))]);
      if (d.priority !== undefined) change("priority", d.priority);
      if (d.assignee !== undefined) change("assignee", d.assignee);
      if (d.milestoneId !== undefined) {
        if (d.milestoneId != null && !q.select().from(milestones).where(and(eq(milestones.id, d.milestoneId), eq(milestones.projectId, p.id))).get()) fail("not_found", "Milestone not found in this project");
        change("milestoneId", d.milestoneId);
      }
      if (d.reviewRequired !== undefined) change("reviewRequired", d.reviewRequired);
      if (d.blockedReason !== undefined) change("blockedReason", d.blockedReason);
      if (d.waitingOnFounder !== undefined) change("waitingOnFounder", d.waitingOnFounder);
      if (d.archived !== undefined) change("archivedAt", d.archived ? (t.archivedAt ?? Date.now()) : null);
      if (Object.keys(set).length) {
        q.update(tasks).set(set).where(eq(tasks.id, t.id)).run();
        const only = Object.keys(set).length === 1 && "archivedAt" in set;
        logActivity(q, p.id, t.id, actor, only ? (d.archived ? "archived" : "unarchived") : "updated", before, after);
      }
      if (d.labels !== undefined) setLabels(q, p, t.id, d.labels, actor);
      renewLease(q, p, t, actor);
      touchAgent(q, p.id, actor);
      if (d.assignee !== undefined && t.assignee) touchAgent(q, p.id, t.assignee, false);
      return getTask(p, key, q);
    },
    ev(p, key),
  );
}

function setLabels(q: Q, p: Scope, taskId: number, labelIds: number[], actor: Actor): void {
  const current = q.select({ id: taskLabels.labelId }).from(taskLabels).where(eq(taskLabels.taskId, taskId)).all().map((r) => r.id).sort();
  const next = [...new Set(labelIds)].sort();
  if (JSON.stringify(current) === JSON.stringify(next)) return;
  const known = next.length ? q.select({ id: labels.id }).from(labels).where(and(inArray(labels.id, next), eq(labels.projectId, p.id))).all() : [];
  if (known.length !== next.length) fail("not_found", "Label not found in this project");
  q.delete(taskLabels).where(eq(taskLabels.taskId, taskId)).run();
  for (const id of next) q.insert(taskLabels).values({ taskId, labelId: id }).run();
  const names = (ids: number[]) => (ids.length ? q.select({ name: labels.name }).from(labels).where(inArray(labels.id, ids)).all().map((l) => l.name) : []);
  logActivity(q, p.id, taskId, actor, "labels", names(current), names(next));
}

/**
 * Founder move (drag, keyboard, "Move to" menu): any status, any position (rule 7).
 * Going back to backlog/ready hands the task back; entering in_progress with an agent starts a lease.
 */
export function moveTask(p: Scope, key: string, status: Status, index?: number, actor: Actor = FOUNDER, planner = false): TaskCard {
  if (!STATUSES.includes(status)) fail("invalid", `Unknown status ${status}`);
  if (!isHuman(actor) && !planner) fail("forbidden", "Agents change status through claim, submit, review and release");
  return write(
    (q) => {
      const t = taskByKey(q, p, key);
      const set: Partial<Task> = { status, rank: rankAt(q, p, status, index, t.id) };
      if (status !== "in_progress") set.leaseExpiresAt = null;
      if (status !== "in_review") Object.assign(set, { reviewer: null, reviewLeaseExpiresAt: null });
      if (status === "backlog" || status === "ready") set.assignee = null;
      if (status === "in_progress" && t.status !== "in_progress" && t.assignee && !isHuman(t.assignee)) set.leaseExpiresAt = Date.now() + leaseMs(p);
      q.update(tasks).set(set).where(eq(tasks.id, t.id)).run();
      if (t.status !== status) {
        logActivity(q, p.id, t.id, actor, "status", { status: t.status, assignee: t.assignee }, { status, assignee: set.assignee === undefined ? t.assignee : set.assignee });
        if (t.assignee) touchAgent(q, p.id, t.assignee, false);
      } else logActivity(q, p.id, t.id, actor, "reordered", { rank: t.rank }, { rank: set.rank });
      return cardOf(q, p, taskByKey(q, p, key));
    },
    ev(p, key),
  );
}

export const bulkPatch = z
  .object({
    status: z.enum(STATUSES),
    milestoneId: z.number().int().nullable(),
    addLabel: z.number().int(),
    archived: z.boolean(),
  })
  .partial();

// shortcut: one transaction per task, so a failure midway leaves earlier tasks changed; fine for a founder bulk edit.
export function bulkUpdate(p: Scope, keys: string[], patch: z.infer<typeof bulkPatch>, actor: Actor = FOUNDER): { updated: number } {
  const d = bulkPatch.parse(patch);
  for (const key of keys) {
    if (d.status) moveTask(p, key, d.status, undefined, actor);
    const t = getTask(p, key);
    const fields: FounderTaskPatch = {};
    if (d.milestoneId !== undefined) fields.milestoneId = d.milestoneId;
    if (d.addLabel !== undefined && !t.labels.some((l) => l.id === d.addLabel)) fields.labels = [...t.labels.map((l) => l.id), d.addLabel];
    if (d.archived !== undefined) fields.archived = d.archived;
    if (Object.keys(fields).length) updateTask(p, key, fields, actor);
  }
  return { updated: keys.length };
}

/** One task's edit by a planner agent (edit_tasks). Every field is optional. */
export const planEdit = z
  .object({
    key: z.string(),
    title: z.string().trim().min(1).max(255).optional(),
    body: z.string().max(100_000).optional(),
    priority: z.enum(PRIORITIES).optional(),
    status: z.enum(STATUSES).optional().describe("Moves the task like a founder drag; backlog and ready clear the assignee unless you also set one"),
    assignee: z.string().trim().min(1).nullable().optional().describe("Agent name; null unassigns"),
    milestone: z.string().trim().min(1).max(80).nullable().optional().describe("Milestone name, created if missing; null clears it"),
    archived: z.boolean().optional(),
    edit_criteria: z.array(z.object({ position: z.number().int().min(1), text: z.string().trim().min(1).max(2000) })).max(50).optional(),
    remove_criteria: z.array(z.number().int().min(1)).max(50).optional().describe("1-based positions; the others keep their numbers"),
    add_criteria: z.array(z.string().trim().min(1).max(2000)).max(50).optional().describe("Appended after the existing ones"),
  })
  .strict();
export type PlanEdit = z.infer<typeof planEdit>;
export type PlanResult = { key: string; ok: true } | { key: string; ok: false; error: string };

/**
 * Applies each task's edit in turn and reports per task, so one bad key doesn't undo the rest.
 * shortcut: each step is its own transaction, so a task that fails midway keeps its earlier steps; the error says which.
 */
export function planTasks(p: Scope, edits: PlanEdit[], agent: Actor): PlanResult[] {
  return edits.map((e): PlanResult => {
    try {
      // move first: backlog/ready clear the assignee, which the update below may set again
      if (e.status) moveTask(p, e.key, e.status, undefined, agent, true);
      const milestoneId = e.milestone === undefined ? undefined : e.milestone === null ? null : write((q) => milestoneByName(q, p, e.milestone!).id);
      const patch: FounderTaskPatch = { title: e.title, body: e.body, priority: e.priority, assignee: e.assignee, milestoneId, archived: e.archived };
      const fields = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as FounderTaskPatch;
      if (Object.keys(fields).length) updateTask(p, e.key, fields, agent, true);
      for (const c of e.edit_criteria ?? []) editCriterion(p, e.key, c.position, { text: c.text }, agent, true);
      for (const pos of e.remove_criteria ?? []) removeCriterion(p, e.key, pos, agent, true);
      for (const text of e.add_criteria ?? []) addCriterion(p, e.key, text, agent, true);
      return { key: e.key, ok: true };
    } catch (err) {
      if (err instanceof ServiceError) return { key: e.key, ok: false, error: `${err.code}: ${err.message}` };
      throw err;
    }
  });
}

// ---------- dependencies, refs, criteria (founder edits; agents use create_tasks) ----------

export function addDependency(p: Scope, key: string, dependsOnKey: string, actor: Actor = FOUNDER): TaskDetail {
  return write(
    (q) => {
      const t = taskByKey(q, p, key);
      // resolving inside the same project is what rejects cross-project dependencies (rule 9)
      const d = taskByKey(q, p, dependsOnKey);
      assertNoCycle(q, t.id, d.id);
      q.insert(dependencies).values({ taskId: t.id, dependsOnTaskId: d.id }).onConflictDoNothing().run();
      logActivity(q, p.id, t.id, actor, "dependency.added", null, { dependsOn: taskKey(p, d.number) });
      return getTask(p, key, q);
    },
    ev(p, key),
  );
}

export function removeDependency(p: Scope, key: string, dependsOnKey: string, actor: Actor = FOUNDER): TaskDetail {
  return write(
    (q) => {
      const t = taskByKey(q, p, key);
      const d = taskByKey(q, p, dependsOnKey);
      q.delete(dependencies).where(and(eq(dependencies.taskId, t.id), eq(dependencies.dependsOnTaskId, d.id))).run();
      logActivity(q, p.id, t.id, actor, "dependency.removed", { dependsOn: taskKey(p, d.number) }, null);
      return getTask(p, key, q);
    },
    ev(p, key),
  );
}

export function addRef(p: Scope, key: string, input: z.input<typeof refInput>, actor: Actor = FOUNDER): TaskDetail {
  const r = refInput.safeParse(input);
  if (!r.success) fail("invalid", r.error.issues[0]!.message);
  return write(
    (q) => {
      const t = taskByKey(q, p, key);
      const row = { path: resolveDocPath(q, p, r.data!.path), anchor: r.data!.anchor ?? null, label: r.data!.label ?? null };
      q.insert(refs).values({ taskId: t.id, ...row }).run();
      logActivity(q, p.id, t.id, actor, "ref.added", null, row);
      return getTask(p, key, q);
    },
    ev(p, key),
  );
}

export function removeRef(p: Scope, key: string, refId: number, actor: Actor = FOUNDER): TaskDetail {
  return write(
    (q) => {
      const t = taskByKey(q, p, key);
      const r = q.select().from(refs).where(and(eq(refs.id, refId), eq(refs.taskId, t.id))).get();
      if (!r) fail("not_found", "Ref not found");
      q.delete(refs).where(eq(refs.id, refId)).run();
      logActivity(q, p.id, t.id, actor, "ref.removed", { path: r!.path, anchor: r!.anchor, label: r!.label }, null);
      return getTask(p, key, q);
    },
    ev(p, key),
  );
}

export function addCriterion(p: Scope, key: string, text: string, actor: Actor = FOUNDER, planner = false): TaskDetail {
  const body = z.string().trim().min(1).max(2000).safeParse(text);
  if (!body.success) fail("invalid", "Criterion text is required");
  if (!isHuman(actor) && !planner) fail("forbidden", "Only the founder edits criteria");
  return write(
    (q) => {
      const t = taskByKey(q, p, key);
      const position = (q.select({ m: max(criteria.position) }).from(criteria).where(eq(criteria.taskId, t.id)).get()?.m ?? 0) + 1;
      q.insert(criteria).values({ taskId: t.id, position, text: body.data! }).run();
      logActivity(q, p.id, t.id, actor, "criterion.added", null, { position, text: body.data });
      return getTask(p, key, q);
    },
    ev(p, key),
  );
}

/** Founder edit of a criterion: text, uncheck (rule 7), or check with evidence. */
export function editCriterion(p: Scope, key: string, position: number, patch: { text?: string; checked?: boolean; evidence?: string | null }, actor: Actor = FOUNDER, planner = false): TaskDetail {
  if (planner && (patch.checked !== undefined || patch.evidence !== undefined)) fail("forbidden", "A planner edits criterion text; ticking needs check_criterion with evidence");
  if (!isHuman(actor) && !planner) fail("forbidden", "Agents tick criteria with check_criterion");
  return write(
    (q) => {
      const t = taskByKey(q, p, key);
      const c = q.select().from(criteria).where(and(eq(criteria.taskId, t.id), eq(criteria.position, position))).get();
      if (!c) fail("not_found", `${key} has no criterion ${position}`);
      const set: Partial<Criterion> = {};
      if (patch.text !== undefined && patch.text.trim()) set.text = patch.text.trim();
      if (patch.evidence !== undefined) set.evidence = patch.evidence?.trim() || null;
      if (patch.checked !== undefined) {
        set.checked = patch.checked;
        set.checkedBy = patch.checked ? actor : null;
      }
      if (!Object.keys(set).length) return getTask(p, key, q);
      q.update(criteria).set(set).where(eq(criteria.id, c!.id)).run();
      const pick = (o: Partial<Criterion>) => Object.fromEntries(Object.keys(set).map((k) => [k, o[k as keyof Criterion]]));
      logActivity(q, p.id, t.id, actor, patch.checked === false ? "criterion.unchecked" : patch.checked ? "criterion.checked" : "criterion.edited", { position, ...pick(c!) }, { position, ...pick(set) });
      return getTask(p, key, q);
    },
    ev(p, key),
  );
}

export function removeCriterion(p: Scope, key: string, position: number, actor: Actor = FOUNDER, planner = false): TaskDetail {
  if (!isHuman(actor) && !planner) fail("forbidden", "Only the founder edits criteria");
  return write(
    (q) => {
      const t = taskByKey(q, p, key);
      const c = q.select().from(criteria).where(and(eq(criteria.taskId, t.id), eq(criteria.position, position))).get();
      if (!c) fail("not_found", `${key} has no criterion ${position}`);
      q.delete(criteria).where(eq(criteria.id, c!.id)).run();
      logActivity(q, p.id, t.id, actor, "criterion.removed", { position, text: c!.text }, null);
      return getTask(p, key, q);
    },
    ev(p, key),
  );
}
