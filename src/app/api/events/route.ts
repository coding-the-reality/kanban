import { matchesFilter, parseEventFilter, subscribe, type TaskEvent } from "@/server/events";
import { ServiceError } from "@/server/services/core";
import { activeProject } from "@/server/services/projects";
import { listTasks } from "@/server/services/tasks";
import { deviceOwner } from "@/server/services/users";
import { authRequired, presentedToken, tokenGrace } from "@/server/auth-cookie";
import { sessionUser } from "@/server/session";

export const dynamic = "force-dynamic";

/**
 * Server-sent events: every committed change is pushed so open boards refresh without polling.
 * Watchers can narrow it: ?project=kioku&status=in_review&label=web sends only tasks entering that
 * status (for in_review: also reviews let go) with any of those labels, starting with the ones already there.
 */
export async function GET(req: Request): Promise<Response> {
  if (authRequired()) {
    const token = presentedToken(req.headers);
    const ok = token ? deviceOwner(token) : (await sessionUser()) ?? (tokenGrace() && new URL(req.url).searchParams.has("project"));
    if (!ok) return Response.json({ error: "Sign in first, or send a device token (X-Board-Token)" }, { status: 401 });
  }
  const filter = parseEventFilter(new URL(req.url).searchParams);
  if (typeof filter === "string") return Response.json({ error: filter }, { status: 400 });
  let backlog: TaskEvent[] = [];
  if (filter.project) {
    try {
      const p = activeProject(filter.project);
      if (filter.status) {
        backlog = listTasks(p, { status: [filter.status], label: filter.labels.length ? filter.labels : undefined })
          .filter((c) => filter.status !== "in_review" || c.reviewer == null)
          .map((c) => ({ type: "task", project: p.slug, key: c.key, status: c.status, labels: c.labels.map((l) => l.name), statusChanged: true, reviewer: c.reviewer, reviewOpened: false, archived: false }));
      }
    } catch (e) {
      if (e instanceof ServiceError) return Response.json({ error: e.message }, { status: e.status });
      throw e;
    }
  }
  const enc = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(enc.encode(chunk));
        } catch {
          cleanup(); // client went away mid-write
        }
      };
      send("retry: 2000\n\n");
      const unsubscribe = subscribe((e) => matchesFilter(filter, e) && send(`data: ${JSON.stringify(e)}\n\n`));
      for (const e of backlog) send(`data: ${JSON.stringify(e)}\n\n`);
      // keeps proxies and the browser from timing the stream out
      const ping = setInterval(() => send(": ping\n\n"), 15_000);
      cleanup = () => {
        clearInterval(ping);
        unsubscribe();
      };
      req.signal.addEventListener("abort", () => {
        cleanup();
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" },
  });
}
