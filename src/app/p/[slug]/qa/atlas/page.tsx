import { AtlasView } from "@/components/qa/atlas-view";
import { QaHeader, loadQa } from "@/components/qa/qa-header";
import { QA_DIMENSIONS, coverage } from "@/server/services/qa-inventory";

export const dynamic = "force-dynamic";

export default async function AtlasPage({ params, searchParams }: PageProps<"/p/[slug]/qa/atlas">) {
  const { slug } = await params;
  const sp = await searchParams;
  const { project, summary, readOnly } = loadQa(slug);
  const domain = (typeof sp.domain === "string" && sp.domain) || summary.domains.find((d) => d.open > 0)?.domain || summary.domains[0]?.domain || null;
  const dims = Object.fromEntries(Object.entries(QA_DIMENSIONS).map(([k, v]) => [k, v.label]));
  return (
    <div className="flex flex-col">
      <QaHeader slug={slug} title="Atlas" />
      <AtlasView slug={slug} summary={summary} items={coverage(project)} domain={domain} dimensions={dims} readOnly={readOnly} />
    </div>
  );
}
