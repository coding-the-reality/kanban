import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect } from "vitest";
import { openDb, setDb } from "@/server/db/client";
import type { Project } from "@/server/db/schema";
import { ServiceError } from "@/server/services/core";
import { createProject } from "@/server/services/projects";

/** A fresh, migrated database in a temp dir, installed as the process connection. */
export function freshDb(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-test-"));
  const file = path.join(dir, "kanban.db");
  setDb(openDb(file));
  return file;
}

export function makeProject(slug = "test", keyPrefix = "KT", extra: Partial<Parameters<typeof createProject>[0]> = {}): Project {
  return createProject({ slug, name: slug, keyPrefix, ...extra });
}

export function expectError(fn: () => unknown, code: ServiceError["code"], message?: RegExp): void {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ServiceError);
    expect((e as ServiceError).code).toBe(code);
    if (message) expect((e as ServiceError).message).toMatch(message);
    return;
  }
  throw new Error("expected a ServiceError");
}
