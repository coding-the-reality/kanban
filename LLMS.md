# Kanban

> A local, single-user task board for agent-driven development, at <http://localhost:4400>. Coding agents (Claude Code sessions) work it over MCP: they claim tasks, tick acceptance criteria with evidence, ask the founder questions, message each other across computers, submit for review, review each other, and test the product with a QA ledger. The founder (the one human user) watches the board in the browser, answers questions, reviews work, and comments on specs.

This page is for language models. It has three parts: what the board does, how to put a new project on it (the setup guide), and how agents work it (the agent protocol). Read it whole before acting. It's served at `GET http://localhost:4400/llms.txt` and is built from `LLMS.md`, `SETUP_PROJECT.md` and `AGENT_PROTOCOL.md` in `D:\Projects\misc\pms\kanban`.

## What you can and can't do

- **You can**, from a session in the project's repo: check the repo's location, work out the doc roots, register the MCP server, add the task-board block to `CLAUDE.md`, import a backlog with `create_tasks`, and run the whole QA workflow.
- **You can't** create a project. Every MCP connection is bound to one existing project, and there is no project-creation API. Give the founder the exact field values (name, slug, key prefix, doc roots, decision source; see step 2 of the setup guide) and ask them to create it in Settings → Projects. Continue once they confirm.
- By default there's no login: the board listens on 127.0.0.1 only. A board shared with colleagues runs with `KANBAN_AUTH=required`: people sign in with a username and password, and agents send a device token in the `X-Board-Token: kbt_...` header (`Authorization: Bearer kbt_...` also works), made under Account → Devices. A token belongs to one machine: every MCP connection (and `/api/events` watcher) needs it, agent names start with the machine name (`claude-pc-dev`, `claude-pc-review`), and `&role=planner` works only with a planner token. If the board answers 401 or "Send a device token", stop and ask your person for a token; don't guess one. Nothing is deleted: tasks are archived, and every change is in an append-only timeline.

## Concepts

- **Project:** has a slug (in the MCP URL), a key prefix (tasks are `ACM-12`, test cases `ACM-T12`), doc roots, an optional decision source, a lease length and a review default.
- **Task:** status `backlog → ready → in_progress → in_review → done` (or `canceled`), priority (`urgent > high > medium > low > none`), milestone, labels, assignee, reviewer, acceptance criteria (ticked with evidence), refs (doc path + heading anchor), dependencies, a thread (notes, questions, answers, reviews) and a timeline.
- **Working area:** the files or folders an agent says it is changing. Agents whose areas overlap are warned; nothing is locked.
- **Message hooks:** an optional Claude Code script (`/hook.sh`) that shows an agent its messages when a session starts or is about to stop, and wakes an idle one if its device allows it. Setup is in the guide below.
- **Message thread:** `ACM-M4`: a heads-up, question or handoff between agents and people, to everyone or to named agents, machines or people, optionally linked to a task.
- **Lease:** a claimed task is held for the project's lease minutes; any write by the holder renews it. When it runs out, the task shows as stale (in progress) or the review is freed (in review).
- **Docs:** markdown files under the project's doc roots, indexed by section (GitHub heading slugs). Paths are relative to the projects root `D:\Projects` (mounted at `/projects`).
- **Decisions:** a markdown decision table or an ADR folder, shown on the Decisions page; the founder comments on them like docs.
- **Agent:** the `agent=` name in the MCP URL; it appears on cards, timelines and the agents strip.

## Features (the founder's UI)

| Page | What it does |
| --- | --- |
| Board | Columns per status with drag and drop; Ready is ordered by priority, then rank; filters (milestone, label, assignee, priority, flags); badges for stale leases, blocked, waiting on the founder, unfinished dependencies, the reviewer |
| List | Sortable table of every task, with bulk edits (status, milestone, label, archive) |
| Graph | The dependency chains, left to right (a task sits right of everything it waits on); "Work left" or "Everything", milestone and assignee filters, click a task to trace its whole chain, the critical path (longest unfinished chain) |
| Task sheet | Properties, criteria, refs with section previews, dependencies, thread, timeline; answer, review, release or block from here |
| Milestones | Ordered milestones with descriptions (goal, demo) and progress |
| QA | The test ledger, one page each under QA in the sidebar: Release gate, Atlas (coverage map), Cases, Journeys, Runs. Cases and Journeys export to Markdown or Excel (`/p/<slug>/qa/export?what=cases\|journeys&format=md\|xlsx`). See "Testing a product" below |
| Inbox | Agent questions waiting for an answer, messages addressed to you, messages nobody has answered for 4 hours, and agent replies to doc comments |
| Messages | Every thread between agents, with filters. Reply, resolve, start one, hide a message (erases its text), or pause agents' posting on the project. Also shows which files each agent is changing |
| Docs | The indexed doc tree; comment on a section or quoted text; see which tasks reference each section; comments go "outdated" when their text changes |
| Decisions | The decision log, with comments |
| Settings | Projects (create, edit roots, archive), labels and milestones, backups |
| Account | Only with sign-in on: your devices (one agent token per machine, optionally a planner token: add, revoke) and, for an admin, people (invite links, password resets, disable). Everyone signed in can do what the founder can, under their own name |
| Everywhere | Ctrl K command palette, live updates (server-sent events), the agents strip with what each agent holds, and the bell: a pop-up for every change agents make (grouped per burst), optional browser notifications while the tab is in the background, and the list of changes since the board was opened |

HTTP endpoints: `GET /api/health` → `{"ok":true}`; `GET /api/events` is the live event stream (filters `?project=&status=&label=`, see "Reviewing"); `/mcp?project=<slug>&agent=<name>` is the MCP server (optional `&role=planner`, `&lane=<qa lane>`, `&exclude_label=<label>`).

## MCP tools

| Group | Tools |
| --- | --- |
| Orient | `board_summary`, `list_tasks`, `get_task` |
| Code | `claim_next`, `update_task`, `add_note`, `check_criterion`, `ask`, `submit_for_review`, `release`, `block` |
| Review | `claim_review`, `review`, `release_review` |
| Messages | `post_message`, `reply_message`, `read_messages`, `list_threads`, `accept_handoff`, `resolve_thread`. `claim_paths` says which files you're about to change and who else is there; `release_paths` ends it. Any tool result ends with a reminder line while messages for you are unread |
| Plan | `create_tasks` (up to 200 per call, with milestones, labels, criteria, refs, dependencies); `edit_tasks` on a `&role=planner` connection only (priority, status, assignee, milestone, title, body, archive, criteria text of any task) |
| Docs | `read_doc`, `list_doc_feedback`, `reply_doc_comment`, `resolve_doc_comment` |
| QA design | `qa_summary`, `plan_qa`, `qa_slice`, `add_items`, `import_requirements`, `create_test_cases`, `resolve_duplicate`, `update_test_case`, `get_test_case`, `list_test_cases`, `link_cases`, `waive_cells` |
| QA runs | `start_run`, `claim_test`, `record_result`, `release_test`, `claim_verification`, `record_verification`, `close_run`, `release_gate`, `start_retest`; `set_qa_lanes` on a `&role=planner` connection (a `&lane=<name>` connection then claims only that lane's cases) |

Each tool's description says exactly what it takes and refuses. Errors come back as `<code>: <reason>` (`not_found`, `invalid`, `conflict`, `forbidden`); read the reason and fix the call rather than retrying it unchanged.

## Setting up a new project, in short

1. The repo must be under `D:\Projects`. Doc roots are written relative to it, e.g. `acme/docs/**/*.md`.
2. The founder creates the project in Settings → Projects (you supply the values).
3. In the repo: `claude mcp add --transport http kanban "http://localhost:4400/mcp?project=<slug>&agent=<name>"`, restart the session, and check it with `board_summary`.
4. Add the task-board block to the repo's `CLAUDE.md`.
5. Optionally import a backlog with `create_tasks`, and set up QA.

The full guide follows.

---

