import { cache } from "react";
import { loadProject } from "@/server/load";
import { qaSummary } from "@/server/services/qa-gate";
import { VerdictPill } from "./shared";

/** One inventory sync and summary per request, shared by the header and the page that renders it. */
export const loadQa = cache((slug: string) => {
  const project = loadProject(slug);
  return { project, summary: qaSummary(project, true), readOnly: project.archivedAt != null };
});

/** The top of every QA page: its name, then the release verdict and how much is proven. */
export function QaHeader({ slug, title, children }: { slug: string; title: string; children?: React.ReactNode }) {
  const { summary } = loadQa(slug);
  return (
    <div className="flex h-[48px] shrink-0 items-center gap-3 px-6">
      <h1 className="text-h1 text-fg-primary">{title}</h1>
      <VerdictPill verdict={summary.verdict} />
      <span className="font-mono text-body-sm text-fg-tertiary">{summary.proven}% proven</span>
      {children && <div className="ml-auto flex items-center gap-2">{children}</div>}
    </div>
  );
}
