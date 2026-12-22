import { and, asc, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { criteria, dependencies, labels, milestones, priorityOrder, projects, taskLabels, tasks, threadEntries, type Status, type Task } from "../db/schema";
import { FOUNDER, isHuman, fail, leaseMs, logActivity, noticeEntry, read, touchAgent, write, type Actor, type Q, type Scope } from "./core";
import { sliceGaps } from "./qa-inventory";
import { assertHolder, getTask, listTasks, rankAt, renewLease, taskByKey, taskKey, type TaskDetail } from "./tasks";

const text = (label: string, maxLen = 20_000) => z.string().trim().min(1, `${label} is required`).max(maxLen);

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) fail("invalid", r.error.issues[0]!.message);
  return r.data as T;
}

function addEntry(q: Q, t: Task, author: Actor, kind: (typeof threadEntries.$inferInsert)["kind"], body: string): void {
  q.insert(threadEntries).values({ taskId: t.id, author, kind, body }).run();
  noticeEntry(t.projectId, t.id, author, kind, body);
}

const events = (p: Scope, key: string) => [
  { type: "task" as const, project: p.slug, key: key.toUpperCase() },
  { type: "tasks" as const, project: p.slug },
  { type: "agents" as const, project: p.slug },
];

/** Ids of the project's tasks carrying any of these label names. Unknown names match nothing. */
function taskIdsWithLabels(q: Q, p: Scope, names: string[]): Set<number> {
  if (!names.length) return new Set();
  const rows = q
    .select({ id: taskLabels.taskId })
    .from(taskLabels)
    .innerJoin(labels, eq(labels.id, taskLabels.labelId))
    .where(and(eq(labels.projectId, p.id), inArray(labels.name, names)))
    .all();
  return new Set(rows.map((r) => r.id));
}

const byPriority = (a: Task, b: Task) => priorityOrder(a.priority) - priorityOrder(b.priority);

// ---------- Rule 1: atomic claim ----------

export interface ClaimResult {
  task: TaskDetail | null;
  reason: string | null;
}

export interface ClaimOptions {
  milestone?: string;
  label?: string;
  /** Tasks with any of these labels aren't claimable. Unknown names exclude nothing. */
  excludeLabels?: string[];
}

export function claimNext(p: Scope, agent: Actor, opts: ClaimOptions = {}): ClaimResult {
  if (isHuman(agent)) fail("invalid", "claim_next is for agents");
  return write(
    (q) => {
      touchAgent(q, p.id, agent);
      const conds = [eq(tasks.projectId, p.id), eq(tasks.status, "ready"), isNull(tasks.archivedAt)];
      if (opts.milestone) {
        const m = q.select().from(milestones).where(and(eq(milestones.projectId, p.id), eq(milestones.name, opts.milestone))).get();
        if (!m) return { task: null, reason: `No milestone named "${opts.milestone}"` };
        conds.push(eq(tasks.milestoneId, m.id));
      }
      if (opts.label) {
        const l = q.select().from(labels).where(and(eq(labels.projectId, p.id), eq(labels.name, opts.label))).get();
        if (!l) return { task: null, reason: `No label named "${opts.label}"` };
        conds.push(inArray(tasks.id, q.select({ id: taskLabels.taskId }).from(taskLabels).where(eq(taskLabels.labelId, l.id))));
      }
      // the same order the Ready column shows: priority, then rank (the sort is stable)
      const ready = q
        .select()
        .from(tasks)
        .where(and(...conds))
        .orderBy(asc(tasks.rank))
        .all()
        .sort(byPriority);
      const excludeNames = [...new Set(opts.excludeLabels ?? [])];
      const excludedIds = taskIdsWithLabels(q, p, excludeNames);
      const openDeps = new Set(
        q
          .select({ taskId: dependencies.taskId })
          .from(dependencies)
          .innerJoin(tasks, eq(tasks.id, dependencies.dependsOnTaskId))
          .where(and(eq(tasks.projectId, p.id), sql`${tasks.status} <> 'done'`))
          .all()
          .map((r) => r.taskId),
      );
      // A ready task assigned to someone (an agent or the founder) is reserved for them.
      const othersOf = (t: (typeof ready)[number]) => t.assignee != null && t.assignee !== agent;
      const kept = ready.filter((t) => !excludedIds.has(t.id));
      const pick = kept.find((t) => !t.blockedReason && !t.waitingOnFounder && !openDeps.has(t.id) && !othersOf(t));
      if (!pick) {
        if (ready.length === 0) return { task: null, reason: "Nothing claimable: no ready tasks" + (opts.milestone || opts.label ? " match that filter" : "") };
        const blocked = kept.filter((t) => t.blockedReason).length;
        const waiting = kept.filter((t) => !t.blockedReason && t.waitingOnFounder).length;
        const deps = kept.filter((t) => !t.blockedReason && !t.waitingOnFounder && openDeps.has(t.id)).length;
        const reserved = kept.filter((t) => !t.blockedReason && !t.waitingOnFounder && !openDeps.has(t.id) && othersOf(t)).length;
        const excluded = excludeNames.length ? `, ${ready.length - kept.length} excluded by label ${excludeNames.join(", ")}` : "";
        return {
          task: null,
          reason: `Nothing claimable: ${ready.length} ready, of which ${blocked} blocked, ${waiting} waiting on the founder, ${deps} waiting on dependencies, ${reserved} assigned to someone else${excluded}`,
        };
      }
      const lease = Date.now() + leaseMs(p);
      // The status guard makes the update a no-op if anything else took the row; IMMEDIATE already holds the write lock.
      const res = q
        .update(tasks)
        .set({ status: "in_progress", assignee: agent, leaseExpiresAt: lease })
        .where(and(eq(tasks.id, pick.id), eq(tasks.status, "ready")))
        .run();
      if (res.changes !== 1) fail("conflict", "Claim lost a race; try again");
      logActivity(q, p.id, pick.id, agent, "claimed", { status: pick.status, assignee: pick.assignee }, { status: "in_progress", assignee: agent, leaseExpiresAt: lease });
      touchAgent(q, p.id, agent);
      return { task: getTask(p, taskKey(p, pick.number), q), reason: null };
    },
    (r) => (r.task ? events(p, r.task.key) : [{ type: "agents", project: p.slug }]),
  );
}

// ---------- Rule 2: release (founder or the holder) ----------

export function release(p: Scope, key: string, reason: string, actor: Actor): TaskDetail {
  const why = parse(text("A reason", 2000), reason);
  return write(
    (q) => {
      const t = taskByKey(q, p, key);
      assertHolder(p, t, actor);
      if (t.status !== "in_progress") fail("conflict", `${key} isn't in progress`);
      q.update(tasks).set({ status: "ready", assignee: null, leaseExpiresAt: null, rank: rankAt(q, p, "ready", 0, t.id) }).where(eq(tasks.id, t.id)).run();
      addEntry(q, t, actor, "note", `Released: ${why}`);
      logActivity(q, p.id, t.id, actor, "released", { status: t.status, assignee: t.assignee }, { status: "ready", assignee: null, reason: why });
      if (t.assignee) touchAgent(q, p.id, t.assignee, false);
      touchAgent(q, p.id, actor);
      return getTask(p, key, q);
    },
    events(p, key),
  );
}

export function block(p: Scope, key: string, reason: string, actor: Actor): TaskDetail {
  const why = parse(text("A reason", 2000), reason);
  return write(
    (q) => {
      const t = taskByKey(q, p, key);
      q.update(tasks).set({ blockedReason: why }).where(eq(tasks.id, t.id)).run();
      addEntry(q, t, actor, "note", `Blocked: ${why}`);
      logActivity(q, p.id, t.id, actor, "blocked", { blockedReason: t.blockedReason }, { blockedReason: why });
      renewLease(q, p, t, actor);
      touchAgent(q, p.id, actor);
      return getTask(p, key, q);
    },
    events(p, key),
  );
}

// ---------- notes and comments ----------

export function addNote(p: Scope, key: string, body: string, actor: Actor): TaskDetail {
  const b = parse(text("Note text"), body);
  return write(
    (q) => {
      const t = taskByKey(q, p, key);
      addEntry(q, t, actor, isHuman(actor) ? "comment" : "note", b);
      renewLease(q, p, t, actor);
      touchAgent(q, p.id, actor);
      return getTask(p, key, q);
    },
    events(p, key),
  );
}

// ---------- Rule 6: questions ----------

export function ask(p: Scope, key: string, question: string, actor: Actor): TaskDetail {
  const b = parse(text("The question"), question);
  return write(
    (q) => {
      const t = taskByKey(q, p, key);
      addEntry(q, t, actor, "question", b);
      q.update(tasks).set({ waitingOnFounder: true }).where(eq(tasks.id, t.id)).run();
      logActivity(q, p.id, t.id, actor, "asked", { waitingOnFounder: t.waitingOnFounder }, { waitingOnFounder: true });
      renewLease(q, p, t, actor);
      touchAgent(q, p.id, actor);
      return getTask(p, key, q);
    },
    events(p, key),
  );
}

/** The founder answers one question (or every open one). The task stays with its agent. */
export function answer(p: Scope, key: string, body: string, questionId?: number, actor: Actor = FOUNDER): TaskDetail {
  const b = parse(text("The answer"), body);
  if (!isHuman(actor)) fail("forbidden", "Only the founder answers questions");
  return write(
    (q) => {
      const t = taskByKey(q, p, key);
      const open = q
        .select()
        .from(threadEntries)
        .where(and(eq(threadEntries.taskId, t.id), eq(threadEntries.kind, "question"), eq(threadEntries.resolved, false)))
        .all();
      const targets = questionId ? open.filter((e) => e.id === questionId) : open;
      if (questionId && targets.length === 0) fail("not_found", "That question is already answered or doesn't exist");
      addEntry(q, t, actor, "answer", b);
      for (const e of targets) q.update(threadEntries).set({ resolved: true }).where(eq(threadEntries.id, e.id)).run();
      const stillOpen = open.length - targets.length;
      if (stillOpen === 0 && t.waitingOnFounder) q.update(tasks).set({ waitingOnFounder: false }).where(eq(tasks.id, t.id)).run();
      logActivity(q, p.id, t.id, actor, "answered", { waitingOnFounder: t.waitingOnFounder, openQuestions: open.length }, { waitingOnFounder: stillOpen > 0 && t.waitingOnFounder, openQuestions: stillOpen });
      return getTask(p, key, q);
    },
    events(p, key),
  );
}

// ---------- criteria (agents) ----------

export function checkCriterion(p: Scope, key: string, position: number, evidence: string, actor: Actor): TaskDetail {
  const ev = parse(text("Evidence", 10_000), evidence);
  return write(
    (q) => {
      const t = taskByKey(q, p, key);
      assertHolder(p, t, actor);
      const c = q.select().from(criteria).where(and(eq(criteria.taskId, t.id), eq(criteria.position, position))).get();
      if (!c) fail("not_found", `${key} has no criterion ${position}`);
      q.update(criteria).set({ checked: true, evidence: ev, checkedBy: actor }).where(eq(criteria.id, c!.id)).run();
      logActivity(q, p.id, t.id, actor, "criterion.checked", { position, checked: c!.checked, evidence: c!.evidence }, { position, checked: true, evidence: ev });
      renewLease(q, p, t, actor);
      touchAgent(q, p.id, actor);
      return getTask(p, key, q);
    },
    events(p, key),
  );
}

// ---------- Rule 4: submit for review ----------

export function submitForReview(p: Scope, key: string, summary: string, actor: Actor): TaskDetail {
  const s = parse(text("A summary"), summary);
  return write(
    (q) => {
      const t = taskByKey(q, p, key);
      assertHolder(p, t, actor);
      if (t.status !== "in_progress") fail("conflict", `${key} is ${t.status}; only in-progress tasks can be submitted`);
      const crit = q.select().from(criteria).where(eq(criteria.taskId, t.id)).orderBy(asc(criteria.position)).all();
      const missing = crit.filter((c) => !c.checked || !c.evidence?.trim());
      if (missing.length) fail("conflict", `Can't submit ${key}: criteria ${missing.map((c) => c.position).join(", ")} aren't checked with evidence`);
      // a QA design slice is done only when the board says its domain is covered
      const gaps = sliceGaps(q, p, t.id);
      if (gaps.length) fail("conflict", `Can't submit ${key}: ${gaps.join("; ")}`);
      const status: Status = t.reviewRequired ? "in_review" : "done";
      q.update(tasks).set({ status, leaseExpiresAt: null, rank: rankAt(q, p, status, undefined, t.id) }).where(eq(tasks.id, t.id)).run();
      addEntry(q, t, actor, "note", `Submitted for review: ${s}`);
      logActivity(q, p.id, t.id, actor, "submitted", { status: t.status }, { status });
      touchAgent(q, p.id, actor);
      return getTask(p, key, q);
    },
    events(p, key),
  );
}

// ---------- Rule 5: review ----------

/** Nobody holds the review, or the holder's lease ran out (the sweep clears it within a minute). */
const reviewFree = (t: Pick<Task, "reviewer" | "reviewLeaseExpiresAt">, nowMs: number) => t.reviewer == null || (t.reviewLeaseExpiresAt ?? 0) < nowMs;

/** Atomically takes the top in_review task nobody is reviewing and the caller didn't code: priority, then column order. */
export function claimReview(p: Scope, agent: Actor, opts: Omit<ClaimOptions, "milestone"> = {}): ClaimResult {
  if (isHuman(agent)) fail("invalid", "claim_review is for agents");
  return write(
    (q) => {
      touchAgent(q, p.id, agent);
      const conds = [eq(tasks.projectId, p.id), eq(tasks.status, "in_review"), isNull(tasks.archivedAt)];
      if (opts.label) {
        const l = q.select().from(labels).where(and(eq(labels.projectId, p.id), eq(labels.name, opts.label))).get();
        if (!l) return { task: null, reason: `No label named "${opts.label}"` };
        conds.push(inArray(tasks.id, q.select({ id: taskLabels.taskId }).from(taskLabels).where(eq(taskLabels.labelId, l.id))));
      }
      const waiting = q.select().from(tasks).where(and(...conds)).orderBy(asc(tasks.rank)).all().sort(byPriority);
      const excludeNames = [...new Set(opts.excludeLabels ?? [])];
      const excludedIds = taskIdsWithLabels(q, p, excludeNames);
      const nowMs = Date.now();
      const kept = waiting.filter((t) => !excludedIds.has(t.id));
      const pick = kept.find((t) => reviewFree(t, nowMs) && t.assignee !== agent);
      if (!pick) {
        if (waiting.length === 0) return { task: null, reason: "Nothing to review: no tasks in review" + (opts.label ? " match that filter" : "") };
        const held = kept.filter((t) => !reviewFree(t, nowMs)).length;
        const own = kept.length - held;
        const excluded = excludeNames.length ? `, ${waiting.length - kept.length} excluded by label ${excludeNames.join(", ")}` : "";
        return { task: null, reason: `Nothing to review: ${waiting.length} in review, of which ${held} claimed by another reviewer, ${own} coded by you${excluded}` };
      }
      const lease = nowMs + leaseMs(p);
      const res = q
        .update(tasks)
        .set({ reviewer: agent, reviewLeaseExpiresAt: lease })
        .where(and(eq(tasks.id, pick.id), eq(tasks.status, "in_review")))
        .run();
      if (res.changes !== 1) fail("conflict", "Claim lost a race; try again");
      logActivity(q, p.id, pick.id, agent, "review.claimed", { reviewer: pick.reviewer }, { reviewer: agent, reviewLeaseExpiresAt: lease });
      return { task: getTask(p, taskKey(p, pick.number), q), reason: null };
    },
    (r) => (r.task ? events(p, r.task.key) : [{ type: "agents", project: p.slug }]),
  );
}

/** The reviewer (or the founder) gives the review back, so another reviewer can claim it. */
export function releaseReview(p: Scope, key: string, reason: string, actor: Actor): TaskDetail {
  const why = parse(text("A reason", 2000), reason);
  return write(
    (q) => {
      const t = taskByKey(q, p, key);
      if (t.status !== "in_review" || !t.reviewer) fail("conflict", `${key} has no review claim to release`);
      if (!isHuman(actor) && t.reviewer !== actor) fail("forbidden", `${key}'s review is claimed by ${t.reviewer}, not ${actor}`);
      q.update(tasks).set({ reviewer: null, reviewLeaseExpiresAt: null }).where(eq(tasks.id, t.id)).run();
      addEntry(q, t, actor, "note", `Review released: ${why}`);
      logActivity(q, p.id, t.id, actor, "review.released", { reviewer: t.reviewer }, { reviewer: null, reason: why });
      touchAgent(q, p.id, actor);
      return getTask(p, key, q);
    },
    events(p, key),
  );
}

/** Clears review claims whose lease ran out, so waiting reviewers are woken (SSE) and can claim them. */
export function expireReviews(nowMs = Date.now()): number {
  const expired = read()
    .select({ id: tasks.id, number: tasks.number, projectId: tasks.projectId, reviewer: tasks.reviewer, slug: projects.slug, keyPrefix: projects.keyPrefix })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(and(eq(tasks.status, "in_review"), isNotNull(tasks.reviewer), lt(tasks.reviewLeaseExpiresAt, nowMs)))
    .all();
  for (const t of expired) {
    write(
      (q) => {
        // guarded: a claim or verdict that landed since the read wins
        const res = q
          .update(tasks)
          .set({ reviewer: null, reviewLeaseExpiresAt: null })
          .where(and(eq(tasks.id, t.id), eq(tasks.status, "in_review"), eq(tasks.reviewer, t.reviewer!), lt(tasks.reviewLeaseExpiresAt, nowMs)))
          .run();
        if (res.changes) logActivity(q, t.projectId, t.id, t.reviewer!, "review.expired", { reviewer: t.reviewer }, { reviewer: null });
      },
      [
        { type: "task", project: t.slug, key: `${t.keyPrefix}-${t.number}` },
        { type: "tasks", project: t.slug },
      ],
    );
  }
  return expired.length;
}

export const VERDICTS = ["approve", "request_changes"] as const;

export function review(p: Scope, key: string, verdict: (typeof VERDICTS)[number], notes: string, actor: Actor): TaskDetail {
  const v = parse(z.enum(VERDICTS), verdict);
  const n = notes?.trim() ?? "";
  if (v === "request_changes" && !n) fail("invalid", "Say what needs to change");
  return write(
    (q) => {
      const t = taskByKey(q, p, key);
      if (t.status !== "in_review") fail("conflict", `${key} is ${t.status}, not in review`);
      if (t.assignee === actor) fail("forbidden", "The reviewer can't be the assignee");
      // agents review only what they claimed; the founder's verdict always goes through
      if (!isHuman(actor) && t.reviewer !== actor) fail("forbidden", t.reviewer ? `${key}'s review is claimed by ${t.reviewer}` : `Claim ${key} with claim_review first`);
      q.update(tasks).set({ reviewer: null, reviewLeaseExpiresAt: null }).where(eq(tasks.id, t.id)).run();
      if (v === "approve") {
        q.update(tasks).set({ status: "done", rank: rankAt(q, p, "done", undefined, t.id) }).where(eq(tasks.id, t.id)).run();
        addEntry(q, t, actor, "review", n ? `Approved: ${n}` : "Approved");
      } else {
        const lease = t.assignee && !isHuman(t.assignee) ? Date.now() + leaseMs(p) : null;
        q.update(tasks).set({ status: "in_progress", leaseExpiresAt: lease, rank: rankAt(q, p, "in_progress", undefined, t.id) }).where(eq(tasks.id, t.id)).run();
        addEntry(q, t, actor, "review", `Changes requested: ${n}`);
      }
      const status = v === "approve" ? "done" : "in_progress";
      logActivity(q, p.id, t.id, actor, v === "approve" ? "approved" : "changes_requested", { status: t.status }, { status, notes: n || null });
      if (t.assignee) touchAgent(q, p.id, t.assignee, false);
      touchAgent(q, p.id, actor);
      return getTask(p, key, q);
    },
    events(p, key),
  );
}

// ---------- agent reads ----------

export interface AgentTaskView extends TaskDetail {
  unread: { id: number; kind: string; author: string; body: string; createdAt: number }[];
}

/** get_task for agents: includes review entries and answers the holder hasn't read, then marks them read. */
export function getTaskForAgent(p: Scope, key: string, agent: Actor): AgentTaskView {
  return write(
    (q) => {
      touchAgent(q, p.id, agent);
      const t = taskByKey(q, p, key);
      const detail = getTask(p, key, q);
      const unread = detail.thread.filter((e) => (e.kind === "review" || e.kind === "answer") && e.readAt == null);
      if (t.assignee === agent && unread.length) {
        q.update(threadEntries).set({ readAt: Date.now() }).where(inArray(threadEntries.id, unread.map((e) => e.id))).run();
      }
      return { ...detail, unread: unread.map(({ id, kind, author, body, createdAt }) => ({ id, kind, author, body, createdAt })) };
    },
    [{ type: "agents", project: p.slug }],
  );
}

export interface BoardSummary {
  project: { slug: string; keyPrefix: string };
  byStatus: Record<Status, number>;
  byMilestone: { milestone: string; description?: string; total: number; done: number }[];
  myTasks: { key: string; title: string; status: Status; stale: boolean }[];
  openQuestions: { key: string; question: string }[];
}

export function boardSummary(p: Scope, agent: Actor | null, q: Q = read()): BoardSummary {
  const cards = listTasks(p, {}, q);
  const byStatus = { backlog: 0, ready: 0, in_progress: 0, in_review: 0, done: 0, canceled: 0 } as Record<Status, number>;
  const ms = new Map<string, { total: number; done: number }>();
  for (const c of cards) {
    byStatus[c.status]++;
    const name = c.milestone?.name ?? "(none)";
    const m = ms.get(name) ?? { total: 0, done: 0 };
    ms.set(name, { total: m.total + 1, done: m.done + (c.status === "done" ? 1 : 0) });
  }
  const descriptions = new Map(q.select({ name: milestones.name, description: milestones.description }).from(milestones).where(eq(milestones.projectId, p.id)).all().map((m) => [m.name, m.description]));
  const questions = q
    .select({ number: tasks.number, body: threadEntries.body })
    .from(threadEntries)
    .innerJoin(tasks, eq(tasks.id, threadEntries.taskId))
    .where(and(eq(tasks.projectId, p.id), eq(threadEntries.kind, "question"), eq(threadEntries.resolved, false), agent ? eq(threadEntries.author, agent) : sql`1=1`))
    .all();
  return {
    project: { slug: p.slug, keyPrefix: p.keyPrefix },
    byStatus,
    byMilestone: [...ms].map(([milestone, v]) => (milestone === "(none)" ? { milestone, ...v } : { milestone, description: descriptions.get(milestone) ?? "", ...v })),
    myTasks: cards
      .filter((c) => agent && c.assignee === agent && (c.status === "in_progress" || c.status === "in_review"))
      .map((c) => ({ key: c.key, title: c.title, status: c.status, stale: c.stale })),
    openQuestions: questions.map((r) => ({ key: taskKey(p, r.number), question: r.body })),
  };
}
