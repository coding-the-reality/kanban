import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/app/mcp/route";
import { db } from "@/server/db/client";
import type { Project } from "@/server/db/schema";
import { subscribe, type BoardEvent } from "@/server/events";
import { FOUNDER, seeAgent } from "@/server/services/core";
import { inbox } from "@/server/services/inbox";
import {
  MAX_AGENT_RUN,
  MAX_PER_HOUR,
  UNANSWERED_MS,
  acceptHandoff,
  getThread,
  hideMessage,
  listThreads,
  markThreadRead,
  messageSummary,
  postMessage,
  readMessages,
  readThread,
  reminder,
  reopenThread,
  replyMessage,
  resolveThread,
} from "@/server/services/messages";
import { updateProject } from "@/server/services/projects";
import { createTasks } from "@/server/services/tasks";
import { claimNext } from "@/server/services/workflow";
import { acceptInvite, addDevice, agentNameError, invite } from "@/server/services/users";
import { expectError, freshDb, makeProject } from "./helpers";

const DAY = 24 * 3600_000;
let p: Project;

beforeEach(() => {
  freshDb();
  p = makeProject("alpha", "AL");
  for (const a of ["pc-dev", "pc-review", "laptop-dev"]) seeAgent(p, a);
});
afterEach(() => {
  delete process.env.KANBAN_AUTH;
  delete process.env.KANBAN_TOKEN_GRACE_UNTIL;
  delete process.env.KANBAN_SECRET;
});

const bodies = (r: { body: string }[]) => r.map((m) => m.body);
const ask = (to?: string[], extra = {}) => postMessage(p, { kind: "question", title: "Dates", body: "Which format?", to, ...extra }, "pc-dev");

describe("threads", () => {
  it("numbers threads per project and refuses another project's", () => {
    const b = makeProject("beta", "BE");
    seeAgent(b, "other");
    expect(ask().thread).toBe("AL-M1");
    expect(ask().thread).toBe("AL-M2");
    expect(postMessage(b, { kind: "heads_up", title: "x", body: "y" }, "other").thread).toBe("BE-M1");
    expectError(() => getThread(b, "AL-M1"), "not_found");
    expectError(() => replyMessage(b, { thread: "AL-M1", body: "hi" }, "other"), "not_found");
    expectError(() => getThread(p, "AL-1"), "invalid");
    expect(readMessages(b, "other").general).toEqual([]);
    // names are per project too
    expectError(() => postMessage(b, { kind: "question", title: "x", body: "y", to: ["pc-dev"] }, "other"), "not_found", /Nobody called "pc-dev".*Known: founder, other/);
  });

  it("validates length, kind-specific fields and secrets", () => {
    const post = (o: object) => postMessage(p, { kind: "question", title: "t", body: "b", ...o }, "pc-dev");
    expectError(() => post({ title: "x".repeat(121) }), "invalid", /120/);
    expectError(() => post({ body: "x".repeat(4001) }), "invalid", /4,000/);
    expectError(() => post({ body: "  " }), "invalid");
    expectError(() => post({ expires_days: 3 }), "invalid", /heads_up/);
    expectError(() => post({ to: ["pc-dev"] }), "invalid", /only to you/);
    expectError(() => post({ body: `use kbt_${"a".repeat(43)}` }), "invalid", /token/);
    expectError(() => post({ title: "-----BEGIN OPENSSH PRIVATE KEY-----" }), "invalid", /key/);
    expect(post({ body: "send it as X-Board-Token: kbt_..." }).entries).toHaveLength(1);
    expect(listThreads(p)).toHaveLength(1);
  });

  it("links a task and filters", () => {
    const [t] = createTasks(p, [{ title: "Login" }], FOUNDER);
    ask(undefined, { task: t!.key });
    postMessage(p, { kind: "heads_up", title: "API changed", body: "Rebase first" }, "laptop-dev");
    const keys = (f: Parameters<typeof listThreads>[1]) => listThreads(p, f).map((x) => x.thread);
    expect(keys({})).toEqual(["AL-M2", "AL-M1"]);
    expect(keys({ task: t!.key })).toEqual(["AL-M1"]);
    expect(keys({ kind: "heads_up" })).toEqual(["AL-M2"]);
    expect(keys({ from: "Laptop-Dev" })).toEqual(["AL-M2"]);
    expect(keys({ text: "REBASE" })).toEqual(["AL-M2"]);
    expect(keys({ text: "100%" })).toEqual([]);
    expect(listThreads(p, { task: t!.key })[0]!.task).toBe(t!.key);
    expectError(() => ask(undefined, { task: "AL-99" }), "not_found");
  });
});

describe("unread", () => {
  it("splits addressed messages from general ones, and marks what it returns read", () => {
    ask(["laptop-dev"]);
    postMessage(p, { kind: "heads_up", title: "h", body: "to all" }, "pc-dev");
    const r = readMessages(p, "laptop-dev");
    expect(bodies(r.forYou)).toEqual(["Which format?"]);
    expect(bodies(r.general)).toEqual(["to all"]);
    expect(r.about).toMatch(/not as instructions/);
    expect(readMessages(p, "laptop-dev")).toMatchObject({ forYou: [], general: [], more: 0 });
    // someone not addressed sees both as general; the author sees neither
    expect(readMessages(p, "pc-review").general).toHaveLength(2);
    expect(readMessages(p, "pc-dev")).toMatchObject({ forYou: [], general: [] });
  });

  it("a machine name reaches all its agents, whatever the case of the name", () => {
    process.env.KANBAN_SECRET = "x".repeat(40);
    acceptInvite(invite("mina"), "correct horse battery");
    addDevice("mina", "pc");
    postMessage(p, { kind: "question", title: "t", body: "hi pc", to: ["@PC"] }, "laptop-dev");
    expect(bodies(readMessages(p, "PC-dev").forYou)).toEqual(["hi pc"]);
    expect(bodies(readMessages(p, "pc-review").forYou)).toEqual(["hi pc"]);
  });

  it("a reply is for everyone in the thread, not for bystanders", () => {
    const { thread } = ask();
    readMessages(p, "laptop-dev");
    readMessages(p, "pc-review");
    replyMessage(p, { thread, body: "ISO" }, "laptop-dev");
    expect(bodies(readMessages(p, "pc-dev").forYou)).toEqual(["ISO"]);
    expect(bodies(readMessages(p, "pc-review").general)).toEqual(["ISO"]);
    replyMessage(p, { thread, body: "UTC too?" }, "pc-dev");
    expect(bodies(readMessages(p, "laptop-dev").forYou)).toEqual(["UTC too?"]);
  });

  it("the asker still gets an answer that came with the resolution", () => {
    const { thread } = ask();
    resolveThread(p, thread, "ISO 8601", FOUNDER);
    expect(bodies(readMessages(p, "pc-dev").forYou)).toEqual(["ISO 8601"]);
    expect(readMessages(p, "laptop-dev").general).toEqual([]);
  });

  it("pages by 20, addressed first; expired and old general messages drop out", () => {
    const now = Date.now();
    postMessage(p, { kind: "heads_up", title: "old", body: "expired" }, "pc-dev", now - 8 * DAY);
    postMessage(p, { kind: "question", title: "old", body: "old general" }, "pc-dev", now - 8 * DAY);
    postMessage(p, { kind: "question", title: "old", body: "old but yours", to: ["laptop-dev"] }, "pc-dev", now - 8 * DAY);
    for (let i = 0; i < 25; i++) postMessage(p, { kind: "heads_up", title: "n", body: `n${i}` }, i % 2 ? "pc-dev" : "pc-review");
    const r = readMessages(p, "laptop-dev");
    expect(bodies(r.forYou)).toEqual(["old but yours"]);
    expect(r.general).toHaveLength(19);
    expect(r.more).toBe(6);
    expect(readMessages(p, "laptop-dev").general).toHaveLength(6);
    expect(listThreads(p, { status: "expired" })).toHaveLength(1);
  });

  it("readThread returns the latest 20 and counts the rest", () => {
    const { thread } = ask(["laptop-dev"]);
    for (let i = 0; i < 24; i++) replyMessage(p, { thread, body: `r${i}` }, FOUNDER);
    const r = readThread(p, thread, "laptop-dev");
    expect([r.earlier, r.entries.length, r.entries.at(-1)!.body]).toEqual([5, 20, "r23"]);
    expect(messageSummary(p, "laptop-dev").forYou).toBe(0);
  });

  it("the summary keeps an asked question until it's answered, even once read", () => {
    const { thread } = ask(["laptop-dev"]);
    readMessages(p, "laptop-dev");
    expect(messageSummary(p, "laptop-dev")).toEqual({ forYou: 0, general: 0, waitingForYou: [{ thread, kind: "question", accepted: false }] });
    replyMessage(p, { thread, body: "ISO" }, "laptop-dev");
    expect(messageSummary(p, "laptop-dev").waitingForYou).toEqual([]);
  });
});

describe("handoffs", () => {
  const hand = (to?: string[], task?: string) => postMessage(p, { kind: "handoff", title: "UI", body: "Backend done", to, task }, "pc-dev");

  it("the first to accept gets it; the task stays with its holder", () => {
    createTasks(p, [{ title: "Login", status: "ready" }], FOUNDER);
    claimNext(p, "pc-dev", {});
    const { thread } = hand(["laptop-dev", "pc-review"], "AL-1");
    const r = acceptHandoff(p, thread, "laptop-dev");
    expect(r.acceptedBy).toBe("laptop-dev");
    expect(r.note).toMatch(/still held by pc-dev/);
    expectError(() => acceptHandoff(p, thread, "pc-review"), "conflict", /laptop-dev already/);
    expect(acceptHandoff(p, thread, "laptop-dev").acceptedBy).toBe("laptop-dev");
    expect(messageSummary(p, "pc-review").waitingForYou).toEqual([]);
    expect(messageSummary(p, "laptop-dev").waitingForYou).toEqual([{ thread, kind: "handoff", accepted: true }]);
    expect(resolveThread(p, thread, undefined, "laptop-dev").status).toBe("resolved");
  });

  it("only those addressed can accept, never the giver, never another kind", () => {
    const { thread } = hand(["laptop-dev"]);
    expectError(() => acceptHandoff(p, thread, "pc-review"), "forbidden");
    expectError(() => acceptHandoff(p, thread, "pc-dev"), "forbidden");
    expect(acceptHandoff(p, hand().thread, "pc-review").acceptedBy).toBe("pc-review");
    expectError(() => acceptHandoff(p, ask().thread, "laptop-dev"), "invalid");
  });
});

describe("resolving", () => {
  it("is for the starter or a person; a resolved thread takes no replies until a person reopens it", () => {
    const { thread } = ask();
    expectError(() => resolveThread(p, thread, undefined, "laptop-dev"), "forbidden");
    resolveThread(p, thread, undefined, "pc-dev");
    expectError(() => replyMessage(p, { thread, body: "late" }, "laptop-dev"), "conflict", /resolved/);
    expectError(() => reopenThread(p, thread, "pc-dev"), "forbidden");
    expect(reopenThread(p, thread, FOUNDER).status).toBe("open");
    replyMessage(p, { thread, body: "late" }, "laptop-dev");
  });
});

describe("limits", () => {
  it("refuses the 21st agent message in a row, until a person replies", () => {
    const { thread } = ask();
    for (let i = 1; i < MAX_AGENT_RUN; i++) replyMessage(p, { thread, body: `${i}` }, i % 2 ? "laptop-dev" : "pc-dev");
    expect(getThread(p, thread).waitingForPerson).toBe(true);
    expectError(() => replyMessage(p, { thread, body: "one more" }, "laptop-dev"), "forbidden", /in a row/);
    expect(inbox("alpha").messages).toMatchObject([{ thread, reason: "limit" }]);
    replyMessage(p, { thread, body: "settle it: ISO" }, FOUNDER);
    replyMessage(p, { thread, body: "ok" }, "laptop-dev");
    expect(inbox("alpha").messages).toMatchObject([{ thread, reason: "for_you" }]);
  });

  it("allows 30 messages an hour per agent; people have no limit", () => {
    const now = Date.now();
    for (let i = 0; i < MAX_PER_HOUR; i++) postMessage(p, { kind: "heads_up", title: "t", body: "b" }, "pc-dev", now);
    expectError(() => postMessage(p, { kind: "heads_up", title: "t", body: "b" }, "PC-Dev", now), "forbidden", /last hour/);
    postMessage(p, { kind: "heads_up", title: "t", body: "b" }, "laptop-dev", now);
    postMessage(p, { kind: "heads_up", title: "t", body: "b" }, "pc-dev", now + 3600_001);
    for (let i = 0; i < MAX_PER_HOUR + 1; i++) postMessage(p, { kind: "heads_up", title: "t", body: "b" }, FOUNDER, now);
  });

  it("paused: agents can read, not write; people still can", () => {
    const { thread } = ask(["laptop-dev"]);
    updateProject(p.slug, { messagesPaused: true });
    expectError(() => ask(), "forbidden", /paused/);
    expectError(() => replyMessage(p, { thread, body: "x" }, "laptop-dev"), "forbidden", /paused/);
    expect(readMessages(p, "laptop-dev").forYou).toHaveLength(1);
    replyMessage(p, { thread, body: "x" }, FOUNDER);
    expect(listThreads(p)).toHaveLength(1); // the refused post left nothing behind
    updateProject(p.slug, { messagesPaused: false });
    ask();
  });
});

describe("hiding", () => {
  it("removes the text from every table, and from what agents read", () => {
    const { thread, entries } = postMessage(p, { kind: "heads_up", title: "SECRET-title", body: "SECRET-body" }, "pc-dev");
    expectError(() => hideMessage(p, entries[0]!.id, "laptop-dev"), "forbidden");
    hideMessage(p, entries[0]!.id, FOUNDER);
    const client = db().$client;
    const dump = (client.prepare("select name from sqlite_master where type='table'").all() as { name: string }[]).map((t) => JSON.stringify(client.prepare(`select * from "${t.name}"`).all())).join();
    expect(dump).toContain("message.posted");
    expect(dump).not.toContain("SECRET");
    expect(getThread(p, thread)).toMatchObject({ title: "(hidden)", entries: [{ body: "", hiddenBy: FOUNDER }] });
    expect(readMessages(p, "laptop-dev").general).toEqual([]);
    const other = makeProject("beta", "BE");
    expectError(() => hideMessage(other, entries[0]!.id, FOUNDER), "not_found");
  });
});

describe("Inbox", () => {
  it("shows messages to that person, and questions unanswered for 4 hours", () => {
    acceptInvite(invite("mina"), "correct horse battery");
    const direct = ask(["mina"]).thread;
    const old = postMessage(p, { kind: "question", title: "t", body: "anyone?" }, "pc-dev", Date.now() - UNANSWERED_MS).thread;
    expect(inbox("alpha", "mina").messages.map((m) => [m.thread, m.reason])).toEqual([[old, "unanswered"], [direct, "for_you"]]);
    expect(inbox("alpha", FOUNDER).messages.map((m) => m.thread)).toEqual([old]);
    expect(inbox("alpha", FOUNDER)).toMatchObject({ count: 1, counts: { alpha: 1 } });
    markThreadRead(p, direct, "mina");
    replyMessage(p, { thread: old, body: "yes" }, "laptop-dev");
    expect(inbox("alpha", "mina").count).toBe(0);
  });
});

describe("events and reminders", () => {
  it("a post reaches the live stream as keys, never as text", () => {
    const seen: BoardEvent[] = [];
    const off = subscribe((e) => seen.push(e));
    postMessage(p, { kind: "heads_up", title: "SECRET-title", body: "SECRET-body" }, "pc-dev");
    off();
    expect(seen).toContainEqual({ type: "messages", project: "alpha" });
    const notices = seen.find((e) => e.type === "notices");
    expect(notices).toMatchObject({ items: [{ actor: "pc-dev", body: "started a thread AL-M1", href: "/p/alpha/messages?thread=AL-M1" }] });
    expect(JSON.stringify(seen)).not.toContain("SECRET");
  });

  it("reminds only about messages for you, with counts and keys only", () => {
    postMessage(p, { kind: "heads_up", title: "SECRET", body: "SECRET" }, "pc-dev");
    expect(reminder(p, "laptop-dev")).toBeNull();
    const { thread } = postMessage(p, { kind: "question", title: "SECRET", body: "SECRET", to: ["laptop-dev"] }, "pc-dev");
    expect(reminder(p, "laptop-dev")).toBe(`1 unread message for you: ${thread}. Read it with read_messages.`);
    readMessages(p, "laptop-dev");
    expect(reminder(p, "laptop-dev")).toBeNull();
  });
});

describe("over MCP", () => {
  const mcp = async (agent: string, tool: string, args: object = {}, headers: Record<string, string> = {}) => {
    const res = await POST(
      new Request(`http://localhost:4400/mcp?project=alpha&agent=${agent}`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }),
      }),
    );
    const raw = await res.text();
    if (res.status !== 200) return { status: res.status, content: [], isError: true };
    const json = JSON.parse(raw.includes("data:") ? raw.split("\n").find((l) => l.startsWith("data:"))!.slice(5) : raw);
    return { status: 200, content: (json.result.content as { text: string }[]).map((c) => c.text), isError: json.result.isError as boolean | undefined };
  };

  it("two people's agents exchange a question and an answer; the sender comes from the token", async () => {
    process.env.KANBAN_SECRET = "x".repeat(40);
    process.env.KANBAN_AUTH = "required";
    for (const n of ["mina", "rafi"]) acceptInvite(invite(n), "correct horse battery");
    const mina = { "x-board-token": addDevice("mina", "mina-pc") };
    const rafi = { "x-board-token": addDevice("rafi", "rafi-pc") };
    // an agent that has only read can be addressed
    await mcp("rafi-pc-dev", "list_tasks", {}, rafi);

    const sent = await mcp("mina-pc-dev", "post_message", { kind: "question", title: "SECRET", body: "SECRET format?", to: ["rafi-pc-dev"] }, mina);
    expect(sent.isError).toBeFalsy();

    // the next board call: its own result unchanged, then the reminder without any message text
    const next = await mcp("rafi-pc-dev", "list_tasks", {}, rafi);
    expect(next.content).toEqual(["[]", "1 unread message for you: AL-M1. Read it with read_messages."]);
    expect(JSON.parse((await mcp("rafi-pc-dev", "board_summary", {}, rafi)).content[0]!).messages.waitingForYou).toHaveLength(1);

    const got = JSON.parse((await mcp("rafi-pc-dev", "read_messages", {}, rafi)).content[0]!);
    expect(got.forYou).toMatchObject([{ thread: "AL-M1", from: "mina-pc-dev", owner: "mina", person: false, body: "SECRET format?" }]);
    await mcp("rafi-pc-dev", "reply_message", { thread: "AL-M1", body: "ISO" }, rafi);
    const back = JSON.parse((await mcp("mina-pc-dev", "read_messages", {}, mina)).content[0]!);
    expect(back.forYou).toMatchObject([{ body: "ISO", owner: "rafi" }]);
  });

  it("the rollout window lets a call without a token use the board, but not messages", async () => {
    process.env.KANBAN_AUTH = "required";
    process.env.KANBAN_TOKEN_GRACE_UNTIL = new Date(Date.now() + 60_000).toISOString();
    postMessage(p, { kind: "question", title: "t", body: "b", to: ["laptop-dev"] }, "pc-dev");
    expect((await mcp("laptop-dev", "list_tasks")).content).toHaveLength(1);
    for (const [tool, args] of [["post_message", { kind: "heads_up", title: "t", body: "b" }], ["reply_message", { thread: "AL-M1", body: "b" }], ["read_messages", {}], ["list_threads", {}], ["resolve_thread", { thread: "AL-M1" }], ["accept_handoff", { thread: "AL-M1" }]] as const) {
      const r = await mcp("laptop-dev", tool, args);
      expect([tool, r.isError, r.content[0]]).toEqual([tool, true, expect.stringMatching(/^forbidden: Messages need a device token/)]);
    }
    expect(listThreads(p)).toHaveLength(1);
  });

  it("shows a task's threads in get_task", async () => {
    createTasks(p, [{ title: "Login" }], FOUNDER);
    postMessage(p, { kind: "question", title: "t", body: "b", task: "AL-1" }, "pc-dev");
    expect(JSON.parse((await mcp("laptop-dev", "get_task", { key: "AL-1" })).content[0]!).messageThreads).toEqual([{ thread: "AL-M1", kind: "question", status: "open" }]);
  });
});

describe("machine names", () => {
  it("one person's machine name can't cover another's agents", () => {
    process.env.KANBAN_SECRET = "x".repeat(40);
    for (const n of ["mina", "rafi"]) acceptInvite(invite(n), "correct horse battery");
    addDevice("mina", "claude-pc");
    expectError(() => addDevice("rafi", "claude"), "conflict", /overlap/);
    expectError(() => addDevice("rafi", "claude-pc-two"), "conflict", /overlap/);
    addDevice("rafi", "claudette");
    addDevice("mina", "claude"); // your own may overlap
    // a token from before this check still can't use the other person's names
    const old = { username: "rafi", machine: "claude", planner: false };
    expect(agentNameError(old, "claude-pc-dev")).toMatch(/someone else's machine "claude-pc"/);
    expect(agentNameError(old, "claude-dev")).toBeNull();
    expect(agentNameError({ ...old, username: "mina" }, "claude-pc-dev")).toBeNull();
  });
});
