import type { Project } from "./db/schema";
import { authRequired, presentedToken, tokenGrace } from "./auth-cookie";
import { ServiceError, isHuman } from "./services/core";
import { activeProject } from "./services/projects";
import { agentNameError, deviceOwner, type DeviceOwner } from "./services/users";

const AGENT_NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const EXAMPLE = "http://localhost:4400/mcp?project=kioku&agent=development";

export interface AgentCaller {
  project: Project;
  agent: string;
  /** The device token's owner; null without sign-in, and in the rollout window for a call without a token. */
  owner: DeviceOwner | null;
  /** The board has sign-in but this call sent no token (rollout window). */
  anonymous: boolean;
}

/** Who is calling and for which project, from ?project=&agent= and the device token; or the refusal to send back. */
export function agentCaller(req: Request, planner = false): AgentCaller | Response {
  const params = new URL(req.url).searchParams;
  const agent = params.get("agent")?.trim() ?? "";
  const slug = params.get("project")?.trim() ?? "";
  if (!slug) return Response.json({ error: `Add ?project=<slug> to the MCP URL, e.g. ${EXAMPLE}` }, { status: 400 });
  if (!AGENT_NAME.test(agent) || isHuman(agent.toLowerCase())) {
    return Response.json({ error: `Add &agent=<name> to the MCP URL (letters, digits, - or _; not a person's name such as "founder"), e.g. ${EXAMPLE}` }, { status: 400 });
  }
  let owner: DeviceOwner | null = null;
  if (authRequired()) {
    const token = presentedToken(req.headers);
    owner = token ? deviceOwner(token) : null;
    // during the rollout window a call with no token at all still works as before
    if (!owner && (token || !tokenGrace())) return Response.json({ error: "Send a device token: X-Board-Token: kbt_... (Account > Devices on the board)" }, { status: 401 });
    const wrong = owner && agentNameError(owner, agent.toLowerCase(), planner);
    if (wrong) return Response.json({ error: wrong }, { status: 403 });
  }
  try {
    return { project: activeProject(slug), agent, owner, anonymous: authRequired() && !owner };
  } catch (e) {
    if (e instanceof ServiceError) return Response.json({ error: e.message }, { status: e.status });
    throw e;
  }
}

/** Why messages may not wake this caller's agent, or null. Without sign-in there are no devices, so installing the hook is the switch. */
export function wakeRefusal(c: AgentCaller): Response | null {
  if (c.anonymous) return Response.json({ error: "Waking an agent needs a device token" }, { status: 401 });
  if (c.owner && !c.owner.wake) return Response.json({ error: `Waking is off for machine "${c.owner.machine}". Its owner can turn it on: Account > Your devices` }, { status: 403 });
  return null;
}
