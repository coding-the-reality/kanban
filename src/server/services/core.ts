import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import type { RunResult } from "better-sqlite3";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "../db/client";
import * as schema from "../db/schema";
import { emit, type PendingEvent, type TaskEvent } from "../events";
import { buildNotices, type RawNotice } from "../notices";

export type Q = BaseSQLiteDatabase<"sync", RunResult, typeof schema>;
export type Actor = string;
export const FOUNDER = "founder";

/** A person rather than an agent: the founder, or anyone with a sign-in. People hold the founder's powers. */
export function isHuman(name: Actor | null | undefined): boolean {
  if (!name) return false;
  return name === FOUNDER || read().select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.username, name)).get() != null;
}

/** Everyone who can be assigned as a person, founder first. */
export function humanNames(): string[] {
  const rows = read().select({ name: schema.users.username }).from(schema.users).where(isNull(schema.users.disabledAt)).orderBy(asc(schema.users.username)).all();
  return [...new Set([FOUNDER, ...rows.map((r) => r.name)])];
}

/** The project every read and write is scoped to (rule 9). */
export type Scope = Pick<schema.Project, "id" | "slug" | "keyPrefix" | "defaultLeaseMinutes" | "defaultReviewRequired" | "archivedAt" | "docRoots">;

export type ErrorCode = "not_found" | "invalid" | "conflict" | "forbidden";
const HTTP: Record<ErrorCode, number> = { not_found: 404, invalid: 400, conflict: 409, forbidden: 403 };

export class ServiceError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
  get status(): number {
    return HTTP[this.code];
  }
}

export const fail = (code: ErrorCode, message: string): never => {
  throw new ServiceError(code, message);
};

/** What the running write() did to tasks, recorded by logActivity (writes are synchronous). */
interface Changes {
  status: Set<number>;
  reviewOpened: Set<number>;
  /** Everything logged, for the founder's notifications. */
  notices: RawNotice[];
}
let changes: Changes | null = null;

/** Runs fn in one IMMEDIATE transaction (takes the write lock up front), then emits events after commit. */
export function write<T>(fn: (q: Q) => T, events: PendingEvent[] | ((result: T) => PendingEvent[]) = []): T {
  const outer = changes;
  const mine: Changes = (changes = { status: new Set(), reviewOpened: new Set(), notices: [] });
  let result: T;
  try {
    result = db().transaction((tx) => fn(tx as unknown as Q), { behavior: "immediate" });
  } finally {
    changes = outer;
  }
  for (const e of typeof events === "function" ? events(result) : events) {
    const full = e.type === "task" ? taskEvent(e, mine) : e;
    if (full) emit(full);
  }
  if (mine.notices.length) {
    const items = buildNotices(mine.notices);
    if (items.length) emit({ type: "notices", items });
  }
  return result;
}

/** Fills in a task event's state, read after commit, so watchers can filter without calling back. */
function taskEvent(e: Pick<TaskEvent, "project" | "key">, changed: Changes): TaskEvent | null {
  const { tasks, projects, taskLabels, labels } = schema;
  const q = read();
  const t = q
    .select({ id: tasks.id, status: tasks.status, reviewer: tasks.reviewer, archivedAt: tasks.archivedAt })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(and(eq(projects.slug, e.project), eq(tasks.number, Number(e.key.slice(e.key.lastIndexOf("-") + 1)))))
    .get();
  if (!t) return null;
  const names = q.select({ name: labels.name }).from(taskLabels).innerJoin(labels, eq(labels.id, taskLabels.labelId)).where(eq(taskLabels.taskId, t.id)).all();
  return {
    type: "task",
    project: e.project,
    key: e.key,
    status: t.status,
    labels: names.map((l) => l.name),
    statusChanged: changed.status.has(t.id),
    reviewer: t.reviewer,
    reviewOpened: changed.reviewOpened.has(t.id),
    archived: t.archivedAt != null,
  };
}

export function read(): Q {
  return db() as unknown as Q;
}

/** Appends one audit row. The activity table rejects updates and deletes (trigger). */
export function logActivity(
  q: Q,
  projectId: number | null,
  taskId: number | null,
  actor: Actor,
  action: string,
  before: unknown = null,
  after: unknown = null,
): void {
  const at = Date.now();
  q.insert(schema.activity).values({ projectId, taskId, actor, action, before, after, at }).run();
  changes?.notices.push({ projectId, taskId, actor, action, before, after, at });
  // every status change (create, claim, move, submit, review, release) logs { status } before and after
  // and a cleared review claim (released, expired) logs { reviewer } before and after
  const field = (o: unknown, k: string) => (o as Record<string, unknown> | null)?.[k];
  if (taskId != null && field(after, "status") !== undefined && field(after, "status") !== field(before, "status")) {
    changes?.status.add(taskId);
    // a working area lasts as long as the work it was claimed for
    if (field(after, "status") !== "in_progress") q.delete(schema.pathClaims).where(eq(schema.pathClaims.taskId, taskId)).run();
  }
  if (taskId != null && field(after, "reviewer") === null && field(before, "reviewer")) changes?.reviewOpened.add(taskId);
  // criteria, refs, dependencies and thread entries live in other tables, so bump the task here
  if (taskId != null) q.update(schema.tasks).set({ updatedAt: at }).where(eq(schema.tasks.id, taskId)).run();
}

/** A thread entry (note, comment, question...) has no activity row; this makes it a notification too. */
export function noticeEntry(projectId: number, taskId: number, actor: Actor, kind: string, body: string): void {
  changes?.notices.push({ projectId, taskId, actor, action: `entry.${kind}`, before: null, after: { body }, at: Date.now() });
}

/** Points an agent at its first in-progress task in the project; `seen` also bumps last_seen_at. */
export function touchAgent(q: Q, projectId: number, name: Actor, seen = true): void {
  if (isHuman(name)) return;
  const t = schema.tasks;
  const current = q
    .select({ id: t.id })
    .from(t)
    .where(and(eq(t.projectId, projectId), eq(t.assignee, name), eq(t.status, "in_progress"), isNull(t.archivedAt)))
    .orderBy(asc(t.rank))
    .get();
  const currentTaskId = current?.id ?? null;
  if (!seen) {
    q.update(schema.agents)
      .set({ currentTaskId })
      .where(and(eq(schema.agents.projectId, projectId), eq(schema.agents.name, name)))
      .run();
    return;
  }
  const nowMs = Date.now();
  q.insert(schema.agents)
    .values({ projectId, name, lastSeenAt: nowMs, currentTaskId })
    .onConflictDoUpdate({ target: [schema.agents.projectId, schema.agents.name], set: { lastSeenAt: nowMs, currentTaskId } })
    .run();
}

/** Records an agent on any call, reads included, so others can address it. At most one write a minute. */
export function seeAgent(p: Scope, name: Actor, nowMs = Date.now()): void {
  const a = schema.agents;
  const row = read().select({ at: a.lastSeenAt }).from(a).where(and(eq(a.projectId, p.id), eq(a.name, name))).get();
  if (row && nowMs - row.at < 60_000) return;
  write((q) => touchAgent(q, p.id, name), [{ type: "agents", project: p.slug }]);
}

export const leaseMs = (p: Scope): number => p.defaultLeaseMinutes * 60_000;
