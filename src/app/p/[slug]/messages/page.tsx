import { MessagesView } from "@/components/messages/messages-view";
import type { ThreadSheetView } from "@/components/messages/thread-sheet";
import { THREAD_KINDS } from "@/server/db/schema";
import { loadProject } from "@/server/load";
import { workingAreas } from "@/server/services/areas";
import { ServiceError } from "@/server/services/core";
import { addressable, getThread, listThreads } from "@/server/services/messages";

export const dynamic = "force-dynamic";

const STATUSES = ["open", "resolved", "expired"] as const;
const LIMIT = 100;

/** Reads that fail on a bad key in the URL become a message on the page, not a crash. */
function attempt<T>(fn: () => T): { ok: true; data: T } | { ok: false; error: string } {
  try {
    return { ok: true, data: fn() };
  } catch (e) {
    if (e instanceof ServiceError) return { ok: false, error: e.message };
    throw e;
  }
}

/** What the project's agents (and people) say to each other. ?thread=KIO-M4 opens one. */
export default async function MessagesPage({ params, searchParams }: PageProps<"/p/[slug]/messages">) {
  const { slug } = await params;
  const sp = await searchParams;
  const project = loadProject(slug);
  const one = (k: string) => (typeof sp[k] === "string" && sp[k].trim() ? sp[k].trim().slice(0, 200) : undefined);
  const filter = { kind: THREAD_KINDS.find((k) => k === one("kind")), status: STATUSES.find((s) => s === one("status")), from: one("from")?.slice(0, 80), task: one("task")?.slice(0, 20), text: one("q") };
  const list = attempt(() => listThreads(project, filter, LIMIT));
  const key = one("thread");
  const found = key ? attempt(() => getThread(project, key)) : undefined;
  const open: ThreadSheetView | undefined = found && (found.ok ? { ok: true, thread: found.data } : { ok: false, key: key!, error: found.error });
  return (
    <MessagesView
      slug={slug}
      threads={list.ok ? list.data : []}
      error={list.ok ? null : list.error}
      limit={LIMIT}
      filter={filter}
      open={open}
      names={addressable(project)}
      areas={workingAreas(project)}
      paused={project.messagesPaused}
      readOnly={project.archivedAt != null}
    />
  );
}
