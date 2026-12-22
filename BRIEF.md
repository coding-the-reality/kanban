# Kanban — build brief

| | |
|---|---|
| **From** | `documentation` session (spec owner), 2026-11-03 |
| **For** | `kanban` session, working in `D:\Projects\misc\pms\kanban\` |
| **Purpose** | A local task board that drives the Kioku autopilot coding loop and lets the founder review docs and decisions in one place |
| **Workspace** | `D:\Projects\misc\pms\` is the root. `docs/` = specs, `kioku/` = the product monorepo (empty, to be built), `kanban/` = this app |

---

## 1. What it is, and what it isn't

**It is** the coordination layer between three kinds of users:
- **Coding agents** (Claude Code sessions such as `development`): claim the next task, log progress, tick acceptance criteria with evidence, ask questions, submit for review.
- **The founder** (one human, on localhost): watches what's happening, answers questions, reviews and approves work, comments on specs and decisions.
- **The `documentation` session**: creates tasks from the specs, reads the founder's doc feedback, and resolves it.

**It is multi-project** (founder request, 2026-11-03), so the founder can reuse it for other work. Kioku is the first project. Each project has its own:
- tasks and task key prefix (`KIO-12`)
- milestones and labels
- doc roots and decision source
- agents

Nothing is shared between projects except the founder. Kioku-specific behaviour, such as parsing `decisions.md`, is per-project configuration, never hardcoded.

**It isn't** (don't build these):
- An agent launcher or orchestrator. Agents run in their own Claude Code sessions and talk to the board over MCP.
- A doc editor. Docs stay as markdown files in `docs/`. The board renders them read-only and stores the comments.
- Multi-user or auth. It's single-user, bound to `127.0.0.1` only.
- Notifications beyond the in-app ones: no email and no push. Use a count in the tab title plus the Inbox.
- Sub-tasks, sprints, time tracking or estimates. A task's checklist is its acceptance criteria.

**Existing options checked:**
- **Vibe Kanban:** its company shut down in April 2026, and v0.1.44 retired the kanban and project flows.
- **Backlog.md:** markdown tasks with a CLI, MCP and a basic web board. It has no atomic claims or leases for agents and no commenting on docs, and its UI isn't premium.

Neither covers the two things this board exists for, so build it small and custom.

---

## 2. Stack (fixed; verify every API in Context7 before using it)

- **App:** Next.js (App Router), React, TypeScript strict, Tailwind v4 and shadcn/ui. That's the same stack as Kioku.
- **Data:** SQLite through `better-sqlite3` and Drizzle, with WAL mode on. One process, one file.
- **Live updates:** server-sent events (`/api/events`) fed by an in-process emitter. Every write goes through the service layer, which emits.
- **Agent interface:** an MCP server over streamable HTTP at `/mcp`, inside the same app. Check Context7 for the current way to host it in a Next route handler (`@modelcontextprotocol/sdk`, or the `mcp-handler` package).
- **Drag and drop:** `@atlaskit/pragmatic-drag-and-drop`, which Kioku uses too, with a keyboard and menu alternative for every drag.
- **Markdown:**
  - Rendering: `react-markdown`, `remark-gfm`, `rehype-slug` (github-slugger, so anchors match GitHub), and Shiki for code.
  - Command palette: `cmdk`.
- **File watching:** chokidar with **polling** (2-second interval). File events from a Windows host don't reliably reach a Docker Desktop container.
- **Deployment:** Docker Compose with one service on port `4400`, published as `127.0.0.1:4400:4400`.

**Architecture:** one service layer (`src/server/services/*`) holds every rule. REST route handlers (for the UI) and MCP tools (for agents) are thin adapters over it. A rule exists in exactly one place.

---

## 3. Design

Use the founder's chosen design pack: `../design-systems/gr8r-taskmanagement.vercel.app/`.
- It's a task-management UI ("Quiet Workbench"), which fits this app exactly.
- Read `DESIGN.md` §0, §7 and §14 first, plus `AGENTS.snippet.md`.
- Load `tokens/tailwind.css` (Tailwind v4). Use only tokens and never raw hex.
- Font: Geist, with Geist Mono for task keys.
- Light and dark modes.
- One filled indigo button per view.
- Hairline cards, no shadows.
- Lucide icons at stroke 1.5.

`kanban/design-systems/` is currently empty. Don't copy the pack there; reference it in place, or copy only `tokens/` into the app's styles.

The founder rejects immature UI. Every screen needs its empty, loading, error and populated states. Keyboard use is first-class, motion stays restrained (DESIGN.md §9), and nothing on screen is a dead control.

---

## 4. Data model

| Entity | Fields (beyond id and timestamps) |
|---|---|
| **project** | `slug` (`kioku`), `name`, `key_prefix` (`KIO`, 2–5 capital letters, unique), `doc_roots[]` (globs relative to the projects mount, e.g. `misc/pms/docs/spec/**/*.md`), `decision_source` (none; a markdown table file whose first column is the code; or a folder with one ADR file each, title from the first heading, status from a `Status:` line or frontmatter), `default_lease_minutes`, `archived_at`. Every entity below except `agent`'s name belongs to exactly one project. |
| **task** | `project_id`, `key` (`KIO-1`, `KIO-2`…, numbered per project), `title`, `body` (markdown), `status`, `rank` (fractional index for manual order), `milestone_id`, `labels[]`, `priority` (urgent/high/medium/low/none), `assignee` (an agent name or `founder`), `lease_expires_at`, `blocked_reason` (null = not blocked), `waiting_on_founder` (bool), `review_required` (default true), `branch`, `pr_url`, `commits[]`, `archived_at` |
| **criterion** | `task_id`, `position`, `text`, `checked`, `evidence` (text: a test name, a command and its output summary, a screenshot path), `checked_by` |
| **dependency** | `task_id` is blocked by `depends_on_task_id` (no cycles; reject them) |
| **ref** | `task_id`, `path` (relative to the workspace, e.g. `docs/spec/features/05-work.md`), `anchor` (heading slug, optional), `label` (`W.2 Create`, `D-242`) |
| **thread_entry** | `task_id`, `author`, `kind` (`comment`, `question`, `answer`, `note`, `review`), `body`, `resolved` (questions only) |
| **activity** | Append-only: `task_id`, `actor`, `action`, `before`, `after`, `at`. Every change writes one row, and nothing updates or deletes rows here. **This is the audit trail.** |
| **milestone** | `name` (`Slice`, `M0`, `M1`…), `position`, `description` |
| **label** | `name`, `color` (a token hue) |
| **agent** | `project_id`, `name`, `last_seen_at`, `current_task_id`. Rows are created when an agent first appears in a project; the same name in two projects is two rows. |
| **doc** | `root`, `path`, `title`, `content_hash`, `indexed_at`, plus `sections[]` (`anchor`, `heading`, `level`, `text_hash`) |
| **decision** | Parsed from the project's `decision_source`: `code` (`D-242`, `ADR-007`), `title`, `status`, `date`, `raw` (the table row or the ADR file path). For Kioku, the source is the table in `docs/spec/decisions.md` |
| **doc_comment** | `path`, `anchor`, `quote` (the selected text; optional), `body`, `kind` (`comment`, `change_request`, `question`), `status` (`open`/`resolved`), `author`, `replies[]`, `outdated` (computed) |

**Statuses:** `backlog` → `ready` → `in_progress` → `in_review` → `done`, plus `canceled`. Blocked and waiting-on-founder are flags shown on the card, not columns.

---

## 5. Rules (all in the service layer, each with a unit test)

1. **Atomic claim:** `claim_next` runs in one transaction. It picks the highest-ranked `ready`, unarchived task, optionally filtered by milestone or label, whose dependencies are all `done` and which isn't blocked or waiting. It then sets the status to `in_progress`, the assignee, and a lease of 30 minutes. Two agents calling it at once never get the same task.
2. **Lease:** any write by the assignee renews the lease. An expired lease shows "Stale — no update for N min" on the card and in the Agents strip. It is **not** released automatically: the founder can release it, or the same agent can resume.
3. **Ready means unblocked:** a task with unfinished dependencies can be in `ready`, but it can't be claimed. The card shows "Waiting on KIO-3".
4. **Submit for review:** this fails unless every criterion is checked with evidence. It moves the task to `in_review` with a summary entry. If `review_required` is false, the task goes straight to `done`.
5. **Review:**
   - "Approve" moves the task to `done`.
   - "Request changes" moves it back to `in_progress` with a `review` entry, which the agent reads on its next `get_task`.
   - The reviewer must not be the assignee.
6. **Question:** `ask` adds a `question` entry and sets `waiting_on_founder`. An answer from the founder clears the flag and resolves the question. The task stays with its agent.
7. **Founder overrides:** in the UI, the founder can make any change (move anywhere, uncheck, edit, archive), and every override is logged in the activity log.
8. **Deletion:** tasks are archived, never hard-deleted.
9. **Project isolation:**
   - Every read and write is scoped to one project.
   - Dependencies, refs and doc comments never cross projects; a cross-project dependency is rejected.
   - An MCP session is bound to the project in its URL: it can't read or change another project's tasks.
   - Archiving a project hides it from the switcher and makes its MCP endpoint refuse writes.
10. **Doc anchors:** a doc comment is **outdated** when its section's anchor no longer exists, or when its quote no longer appears in that section. Outdated comments stay visible with a badge; they're never dropped.

---

## 6. Screens

**Shell:** a project switcher at the top of the sidebar, then Board, List, Inbox, Docs, Decisions and Settings, plus a topbar with search (Ctrl K) and the theme toggle.
- **Project URLs:** every project screen lives under `/p/<slug>/…`.
- **Last project:** the app opens the last project used.
- **Search:** Ctrl K searches the current project and offers a switch to another project.
- **Agents strip** in the topbar: each agent's name, current task key and last-seen time, with stale ones in red. It answers "what's happening right now" at a glance.
- **Tab title count** of items waiting on the founder.

**Board:**
- Columns are the statuses, with drag, keyboard moves and a "Move to" menu, and manual order inside a column.
- Filters (milestone, label, assignee, priority, flags) and their state live in the URL.
- **Card:** key, title, labels, priority glyph, assignee avatar (agents and the founder look different), criteria progress `3/5`, and badges for blocked, waiting on founder, stale and dependency.
- **Milestone progress bar** above the board.

**List:** the same data as a dense, sortable table (DESIGN.md list pattern), with bulk select for status, milestone, label and archive.

**Task detail:** a side sheet, with a full page at `/p/<slug>/t/KIO-12`.
- Title and body (markdown, editable).
- **Criteria checklist** with evidence shown under each item.
- **Refs:** each one expands to an inline preview of the referenced doc section and links to it in Docs.
- **Dependencies** and properties.
- One **timeline** that merges thread entries and activity, filterable by type.
- A composer for the founder's comments and answers.
- Review buttons when the task is `in_review`.

**Inbox (the founder's queue):**
- Open questions, tasks in review, blocked tasks, stale leases, and replies on doc comments.
- **Scope:** defaults to **All projects**, with a project filter, because the founder's queue spans everything. Each row shows its project.
- **Switcher counts:** the project switcher shows each project's waiting count.
- Each row can be acted on in place (answer, approve, release).

**Docs:**
- **Layout:** the file tree from the configured roots on the left, the rendered markdown in the middle, and on the right the outline and that file's comments (open/resolved filter).
- **Commenting:** select text, or hover a heading, to comment; set the kind to comment, change request or question.
- **Comment actions:** each comment can be replied to, resolved, or turned into a task ("Make task" creates a task with a ref to that section).
- **Backlinks:** each section shows the tasks that reference it.
- **Live refresh:** when the file changes on disk, the page re-renders live and recomputes outdated badges.

**Decisions:**
- D-001… as a searchable table: code, title, status, date. Statuses "Accepted — refined by D-###" become links.
- Each row opens its full text, with a comment thread anchored to that decision.

**Settings:**
- Projects: create, rename, archive. Key prefix, doc roots and decision source are set per project, and a doc-roots preview shows the matched file count.
- An empty install shows "Create your first project" as its only action.
- Milestones and labels (create, rename, reorder, archive).
- Default lease length.
- Backup status.

---

## 7. MCP tools (for agents)

The project and the agent's identity both come from the MCP URL (`/mcp?project=kioku&agent=development`). Every tool works inside that project only, and every write records the agent's name. A URL with an unknown or archived project is refused when the agent connects.

| Tool | Does |
|---|---|
| `board_summary` | Counts per status and milestone, my current task, open questions |
| `list_tasks(filter)` / `get_task(key)` | `get_task` returns the body, criteria, refs, dependencies, unread review entries and answers |
| `claim_next(milestone?, label?)` | Rule 1. Returns the task, or "nothing claimable" with the reason (all blocked, waiting, or empty) |
| `update_task(key, fields)` | Branch, PR, commits, body notes |
| `add_note(key, text)` | Work-log entry, e.g. "ran tests, 42 passed" |
| `check_criterion(key, position, evidence)` | Ticks one criterion |
| `ask(key, question)` | Rule 6 |
| `submit_for_review(key, summary)` | Rule 4 |
| `review(key, verdict, notes)` | Rule 5, for reviewer agents |
| `release(key, reason)` / `block(key, reason)` | Hand back or flag |
| `create_tasks([...])` | Bulk create with criteria, refs, dependencies (by key or temporary id), milestone and labels |
| `read_doc(path, anchor?)` | Returns one section's text, so agents read only the spec they need |
| `list_doc_feedback(status?, path?)`, `reply_doc_comment`, `resolve_doc_comment` | For the `documentation` session |

---

## 8. Docker

- **`docker-compose.yml`:** one service built from a multi-stage Dockerfile (Next standalone output).
- **Mounts:**
  - A projects root, mounted read-only at `/projects`. Its host path comes from `PROJECTS_ROOT` in `.env`, default `../../..` (`D:\Projects`; widened from `D:\Projects\misc` on 2026-11-03 by migration `0003_projects_root_up_one`). Doc roots are relative to it. Another project elsewhere on disk means pointing `PROJECTS_ROOT` higher, with no code change.
  - A **named volume** for `/data` (SQLite). Don't put the database on a Windows bind mount, because WAL file locking is unreliable there.
  - `./backups`, mounted read-write.
- **Seed project:** on first start, if the database has no projects, create `kioku`:
  - key prefix `KIO`
  - doc roots `pms/docs/spec/**/*.md`, `pms/docs/plan/**/*.md`, `pms/docs/SPECIFICATION_TEMPLATE.md`, `pms/kioku/docs/**/*.md`
  - decision source: the table in `pms/docs/spec/decisions.md`

  Watch only the configured roots of unarchived projects, not the whole mount.
- **Backups:** on startup and daily, write `VACUUM INTO /backups/kanban-YYYYMMDD-HHmm.db` and keep the last 14. Settings shows the last backup time.
- **Health check** at `/api/health`.
- **No secrets** are needed, so there's no `.env`.
- **Connecting agents** (document this in the README):

  ```
  claude mcp add --transport http kanban "http://localhost:4400/mcp?project=kioku&agent=development"
  ```

---

## 9. Deliverables

1. The app in `kanban/`, started with `docker compose up -d --build`, opening at `http://localhost:4400`.
2. `README.md`: run, stop, back up, restore, and connect an agent.
3. `AGENT_PROTOCOL.md`: the loop a coding session follows, written so the `documentation` session can paste it into `kioku/CLAUDE.md`:
   1. Claim the next task.
   2. Read its refs with `read_doc`.
   3. Write tests first.
   4. Build.
   5. Tick each criterion with evidence.
   6. Ask instead of guessing.
   7. Submit for review.
   8. Repeat. Stop when `claim_next` returns nothing.
4. Tests:
   - Unit tests for every rule in §5: claim race (two concurrent claims), dependency gating, cycle rejection, submit refusal, reviewer ≠ assignee, the outdated-anchor check, and decision-row parsing against the real `decisions.md`.
   - One Playwright run covering: drag a card; answer a question; comment on a doc section and see it go outdated after the file changes.

## 10. Acceptance criteria (how the founder will judge it)

- ☐ `docker compose up -d --build` from a clean clone gives a working app. Data and comments survive `docker compose down && up`.
- ☐ Two MCP clients calling `claim_next` at the same time get different tasks.
- ☐ A change made over MCP appears on an open board within 1 second, with no refresh.
- ☐ Editing `docs/spec/features/05-work.md` on the host shows up in the Docs view within 5 seconds.
- ☐ Every task change is visible in its timeline with actor, before/after and time.
- ☐ Every drag has a keyboard and menu alternative; focus is visible; both themes pass contrast.
- ☐ Board, task sheet, Inbox and Docs follow the Quiet Workbench pack. Run the pack's audit (`AGENTS.snippet.md`, last line) against the board at ≥ 90% on-token.
- ☐ All 245 decision rows in `decisions.md` parse, and any row that fails to parse is listed in Settings rather than dropped.
- ☐ A second project, created in Settings and pointed at a different docs folder with an ADR-folder decision source, works end to end. Its tasks, docs, decisions and agents never show up in Kioku's views, and an MCP client bound to one project can't read the other's tasks.

## 11. Order

1. Service layer, schema, and rule tests.
2. MCP tools.
3. Board, task sheet and SSE.
4. Inbox.
5. Docs and decisions.
6. List, settings and backups.
7. Docker.
8. Playwright.

Report to `documentation` when steps 1–3 run in Docker, so task seeding can start early.

When this brief is ambiguous, choose the simpler option and note it in the README; don't ask. Ask `documentation` only if a choice would change §5 or §7.
