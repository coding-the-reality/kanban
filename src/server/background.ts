import { db } from "./db/client";
import { expireAreas } from "./services/areas";
import { backupNow } from "./services/backup";
import { seedIfEmpty } from "./services/projects";
import { expireReviews } from "./services/workflow";
import { startWatcher } from "./watcher";

const DAY = 24 * 60 * 60 * 1000;
const g = globalThis as unknown as { __kanbanBackground?: boolean };

/** Migrate, index docs and watch them, back up on startup and daily. Runs once per process. */
export function startBackground(): void {
  if (g.__kanbanBackground) return;
  g.__kanbanBackground = true;
  db();
  seedIfEmpty();
  try {
    startWatcher();
  } catch (e) {
    console.error("[kanban] doc watcher failed to start:", e);
  }
  const backup = () => {
    try {
      backupNow();
    } catch {
      // already logged and shown in Settings
    }
  };
  if (process.env.KANBAN_BACKUP_ON_START !== "0") backup();
  setInterval(backup, DAY).unref();
  // frees reviews whose reviewer went quiet, which wakes the other reviewers' watchers
  setInterval(() => {
    try {
      expireReviews();
    } catch (e) {
      console.error("[kanban] expiring review claims failed:", e);
    }
    try {
      expireAreas();
    } catch (e) {
      console.error("[kanban] expiring working areas failed:", e);
    }
  }, 60_000).unref();
}
