import { beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/app/mcp/route";
import { FOUNDER } from "@/server/services/core";
import { updateProject } from "@/server/services/projects";
import { createTasks } from "@/server/services/tasks";
import { freshDb, makeProject } from "./helpers";

let id = 0;

async function call(query: string, tool: string, args: Record<string, unknown> = {}): Promise<{ status: number; text: string; isError?: boolean }> {
  const res = await POST(
    new Request(`http://localhost:4400/mcp?${query}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name: tool, arguments: args } }),
    }),
  );
  const raw = await res.text();
  if (res.status !== 200) return { status: res.status, text: raw };
  // streamable HTTP may answer as SSE; take the data line
  const json = JSON.parse(raw.includes("data:") ? raw.split("\n").find((l) => l.startsWith("data:"))!.slice(5) : raw);
  return { status: 200, text: json.result.content[0].text, isError: json.result.isError };
}

beforeEach(() => {
  freshDb();
});

describe("MCP binding (rule 9)", () => {
  it("scopes every tool to ?project= and refuses unknown or archived projects", async () => {
    const a = makeProject("alpha", "AL");
    const b = makeProject("beta", "BE");
    createTasks(a, [{ title: "alpha task", status: "ready" }], FOUNDER);
    createTasks(b, [{ title: "beta task", status: "ready" }], FOUNDER);

    const listed = await call("project=beta&agent=dev", "list_tasks");
    expect(JSON.parse(listed.text).map((t: { key: string }) => t.key)).toEqual(["BE-1"]);

    const claimed = await call("project=beta&agent=dev", "claim_next");
    expect(JSON.parse(claimed.text).task.key).toBe("BE-1");
    const none = await call("project=beta&agent=dev", "claim_next");
    expect(JSON.parse(none.text).task).toBeNull();

    const cross = await call("project=beta&agent=dev", "get_task", { key: "AL-1" });
    expect(cross).toMatchObject({ isError: true, text: expect.stringMatching(/^not_found/) });

    expect((await call("project=nope&agent=dev", "list_tasks")).status).toBe(404);
    expect((await call("agent=dev", "list_tasks")).status).toBe(400);
    updateProject(a.slug, { archived: true });
    expect((await call("project=alpha&agent=dev", "list_tasks")).status).toBe(403);
  });

  it("exclude_label from the URL applies to every claim, and adds to the argument", async () => {
    const a = makeProject("alpha", "AL");
    createTasks(
      a,
      [
        { title: "opus", status: "ready", priority: "urgent", labels: ["opus"] },
        { title: "sonnet", status: "ready", priority: "high", labels: ["sonnet"] },
        { title: "haiku", status: "ready", priority: "low" },
      ],
      FOUNDER,
    );
    const haiku = "project=alpha&agent=haiku-1&exclude_label=opus";
    expect(JSON.parse((await call(haiku, "claim_next", { exclude_label: ["sonnet"] })).text).task.key).toBe("AL-3");
    const none = JSON.parse((await call(haiku, "claim_next", { exclude_label: "sonnet" })).text);
    expect(none).toEqual({ task: null, reason: expect.stringMatching(/2 excluded by label opus, sonnet$/) });
    expect(JSON.parse((await call("project=alpha&agent=sonnet-1&exclude_label=opus", "claim_next")).text).task.key).toBe("AL-2");
  });

  it("accepts a ~1 MB create_tasks batch of 200", async () => {
    makeProject("alpha", "AL");
    const tasks = Array.from({ length: 200 }, (_, i) => ({ title: `T${i}`, body: "x".repeat(5_500), status: "done" }));
    const r = await call("project=alpha&agent=import", "create_tasks", { tasks });
    expect(r.status).toBe(200);
    expect(r.isError).toBeFalsy();
    expect(JSON.parse(r.text)).toHaveLength(200);
  });
});
