import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/app/mcp/route";
import { db } from "@/server/db/client";
import { activity, type Project } from "@/server/db/schema";
import { subscribe, type BoardEvent } from "@/server/events";
import { claimPaths, expireAreas, normalizePath, pathsOverlap, releasePaths, renewArea, workingAreas } from "@/server/services/areas";
import { FOUNDER, seeAgent } from "@/server/services/core";
import { listThreads, readMessages, reminder, wakingThreads } from "@/server/services/messages";
import { updateProject } from "@/server/services/projects";
import { createTasks, moveTask } from "@/server/services/tasks";
import { claimNext, release, submitForReview } from "@/server/services/workflow";
import { expectError, freshDb, makeProject } from "./helpers";

const MIN = 60_000;
let p: Project;

beforeEach(() => {
  freshDb();
  p = makeProject("alpha", "AL");
  for (const a of ["pc-dev", "laptop-dev", "mac-dev"]) seeAgent(p, a);
});
afterEach(() => {
  delete process.env.KANBAN_AUTH;
  delete process.env.KANBAN_TOKEN_GRACE_UNTIL;
  delete process.env.KANBAN_SECRET;
});

const claim = (name: string, paths: string[], extra = {}, now?: number) => claimPaths(p, { paths, reason: "changing the login", ...extra }, { name, owner: null }, now);
const names = (now?: number) => workingAreas(p, undefined, now).map((a) => a.agent);

describe("paths", () => {
  it("overlap when equal or nested, by whole segments", () => {
    const hit = (a: string, b: string) => pathsOverlap(normalizePath(a), normalizePath(b)) && pathsOverlap(normalizePath(b), normalizePath(a));
    expect(hit("src/server/", "src/server/auth.ts")).toBe(true);
    expect(hit("src/server/", "src/server-old/")).toBe(false);
    expect(hit("src/a.ts", "src/a.tsx")).toBe(false);
    expect(hit("src\\Server\\**", "./src/server/x.ts")).toBe(true);
    expect(hit(".", "README.md")).toBe(true);
    expect(hit("src/app/p/[slug]/page.tsx", "src/app/p/[slug]")).toBe(true);
  });

  it("have one spelling, and must stay inside the repo", () => {
    expect(["./src//server/", "src\\server", "src/server/**", "src/server/*"].map(normalizePath)).toEqual(Array(4).fill("src/server"));
    expect(["./", "**", "."].map(normalizePath)).toEqual([".", ".", "."]);
    for (const bad of ["/etc/passwd", "C:\\repo\\src", "~/repo", "src/../../x", "src/*.ts", "src/\nx"]) expectError(() => normalizePath(bad), "invalid");
  });
});

describe("working areas", () => {
  it("warn the newcomer and tell whoever was there first, once per overlap", () => {
    expect(claim("pc-dev", ["src/server"])).toEqual({ paths: ["src/server"], task: null, minutesLeft: 60, overlaps: [] });
    const r = claim("laptop-dev", ["src/server/auth.ts", "docs"]);
    expect(r.overlaps).toEqual([{ agent: "pc-dev", owner: null, paths: ["src/server"], reason: "changing the login", task: null, minutesLeft: 60 }]);
    expect(r.warning).toMatch(/not a lock/);
    expect(r.thread).toBe("AL-M1");
    expect(reminder(p, "pc-dev")).toMatch(/AL-M1/);
    expect(wakingThreads(p, "pc-dev")).toEqual(["AL-M1"]);
    expect(wakingThreads(p, "mac-dev")).toEqual([]);
    expect(readMessages(p, "pc-dev").forYou[0]!.body).toContain("`src/server/auth.ts`");

    expect(claim("laptop-dev", ["src/server/auth.ts", "test"]).thread).toBeUndefined();
    expect(claim("laptop-dev", ["src/server/auth.ts", "test"]).overlaps).toHaveLength(1);
    expect(claim("mac-dev", ["test/a.ts"]).thread).toBe("AL-M2");
    expect(listThreads(p, {})).toHaveLength(2);
    expect(workingAreas(p).map((a) => [a.agent, a.overlaps])).toEqual([
      ["pc-dev", ["laptop-dev"]],
      ["laptop-dev", ["pc-dev", "mac-dev"]],
      ["mac-dev", ["laptop-dev"]],
    ]);
  });

  it("a claim stands when the message can't be sent", () => {
    claim("pc-dev", ["src"]);
    updateProject("alpha", { messagesPaused: true });
    const r = claim("laptop-dev", ["src"]);
    expect(r.overlaps).toHaveLength(1);
    expect(r.thread).toBeUndefined();
    expect(names()).toEqual(["pc-dev", "laptop-dev"]);
  });

  it("stay in their project, refuse secrets, and keep free text out of the log", () => {
    const b = makeProject("beta", "BE");
    claim("pc-dev", ["src/secret-plan.ts"], { reason: "hush hush" });
    expect(workingAreas(b)).toEqual([]);
    expect(claimPaths(b, { paths: ["src"], reason: "x" }, { name: "other" }).overlaps).toEqual([]);
    expectError(() => claim("pc-dev", ["src"], { reason: `kbt_${"a".repeat(30)}` }), "invalid", /token/);
    expectError(() => claim("pc-dev", []), "invalid");
    expectError(() => claim("pc-dev", ["src"], { minutes: 481 }), "invalid");
    expect(JSON.stringify(db().select().from(activity).all())).not.toMatch(/hush|secret-plan/);
  });

  it("expire, are renewed by board calls, and end 8 hours after the claim at the latest", () => {
    const t0 = Date.now();
    claim("pc-dev", ["src"], {}, t0);
    renewArea(p, "PC-Dev", t0 + 50 * MIN);
    expect(names(t0 + 100 * MIN)).toEqual(["pc-dev"]);
    expect(names(t0 + 110 * MIN)).toEqual([]);
    renewArea(p, "pc-dev", t0 + 111 * MIN); // too late: it doesn't come back
    expect(names(t0 + 111 * MIN)).toEqual([]);
    claim("pc-dev", ["src"], {}, t0);
    for (let m = 30; m <= 480; m += 30) renewArea(p, "pc-dev", t0 + m * MIN);
    expect(names(t0 + 479 * MIN)).toEqual(["pc-dev"]);
    expect(names(t0 + 480 * MIN)).toEqual([]);

    const seen: BoardEvent[] = [];
    const stop = subscribe((e) => seen.push(e));
    expect(expireAreas(t0 + 479 * MIN)).toBe(0);
    expect(expireAreas(t0 + 480 * MIN)).toBe(1);
    stop();
    expect(seen).toEqual([{ type: "messages", project: "alpha" }]);
  });

  it("notify people of an overlap, not of every claim", () => {
    const seen: BoardEvent[] = [];
    const stop = subscribe((e) => e.type === "notices" && seen.push(e));
    claim("pc-dev", ["src"]);
    releasePaths(p, "pc-dev", "pc-dev");
    expect(seen).toEqual([]);
    claim("pc-dev", ["src"]);
    claim("laptop-dev", ["src"]);
    stop();
    expect(seen).toMatchObject([{ items: [{ actor: "laptop-dev", body: "started a thread AL-M1" }] }]);
  });

  it("end when the task leaves in_progress, and don't come back with it", () => {
    const [t] = createTasks(p, [{ title: "Login", status: "ready" }], FOUNDER);
    expectError(() => claim("pc-dev", ["src"], { task: t!.key }), "conflict");
    claimNext(p, "pc-dev", {});
    expectError(() => claim("laptop-dev", ["src"], { task: t!.key }), "conflict");
    claim("pc-dev", ["src"], { task: t!.key });
    expect(workingAreas(p)[0]!.task).toBe(t!.key);
    submitForReview(p, t!.key, "done", "pc-dev");
    expect(names()).toEqual([]);
    moveTask(p, t!.key, "in_progress");
    expect(names()).toEqual([]);

    claimNext(p, "pc-dev", {});
    moveTask(p, t!.key, "ready");
    claimNext(p, "mac-dev", {});
    claim("mac-dev", ["src"], { task: t!.key });
    release(p, t!.key, "stuck", "mac-dev");
    expect(names()).toEqual([]);
  });

  it("are ended by the agent or a person, not by another agent", () => {
    claim("pc-dev", ["src"]);
    expectError(() => releasePaths(p, "pc-dev", "laptop-dev"), "forbidden");
    expect(releasePaths(p, "pc-dev", FOUNDER)).toEqual({ released: true });
    expect(releasePaths(p, "pc-dev", "pc-dev")).toEqual({ released: false });
  });

  it("over MCP: the tools, board_summary, and no use without a token in the rollout window", async () => {
    const call = async (agent: string, name: string, args = {}) => {
      const res = await POST(
        new Request(`http://board/mcp?project=alpha&agent=${agent}`, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
        }),
      );
      const raw = await res.text();
      return JSON.parse(raw.split("\n").find((l) => l.startsWith("data: "))?.slice(6) ?? raw).result as { isError?: boolean; content: { text: string }[] };
    };
    await call("pc-dev", "claim_paths", { paths: ["src/"], reason: "login" });
    const r = JSON.parse((await call("laptop-dev", "claim_paths", { paths: ["src/a.ts"], reason: "a" })).content[0]!.text);
    expect(r.overlaps[0].agent).toBe("pc-dev");
    const summary = JSON.parse((await call("mac-dev", "board_summary")).content[0]!.text);
    expect(summary.workingAreas).toEqual([
      { agent: "pc-dev", paths: ["src"], task: null, minutesLeft: 60 },
      { agent: "laptop-dev", paths: ["src/a.ts"], task: null, minutesLeft: 60 },
    ]);
    const [t] = createTasks(p, [{ title: "Login", status: "ready" }], FOUNDER);
    expect(JSON.parse((await call("mac-dev", "claim_next")).content[0]!.text).beforeYouEdit).toContain(`claim_paths with the files you'll change and task ${t!.key}`);
    expect(JSON.parse((await call("pc-dev", "release_paths")).content[0]!.text)).toEqual({ released: true });

    process.env.KANBAN_AUTH = "required";
    process.env.KANBAN_SECRET = "x".repeat(40);
    process.env.KANBAN_TOKEN_GRACE_UNTIL = new Date(Date.now() + MIN).toISOString();
    expect((await call("mac-dev", "claim_paths", { paths: ["src"], reason: "x" })).isError).toBe(true);
    expect(names()).toEqual(["laptop-dev"]);
  });
});
