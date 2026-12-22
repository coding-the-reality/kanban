import { and, asc, eq, isNull, notInArray } from "drizzle-orm";
import { docCommentReplies, docComments, tasks, threadEntries, type Project } from "../db/schema";
import { FOUNDER, humanNames, read, type Actor } from "./core";
import { inboxThreads, type InboxThread } from "./messages";
import { listProjects } from "./projects";
import { listTasks, taskKey, type TaskCard } from "./tasks";

export interface InboxProject {
  slug: string;
  name: string;
}

export interface InboxQuestion {
  id: number;
  project: InboxProject;
  key: string;
  title: string;
  author: string;
  body: string;
  createdAt: number;
}

export interface InboxCard extends TaskCard {
  project: InboxProject;
}

export interface InboxReply {
  id: number;
  project: InboxProject;
  commentId: number;
  path: string;
  anchor: string;
  commentBody: string;
  author: string;
  body: string;
  createdAt: number;
}

export interface InboxMessage extends InboxThread {
  project: InboxProject;
}

export interface Inbox {
  questions: InboxQuestion[];
  inReview: InboxCard[];
  blocked: InboxCard[];
  stale: InboxCard[];
  replies: InboxReply[];
  messages: InboxMessage[];
  count: number;
  /** Waiting items per project slug, for the project switcher. */
  counts: Record<string, number>;
}

function projectInbox(p: Project, viewer: Actor): Omit<Inbox, "count" | "counts"> {
  const q = read();
  const project = { slug: p.slug, name: p.name };
  const questions = q
    .select({ id: threadEntries.id, number: tasks.number, title: tasks.title, author: threadEntries.author, body: threadEntries.body, createdAt: threadEntries.createdAt })
    .from(threadEntries)
    .innerJoin(tasks, eq(tasks.id, threadEntries.taskId))
    .where(and(eq(tasks.projectId, p.id), eq(threadEntries.kind, "question"), eq(threadEntries.resolved, false), isNull(tasks.archivedAt)))
    .orderBy(asc(threadEntries.id))
    .all()
    .map(({ number, ...r }) => ({ ...r, project, key: taskKey(p, number) }));
  const cards = listTasks(p, {}, q).map((c) => ({ ...c, project }));
  const replies = q
    .select({
      id: docCommentReplies.id,
      commentId: docComments.id,
      path: docComments.path,
      anchor: docComments.anchor,
      commentBody: docComments.body,
      author: docCommentReplies.author,
      body: docCommentReplies.body,
      createdAt: docCommentReplies.createdAt,
    })
    .from(docCommentReplies)
    .innerJoin(docComments, eq(docComments.id, docCommentReplies.commentId))
    .where(and(eq(docComments.projectId, p.id), isNull(docCommentReplies.seenAt), notInArray(docCommentReplies.author, humanNames())))
    .orderBy(asc(docCommentReplies.id))
    .all()
    .map((r) => ({ ...r, project }));
  return {
    questions,
    inReview: cards.filter((c) => c.status === "in_review"),
    blocked: cards.filter((c) => c.blockedReason != null && c.status !== "done" && c.status !== "canceled"),
    stale: cards.filter((c) => c.stale),
    replies,
    messages: inboxThreads(p, viewer, q).map((m) => ({ ...m, project })),
  };
}

const size = (i: Omit<Inbox, "count" | "counts">) => i.questions.length + i.inReview.length + i.blocked.length + i.stale.length + i.replies.length + i.messages.length;

/** The queue across unarchived projects, or one project; only `messages` depends on who looks. `count` drives the tab title. */
export function inbox(projectSlug?: string, viewer: Actor = FOUNDER): Inbox {
  const all = listProjects().map((p) => ({ p, box: projectInbox(p, viewer) }));
  const counts = Object.fromEntries(all.map(({ p, box }) => [p.slug, size(box)]));
  const shown = projectSlug ? all.filter(({ p }) => p.slug === projectSlug) : all;
  const merged: Omit<Inbox, "count" | "counts"> = {
    questions: shown.flatMap((x) => x.box.questions).sort((a, b) => a.createdAt - b.createdAt),
    inReview: shown.flatMap((x) => x.box.inReview),
    blocked: shown.flatMap((x) => x.box.blocked),
    stale: shown.flatMap((x) => x.box.stale),
    replies: shown.flatMap((x) => x.box.replies).sort((a, b) => a.createdAt - b.createdAt),
    messages: shown.flatMap((x) => x.box.messages).sort((a, b) => a.at - b.at),
  };
  return { ...merged, count: size(merged), counts };
}
