import { QA_CASE_STATUSES, type QaCase } from "@/server/db/schema";
import { casesMarkdown, casesXlsx, exportCases, exportJourneys, journeysMarkdown, journeysXlsx } from "@/server/qa-export";
import { ServiceError } from "@/server/services/core";
import { projectBySlug } from "@/server/services/projects";

export const dynamic = "force-dynamic";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** GET ?what=cases|journeys&format=md|xlsx (cases also take &domain= and &status=, like the Cases page). */
export async function GET(req: Request, { params }: RouteContext<"/p/[slug]/qa/export">): Promise<Response> {
  const { slug } = await params;
  const sp = new URL(req.url).searchParams;
  const what = sp.get("what");
  const format = sp.get("format");
  const status = sp.get("status") || undefined;
  if ((what !== "cases" && what !== "journeys") || (format !== "md" && format !== "xlsx")) return Response.json({ error: "Use ?what=cases|journeys&format=md|xlsx" }, { status: 400 });
  if (status && !QA_CASE_STATUSES.includes(status as QaCase["status"])) return Response.json({ error: `Unknown status "${status}"` }, { status: 400 });
  let project;
  try {
    project = projectBySlug(slug);
  } catch (e) {
    if (e instanceof ServiceError) return Response.json({ error: e.message }, { status: e.status });
    throw e;
  }
  const filter = { domain: sp.get("domain") || undefined, status: status as QaCase["status"] | undefined };
  const day = new Date().toISOString().slice(0, 10);
  const name = `${slug}-${what === "cases" ? "test-cases" : "journeys"}${filter.domain ? `-${filter.domain}` : ""}-${day}.${format}`.replace(/[^\w.-]+/g, "-");
  const body =
    what === "cases"
      ? format === "md"
        ? casesMarkdown(project.name, exportCases(project, filter), filter)
        : await casesXlsx(exportCases(project, filter))
      : format === "md"
        ? journeysMarkdown(project.name, exportJourneys(project))
        : await journeysXlsx(exportJourneys(project));
  return new Response(typeof body === "string" ? body : new Uint8Array(body), {
    headers: { "content-type": format === "md" ? "text/markdown; charset=utf-8" : XLSX, "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" },
  });
}
