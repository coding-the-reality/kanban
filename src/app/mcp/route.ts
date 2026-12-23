import { createMcpHandler } from "mcp-handler";
import { registerTools } from "@/server/mcp/tools";
import { agentCaller } from "@/server/agent-caller";
import { renewArea } from "@/server/services/areas";
import { seeAgent } from "@/server/services/core";
import { LANE_NAME } from "@/server/services/qa-runs";

export const dynamic = "force-dynamic";

/**
 * Identity and scope come from the URL: /mcp?project=kioku&agent=development. Every write records
 * the agent; every call sees only that project. Unknown or archived projects are refused (rule 9).
 */
async function handler(req: Request): Promise<Response> {
  const params = new URL(req.url).searchParams;
  const role = params.get("role")?.trim() ?? "";
  if (role && role !== "planner") return Response.json({ error: `Unknown role "${role}": the only role is planner` }, { status: 400 });
  const caller = agentCaller(req, role === "planner");
  if (caller instanceof Response) return caller;
  const { project, agent, owner, anonymous } = caller;
  const lane = params.get("lane")?.trim() || undefined;
  if (lane && !LANE_NAME.test(lane)) return Response.json({ error: `&lane= takes a QA lane name (letters, digits, - or _), got "${lane}"` }, { status: 400 });
  const excludeLabels = params.getAll("exclude_label").flatMap((v) => v.split(",")).map((v) => v.trim()).filter(Boolean);
  seeAgent(project, agent);
  if (!anonymous) renewArea(project, agent);
  return createMcpHandler((server) => registerTools(server, project, agent, { excludeLabels, planner: role === "planner", lane, owner: owner?.username ?? null, anonymous }), { serverInfo: { name: "kanban", version: "0.1.0" } })(req);
}

export { handler as GET, handler as POST, handler as DELETE };
