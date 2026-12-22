import path from "node:path";
import picomatch from "picomatch";
import { and, eq } from "drizzle-orm";
import { docs } from "../db/schema";
import { fail, type Q } from "./core";

export const hasGlob = (s: string): boolean => /[*?[\]{}!]/.test(s);

/** The static directory in front of a glob (`pms/docs/spec/**\/*.md` -> `pms/docs/spec`). */
export function globBase(glob: string): string {
  const parts = glob.split("/");
  const i = parts.findIndex(hasGlob);
  return i === -1 ? path.posix.dirname(glob) : parts.slice(0, i).join("/") || ".";
}

/** A root without glob characters that names a directory matches everything below it. */
function rootMatcher(root: string): (rel: string) => boolean {
  if (hasGlob(root)) return picomatch(root);
  return (rel) => rel === root || rel.startsWith(`${root.replace(/\/$/, "")}/`);
}

export function matchesRoots(rel: string, roots: string[]): string | null {
  return roots.find((r) => rootMatcher(r)(rel)) ?? null;
}

export function normalizeRel(rel: string): string {
  const norm = path.posix.normalize(rel.trim().replace(/\\/g, "/").replace(/^\.\//, ""));
  if (norm.startsWith("..") || path.posix.isAbsolute(norm) || /^[a-z]:/i.test(norm)) fail("invalid", "Paths are relative to the projects root");
  return norm;
}

/**
 * Resolves a doc path inside one project (rule 9). Accepts the canonical path (`pms/docs/spec/x.md`)
 * or a unique suffix of an indexed doc (`docs/spec/x.md`), so agents can use repo-relative paths.
 */
export function resolveDocPath(q: Q, project: { id: number; docRoots: string[] }, rel: string): string {
  const p = normalizeRel(rel);
  const indexed = q.select({ path: docs.path }).from(docs).where(eq(docs.projectId, project.id)).all().map((d) => d.path);
  if (indexed.includes(p)) return p;
  const bySuffix = indexed.filter((d) => d.endsWith(`/${p}`));
  if (bySuffix.length === 1) return bySuffix[0]!;
  if (bySuffix.length > 1) fail("invalid", `"${p}" is ambiguous: ${bySuffix.join(", ")}`);
  if (matchesRoots(p, project.docRoots)) return p;
  return fail("invalid", `"${p}" isn't in this project's doc roots`);
}

export function isIndexed(q: Q, projectId: number, rel: string): boolean {
  return !!q.select({ p: docs.path }).from(docs).where(and(eq(docs.projectId, projectId), eq(docs.path, rel))).get();
}
