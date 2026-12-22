import { eq } from "drizzle-orm";
import { settings } from "../db/schema";
import { read, write, type Q } from "./core";

/** App-wide bookkeeping. Lease length, doc roots and decision sources are per project (projects.ts). */
export interface AppSettings {
  lastBackupAt: number | null;
  lastBackupFile: string | null;
  lastBackupError: string | null;
}

const DEFAULTS: AppSettings = { lastBackupAt: null, lastBackupFile: null, lastBackupError: null };

export function getSettings(q: Q = read()): AppSettings {
  const stored = Object.fromEntries(q.select().from(settings).all().map((r) => [r.key, r.value]));
  return { ...DEFAULTS, ...stored } as AppSettings;
}

// The value column is NOT NULL; a null setting is stored as no row (DEFAULTS supply null).
function put(q: Q, key: keyof AppSettings, value: unknown): void {
  if (value == null) q.delete(settings).where(eq(settings.key, key)).run();
  else q.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
}

/** Internal bookkeeping, not a founder change, so it isn't in the activity log. */
export function recordBackup(file: string | null, error: string | null): void {
  write(
    (q) => {
      if (file) {
        put(q, "lastBackupAt", Date.now());
        put(q, "lastBackupFile", file);
      }
      put(q, "lastBackupError", error);
    },
    [{ type: "settings" }],
  );
}
