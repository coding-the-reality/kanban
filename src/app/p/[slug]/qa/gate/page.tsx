import { GateView } from "@/components/qa/gate-view";
import { QaHeader, loadQa } from "@/components/qa/qa-header";
import { read } from "@/server/services/core";
import { computeGate } from "@/server/services/qa-gate";
import { runByNumber } from "@/server/services/qa-runs";

export const dynamic = "force-dynamic";

export default async function GatePage({ params, searchParams }: PageProps<"/p/[slug]/qa/gate">) {
  const { slug } = await params;
  const sp = await searchParams;
  const { project, summary, readOnly } = loadQa(slug);
  const runNo = typeof sp.run === "string" ? Number(sp.run) : undefined;
  const latest = runByNumber(read(), project)?.number ?? null;
  return (
    <div className="flex flex-col">
      <QaHeader slug={slug} title="Release gate" />
      <GateView slug={slug} gate={computeGate(project, Number.isInteger(runNo) ? runNo : undefined)} latestRun={latest} openRun={summary.openRun?.number ?? null} readOnly={readOnly} />
    </div>
  );
}
