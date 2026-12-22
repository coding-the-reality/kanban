import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { backupNow } from "@/server/services/backup";
import { getSettings } from "@/server/services/settings";
import { freshDb } from "./helpers";

describe("backups", () => {
  it("writes a VACUUM copy and records it without an error", () => {
    const dir = path.join(path.dirname(freshDb()), "backups");
    const file = backupNow(dir);
    expect(fs.existsSync(file)).toBe(true);
    const s = getSettings();
    expect(s.lastBackupFile).toBe(path.basename(file));
    expect(s.lastBackupError).toBeNull();
    expect(s.lastBackupAt).toBeTypeOf("number");
  });
});
