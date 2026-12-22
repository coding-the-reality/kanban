import { QaHeader, loadQa } from "@/components/qa/qa-header";
import { RunsView } from "@/components/qa/runs-view";
import { read } from "@/server/services/core";
import { listRuns, resultRows, runByNumber } from "@/server/services/qa-runs";

export const dynamic = "force-dynamic";

export default async function RunsPage({ params, searchParams }: PageProps<"/p/[slug]/qa/runs">) {
  const { slug } = await params;
  const sp = await searchParams;
  const { project, readOnly } = loadQa(slug);
  const runNo = typeof sp.run === "string" ? Number(sp.run) : undefined;
  const runs = listRuns(project);
  const selected = runs.find((r) => r.number === runNo) ?? runs[0] ?? null;
  const q = read();
  const rows = selected ? resultRows(q, project, runByNumber(q, project, selected.number)!, true) : [];
  return (
    <div className="flex flex-col">
      <QaHeader slug={slug} title="Runs" />
      <RunsView slug={slug} runs={runs} selected={selected} rows={rows} openRun={runs.find((r) => r.status === "open")?.number ?? null} readOnly={readOnly} />
    </div>
  );
}
