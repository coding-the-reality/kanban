import { DecisionsView, type DecisionDetail } from "@/components/docs/decisions-view";
import { loadProject } from "@/server/load";
import { ServiceError } from "@/server/services/core";
import { decisionDetail, listDecisions } from "@/server/services/docs";

export const dynamic = "force-dynamic";

export default async function DecisionsPage({ params, searchParams }: PageProps<"/p/[slug]/decisions">) {
  const { slug } = await params;
  const sp = await searchParams;
  const project = loadProject(slug);
  const { source, rows, failures } = listDecisions(project);
  const code = typeof sp.d === "string" ? sp.d : null;

  let detail: DecisionDetail | null = null;
  if (code) {
    try {
      detail = { ok: true, code, ...decisionDetail(project, code) };
    } catch (e) {
      if (!(e instanceof ServiceError)) throw e;
      detail = { ok: false, code, error: e.message };
    }
  }
  return <DecisionsView slug={slug} rows={rows} failures={failures.length} hasSource={source.type !== "none"} detail={detail} readOnly={project.archivedAt != null} />;
}
