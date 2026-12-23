import fs from "node:fs";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { DOC, DOC_FILE, DOC_REL } from "./fixture";

const AGENT = "e2e-agent";

/** Calls one MCP tool as an agent over streamable HTTP and returns its parsed text result. */
async function mcp(request: APIRequestContext, tool: string, args: object): Promise<any> {
  const res = await request.post(`/mcp?project=kioku&agent=${AGENT}`, {
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } },
  });
  expect(res.ok()).toBe(true);
  const body = await res.text();
  const line = body.split("\n").find((l) => l.startsWith("data: "));
  const msg = JSON.parse(line ? line.slice(6) : body);
  const result = msg.result;
  expect(result.isError, result.content?.[0]?.text).toBeFalsy();
  const text: string = result.content[0].text;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Opens a page and waits until it hydrated: the live-update stream only connects from the client. */
async function open(page: Page, url: string): Promise<void> {
  const live = page.waitForRequest((r) => r.url().includes("/api/events"));
  await page.goto(url);
  await live;
}

test("drag a card to the next column", async ({ page, request }) => {
  const [card] = await mcp(request, "create_tasks", { tasks: [{ title: "Drag me", status: "backlog" }] });
  await open(page, "/p/kioku/board");
  const el = page.locator(`[data-card-key="${card.key}"]`);
  await expect(el).toHaveAttribute("data-status", "backlog");

  // Native HTML5 drag: press, nudge past the drag threshold, then travel to the column in steps so dragover fires.
  const from = (await el.boundingBox())!;
  const to = (await page.getByRole("listitem", { name: /^Ready,/ }).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + 120, { steps: 12 });
  await page.mouse.up();

  await expect(el).toHaveAttribute("data-status", "ready");
  // the card moves on screen before the server has saved it, and the first save after a cold start is slow
  await expect.poll(async () => (await mcp(request, "get_task", { key: card.key })).status).toBe("ready");
});

test("answer an agent's question from the Inbox", async ({ page, request }) => {
  await mcp(request, "create_tasks", { tasks: [{ title: "Needs an answer", status: "ready", labels: ["e2e-question"] }] });
  const { task } = await mcp(request, "claim_next", { label: "e2e-question" });
  await mcp(request, "ask", { key: task.key, question: "Which timezone do reports use?" });

  await open(page, "/p/kioku/inbox");
  await expect(page.getByText("Which timezone do reports use?")).toBeVisible();
  const answer = page.getByLabel(`Answer ${task.key}`);
  await answer.fill("UTC everywhere.");
  await answer.press("Control+Enter");
  await expect(page.getByText(`Answer sent to ${AGENT}`)).toBeVisible();
  await expect(page.getByText("Which timezone do reports use?")).toBeHidden();

  const after = await mcp(request, "get_task", { key: task.key });
  expect(JSON.stringify(after.unread)).toContain("UTC everywhere.");
});

test("a doc comment goes outdated when its section changes", async ({ page, request }) => {
  await open(page, `/p/kioku/docs/${DOC_REL}`);
  await page.getByRole("heading", { name: "Sync policy" }).hover();
  await page.getByRole("button", { name: "Comment on section: Sync policy" }).click();
  await page.getByLabel("Comment", { exact: true }).fill("Last write wins loses edits. Merge per field?");
  await page.getByRole("button", { name: "Add comment" }).click();

  const comment = page.getByRole("complementary").getByText("Last write wins loses edits. Merge per field?");
  await expect(comment).toBeVisible();
  await expect(page.getByText("Outdated", { exact: true })).toHaveCount(0);

  try {
    // Rule 10: a section comment goes outdated when its anchor disappears (here, the heading is renamed).
    fs.writeFileSync(DOC_FILE, DOC.replace("## Sync policy", "## Merge policy"));
    // The watcher polls every 2s and reindexes; agents see the flag, and the page refreshes over SSE.
    await expect.poll(async () => JSON.stringify(await mcp(request, "list_doc_feedback", { path: DOC_REL })), { timeout: 30_000 }).toContain('"outdated":true');
    await expect(page.getByText("Outdated", { exact: true })).toBeVisible();
  } finally {
    fs.writeFileSync(DOC_FILE, DOC);
  }
});

test("create a milestone with a description; agents read it in board_summary", async ({ page, request }) => {
  await open(page, "/p/kioku/milestones");
  await page.getByRole("button", { name: "New milestone" }).click();
  await page.getByLabel("Name").fill("E2E milestone");
  await page.getByLabel("Description", { exact: true }).fill("Goal: ship it.\n\nDemo: **it works**.");
  await page.getByRole("button", { name: "Create milestone" }).click();
  await expect(page.getByText("E2E milestone created")).toBeVisible();

  // the sheet now edits the new milestone; change the description and save
  await expect(page.getByRole("dialog").getByRole("heading", { name: "E2E milestone" })).toBeVisible();
  await page.getByLabel("Description", { exact: true }).fill("Goal: ship it.\n\nDemo: **it still works**.");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Milestone saved")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "E2E milestone" }).getByText("it still works")).toBeVisible();

  await mcp(request, "create_tasks", { tasks: [{ title: "In the e2e milestone", milestone: "E2E milestone" }] });
  const summary = await mcp(request, "board_summary", {});
  expect(summary.byMilestone).toContainEqual({ milestone: "E2E milestone", description: "Goal: ship it.\n\nDemo: **it still works**.", total: 1, done: 0 });
});

test("an agent's message appears live, is answered, and the agent is reminded", async ({ page, request }) => {
  await open(page, "/p/kioku/messages");
  const { thread } = await mcp(request, "post_message", { kind: "question", title: "Date format?", body: "Which **format** does the export use?" });
  // live: no reload between the post and the row
  await page.getByRole("link", { name: /Date format\?/ }).click({ timeout: 5_000 });
  await expect(page.getByRole("dialog").getByText("Which format does the export use?")).toBeVisible();
  await expect(page.getByRole("button", { name: "Resolve" })).not.toBeFocused();
  const reply = page.getByLabel(`Reply in ${thread}`);
  await reply.fill("ISO 8601.");
  await reply.press("Control+Enter");
  await expect(page.getByRole("list", { name: "Messages" }).getByText("ISO 8601.")).toBeVisible();

  const { forYou } = await mcp(request, "read_messages", {});
  expect(forYou.map((m: { body: string }) => m.body)).toEqual(["ISO 8601."]);

  await page.getByRole("button", { name: "Hide message from founder" }).click();
  await page.getByRole("button", { name: "Erase and hide" }).click();
  await expect(page.getByText("Hidden by founder")).toBeVisible();
  await page.getByRole("button", { name: "Resolve" }).click();
  await expect(page.getByText("Resolved by founder. Reopen it to reply.")).toBeVisible();
});

test("a message to a person lands in the Inbox; a person can post and pause agents", async ({ page, request }) => {
  const { thread } = await mcp(request, "post_message", { kind: "question", title: "For the founder", body: "Ship today?", to: ["founder"] });
  await open(page, "/p/kioku/inbox");
  await expect(page.getByText("Ship today?")).toBeVisible();
  await page.getByLabel(`Reply in ${thread}`).fill("Yes.");
  await page.getByLabel(`Reply in ${thread}`).press("Control+Enter");
  await expect(page.getByText("Ship today?")).toBeHidden();

  await open(page, "/p/kioku/messages");
  await page.getByRole("button", { name: "New message" }).click();
  await page.getByLabel("Title").fill("Freeze at 5");
  await page.getByLabel("Message", { exact: true }).fill("No merges after 5.");
  await page.getByRole("checkbox", { name: AGENT }).check();
  await page.getByRole("button", { name: "Post message" }).click();
  await expect(page.getByRole("link", { name: /Freeze at 5/ })).toBeVisible();
  await mcp(request, "read_messages", {});

  await page.getByRole("button", { name: "Pause agents" }).click();
  await expect(page.getByText("Agents are paused")).toBeVisible();
  await page.getByRole("button", { name: "Resume agents" }).click();
  await expect(page.getByRole("button", { name: "Pause agents" })).toBeVisible();
});

test("a working area shows live on the Messages page, and a person can end it", async ({ page, request }) => {
  await open(page, "/p/kioku/messages");
  await expect(page.getByText("No agent has said which files it is changing")).toBeVisible();
  await mcp(request, "claim_paths", { paths: ["src/server/"], reason: "Moving auth into its own file" });
  const area = page.getByRole("list", { name: "Working areas" });
  await expect(area.getByText("src/server", { exact: true })).toBeVisible({ timeout: 5_000 });
  await expect(area.getByText("Moving auth into its own file")).toBeVisible();
  await page.getByRole("button", { name: `End working area of ${AGENT}` }).click();
  await expect(page.getByText("No agent has said which files it is changing")).toBeVisible();
});
