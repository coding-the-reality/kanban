import fs from "node:fs";
import path from "node:path";

export const dynamic = "force-dynamic";

/** GET /hook.sh: the Claude Code hook that tells agents about messages. LF only, or sh on Windows can't run it. */
export function GET(): Response {
  const script = fs.readFileSync(path.join(/*turbopackIgnore: true*/ process.cwd(), "hooks/kanban-messages.sh"), "utf8").replace(/\r\n/g, "\n");
  return new Response(script, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}
