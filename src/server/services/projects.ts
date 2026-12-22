import path from "node:path";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { projects, type Project } from "../db/schema";
import { FOUNDER, fail, logActivity, read, write, type Actor, type Q } from "./core";

/** Doc roots and decision sources are relative to this (the read-only /projects mount in Docker). */
export function projectsRoot(): string {
  return path.resolve(/*turbopackIgnore: true*/ process.env.KANBAN_PROJECTS_ROOT ?? path.join(/*turbopackIgnore: true*/ process.cwd(), "..", "..", ".."));
}

export const KIOKU_SEED = {
  slug: "kioku",
  name: "Kioku",
  keyPrefix: "KIO",
  docRoots: ["misc/pms/docs/spec/**/*.md", "misc/pms/docs/plan/**/*.md", "misc/pms/docs/SPECIFICATION_TEMPLATE.md", "misc/pms/kioku/docs/**/*.md"],
  decisionSource: { type: "table" as const, path: "misc/pms/docs/spec/decisions.md" },
};

const relPath = z
  .string()
  .trim()
  .min(1)
  .transform((p) => p.replace(/\\/g, "/").replace(/^\.\//, ""))
  .refine((p) => !p.startsWith("/") && !/^[a-z]:/i.test(p) && !p.split("/").includes(".."), "Paths are relative to the projects root and can't leave it");

export const decisionSourceInput = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }),
  z.object({ type: z.literal("table"), path: relPath }),
  z.object({ type: z.literal("adr"), dir: relPath }),
]);

const projectFields = z.object({
  slug: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "Slug: lowercase letters, digits and dashes"),
  name: z.string().trim().min(1, "Name is required").max(80),
  keyPrefix: z.string().trim().regex(/^[A-Z]{2,5}$/, "Key prefix: 2–5 capital letters"),
  docRoots: z.array(relPath).max(50),
  decisionSource: decisionSourceInput,
  defaultLeaseMinutes: z.number().int().min(1).max(24 * 60),
  defaultReviewRequired: z.boolean(),
});

export const projectInput = projectFields.extend({
  docRoots: projectFields.shape.docRoots.default([]),
  decisionSource: projectFields.shape.decisionSource.default({ type: "none" }),
  defaultLeaseMinutes: projectFields.shape.defaultLeaseMinutes.default(30),
  defaultReviewRequired: projectFields.shape.defaultReviewRequired.default(true),
});

// Built from the fields without defaults: zod 4 fills defaults inside .partial(), so a patch like { archived: true } would reset the rest.
export const projectPatch = projectFields.omit({ slug: true }).partial().extend({ archived: z.boolean().optional(), messagesPaused: z.boolean().optional() });

export function listProjects(includeArchived = false, q: Q = read()): Project[] {
  return q
    .select()
    .from(projects)
    .orderBy(asc(projects.name))
    .all()
    .filter((p) => includeArchived || p.archivedAt == null);
}

export function projectBySlug(slug: string, q: Q = read()): Project {
  const p = q.select().from(projects).where(eq(projects.slug, slug)).get();
  if (!p) fail("not_found", `No project "${slug}"`);
  return p!;
}

/** For MCP and other writers: an archived project refuses (rule 9). */
export function activeProject(slug: string, q: Q = read()): Project {
  const p = projectBySlug(slug, q);
  if (p.archivedAt != null) fail("forbidden", `Project "${slug}" is archived`);
  return p;
}

function assertUnique(q: Q, input: { slug?: string; keyPrefix?: string }, selfId?: number): void {
  for (const p of q.select().from(projects).all()) {
    if (p.id === selfId) continue;
    if (input.slug && p.slug === input.slug) fail("conflict", `Slug "${input.slug}" is taken`);
    if (input.keyPrefix && p.keyPrefix === input.keyPrefix) fail("conflict", `Key prefix ${input.keyPrefix} is used by ${p.name}`);
  }
}

export function createProject(input: z.input<typeof projectInput>, actor: Actor = FOUNDER): Project {
  const r = projectInput.safeParse(input);
  if (!r.success) fail("invalid", r.error.issues[0]!.message);
  return write(
    (q) => {
      assertUnique(q, r.data!);
      const p = q.insert(projects).values(r.data!).returning().get();
      logActivity(q, p.id, null, actor, "project.created", null, r.data);
      return p;
    },
    [{ type: "settings" }],
  );
}

export function updateProject(slug: string, patch: z.input<typeof projectPatch>, actor: Actor = FOUNDER): Project {
  const r = projectPatch.safeParse(patch);
  if (!r.success) fail("invalid", r.error.issues[0]!.message);
  return write(
    (q) => {
      const p = projectBySlug(slug, q);
      const { archived, ...rest } = r.data!;
      assertUnique(q, rest, p.id);
      const set: Partial<Project> = { ...rest };
      if (archived !== undefined) set.archivedAt = archived ? (p.archivedAt ?? Date.now()) : null;
      const before = Object.fromEntries(Object.keys(set).map((k) => [k, p[k as keyof Project]]));
      q.update(projects).set(set).where(eq(projects.id, p.id)).run();
      logActivity(q, p.id, null, actor, archived ? "project.archived" : "project.updated", before, set);
      return projectBySlug(slug, q);
    },
    [{ type: "settings" }, { type: "tasks", project: slug }],
  );
}

/** First start: if there are no projects, create Kioku. */
export function seedIfEmpty(): Project | null {
  if (read().select({ id: projects.id }).from(projects).get()) return null;
  return createProject(KIOKU_SEED, "system");
}
