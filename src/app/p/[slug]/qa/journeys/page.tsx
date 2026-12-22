import { CaseSheet } from "@/components/qa/case-sheet";
import { ExportMenu } from "@/components/qa/export-menu";
import { JourneysView } from "@/components/qa/journeys-view";
import { QaHeader, loadQa } from "@/components/qa/qa-header";
import { caseDetail, listJourneys } from "@/server/services/qa-cases";

export const dynamic = "force-dynamic";

export default async function JourneysPage({ params, searchParams }: PageProps<"/p/[slug]/qa/journeys">) {
  const { slug } = await params;
  const sp = await searchParams;
  const { project, readOnly } = loadQa(slug);
  const key = typeof sp.case === "string" && sp.case ? sp.case : undefined;
  let detail = null;
  try {
    detail = key ? caseDetail(project, key, true) : null;
  } catch {
    detail = null; // unknown key in the URL: just the list
  }
  const journeys = listJourneys(project);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <QaHeader slug={slug} title="Journeys">
        <span className="text-body-sm text-fg-tertiary">{journeys.length} journeys</span>
        <ExportMenu slug={slug} what="journeys" />
      </QaHeader>
      <JourneysView journeys={journeys} selected={detail?.key ?? null} />
      {detail && <CaseSheet slug={slug} c={detail} readOnly={readOnly} />}
    </div>
  );
}
