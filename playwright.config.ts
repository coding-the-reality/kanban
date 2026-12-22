import path from "node:path";
import { defineConfig } from "@playwright/test";
import { PROJECTS_ROOT, RUN_DIR, resetFixture } from "./e2e/fixture";

const PORT = 4420;

// The web server starts before globalSetup, so the fixture is built here; workers re-load this file and must not wipe it.
if (!process.env.TEST_WORKER_INDEX) resetFixture();

export default defineConfig({
  testDir: "e2e",
  // Outside the project: next dev recompiles (and reloads the page) on any write under its root, traces included.
  outputDir: path.join(RUN_DIR, "results"),
  workers: 1, // the tests share one board
  timeout: 90_000,
  expect: { timeout: 15_000 },
  // Next dev only serves its client assets to localhost, not 127.0.0.1.
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  webServer: {
    command: `npx next dev -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      KANBAN_DB: path.join(RUN_DIR, "kanban.db"),
      KANBAN_BACKUPS: path.join(RUN_DIR, "backups"),
      KANBAN_BACKUP_ON_START: "0",
      KANBAN_PROJECTS_ROOT: PROJECTS_ROOT,
    },
  },
});
