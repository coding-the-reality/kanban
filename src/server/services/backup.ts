import fs from "node:fs";
import path from "node:path";
import { db } from "../db/client";
import { recordBackup } from "./settings";

export const KEEP_BACKUPS = 14;

export function backupDir(): string {
  return process.env.KANBAN_BACKUPS ?? path.join(process.cwd(), "backups");
}

const stamp = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
};

/** VACUUM INTO a timestamped file, then keep only the newest KEEP_BACKUPS. */
export function backupNow(dir: string = backupDir()): string {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `kanban-${stamp(new Date())}.db`);
    fs.rmSync(file, { force: true }); // VACUUM INTO refuses to overwrite (two backups in one minute)
    db().$client.prepare("VACUUM INTO ?").run(file);
    const old = fs
      .readdirSync(/*turbopackIgnore: true*/ dir)
      .filter((f) => /^kanban-\d{8}-\d{4}\.db$/.test(f))
      .sort()
      .reverse()
      .slice(KEEP_BACKUPS);
    for (const f of old) fs.rmSync(path.join(/*turbopackIgnore: true*/ dir, f), { force: true });
    recordBackup(path.basename(file), null);
    return file;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[kanban] backup failed:", message);
    recordBackup(null, message);
    throw e;
  }
}
