import { inArray } from "drizzle-orm";
import { db } from "./db/client";
import { projects, tasks } from "./db/schema";

/** One change as logged inside a write: an activity row or a thread entry (action "entry.<kind>"). */
export interface RawNotice {
  projectId: number | null;
  taskId: number | null;
  actor: string;
  action: string;
  before: unknown;
  after: unknown;
  at: number;
}

/** What the founder's browser shows: one per task, or per action for project-level changes, per write. */
export interface Notice {
  project: string;
  projectName: string;
  key: string | null;
  actor: string;
  title: string;
  body: string;
  href: string;
  at: number;
}

const field = (o: unknown, k: string): unknown => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined);
const words = (s: string) => s.replace(/^qa\./, "QA ").replace(/[._]/g, " ");
const clip = (s: string, n = 120) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const VERB: Record<string, string> = {
  created: "created",
  claimed: "claimed",
  submitted: "submitted for review",
  approved: "approved",
  changes_requested: "requested changes",
  released: "released",
  blocked: "blocked",
  asked: "asked a question",
  answered: "answered",
  "review.claimed": "started reviewing",
  "review.released": "released the review",
  "review.expired": "review claim expired",
  archived: "archived",
  unarchived: "restored",
  reordered: "reordered",
  labels: "changed labels",
  "criterion.checked": "ticked a criterion",
  "criterion.unchecked": "unticked a criterion",
  "criterion.added": "added a criterion",
  "criterion.edited": "edited a criterion",
  "criterion.removed": "removed a criterion",
  "dependency.added": "added a dependency",
  "dependency.removed": "removed a dependency",
  "ref.added": "linked a doc",
  "ref.removed": "unlinked a doc",
  "message.posted": "started a thread",
  "message.replied": "replied",
  "message.accepted": "accepted the handoff",
  "message.resolved": "resolved the thread",
  "message.reopened": "reopened the thread",
  "message.hidden": "hid a message",
};

/** Task columns as the founder knows them (updateTask logs column names). */
const FIELD: Record<string, string> = { milestoneId: "milestone", prUrl: "PR link", reviewRequired: "review required", blockedReason: "blocked reason", waitingOnFounder: "waiting on you", archivedAt: "archived" };

function verb(r: RawNotice): string {
  if (r.action.startsWith("entry.")) {
    const body = field(r.after, "body");
    return `${r.action.slice(6)}: ${clip(typeof body === "string" ? body.replace(/\s+/g, " ").trim() : "")}`;
  }
  if (r.action === "status") return `moved to ${words(String(field(r.after, "status")))}`;
  if (r.action === "updated") return `changed ${Object.keys((r.after as object) ?? {}).map((k) => FIELD[k] ?? words(k)).join(", ")}`;
  // the thread's key only: message text stays out of the activity log and everything built from it
  if (r.action.startsWith("message.")) return `${VERB[r.action]} ${String(field(r.after, "thread"))}`;
  if (VERB[r.action]) return VERB[r.action]!;
  const subject = field(r.after, "case") ?? field(r.after, "name") ?? field(r.after, "path");
  return `${words(r.action)}${typeof subject === "string" ? ` ${subject}` : ""}`;
}

function hrefFor(slug: string, key: string | null, { action, after }: RawNotice): string {
  if (key) return `/p/${slug}/t/${key}`;
  if (action.startsWith("message.")) return `/p/${slug}/messages?thread=${String(field(after, "thread"))}`;
  if (action.startsWith("qa.run") || action.startsWith("qa.result") || action.startsWith("qa.verify")) return `/p/${slug}/qa/runs`;
  if (action.startsWith("qa.case") || action.startsWith("qa.link")) return `/p/${slug}/qa/cases`;
  if (action.startsWith("qa.")) return `/p/${slug}/qa/gate`;
  if (action.startsWith("doc_comment.")) return `/p/${slug}/inbox`;
  if (action.startsWith("milestone.")) return `/p/${slug}/milestones`;
  return `/p/${slug}/board`;
}

/** Groups one write's changes into notices: per task, else per project-level action (a sync of 1,300 items is one notice). */
export function buildNotices(raw: RawNotice[]): Notice[] {
  // agents claim files often; an overlap is worth a notice, and its message already is one
  const rows = raw.filter((r) => r.projectId != null && !r.action.startsWith("paths."));
  if (!rows.length) return [];
  const q = db();
  const pids = [...new Set(rows.map((r) => r.projectId!))];
  const tids = [...new Set(rows.flatMap((r) => (r.taskId == null ? [] : [r.taskId])))];
  const ps = new Map(q.select({ id: projects.id, slug: projects.slug, name: projects.name, prefix: projects.keyPrefix }).from(projects).where(inArray(projects.id, pids)).all().map((p) => [p.id, p]));
  const ts = new Map((tids.length ? q.select({ id: tasks.id, number: tasks.number, title: tasks.title }).from(tasks).where(inArray(tasks.id, tids)).all() : []).map((t) => [t.id, t]));
  const groups = new Map<string, RawNotice[]>();
  for (const r of rows) {
    const g = `${r.projectId}|${r.actor}|${r.taskId ?? `a:${r.action}`}`;
    groups.set(g, [...(groups.get(g) ?? []), r]);
  }
  return [...groups.values()].flatMap((g): Notice[] => {
    const first = g[0]!;
    const p = ps.get(first.projectId!);
    if (!p) return [];
    const t = first.taskId == null ? undefined : ts.get(first.taskId);
    const key = t ? `${p.prefix}-${t.number}` : null;
    const verbs = [...new Set(g.map(verb))];
    const body = t ? verbs.join("; ") : g.length > 1 ? `${words(first.action)} ×${g.length}` : verbs[0]!;
    return [{ project: p.slug, projectName: p.name, key, actor: first.actor, title: t ? `${key} ${clip(t.title, 80)}` : p.name, body, href: hrefFor(p.slug, key, first), at: g.at(-1)!.at }];
  });
}
