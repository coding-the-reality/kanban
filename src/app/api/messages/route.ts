import { agentCaller, wakeRefusal } from "@/server/agent-caller";
import { reminder, takeWake } from "@/server/services/messages";

export const dynamic = "force-dynamic";

/** The reminder as plain text, for a shell script; empty when there's nothing. Never any message text. */
const text = (line: string | null) => new Response(line ? `Kanban board: ${line}\n` : "", { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

/** GET /api/messages?project=kioku&agent=claude-pc-dev: what is unread for this agent. Changes nothing. */
export function GET(req: Request): Response {
  const c = agentCaller(req);
  return c instanceof Response ? c : text(reminder(c.project, c.agent));
}

/**
 * POST with for=stop (the agent is about to stop) or for=wake (it is idle): the unread messages that
 * haven't interrupted this agent yet, and marks them as having done so. Only for=wake needs the device switch.
 */
export function POST(req: Request): Response {
  const c = agentCaller(req);
  if (c instanceof Response) return c;
  const why = new URL(req.url).searchParams.get("for");
  if (why !== "stop" && why !== "wake") return Response.json({ error: "Add for=stop or for=wake" }, { status: 400 });
  return (why === "wake" ? wakeRefusal(c) : null) ?? text(takeWake(c.project, c.agent));
}
