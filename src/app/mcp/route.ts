import { createMcpHandler } from "mcp-handler";
import { registerTools } from "@/server/mcp/tools";
import { ServiceError, isHuman, seeAgent } from "@/server/services/core";
import { activeProject } from "@/server/services/projects";
import { LANE_NAME } from "@/server/services/qa-runs";
import { agentNameError, deviceOwner } from "@/server/services/users";
import { authRequired, presentedToken, tokenGrace } from "@/server/auth-cookie";

export const dynamic = "force-dynamic";

const AGENT_NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const EXAMPLE = "http://localhost:4400/mcp?project=kioku&agent=development";

/**
 * Identity and scope come from the URL: /mcp?project=kioku&agent=development. Every write records
 * the agent; every call sees only that project. Unknown or archived projects are refused (rule 9).
 */
async function handler(req: Request): Promise<Response> {
  const params = new URL(req.url).searchParams;
  const agent = params.get("agent")?.trim() ?? "";
  const slug = params.get("project")?.trim() ?? "";
  if (!slug) return Response.json({ error: `Add ?project=<slug> to the MCP URL, e.g. ${EXAMPLE}` }, { status: 400 });
  if (!AGENT_NAME.test(agent) || isHuman(agent.toLowerCase())) {
    return Response.json({ error: `Add &agent=<name> to the MCP URL (letters, digits, - or _; not a person's name such as "founder"), e.g. ${EXAMPLE}` }, { status: 400 });
  }
  const role = params.get("role")?.trim() ?? "";
  if (role && role !== "planner") return Response.json({ error: `Unknown role "${role}": the only role is planner` }, { status: 400 });
  let owner: ReturnType<typeof deviceOwner> = null;
  if (authRequired()) {
    const token = presentedToken(req.headers);
    owner = token ? deviceOwner(token) : null;
    // during the rollout window a call with no token at all still works as before
    if (!owner && (token || !tokenGrace())) return Response.json({ error: "Send a device token: X-Board-Token: kbt_... (Account > Devices on the board)" }, { status: 401 });
    const wrong = owner && agentNameError(owner, agent.toLowerCase(), role === "planner");
    if (wrong) return Response.json({ error: wrong }, { status: 403 });
  }
  let project;
  try {
    project = activeProject(slug);
  } catch (e) {
    if (e instanceof ServiceError) return Response.json({ error: e.message }, { status: e.status });
    throw e;
  }
  const lane = params.get("lane")?.trim() || undefined;
  if (lane && !LANE_NAME.test(lane)) return Response.json({ error: `&lane= takes a QA lane name (letters, digits, - or _), got "${lane}"` }, { status: 400 });
  const excludeLabels = params.getAll("exclude_label").flatMap((v) => v.split(",")).map((v) => v.trim()).filter(Boolean);
  seeAgent(project, agent);
  return createMcpHandler((server) => registerTools(server, project, agent, { excludeLabels, planner: role === "planner", lane, owner: owner?.username ?? null, anonymous: authRequired() && !owner }), { serverInfo: { name: "kanban", version: "0.1.0" } })(req);
}

export { handler as GET, handler as POST, handler as DELETE };
