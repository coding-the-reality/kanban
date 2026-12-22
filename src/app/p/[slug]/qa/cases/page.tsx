import { CaseSheet } from "@/components/qa/case-sheet";
import { CasesView } from "@/components/qa/cases-view";
import { ExportMenu } from "@/components/qa/export-menu";
import { QaHeader, loadQa } from "@/components/qa/qa-header";
import type { QaCase } from "@/server/db/schema";
import { caseDetail, listCases } from "@/server/services/qa-cases";

export const dynamic = "force-dynamic";

const one = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : undefined);

export default async function CasesPage({ params, searchParams }: PageProps<"/p/[slug]/qa/cases">) {
  const { slug } = await params;
  const sp = await searchParams;
  const { project, summary, readOnly } = loadQa(slug);
  const filter = { domain: one(sp.domain), status: one(sp.status) as QaCase["status"] | undefined };
  const all = listCases(project, {}, true);
  const rows = filter.domain || filter.status ? listCases(project, filter, true) : all;
  const key = one(sp.case);
  let detail = null;
  try {
    detail = key ? caseDetail(project, key, true) : null;
  } catch {
    detail = null; // unknown key in the URL: just the list
  }
  const query = new URLSearchParams(Object.entries(filter).flatMap(([k, v]) => (v ? [[k, v]] : []))).toString();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <QaHeader slug={slug} title="Cases">
        <ExportMenu slug={slug} what="cases" query={query} />
      </QaHeader>
      <CasesView rows={rows} total={all.length} domains={summary.domains.map((d) => d.domain)} selected={detail?.key ?? null} />
      {detail && <CaseSheet slug={slug} c={detail} readOnly={readOnly} />}
    </div>
  );
}
