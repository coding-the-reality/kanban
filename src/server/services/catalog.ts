import { and, asc, desc, eq, max } from "drizzle-orm";
import { z } from "zod";
import { agents, labels, milestones, tasks, type Label, type Milestone } from "../db/schema";
import type { BoardEvent } from "../events";
import { FOUNDER, fail, logActivity, read, write, type Actor, type Scope } from "./core";
import { isStale, taskKey } from "./tasks";

// Label colors are token hues from the design pack, never raw hex.
export const LABEL_COLORS = ["blue", "pink", "green", "amber", "purple", "teal", "indigo"] as const;

const name = z.string().trim().min(1, "Name is required").max(80);
const ev = (p: Scope): BoardEvent[] => [{ type: "settings" }, { type: "tasks", project: p.slug }];

export function listMilestones(p: Scope, includeArchived = false): Milestone[] {
  return read()
    .select()
    .from(milestones)
    .where(eq(milestones.projectId, p.id))
    .orderBy(asc(milestones.position), asc(milestones.id))
    .all()
    .filter((m) => includeArchived || m.archivedAt == null);
}

export function listLabels(p: Scope, includeArchived = false): Label[] {
  return read()
    .select()
    .from(labels)
    .where(eq(labels.projectId, p.id))
    .orderBy(asc(labels.position), asc(labels.name))
    .all()
    .filter((l) => includeArchived || l.archivedAt == null);
}

export const milestoneInput = z.object({ name, description: z.string().max(5000).optional() });

export function createMilestone(p: Scope, input: z.input<typeof milestoneInput>, actor: Actor = FOUNDER): Milestone {
  const r = milestoneInput.safeParse(input);
  if (!r.success) fail("invalid", r.error.issues[0]!.message);
  return write(
    (q) => {
      if (q.select().from(milestones).where(and(eq(milestones.projectId, p.id), eq(milestones.name, r.data!.name))).get()) fail("conflict", `Milestone "${r.data!.name}" already exists`);
      const position = (q.select({ m: max(milestones.position) }).from(milestones).where(eq(milestones.projectId, p.id)).get()?.m ?? -1) + 1;
      const m = q.insert(milestones).values({ projectId: p.id, name: r.data!.name, description: r.data!.description ?? "", position }).returning().get();
      logActivity(q, p.id, null, actor, "milestone.created", null, { name: m.name });
      return m;
    },
    ev(p),
  );
}

export const milestonePatch = z.object({ name, description: z.string().max(5000), archived: z.boolean(), position: z.number().int().min(0) }).partial();

export function updateMilestone(p: Scope, id: number, patch: z.input<typeof milestonePatch>, actor: Actor = FOUNDER): Milestone {
  const r = milestonePatch.safeParse(patch);
  if (!r.success) fail("invalid", r.error.issues[0]!.message);
  return write(
    (q) => {
      const m = q.select().from(milestones).where(and(eq(milestones.id, id), eq(milestones.projectId, p.id))).get();
      if (!m) fail("not_found", "Milestone not found");
      const { archived, position, ...rest } = r.data!;
      if (rest.name && rest.name !== m!.name && q.select().from(milestones).where(and(eq(milestones.projectId, p.id), eq(milestones.name, rest.name))).get()) fail("conflict", `Milestone "${rest.name}" already exists`);
      const set: Partial<Milestone> = { ...rest };
      if (archived !== undefined) set.archivedAt = archived ? Date.now() : null;
      if (position !== undefined) {
        // reorder: rewrite positions so the list stays dense
        const list = q.select().from(milestones).where(eq(milestones.projectId, p.id)).orderBy(asc(milestones.position), asc(milestones.id)).all().filter((x) => x.id !== id);
        list.splice(Math.min(position, list.length), 0, m!);
        list.forEach((x, i) => q.update(milestones).set({ position: i }).where(eq(milestones.id, x.id)).run());
      }
      if (Object.keys(set).length) q.update(milestones).set(set).where(eq(milestones.id, id)).run();
      logActivity(q, p.id, null, actor, "milestone.updated", { name: m!.name, description: m!.description, archivedAt: m!.archivedAt, position: m!.position }, r.data);
      return q.select().from(milestones).where(eq(milestones.id, id)).get()!;
    },
    ev(p),
  );
}

export const labelInput = z.object({ name, color: z.enum(LABEL_COLORS).optional() });

export function createLabel(p: Scope, input: z.input<typeof labelInput>, actor: Actor = FOUNDER): Label {
  const r = labelInput.safeParse(input);
  if (!r.success) fail("invalid", r.error.issues[0]!.message);
  return write(
    (q) => {
      if (q.select().from(labels).where(and(eq(labels.projectId, p.id), eq(labels.name, r.data!.name))).get()) fail("conflict", `Label "${r.data!.name}" already exists`);
      const position = (q.select({ m: max(labels.position) }).from(labels).where(eq(labels.projectId, p.id)).get()?.m ?? -1) + 1;
      const l = q.insert(labels).values({ projectId: p.id, name: r.data!.name, color: r.data!.color ?? "blue", position }).returning().get();
      logActivity(q, p.id, null, actor, "label.created", null, { name: l.name, color: l.color });
      return l;
    },
    ev(p),
  );
}

export const labelPatch = z.object({ name, color: z.enum(LABEL_COLORS), archived: z.boolean(), position: z.number().int().min(0) }).partial();

export function updateLabel(p: Scope, id: number, patch: z.input<typeof labelPatch>, actor: Actor = FOUNDER): Label {
  const r = labelPatch.safeParse(patch);
  if (!r.success) fail("invalid", r.error.issues[0]!.message);
  return write(
    (q) => {
      const l = q.select().from(labels).where(and(eq(labels.id, id), eq(labels.projectId, p.id))).get();
      if (!l) fail("not_found", "Label not found");
      const { archived, position, ...rest } = r.data!;
      if (rest.name && rest.name !== l!.name && q.select().from(labels).where(and(eq(labels.projectId, p.id), eq(labels.name, rest.name))).get()) fail("conflict", `Label "${rest.name}" already exists`);
      const set: Partial<Label> = { ...rest };
      if (archived !== undefined) set.archivedAt = archived ? Date.now() : null;
      if (position !== undefined) {
        const list = q.select().from(labels).where(eq(labels.projectId, p.id)).orderBy(asc(labels.position), asc(labels.name)).all().filter((x) => x.id !== id);
        list.splice(Math.min(position, list.length), 0, l!);
        list.forEach((x, i) => q.update(labels).set({ position: i }).where(eq(labels.id, x.id)).run());
      }
      if (Object.keys(set).length) q.update(labels).set(set).where(eq(labels.id, id)).run();
      logActivity(q, p.id, null, actor, "label.updated", { name: l!.name, color: l!.color, archivedAt: l!.archivedAt, position: l!.position }, r.data);
      return q.select().from(labels).where(eq(labels.id, id)).get()!;
    },
    ev(p),
  );
}

// ---------- agents strip ----------

export interface AgentStatus {
  name: string;
  lastSeenAt: number;
  task: { key: string; title: string } | null;
  stale: boolean;
  staleMinutes: number;
}

export function listAgents(p: Scope): AgentStatus[] {
  const q = read();
  const nowMs = Date.now();
  return q
    .select()
    .from(agents)
    .where(eq(agents.projectId, p.id))
    .orderBy(desc(agents.lastSeenAt))
    .all()
    .map((a) => {
      const t = a.currentTaskId != null ? q.select().from(tasks).where(eq(tasks.id, a.currentTaskId)).get() : undefined;
      const current = t && t.status === "in_progress" && t.assignee === a.name ? t : undefined;
      const stale = current ? isStale(current, nowMs) : false;
      return {
        name: a.name,
        lastSeenAt: a.lastSeenAt,
        task: current ? { key: taskKey(p, current.number), title: current.title } : null,
        stale,
        staleMinutes: stale ? Math.floor((nowMs - current!.leaseExpiresAt!) / 60_000) : 0,
      };
    });
}
