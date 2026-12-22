# Legacy Foundry v3: running all 2,186 test cases on this machine

Status: 2026-12-02. Step 1 (sections 6 to 8) is built under `D:\Projects\innovation\legacy_foundry\.qa\`; see section 6a for where the build differs from this plan. The founder's decisions are in section 2.

This plan is written to be handed to a new Claude session working in `D:\Projects\innovation\legacy_foundry`, so it carries its own context.

## 0. Context for a fresh session

- **The board.** The Kanban board (http://localhost:4400) holds the QA ledger for project `legacy-foundry`. Its code is in `D:\Projects\misc\pms\kanban`.
  - Read its `AGENT_PROTOCOL.md` section "Testing a product" before anything else. It covers runs, `claim_test`, `record_result`, blind verification, canaries and the release gate.
  - The whole reference is also served at http://localhost:4400/llms.txt.
- **Case keys** look like `LF-T541`. Cases can be exported per domain as Markdown at `http://localhost:4400/p/legacy-foundry/qa/export?what=cases&format=md&domain=<domain>`.
- **An agent's identity** is the `agent=` value in its MCP URL: `http://localhost:4400/mcp?project=legacy-foundry&agent=<name>`. The board refuses to let an agent verify a result it executed. A canary breach throws out that agent's unverified results.
- **Only the founder deploys the board.** If section 5 is built here, ask before deploying it.

## 1. What has to be run

Read from the live board:

| | Count |
|---|---|
| Active cases | 2,186 across 14 domains, 466 critical |
| `sets_up` links / journey steps | 201 / 211 |
| Canaries / runs so far | 0 / 0 |
| Verifications the board will ask for | about 850: every critical result, every fail, 20% of the other passes |

QA settings: GO at 90%, GO_WITH_KNOWN_ISSUES at 75%, sample rate 0.2.

The domains are product areas, not surfaces. A keyword pass splits the cases roughly into:
- backend API: about 1,100 cases (curl and a DB shell);
- admin web: about 640 cases (a browser);
- Android app: about 450 cases (an emulator).

Special needs, from keyword counts (they overlap):

| Need | Cases |
|---|---|
| Change global state, restart or misconfigure the backend, or depend on a cron tick | 188 |
| Payment or purchase | 146 |
| Proxy, throttling or blocked requests | 121 |
| Database shell | 80 |
| Real LLM or embedding calls | 62 |
| Email | 22 |
| Push notifications | 14 |

The 188 state-changing cases can't share a backend with workers running in parallel.

The cases use these fixture placeholders:
- base URLs: `{API}` (backend, e.g. http://localhost:8090), `{BASE}` and `{ADMIN}`;
- about 20 admin role accounts: `ADMIN-RW`, `ADMIN-FULL`, `ADMIN-READ`, `ADMIN-RUNNER`, `ADMIN-PROMPTS`, `ADMIN-CC`, `ADMIN-NONE`, `ADMIN-UR`, `ADMIN-CLONER`, `ADMIN-SET`, `ADMIN-CAP`, `ADMIN-AUTHOR`, `ADMIN-APPROVER`, `ADMIN-R`, `ADMIN-REVIEWER`, …;
- fresh users such as `F-QA` and `F-SW`.

Each case's preconditions say what the account needs.

The machine:
- i5-10400 with 6 cores and 12 threads, 32 GB RAM, Docker Desktop capped at 5.8 GB.
- Postgres with pgvector runs in the `pgvector` container on :5432. Java 21, Maven and psql are installed.
- The founder has adb and runs emulators from Android Studio.
- Checkouts:
  - `LegacyFoundryBackend` is on `upgrade/boot4`, not `v3`;
  - `legacy_foundry_admin` and `LegacyCouch` are on `v3`;
  - the `legacy_foundry` root is not a git repository.
- Backend env keys (see `.env.example`): `OPENAI_API_KEY`, `JWT_SECRET` and `DB_PASSWORD` are mandatory; `ONESIGNAL_REST_API_KEY` only when push is on.

## 2. Founder decisions (2026-12-02)

| | Decision |
|---|---|
| Environment | Local stack on this machine, built from pinned `v3` worktrees, with its own databases |
| Android | The founder starts the emulators from Android Studio; adb is available. Two emulators, Android 13 or newer (API 34 suggested) |
| Workers | Claude subscription. Sonnet executes and Opus verifies, so the two make different mistakes. One worker per lane in the pilot, then about 10 in total |
| Handover | Plan only. The founder hands this plan to a new session in the `legacy_foundry` directory |

## 3. Shape: a pool of headless workers, coordinated by the board

The board already does the coordinating a swarm needs:
- atomic, leased claims;
- setup cases first;
- blind verification by a different agent.

What's missing is many workers, each with its own identity and its own tools. So the swarm is not built inside one chat session:
- **Identity.** Subagents, agent teams and workflow agents that share one kanban connection are a single agent to the board. Nobody could verify anybody else's work, and one canary breach would throw out everyone's results.
- **Browser.** A Playwright MCP server serves one browser profile at a time, so workers sharing it fight over the same page.
- **Lifetime.** The app lane is days of work. A workflow or agent team lives inside one session.

Each worker is instead a `claude -p` process with its own MCP config:

```
claude -p --mcp-config .qa/workers/app-1.json --strict-mcp-config --model sonnet \
  --max-turns 400 --permission-mode dontAsk --output-format json "<contents of .qa/prompts/app.md>"
```

- A worker runs at most K cases (start with 6), then exits, so its context stays small. Anything it still holds goes back with `release_test`.
- `.qa/swarm.ps1` (section 8) keeps the slots filled until each lane is drained.
- The supervisor runs as a Claude background job, `claude --bg --exec "powershell -NoProfile -ExecutionPolicy Bypass -File .qa/swarm.ps1"`, so it shows in `claude agents` and `claude logs`. (`pwsh` is not installed on this machine; the scripts are written for Windows PowerShell 5.1.)
  - Check in the pilot that a long `--exec` job isn't stopped as idle; unattached idle sessions stop after about an hour.
  - If it is stopped, run the supervisor in a plain PowerShell window instead.
  - `--bg` can't be combined with `-p`, so the workers themselves are not background sessions.

Use a workflow (the Workflow tool) for one thing only: the triage in step 2. It's a bounded fan-out that returns structured data.

## 4. Lanes

| Lane | Cases (est.) | Tools in its MCP config | Workers after the pilot | Backend |
|---|---|---|---|---|
| `api` | ~1,000 | kanban only; curl, psql and `.qa/fx` through the shell | 3 | shared :8090 |
| `admin` | ~640 | kanban and Playwright MCP (`--isolated --headless`, own output dir) | 2 | shared :8090, admin :3000 |
| `app` | ~450 | kanban and mobile-mcp; adb in the shell; one emulator serial per worker | 2, kind `both` (below) | shared :8090 through 10.0.2.2 |
| `isolated` | ~190 | kanban and Playwright MCP; may restart or misconfigure its own backend | 1, kind `both` | own :8091 on database `lf_qa_iso` |
| verifiers for `api` and `admin` | part of ~850 | same as the lane; Opus | 1 each | as the lane |

**Verifiers:**
- A verifier calls `claim_verification` on the same `&lane=`, under its own agent name, e.g. `v-admin-1`. Verifiers start as soon as results exist.
- **Kind `both`** is for lanes whose tool can't be shared. An emulator can't take a second worker, and the isolated backend can't take a second worker restarting it. Each `both` slot keeps one identity per emulator or backend.
- Before every batch, the supervisor first runs a verify batch on Opus. The board never hands a worker its own results, so `app-1` verifies `app-2`'s work and the other way round. When that batch finds nothing to verify, it runs an exec batch on Sonnet.
- The isolated lane has one slot, so that slot alternates two identities, `iso-a` and `iso-b`. Each identity verifies the other's results, and its verify batches use the isolated lane's connection. Only one batch at a time touches :8091.
- About 10 workers run at once at peak.

## 5. Board changes (in `D:\Projects\misc\pms\kanban`)

**Status: built, tested and deployed to the live board on 2026-12-02** (backup `backups/kanban-pre-lanes.db`).

1. **Lanes.**
   - QA settings (`qa_config.settings`) hold `lanes: { <lane>: [case keys] }`. No migration was needed.
   - The MCP URL takes `&lane=<name>`. On such a connection, `claim_test` and `claim_verification` hand out only that lane's cases, and the tool descriptions say which lane the connection is bound to. A connection without `&lane=` sees every case.
   - **`set_qa_lanes({ lanes })`** exists only on a `&role=planner` connection. It replaces the whole map, so list every lane, including `api`. A case in no lane is only claimable by a connection without a lane. The tool rejects unknown keys and keys listed in two lanes, and returns the case count per lane.
2. **`release_test({ result, reason })`.** Any connection can call it. It hands back the caller's claimed execution or verification at once, and is logged as `qa.result.released`.
3. **Docs:** `AGENT_PROTOCOL.md` ("Lanes, for many workers at once") and `LLMS.md` describe both.
4. **Settings, no code, before the full run:**
   - project lease 90 minutes (Settings → the project → lease length), so slow app cases aren't claimed twice;
   - pop-ups off and browser notifications off (Settings → Notifications), because thousands of claims would flood the bell.
5. **Deploy, when the founder says so:**
   1. Back up first:
      ```
      docker exec -w /app kanban-kanban-1 node -e "new (require('better-sqlite3'))('/data/kanban.db').exec(\"VACUUM INTO '/backups/kanban-pre-lanes.db'\")"
      ```
   2. Check the backup's `integrity_check`.
   3. Run `docker compose up -d --build` in the kanban folder.
   4. Check `/api/health`.

## 6. Environment (local, build frozen)

Everything new lives in `D:\Projects\innovation\legacy_foundry\.qa\`.

- **Worktrees on the `v3` commits.** Development and defect fixes must never change the build under test.
  - `git -C LegacyFoundryBackend worktree add --detach ../.qa/build/backend <v3 sha>`, and the same for `admin` (`legacy_foundry_admin`) and `app` (`LegacyCouch`). (`worktree add … v3` is refused where `v3` is already checked out, as in the admin and app checkouts; a detached SHA is the pin anyway.)
  - Record the three short SHAs. The run's `build` is `backend <sha> · admin <sha> · app <sha>`.
  - The founder's `upgrade/boot4` checkout stays as it is.
- **Databases.** Create `lf_qa` and `lf_qa_iso` in the `pgvector` container. Flyway applies the migrations when each backend starts.
- **Backends.**
  - :8090 on `lf_qa`, shared by every lane except `isolated`.
  - :8091 on `lf_qa_iso`, for the isolated lane only. It's the backend that lane may stop, restart with a bad env or point at a cron tick.
  - Both use the dev profile and the env values from the founder's `.env`. Start them with `mvnw spring-boot:run` (or the built jar) in the worktree, logging to `.qa/logs/`.
- **Admin.** In the worktree, `npm ci`, then `next build`, then `next start -p 3000`, pointed at :8090. Don't use dev mode: it recompiles under load.
- **App.**
  - Build the `demoDebug` APK (`gradlew assembleDemoDebug`; package `com.oi.legacyfoundry.demo.debug`, the variant `google-services.json` registers) from the app worktree, with `BACKEND_URL=http://10.0.2.2:8090/` in the worktree's `local.properties` (Gradle reads it from there, not from the environment), and install it on every emulator with `adb -s <serial> install -r`. adb is at `E:\.android\platform-tools\adb.exe`, not on PATH.
  - Screen-size and font cases switch one emulator, instead of needing more of them:
    - `adb shell wm size 720x1280`;
    - `adb shell wm density 320`;
    - `adb shell settings put system font_scale 2.0`;
    - `wm size reset` afterwards.
- **`.qa/env.json`.** Holds:
  - the base URLs `{API}`, `{BASE}` and `{ADMIN}`;
  - the isolated backend's URL;
  - the psql connection strings;
  - the evidence root;
  - every seeded admin account (email, password, the permissions it holds).
- **`.qa/fx` (fixtures CLI).** This is the biggest per-case time saver.
  - ~~`fx seed` creates every admin role account once~~. The cases use about 100 account labels, and a label is defined per case (`ADM-T` holds different permissions in different cases), so a fixed seeded set can't serve them. As built: `fx seed` creates one bootstrap admin per backend (all permissions) and writes it into `env.json`; `fx admin --perms <keys>|all|none --label <L> --case <K>` creates a fresh admin per case with exactly the keys its preconditions name.
  - `fx user --plan <code> --credits <n> --onboarded --goal` creates a fresh user and prints JSON: email, password, id, token.
  - `fx token <email>` logs in and prints a token.
  - Every created name includes the worker and the case key (e.g. `qa+app-1-LF-T541-<n>@example.test`), so parallel workers never collide.
  - Use the backend's own APIs where they exist, and SQL like `scripts/seed_qa_coaching_users.sql` where they don't. Accept `--backend iso` for the isolated lane.
- **Evidence.** Stored in `.qa/evidence/run-<n>/<case-key>/`, with screenshots, request and response logs, and SQL output. The `evidence` field of `record_result` names those files and quotes the key lines.
- **`.qa/preflight.ps1`.** Checks before every run:
  - both backends answer;
  - the admin answers;
  - `adb devices` lists the expected serials, each with the APK installed;
  - `env.json` exists and every seeded account can log in;
  - the board is healthy;
  - the run that's about to be worked is open.

### 6a. As built, 2026-12-02 (step 1)

Build: `backend 5d0fc8b4 · admin c9b9ffa · app 08035cdc` (local `v3` = `origin/v3` in all three).

Where the plan was wrong or silent, and what was done:

| Topic | Finding | As built |
|---|---|---|
| Backend config | There is no backend `.env`. `application-dev.properties` is gitignored, so the worktree lacks it; the secrets are its `${VAR:fallback}` values | Copied the founder's `application-dev.properties` into the worktree. `.qa/backend.ps1 start\|stop\|restart main\|iso [--prop=value ...]` runs the jar with QA overrides as command-line args |
| Migrations | `db/migration/dev/` is gitignored (absent from the pinned commit). `staging/` holds the same 138 migrations | Flyway reads `classpath:db/migration/staging` |
| **Fresh DB (defect)** | v3 cannot migrate an empty database: staging V73 (and V74, V85, V87, V88) assert on `tool_prompts` rows that `ToolPromptSeeder` inserts at startup, after Flyway. Every existing environment already had them | Flyway SQL callbacks in `.qa/db-bootstrap/` (an extra location, not the build) insert the five rows as placeholders once the table exists, titled as V133 expects; `afterMigrate` drops any placeholder no migration rewrote, so the seeder creates it. All 138 apply from empty. File as a defect |
| Email | Dev config sends through the real Zoho account | Founder's decision: Mailpit container `lf-qa-mailpit` (:1025 SMTP, :8025 UI/API); `fx mail <address>` reads it |
| Uploads | Dev config writes to the Oracle bucket | Founder's decision: the backend's S3 provider against local rustfs (:9000), bucket `lf-qa`; keys read from the container at start, never written down |
| Redis | `spring-boot-starter-data-redis` is on the classpath but unused (cache is in-memory); `/actuator/health` was DOWN | `--management.health.redis.enabled=false` |
| Isolated admin | `NEXT_PUBLIC_API_URL` is baked in at build time, so :3000 can only talk to :8090 | Second worktree `build/admin-iso` built against :8091, served on :3001 (`.qa/admin.ps1 start main\|iso`) |
| Payments | OI Payments rejects the dev credentials at startup (401, "every payment on this instance will be refused") | Unchanged. Payment cases will fail or block until the founder supplies working sandbox credentials |
| Push | OneSignal is off in dev | Push-delivery cases are `blocked` (`NEEDS: push delivery`) |
| Logging | `AuthControllerImpl` logs full access and refresh tokens at INFO | Noted for a defect |
| Worker isolation | `--bare` would skip CLAUDE.md but forces API-key auth, so it can't run on the subscription | Workers run with `--setting-sources local --disable-slash-commands --tools Bash,Read,Write,Edit,Glob,Grep --permission-mode dontAsk` and an allow-list; the prompt overrides the workspace CLAUDE.md's task-board loop. cwd `.qa/work/<agent>/` |
| MCP versions | User config runs `@latest` | Pinned in `swarm.json`: `@playwright/mcp@0.0.86`, `@mobilenext/mobile-mcp@1.0.21` |
| `release_test` | A released case returns to the pool and the same worker, claiming by risk, takes it straight back | Workers release only when their tools break, then end the batch (`LANE_WAITING`). A case that can't run here is recorded `blocked` with `NEEDS:` or `WRONG_LANE:` notes; the gate's retest list carries it to a re-laned retest |
| Evidence | Executor and verifier of one case would share `<case-key>/` | `.qa/evidence/<run>/<case-key>/<agent>/` |
| Isolated lane and the app | The isolated slot has no emulator | App cases that change global state can't run in either lane as built; triage lists them |

## 7. Prompts (`.qa/prompts/`)

As built: two shared loops, `exec.md` and `verify.md`, plus one notes file per lane (`api.md`, `admin.md`, `app.md`, `isolated.md`). `swarm.ps1` composes them per identity into `.qa/workers/<agent>-<mode>.prompt.md`. Verify batches end with `VERIFY_EMPTY`, `VERIFY_WAITING`, `BATCH_DONE` or `NO_RUN`; every batch's second-to-last line is `CASES: <key>=<verdict>, …`, which the supervisor logs to `.qa/logs/metrics.jsonl` with minutes, turns and tokens.

**`<lane>.md` (executor). It states:**
- who the worker is (`agent` name, lane, emulator serial or browser);
- where `env.json`, `fx` and the evidence root are.

Then the loop, at most K times:
1. `claim_test`.
2. Read the case and its `sources`.
3. Prepare fixtures with `fx`.
4. Do every step exactly as written, against the lane's targets.
5. Save the evidence.
6. `record_result`:
   - `pass` needs evidence;
   - `fail` needs evidence plus notes on what actually happened (a defect task is filed);
   - `blocked` or `skipped` needs notes, e.g. "needs a Google Play sandbox account".

Rules:
- Never record what you expect, only what you saw.
- If a case can't be run in this lane, `release_test` it with the reason.
- Before exiting, `release_test` anything still held.
- The final line is one of:
  - `LANE_DRAINED` (`claim_test` said "Nothing to execute");
  - `LANE_WAITING` (pending cases are held by others or waiting on setup cases);
  - `BATCH_DONE`.

**`verify-<lane>.md` (verifier).** Same loop with `claim_verification` and `record_verification`. The case arrives blind. Run it from scratch with your own fresh fixtures, and never look at other agents' evidence folders.

## 8. Supervisor (`.qa/swarm.ps1`)

- Reads `.qa/swarm.json`: slots (agent names, lane, kind `exec`, `verify` or `both`, models, emulator serial), K, and the run number. A `both` slot runs a verify batch (Opus) before each exec batch (Sonnet). With two names, as in the isolated lane, it alternates them so neither verifies its own work.
- Writes one MCP config per slot into `.qa/workers/`:
  - the kanban URL with `agent=<name>&lane=<lane>`;
  - Playwright MCP with `--isolated --headless --output-dir .qa/evidence/...` for admin and isolated slots;
  - mobile-mcp for app slots.
- Keeps every slot running `claude -p`:
  - after `BATCH_DONE`, restart the slot at once;
  - after `LANE_WAITING`, wait 2 minutes;
  - after `LANE_DRAINED`, stop an exec slot. A verify slot waits until its lane's executors are drained and it gets nothing either, then stops;
  - on a usage-limit or API error exit, back off exponentially from 5 to 60 minutes, then retry.
- Logs each worker's JSON output to `.qa/logs/<slot>-<n>.json`. Keeps a one-line status file `.qa/status.txt` (slot, state, last case, cases done).
- Starts the app slots first, because the app lane is the critical path.
- Stops cleanly on Ctrl+C or `.qa/STOP`. Workers then release what they hold.

## 9. Steps

| # | Step | Done when |
|---|---|---|
| 1 | Build sections 6 to 8. Section 5 is already built and live | `preflight.ps1` is green and `tools/list` on a `&role=planner` connection shows `set_qa_lanes` |
| 2 | **Triage workflow**, about 9 agents with a schema, run in this session. Input: the per-domain Markdown exports. Each case gets a lane, its needs (llm, db, proxy, payment, email, push, cron, restart, global-setting), and `cantRunLocally: <reason>` or null. Any case that changes global state, restarts the backend or depends on a cron tick goes to `isolated`. Write the lanes with `set_qa_lanes` on a planner connection | the founder has reviewed the can't-run list and the lane counts |
| 3 | The founder marks about 2 canaries per lane, with known verdicts, on the Cases page | 8 canaries set |
| 4 | **Pilot.** `start_run` named "v3 pilot", with `cases` set to 10 per lane (mixed risk, including a setup chain). One `api` exec slot and one `api` verify slot, the same for `admin`, both `app` slots (they verify each other), and the isolated slot. Record minutes, turns and tokens per case per lane; tune the prompts, `fx` and K. Close the pilot | the per-lane numbers are written into section 10 |
| 5 | **Full run.** `start_run` named "v3 full", with every case and build = the three SHAs. Start the supervisor with the post-pilot slot counts | |
| 6 | Watch the Runs page, Release gate and bell. Defects arrive as tasks labelled `defect`. Coder agents fix them on `v3`, not in the frozen worktrees | |
| 7 | Close the run and read the gate. Move the worktrees to the fixed SHAs, rebuild, then `start_retest` with the new build | the gate is GO or GO_WITH_KNOWN_ISSUES |

## 10. Throughput: estimates to replace with pilot numbers

| Lane | Workers | Cases per hour | Duration |
|---|---|---|---|
| api | 3 | ~36 | ~28 h |
| admin | 2 | ~10 | ~64 h |
| isolated | 1 | ~4 | ~48 h |
| app | 2 | ~6 | ~75 h |

The app lane is the critical path, at about 3 days, and verification adds about 40%.

Levers, in order:
1. a third emulator, if RAM allows;
2. move a worker from a drained lane to the slowest one;
3. Opus on the app lane, if the pilot shows Sonnet retrying a lot;
4. scripted replays (adb or Playwright) of navigation many cases share.

## 11. Risks

- **Payment (146 cases).** They may need Google Play or provider sandbox accounts. Triage lists them; without sandboxes they end up blocked.
- **Usage limits.** About 10 parallel sessions on a subscription will hit them. The supervisor backs off; check in the pilot how hard it gets throttled.
- **Misclassified state changers.** A case that changes global state on the shared backend can flip other workers' results. Triage is conservative, and canaries and verification catch the drift.
- **Real LLM calls.** 62 cases make real OpenAI calls, which cost money and are slower.
- **The gate.** It stays RETEST until everything is executed and verified. That is by design.
