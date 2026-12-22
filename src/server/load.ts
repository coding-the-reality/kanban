import { notFound } from "next/navigation";
import type { Project } from "./db/schema";
import { ServiceError } from "./services/core";
import { projectBySlug } from "./services/projects";

/** Page helper: an unknown project slug is a 404, not a crash. */
export function loadProject(slug: string): Project {
  try {
    return projectBySlug(slug);
  } catch (e) {
    if (e instanceof ServiceError && e.code === "not_found") notFound();
    throw e;
  }
}
