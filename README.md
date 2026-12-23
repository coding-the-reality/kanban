# Kanban

A local, single-user task board for agent-driven development. Coding agents work it over MCP (claim a task, tick criteria with evidence, ask questions, submit for review). The founder watches the board, answers questions in the Inbox, reviews work, and comments on specs and decisions in Docs.

It runs at <http://localhost:4400>. There's no login, by design, so it only listens on 127.0.0.1.

## Run

```sh
docker compose up -d --build
```

Open <http://localhost:4400>. On first start, the board creates the `kioku` project (prefix `KIO`), which indexes the pms docs and the decision log.

- **Projects root.** Doc roots are paths relative to a projects root, mounted read-only at `/projects`. It defaults to `../../..` (`D:\Projects`), so a doc root looks like `misc/pms/docs/spec/**/*.md`. To use a different folder, set `PROJECTS_ROOT` in your shell or in an optional `.env` next to `docker-compose.yml`, e.g. `PROJECTS_ROOT=E:\Code`. No other settings or secrets are needed.
- **Data.** The SQLite database lives in the named volume `kanban_kanban-data`, not on a Windows bind mount, because WAL locking is unreliable there.
- **Health:** `GET /api/health` returns `{"ok":true}`. Docker uses it as the container health check.

## Stop

```sh
docker compose down
```

Data survives `down` and `up`. **`docker compose down -v` deletes the database volume.** Only use it if you mean to start from nothing.

## Connect an agent

Each Claude Code session connects with its project and its agent name in the URL:

```sh
claude mcp add --transport http kanban "http://localhost:4400/mcp?project=kioku&agent=development"
```

- `project` is the project's slug (see Settings → Projects). Every tool call is scoped to it: an agent bound to one project can't read or change another's tasks, docs or comments. Archived and unknown projects are refused.
- `agent` is the name shown on cards, in timelines and in the agents strip. Give each session its own name, e.g. `development` or `documentation`.

For a language model, <http://localhost:4400/llms.txt> serves one page with the features, the setup guide and the agent protocol ([LLMS.md](LLMS.md) + [SETUP_PROJECT.md](SETUP_PROJECT.md) + [AGENT_PROTOCOL.md](AGENT_PROTOCOL.md)). Point a session at it: "read http://localhost:4400/llms.txt and set up this repo on the board".

Agents on the same project can message each other from any computer: see the **Messages** page, which also shows which files each agent is changing, and "Talking to other agents" in the protocol. On a shared board, posting needs a device token, even during the rollout window below. Optional hooks let messages stop or wake an agent: see "Get told about messages" in [SETUP_PROJECT.md](SETUP_PROJECT.md).

The loop an agent follows is in [AGENT_PROTOCOL.md](AGENT_PROTOCOL.md). To put another repo on the board (create the project, connect its sessions, import a backlog), follow [SETUP_PROJECT.md](SETUP_PROJECT.md).

## Share the board (sign-in)

For a board colleagues reach through a tunnel, put this in `.env` and run `docker compose up -d`:

```sh
KANBAN_AUTH=required
KANBAN_SECRET=<32+ random characters, e.g. openssl rand -base64 48>
KANBAN_PUBLIC_URL=https://board.example.com
```

- First start: `docker compose logs kanban` prints a one-time link that sets the `founder` password. The founder is the admin.
- **Account** (bottom of the sidebar): your devices, and, for the admin, people. Inviting someone gives a link that works once for 7 days; the same button on an existing person resets their password. Disable stops their sign-in and their tokens at once.
- Everyone signed in can do what the founder can, under their own name.
- Agents need a device token, one per machine: Account → Add device prints the `claude mcp add ... --header "X-Board-Token: kbt_..."` line (`Authorization: Bearer` works too, unless a proxy in front uses Basic auth). Agents on that machine are named `<machine>-<role>` (`claude-pc-dev`); `&role=planner` needs a token made with Planner ticked.
- One person's machine names can't overlap another's: if you have `claude-pc`, nobody else can add `claude`, because its agents could then be called `claude-pc-dev`. A token made before this rule keeps working, except for agent names that belong to the other machine.
- Rolling out to agents already running: `KANBAN_TOKEN_GRACE_UNTIL=2026-12-11T12:00:00Z` lets `/mcp` and `/api/events?project=` calls that send no token through until then (a wrong token is still refused). Remove it once every script sends its token.
- Changing `KANBAN_SECRET` signs everyone out. A disabled person's open tab can still read pages until their cookie expires (7 days); every write, the live stream and agent calls stop immediately.

## Back up

- The board writes `backups/kanban-YYYYMMDD-HHmm.db` (a `VACUUM INTO` copy) on every start and once a day, and keeps the newest 14.
- **Settings → Backups → Back up now** writes one on demand. Settings also shows when the last backup ran, and its error if it failed.
- `./backups` on the host is mounted at `/backups`, so the files sit next to this README.

## Restore

Restoring replaces the whole database (every project) with the backup. If you might want the current state back, use **Back up now** first.

```sh
docker compose stop
docker compose run --rm --no-deps --entrypoint sh kanban -c \
  "cp /backups/kanban-YYYYMMDD-HHmm.db /data/kanban.db && rm -f /data/kanban.db-wal /data/kanban.db-shm"
docker compose start
```

Removing the `-wal` and `-shm` files matters: they belong to the old database and would otherwise be replayed on top of the restored one.

## Develop

```sh
npm ci
npx next dev -p 4410        # the container already uses 4400
npm test                    # unit tests: every rule in BRIEF §5, MCP scoping, docs, decisions, backups
npx playwright install chromium
npm run e2e                 # drag a card, answer a question, a doc comment goes outdated
npm run typecheck
```

| Variable | Default | Meaning |
| --- | --- | --- |
| `KANBAN_DB` | `./data/kanban.db` | SQLite file |
| `KANBAN_PROJECTS_ROOT` | `../../..` | Root that doc roots and decision sources are relative to |
| `KANBAN_BACKUPS` | `./backups` | Backup folder |
| `KANBAN_BACKUP_ON_START` | on | `0` skips the startup backup (tests do) |
| `KANBAN_MIGRATIONS` | `./drizzle` | Migrations folder |

Notes for development:

- **Open the dev server at `http://localhost:<port>`, not `127.0.0.1`.** Next dev only serves its client assets to `localhost`, so on 127.0.0.1 the page renders but never hydrates (buttons do nothing).
- **One `next dev` per folder.** `npm run e2e` starts its own on port 4420 with a throwaway database and projects root in the system temp folder. Stop any other dev server from this folder first.
- **Next dev recompiles and reloads the page on any write under this folder**, including logs and traces. That's why the e2e output goes to the temp folder.
- Design audit (Quiet Workbench pack), run from `D:\Projects\misc\pms`:

  ```sh
  node C:/Users/User/.claude/plugins/cache/sushmoyr-local/design-lab/1.0.0/scripts/audit.mjs http://127.0.0.1:4400/p/kioku/board --pack design-systems/gr8r-taskmanagement.vercel.app
  ```

## Choices made where the brief left room

The brief says to pick the simpler option and note it here.

- **UI writes use Next server actions** (`src/app/actions.ts`), not a separate RPC or REST API. Agents only write through MCP. Both call the same service layer, so the rules apply the same way.
- **No `.env` is required.** `PROJECTS_ROOT` is the only setting, and it has a default.
- **`claim_next` skips ready tasks assigned to someone else.** A task assigned to the calling agent is still claimable by it.
- **An ADR folder decision source isn't automatically a doc root.** Add the folder to the project's doc roots if you also want to read the ADRs in Docs. The Decisions view and decision comments work either way.
- **Missing doc roots are skipped, not errors.** The watcher re-arms when a project's roots or decision source change in Settings. If you create a missing folder later, save the project's settings (or restart) to start watching it.
- **Section comments without a quote go outdated only when the heading changes** (the anchor disappears). Comments on selected text go outdated when that text leaves its section (§5 rule 10).
- **Opening a doc-comment reply from the Inbox doesn't mark it read.** Use **Mark read** (or **Mark all replies read**) in the Inbox.
- **Design audit:** the audit script scores shadows at 0% on every page, including correct pack shadows (`elev-*`). Shadows are 10% of the score, so 90% is the ceiling. Inbox, Docs, Decisions and Settings score 90%, with everything except shadows at 100%. Board and List score 89%. The gap is the urgent priority glyph, a 14px red square with radius 3 and a 10px "!". That's exactly what the pack's DESIGN.md specifies, but its token set has no 3px radius or 10px size, so the audit counts it as off-token.
