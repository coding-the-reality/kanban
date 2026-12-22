import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** A throwaway projects root and database, so e2e runs never touch real docs or the live board. */
export const RUN_DIR = path.join(os.tmpdir(), "kanban-e2e");
export const PROJECTS_ROOT = path.join(RUN_DIR, "projects");
export const DOC_REL = "misc/pms/docs/spec/test.md";
export const DOC_FILE = path.join(PROJECTS_ROOT, DOC_REL);

export const DOC = `# Test spec

## Sync policy

Last write wins for every field.

## Export

CSV only.
`;

export function resetFixture(): void {
  fs.rmSync(RUN_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(DOC_FILE), { recursive: true });
  fs.writeFileSync(DOC_FILE, DOC);
}
