import { matchesFilter, parseEventFilter, subscribe, type TaskEvent } from "@/server/events";
import { agentCaller, wakeRefusal } from "@/server/agent-caller";
import { ServiceError } from "@/server/services/core";
import { wakingThreads } from "@/server/services/messages";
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
 * ?project=kioku&agent=claude-pc-dev waits for that agent's messages instead: see agentStream.
 */
export async function GET(req: Request): Promise<Response> {
  if (new URL(req.url).searchParams.has("agent")) return agentStream(req);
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
  return eventStream(req, (send) => {
    const unsubscribe = subscribe((e) => matchesFilter(filter, e) && send(e));
    for (const e of backlog) send(e);
    return unsubscribe;
  });
}

/**
 * Waits for a message that should wake an idle agent, says which threads (keys only, never text), then
 * ends: a shell script can wait on it without parsing a stream. Messages already waiting answer at once.
 * Nothing is marked here, so a connection that dies on the way loses nothing: POST /api/messages takes them.
 */
function agentStream(req: Request): Response {
  const c = agentCaller(req);
  if (c instanceof Response) return c;
  const refused = wakeRefusal(c);
  if (refused) return refused;
  return eventStream(req, (send, end) => {
    const check = () => {
      const threads = wakingThreads(c.project, c.agent);
      if (!threads.length) return;
      send({ type: "message", project: c.project.slug, agent: c.agent, threads });
      end();
    };
    // settings: un-pausing agents releases what waited
    const unsubscribe = subscribe((e) => ((e.type === "messages" && e.project === c.project.slug) || e.type === "settings") && check());
    check();
    return unsubscribe;
  });
}

/** `attach` starts sending and returns how to stop; it may call `end` right away. */
function eventStream(req: Request, attach: (send: (event: object) => void, end: () => void) => () => void): Response {
  const enc = new TextEncoder();
  let ping: NodeJS.Timeout | undefined;
  let detach = () => {};
  let done = false;
  const cleanup = () => {
    done = true;
    clearInterval(ping);
    detach();
  };
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (chunk: string) => {
        if (done) return;
        try {
          controller.enqueue(enc.encode(chunk));
        } catch {
          cleanup(); // client went away mid-write
        }
      };
      const end = () => {
        cleanup();
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      write("retry: 2000\n\n");
      // keeps proxies and the browser from timing the stream out
      ping = setInterval(() => write(": ping\n\n"), 15_000);
      detach = attach((e) => write(`data: ${JSON.stringify(e)}\n\n`), end);
      if (done) detach(); // ended while attaching
      req.signal.addEventListener("abort", end);
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" },
  });
}
