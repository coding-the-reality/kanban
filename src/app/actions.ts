"use server";

import { z } from "zod";
import { STATUSES, type Status } from "@/server/db/schema";
import { ServiceError, type Actor } from "@/server/services/core";
import { actor } from "@/server/session";
import { backupNow } from "@/server/services/backup";
import { createLabel, createMilestone, labelInput, labelPatch, milestoneInput, milestonePatch, updateLabel, updateMilestone } from "@/server/services/catalog";
import { commentToTask, createComment, markRepliesSeen, newCommentInput, previewRoots, readDoc, replyComment, setCommentStatus } from "@/server/services/docs";
import { activeProject, createProject, projectBySlug, projectInput, projectPatch, updateProject } from "@/server/services/projects";
import {
  addCriterion,
  addDependency,
  addRef,
  bulkPatch,
  bulkUpdate,
  createTasks,
  editCriterion,
  listTasks,
  moveTask,
  removeCriterion,
  removeDependency,
  removeRef,
  updateTask,
  type CreateTaskInput,
  type FounderTaskPatch,
} from "@/server/services/tasks";
import { addNote, answer, block, release, review } from "@/server/services/workflow";
import { releasePaths } from "@/server/services/areas";
import { hideMessage, markThreadRead, postInput, postMessage, reopenThread, replyMessage, resolveThread } from "@/server/services/messages";
import { setCanary } from "@/server/services/qa-cases";
import { closeRun, startRetest } from "@/server/services/qa-gate";
import { decideWaivers, planQa, qaSettingsPatch, updateQaSettings } from "@/server/services/qa-inventory";
import { runInput, startRun } from "@/server/services/qa-runs";

/** Founder-side adapter: every action resolves the project, calls one service, and returns an envelope. */
export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

async function run<T>(fn: (me: Actor) => T): Promise<Result<T>> {
  try {
    const me = (await actor()).username;
    return { ok: true, data: fn(me) };
  } catch (e) {
    if (e instanceof ServiceError) return { ok: false, error: e.message };
    console.error("[kanban] action failed:", e);
    return { ok: false, error: "Something went wrong. The server logged the details." };
  }
}

const slugArg = z.string().min(1).max(40);
const keyArg = z.string().min(1).max(20);
const index = z.number().int().min(0).optional();
const position = z.number().int().min(1);
const text = z.string().max(100_000);

// Writes go to unarchived projects only; parse() failures surface as invalid input.
const w = (slug: unknown) => activeProject(slugArg.parse(slug));
function parse<T>(schema: z.ZodType<T>, v: unknown): T {
  const r = schema.safeParse(v);
  if (!r.success) throw new ServiceError("invalid", r.error.issues[0]?.message ?? "Invalid input");
  return r.data;
}

export async function createTaskAction(slug: string, input: CreateTaskInput) {
  return run((me) => createTasks(w(slug), [input], me)[0]!);
}

export async function moveTaskAction(slug: string, key: string, status: Status, at?: number) {
  return run((me) => moveTask(w(slug), parse(keyArg, key), parse(z.enum(STATUSES), status), parse(index, at), me));
}

/** List bulk edits: status, milestone, add a label, archive or restore. */
export async function bulkUpdateAction(slug: string, keys: string[], patch: z.input<typeof bulkPatch>) {
  return run((me) => bulkUpdate(w(slug), parse(z.array(keyArg).min(1).max(500), keys), parse(bulkPatch.strict(), patch), me));
}

export async function updateTaskAction(slug: string, key: string, patch: FounderTaskPatch) {
  return run((me) => updateTask(w(slug), parse(keyArg, key), patch, me));
}

export async function addCriterionAction(slug: string, key: string, body: string) {
  return run((me) => addCriterion(w(slug), parse(keyArg, key), parse(text, body), me));
}

export async function editCriterionAction(slug: string, key: string, pos: number, patch: { text?: string; checked?: boolean; evidence?: string | null }) {
  const p = parse(z.object({ text: z.string().max(2000).optional(), checked: z.boolean().optional(), evidence: z.string().max(10_000).nullable().optional() }).strict(), patch);
  return run((me) => editCriterion(w(slug), parse(keyArg, key), parse(position, pos), p, me));
}

export async function removeCriterionAction(slug: string, key: string, pos: number) {
  return run((me) => removeCriterion(w(slug), parse(keyArg, key), parse(position, pos), me));
}

export async function addDependencyAction(slug: string, key: string, dependsOn: string) {
  return run((me) => addDependency(w(slug), parse(keyArg, key), parse(keyArg, dependsOn), me));
}

export async function removeDependencyAction(slug: string, key: string, dependsOn: string) {
  return run((me) => removeDependency(w(slug), parse(keyArg, key), parse(keyArg, dependsOn), me));
}

export async function addRefAction(slug: string, key: string, ref: { path: string; anchor?: string; label?: string }) {
  return run((me) => addRef(w(slug), parse(keyArg, key), ref, me));
}

export async function removeRefAction(slug: string, key: string, refId: number) {
  return run((me) => removeRef(w(slug), parse(keyArg, key), parse(z.number().int(), refId), me));
}

export async function commentAction(slug: string, key: string, body: string) {
  return run((me) => addNote(w(slug), parse(keyArg, key), parse(text, body), me));
}

export async function answerAction(slug: string, key: string, body: string, questionId?: number) {
  return run((me) => answer(w(slug), parse(keyArg, key), parse(text, body), parse(z.number().int().optional(), questionId), me));
}

export async function reviewAction(slug: string, key: string, verdict: "approve" | "request_changes", notes: string) {
  return run((me) => review(w(slug), parse(keyArg, key), verdict, parse(text, notes), me));
}

export async function releaseAction(slug: string, key: string, reason: string) {
  return run((me) => release(w(slug), parse(keyArg, key), parse(text, reason), me));
}

export async function blockAction(slug: string, key: string, reason: string) {
  return run((me) => block(w(slug), parse(keyArg, key), parse(text, reason), me));
}

/** Ref preview in the task sheet. Reading is allowed on archived projects too. */
export async function readSectionAction(slug: string, path: string, anchor?: string) {
  return run((me) => readDoc(projectBySlug(parse(slugArg, slug)), parse(z.string().max(500), path), anchor ?? undefined));
}

/** Ctrl K: the project's tasks as light rows. */
export async function searchTasksAction(slug: string) {
  return run((me) => listTasks(projectBySlug(parse(slugArg, slug))).map((t) => ({ key: t.key, title: t.title, status: t.status })));
}

/** Inbox: doc-comment replies the founder has read. Ids can span projects. */
export async function markRepliesSeenAction(ids: number[]) {
  return run((me) => markRepliesSeen(parse(z.array(z.number().int()).max(500), ids)));
}

// ---------- doc and decision comments (the service validates bodies and checks the comment's project) ----------

const commentId = z.number().int().min(1);

export async function createCommentAction(slug: string, input: z.input<typeof newCommentInput>) {
  return run((me) => createComment(w(slug), input, me));
}

export async function replyCommentAction(slug: string, id: number, body: string) {
  return run((me) => replyComment(w(slug), parse(commentId, id), parse(text, body), me));
}

export async function setCommentStatusAction(slug: string, id: number, status: "open" | "resolved") {
  return run((me) => setCommentStatus(w(slug), parse(commentId, id), parse(z.enum(["open", "resolved"]), status), me));
}

export async function commentToTaskAction(slug: string, id: number) {
  return run((me) => commentToTask(w(slug), parse(commentId, id), me));
}

export async function createProjectAction(input: z.input<typeof projectInput>) {
  return run((me) => {
    // refuse a root too big to index before saving it: indexing it would freeze the board
    if (input.docRoots?.length) previewRoots(input.docRoots);
    const p = createProject(input, me);
    return { slug: p.slug };
  });
}

// ---------- Settings (projects may be archived here: restoring one is a write to an archived project) ----------

export async function updateProjectAction(slug: string, patch: z.input<typeof projectPatch>) {
  return run((me) => {
    if (patch.docRoots?.length) previewRoots(patch.docRoots);
    const p = updateProject(parse(slugArg, slug), patch, me);
    return { slug: p.slug, archived: p.archivedAt != null };
  });
}

/** How many files a set of doc roots matches, before saving them. */
export async function previewRootsAction(roots: string[]) {
  return run((me) => previewRoots(parse(z.array(z.string().max(500)).max(50), roots)));
}

const catalogId = z.number().int().min(1);

export async function createMilestoneAction(slug: string, input: z.input<typeof milestoneInput>) {
  return run((me) => createMilestone(w(slug), input, me));
}

export async function updateMilestoneAction(slug: string, id: number, patch: z.input<typeof milestonePatch>) {
  return run((me) => updateMilestone(w(slug), parse(catalogId, id), patch, me));
}

export async function createLabelAction(slug: string, input: z.input<typeof labelInput>) {
  return run((me) => createLabel(w(slug), input, me));
}

export async function updateLabelAction(slug: string, id: number, patch: z.input<typeof labelPatch>) {
  return run((me) => updateLabel(w(slug), parse(catalogId, id), patch, me));
}

export async function backupNowAction() {
  return run((me) => ({ file: backupNow().split(/[\\/]/).at(-1)! }));
}

// ---------- messages ----------

export async function postMessageAction(slug: string, input: z.input<typeof postInput>) {
  return run((me) => postMessage(w(slug), input, me).thread);
}

export async function replyMessageAction(slug: string, thread: string, body: string) {
  return run((me) => {
    const p = w(slug);
    const r = replyMessage(p, { thread, body }, me).thread;
    markThreadRead(p, thread, me); // answering from the Inbox takes it off the Inbox
    return r;
  });
}

export async function resolveThreadAction(slug: string, thread: string) {
  return run((me) => {
    const p = w(slug);
    const r = resolveThread(p, parse(keyArg, thread), undefined, me).thread;
    markThreadRead(p, thread, me);
    return r;
  });
}

export async function reopenThreadAction(slug: string, thread: string) {
  return run((me) => reopenThread(w(slug), parse(keyArg, thread), me).thread);
}

export async function hideMessageAction(slug: string, id: number) {
  return run((me) => hideMessage(w(slug), parse(z.number().int().min(1), id), me).thread);
}

export async function endWorkingAreaAction(slug: string, agent: string) {
  return run((me) => releasePaths(w(slug), parse(z.string().max(80), agent), me));
}

export async function markThreadReadAction(slug: string, thread: string) {
  return run((me) => markThreadRead(w(slug), parse(keyArg, thread), me));
}

// ---------- QA ledger (services validate; these only shape the arguments) ----------

const runNumber = z.number().int().min(1).optional();

export async function planQaAction(slug: string) {
  return run((me) => planQa(w(slug), me).length);
}

export async function decideWaiversAction(slug: string, ids: number[] | "all", approve: boolean) {
  return run((me) => decideWaivers(w(slug), ids === "all" ? "all" : parse(z.array(z.number().int()).max(1000), ids), approve === true, me));
}

export async function setCanaryAction(slug: string, key: string, v: { canary: boolean; verdict?: "pass" | "fail"; defect?: string | null }) {
  const input = parse(z.object({ canary: z.boolean(), verdict: z.enum(["pass", "fail"]).optional(), defect: z.string().max(20).nullable().optional() }), v);
  return run((me) => setCanary(w(slug), parse(keyArg, key), input, me).key);
}

export async function startRunAction(slug: string, input: z.input<typeof runInput>) {
  return run((me) => startRun(w(slug), input, me));
}

export async function closeRunAction(slug: string, number: number, force: boolean) {
  return run((me) => closeRun(w(slug), parse(runNumber, number), me, force === true).verdict);
}

export async function startRetestAction(slug: string, build: string, number?: number) {
  return run((me) => startRetest(w(slug), parse(z.string().trim().min(1, "Name the build to retest").max(200), build), parse(runNumber, number), me));
}

export async function qaSettingsAction(slug: string, patch: z.input<typeof qaSettingsPatch>) {
  return run((me) => updateQaSettings(w(slug), patch, me));
}
