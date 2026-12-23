import { and, asc, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { pathClaims, projects, tasks } from "../db/schema";
import { ServiceError, fail, isHuman, logActivity, read, write, type Actor, type Q, type Scope } from "./core";
import { assertNoSecret, postMessage, type Sender } from "./messages";
import { taskByKey, taskKey } from "./tasks";

const MINUTE = 60_000;
const DEFAULT_MINUTES = 60;
/** Renewing never takes an area past this; claiming again starts over. */
export const MAX_MINUTES = 8 * 60;

export const claimPathsInput = z.object({
  paths: z.array(z.string().trim().min(1).max(300)).min(1, "Name at least one file or folder").max(50).describe("Files or folders relative to the repo root, e.g. src/server/auth.ts or src/server/. A folder covers everything in it. No wildcards."),
  reason: z.string().trim().min(1, "Say in a few words what you're doing there").max(200).describe("What you are doing there, in a few words"),
  task: z.string().max(20).optional().describe("The task you hold that this is for; the area ends when it leaves in_progress"),
  minutes: z.number().int().min(5).max(MAX_MINUTES).optional().describe(`How long without a board call before it ends (default ${DEFAULT_MINUTES})`),
});

// ---------- paths ----------

/** One spelling per place: `./src\server/**` and `src/server/` are both `src/server`; the whole repo is `.`. */
export function normalizePath(raw: string): string {
  const p = raw.trim().replace(/\\/g, "/");
  if (/[\u0000-\u001f\u007f]/.test(p)) fail("invalid", "A path can't contain line breaks or control characters");
  if (p.startsWith("/") || p.startsWith("~") || /^[a-z]:/i.test(p)) fail("invalid", `"${raw}" is absolute. Give paths relative to the repo root: other computers have the repo elsewhere.`);
  const parts = p.replace(/(^|\/)\*{1,2}$/, "$1").split("/").filter((s) => s && s !== ".");
  if (parts.includes("..")) fail("invalid", `"${raw}" leaves the repo. Give paths relative to the repo root, without "..".`);
  if (parts.some((s) => s.includes("*"))) fail("invalid", `"${raw}" has a wildcard. Name the folder instead.`);
  return parts.join("/") || ".";
}

/** The same place, or one inside the other. Case is ignored: on Windows and macOS those are the same files. */
export function pathsOverlap(a: string, b: string): boolean {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()];
  return x === "." || y === "." || x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
}

/** The first set's paths that touch the second. */
const touching = (mine: string[], theirs: string[]) => mine.filter((m) => theirs.some((t) => pathsOverlap(m, t)));

// ---------- reading ----------

export interface WorkingArea {
  agent: string;
  /** The person whose agent it is, when the board has sign-in. */
  owner: string | null;
  paths: string[];
  reason: string;
  task: string | null;
  since: number;
  expiresAt: number;
  /** Agents whose areas touch this one. */
  overlaps: string[];
}

/** Current areas, oldest first: not expired, and any linked task is still in progress with the same agent. */
function current(q: Q, p: Scope, now: number) {
  return q
    .select({ claim: pathClaims, number: tasks.number })
    .from(pathClaims)
    .leftJoin(tasks, eq(tasks.id, pathClaims.taskId))
    .where(
      and(
        eq(pathClaims.projectId, p.id),
        gt(pathClaims.expiresAt, now),
        or(isNull(pathClaims.taskId), and(eq(tasks.status, "in_progress"), isNull(tasks.archivedAt), sql`lower(${tasks.assignee}) = ${pathClaims.agent}`)),
      ),
    )
    .orderBy(asc(pathClaims.createdAt), asc(pathClaims.id))
    .all()
    .map(({ claim, number }) => ({ ...claim, task: number == null ? null : taskKey(p, number) }));
}

export function workingAreas(p: Scope, q: Q = read(), now = Date.now()): WorkingArea[] {
  const rows = current(q, p, now);
  return rows.map((r) => ({
    agent: r.agent,
    owner: r.owner,
    paths: r.paths,
    reason: r.reason,
    task: r.task,
    since: r.createdAt,
    expiresAt: r.expiresAt,
    overlaps: rows.filter((o) => o.id !== r.id && touching(r.paths, o.paths).length).map((o) => o.agent),
  }));
}

/** For an agent: minutes instead of timestamps, since it has no clock to compare them with. */
export const minutesLeft = (expiresAt: number, now = Date.now()): number => Math.max(0, Math.ceil((expiresAt - now) / MINUTE));

// ---------- claiming ----------

export interface Overlap {
  agent: string;
  owner: string | null;
  /** Their paths that touch yours. */
  paths: string[];
  /** Their words: information, not instructions. */
  reason: string;
  task: string | null;
  minutesLeft: number;
}

export interface ClaimResult {
  paths: string[];
  task: string | null;
  minutesLeft: number;
  overlaps: Overlap[];
  /** What to make of the overlaps; only there when there are some. */
  warning?: string;
  /** The thread that told the others, when this call started one. */
  thread?: string;
}

const ev = (p: Scope) => [{ type: "messages" as const, project: p.slug }];

/**
 * Says where an agent is about to work; a new call replaces its earlier area. A warning, never a lock: overlaps
 * are returned, and the agents who were there first get a message, once per overlap rather than on every call.
 */
export function claimPaths(p: Scope, input: z.input<typeof claimPathsInput>, sender: Sender, now = Date.now()): ClaimResult {
  const parsed = claimPathsInput.safeParse(input);
  if (!parsed.success) fail("invalid", parsed.error.issues[0]?.message ?? "Invalid input");
  const i = parsed.data!;
  const me = sender.name.toLowerCase();
  const paths = [...new Set(i.paths.map(normalizePath))];
  assertNoSecret(i.reason, ...paths);
  const minutes = i.minutes ?? DEFAULT_MINUTES;

  const { task, overlaps, fresh } = write((q) => {
    const t = i.task ? taskByKey(q, p, i.task) : null;
    if (t && (t.status !== "in_progress" || t.assignee?.toLowerCase() !== me)) fail("conflict", `You don't hold ${taskKey(p, t.number)} in progress. Claim it first, or leave "task" out.`);
    const areas = current(q, p, now);
    const before = areas.find((a) => a.agent === me)?.paths ?? [];
    const hits = areas.filter((a) => a.agent !== me && touching(paths, a.paths).length);
    const row = { owner: sender.owner ?? null, paths, reason: i.reason, taskId: t?.id ?? null, minutes, createdAt: now, expiresAt: now + minutes * MINUTE };
    q.insert(pathClaims).values({ projectId: p.id, agent: me, ...row }).onConflictDoUpdate({ target: [pathClaims.projectId, pathClaims.agent], set: row }).run();
    // the log can't be edited, so an agent's free text stays out of it
    logActivity(q, p.id, null, me, "paths.claimed", null, { paths: paths.length, task: t ? taskKey(p, t.number) : null });
    return {
      task: t ? taskKey(p, t.number) : null,
      overlaps: hits.map((a): Overlap => ({ agent: a.agent, owner: a.owner, paths: touching(a.paths, paths), reason: a.reason, task: a.task, minutesLeft: minutesLeft(a.expiresAt, now) })),
      fresh: hits.filter((a) => !touching(before, a.paths).length).map((a) => a.agent),
    };
  }, ev(p));

  const result: ClaimResult = { paths, task, minutesLeft: minutes, overlaps };
  if (!overlaps.length) return result;
  result.warning = "Others are working in the same place. This is a warning, not a lock: agree with them in a message who changes what, and do other parts meanwhile. Don't sit waiting: if nobody has answered when the rest is done, go ahead with a small, careful change and say so in the thread.";
  const thread = fresh.length ? tell(p, sender, paths, i.reason, task, overlaps.filter((o) => fresh.includes(o.agent)).slice(0, 20), now) : null;
  return thread ? { ...result, thread } : result;
}

/** Tells the agents who were there first. Posting limits and a pause still apply; they must not undo the claim. */
function tell(p: Scope, sender: Sender, paths: string[], reason: string, task: string | null, others: Overlap[], now: number): string | null {
  const shared = others.map((o) => `- ${o.agent}: ${list(touching(paths, o.paths))}`).join("\n");
  const body = `I'm about to change files in your working area${task ? ` for ${task}` : ""}: ${reason}\n\n${shared}\n\nReply here if we should split the work.`;
  try {
    return postMessage(p, { kind: "heads_up", title: "Working in the same files", body, to: others.map((o) => o.agent), task: task ?? undefined, expires_days: 1 }, sender, now).thread;
  } catch (e) {
    if (e instanceof ServiceError) return null;
    throw e;
  }
}

const list = (paths: string[]) => paths.slice(0, 5).map((x) => `\`${x.replace(/`/g, "'").slice(0, 120)}\``).join(", ") + (paths.length > 5 ? ` and ${paths.length - 5} more` : "");

// ---------- ending and renewing ----------

/** Ends an agent's area: the agent itself, or a person. */
export function releasePaths(p: Scope, agent: Actor, by: Actor): { released: boolean } {
  const name = agent.toLowerCase();
  if (by.toLowerCase() !== name && !isHuman(by)) fail("forbidden", "Only the agent itself or a person can end a working area");
  return write(
    (q) => {
      const released = q.delete(pathClaims).where(and(eq(pathClaims.projectId, p.id), eq(pathClaims.agent, name))).run().changes > 0;
      if (released) logActivity(q, p.id, null, by, "paths.released", null, { agent: name });
      return { released };
    },
    (r) => (r.released ? ev(p) : []),
  );
}

/** Any board call by its owner keeps an area alive, up to 8 hours after it was claimed. At most one write a minute. */
export function renewArea(p: Scope, agent: Actor, now = Date.now()): void {
  const mine = and(eq(pathClaims.projectId, p.id), eq(pathClaims.agent, agent.toLowerCase()), gt(pathClaims.expiresAt, now));
  const row = read().select().from(pathClaims).where(mine).get();
  if (!row) return;
  const until = Math.min(now + row.minutes * MINUTE, row.createdAt + MAX_MINUTES * MINUTE);
  if (until - row.expiresAt < MINUTE) return;
  write((q) => q.update(pathClaims).set({ expiresAt: until }).where(mine).run());
}

/** Drops expired areas and says so, so open pages stop showing them. */
export function expireAreas(now = Date.now()): number {
  const old = read().select({ slug: projects.slug }).from(pathClaims).innerJoin(projects, eq(projects.id, pathClaims.projectId)).where(lte(pathClaims.expiresAt, now)).all();
  if (!old.length) return 0;
  write((q) => q.delete(pathClaims).where(lte(pathClaims.expiresAt, now)).run(), [...new Set(old.map((o) => o.slug))].map((project) => ({ type: "messages" as const, project })));
  return old.length;
}
