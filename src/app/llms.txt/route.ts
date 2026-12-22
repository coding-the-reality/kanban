import fs from "node:fs";
import path from "node:path";

export const dynamic = "force-dynamic";

// The overview, then the setup guide, then the agent protocol: one page an LLM reads before setting up a project.
const PARTS = ["LLMS.md", "SETUP_PROJECT.md", "AGENT_PROTOCOL.md"];

/** GET /llms.txt: the board's guide for language models, read from the repo's markdown on each request. */
export function GET(): Response {
  const text = PARTS.map((f) => fs.readFileSync(path.join(/*turbopackIgnore: true*/ process.cwd(), f), "utf8").trim()).join("\n\n");
  return new Response(text + "\n", { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "no-store" } });
}
