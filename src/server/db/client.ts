import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import fs from "node:fs";
import path from "node:path";
import * as schema from "./schema";

export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

const g = globalThis as unknown as { __kanbanDb?: Db };

export function dbPath(): string {
  return process.env.KANBAN_DB ?? path.join(process.cwd(), "data", "kanban.db");
}

export function openDb(file: string = dbPath()): Db {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema }) as Db;
  const migrationsFolder = process.env.KANBAN_MIGRATIONS ?? path.join(process.cwd(), "drizzle");
  migrate(db, { migrationsFolder });
  return db;
}

/** The process-wide connection (cached on globalThis so route bundles and instrumentation share it). */
export function db(): Db {
  if (!g.__kanbanDb) g.__kanbanDb = openDb();
  return g.__kanbanDb;
}

/** Tests swap in their own database. */
export function setDb(next: Db | undefined): void {
  g.__kanbanDb = next;
}
