import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/app/mcp/route";
import { signSession, verifySession } from "@/server/auth-cookie";
import { isHuman } from "@/server/services/core";
import { createTasks, moveTask } from "@/server/services/tasks";
import { acceptInvite, addDevice, agentNameError, deviceOwner, invite, inviteFor, revokeDevice, setDisabled, signIn } from "@/server/services/users";
import { touchAgent, write } from "@/server/services/core";
import { expectError, freshDb, makeProject } from "./helpers";

const SECRET = "x".repeat(40);

beforeEach(() => {
  freshDb();
  process.env.KANBAN_SECRET = SECRET;
});
afterEach(() => {
  delete process.env.KANBAN_AUTH;
  delete process.env.KANBAN_TOKEN_GRACE_UNTIL;
  delete process.env.KANBAN_SECRET;
});

function person(name: string, password = "correct horse battery"): string {
  acceptInvite(invite(name), password);
  return name;
}

describe("sign-in cookie", () => {
  it("verifies its own signature and expiry only", () => {
    const now = 1_000_000;
    const c = signSession("rafi", now);
    expect(verifySession(c, now + 1000)).toBe("rafi");
    expect(verifySession(c.replace("rafi", "founder"), now)).toBeNull();
    expect(verifySession(`${c}x`, now)).toBeNull();
    expect(verifySession(c, now + 8 * 24 * 3600_000)).toBeNull();
    process.env.KANBAN_SECRET = "y".repeat(40);
    expect(verifySession(c, now)).toBeNull();
    expect(verifySession(undefined)).toBeNull();
  });
});

describe("people", () => {
  it("invite, set a password once, sign in, lock out after 10 wrong tries", () => {
    const link = invite("Rafi");
    expect(inviteFor(link)).toBe("rafi");
    expectError(() => acceptInvite(link, "short"), "invalid", /10 characters/);
    expect(acceptInvite(link, "correct horse battery")).toBe("rafi");
    expect(inviteFor(link)).toBeNull();
    expectError(() => acceptInvite(link, "correct horse battery"), "invalid");

    expect(signIn("rafi", "correct horse battery")).toBe("rafi");
    for (let i = 0; i < 10; i++) expectError(() => signIn("rafi", "wrong"), "forbidden", /Wrong/);
    expectError(() => signIn("rafi", "correct horse battery"), "forbidden", /Too many/);
    expectError(() => signIn("nobody", "whatever"), "forbidden", /Wrong/);
  });

  it("a person holds the founder's powers under their own name; an agent's name can't become a person", () => {
    const p = makeProject();
    write((q) => touchAgent(q, p.id, "dev"));
    expectError(() => invite("dev"), "conflict");
    person("mina");
    expect(isHuman("mina")).toBe(true);
    expect(isHuman("dev")).toBe(false);
    const [t] = createTasks(p, [{ title: "x", status: "backlog" }], "mina");
    expect(moveTask(p, t!.key, "ready", undefined, "mina").status).toBe("ready");
    expectError(() => moveTask(p, t!.key, "done", undefined, "dev"), "forbidden");
  });

  it("disabled people can't sign in and their devices stop", () => {
    person("mina");
    const token = addDevice("mina", "laptop");
    expect(deviceOwner(token)).toEqual({ username: "mina", admin: false, machine: "laptop", planner: false, wake: false });
    setDisabled("mina", true, "founder");
    expect(deviceOwner(token)).toBeNull();
    expectError(() => signIn("mina", "correct horse battery"), "forbidden");
    setDisabled("mina", false, "founder");
    expect(deviceOwner(token)?.username).toBe("mina");
  });
});

describe("devices", () => {
  it("a revoked or unknown token is refused", () => {
    person("mina");
    const token = addDevice("mina", "laptop");
    expect(deviceOwner("kbt_nope")).toBeNull();
    revokeDevice("mina", 1);
    expect(deviceOwner(token)).toBeNull();
  });

  it("agents are named after the token's machine; planner only on a planner token; never a person's name", () => {
    person("mina");
    const pc = { machine: "claude-pc", planner: false };
    expect(agentNameError(pc, "claude-pc-dev")).toBeNull();
    expect(agentNameError(pc, "dev")).toMatch(/machine "claude-pc"/);
    expect(agentNameError(pc, "claude-pc-")).toMatch(/machine/);
    expect(agentNameError(pc, "mina")).toMatch(/person's name/);
    expect(agentNameError(pc, "claude-pc-plan", true)).toMatch(/planner/);
    expect(agentNameError({ ...pc, planner: true }, "claude-pc-plan", true)).toBeNull();
  });

  it("a machine name belongs to one person", () => {
    person("mina");
    person("rafi");
    addDevice("mina", "Mina-Laptop");
    addDevice("mina", "mina-laptop", true);
    expectError(() => addDevice("rafi", "mina-laptop"), "conflict");
    expectError(() => addDevice("rafi", "has space"), "invalid");
  });
});

describe("/mcp with KANBAN_AUTH=required", () => {
  const call = (query: string, headers: Record<string, string> = {}) =>
    POST(
      new Request(`http://localhost:4400/mcp?${query}`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_tasks", arguments: {} } }),
      }),
    );

  it("needs a device token in X-Board-Token (or Bearer) and the machine's agent prefix", async () => {
    makeProject("alpha", "AL");
    process.env.KANBAN_AUTH = "required";
    person("mina");
    const token = addDevice("mina", "laptop");
    expect((await call("project=alpha&agent=laptop-dev")).status).toBe(401);
    expect((await call("project=alpha&agent=laptop-dev", { "x-board-token": "kbt_wrong" })).status).toBe(401);
    expect((await call("project=alpha&agent=dev", { "x-board-token": token })).status).toBe(403);
    expect((await call("project=alpha&agent=laptop-plan&role=planner", { "x-board-token": token })).status).toBe(403);
    expect((await call("project=alpha&agent=laptop-dev", { "x-board-token": token })).status).toBe(200);
    // behind a Basic-auth proxy the token still goes in its own header
    expect((await call("project=alpha&agent=laptop-dev", { authorization: "Basic Ym9hcmQ6eA==", "x-board-token": token })).status).toBe(200);
    expect((await call("project=alpha&agent=laptop-dev", { authorization: `Bearer ${token}` })).status).toBe(200);
  });

  it("the rollout window lets calls with no token through, never a wrong token", async () => {
    makeProject("alpha", "AL");
    process.env.KANBAN_AUTH = "required";
    process.env.KANBAN_TOKEN_GRACE_UNTIL = new Date(Date.now() + 60_000).toISOString();
    expect((await call("project=alpha&agent=dev")).status).toBe(200);
    expect((await call("project=alpha&agent=dev", { "x-board-token": "kbt_wrong" })).status).toBe(401);
    expect((await call("project=alpha&agent=founder")).status).toBe(400);
    process.env.KANBAN_TOKEN_GRACE_UNTIL = new Date(Date.now() - 1).toISOString();
    expect((await call("project=alpha&agent=dev")).status).toBe(401);
  });
});
