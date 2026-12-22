import Link from "next/link";
import { Backups } from "@/components/settings/backups";
import { CatalogEditor, type CatalogItem } from "@/components/settings/catalog-editor";
import { ProjectForm, ProjectList, type ProjectSummary } from "@/components/settings/project-settings";
import { NotificationSettings } from "@/components/shell/notifications";
import { loadProject } from "@/server/load";
import { KEEP_BACKUPS, backupDir } from "@/server/services/backup";
import { LABEL_COLORS, listLabels } from "@/server/services/catalog";
import { listDecisions } from "@/server/services/docs";
import { listProjects } from "@/server/services/projects";
import { getSettings } from "@/server/services/settings";
import { listTasks } from "@/server/services/tasks";

export const dynamic = "force-dynamic";

const summary = (p: ProjectSummary): ProjectSummary => ({
  slug: p.slug,
  name: p.name,
  keyPrefix: p.keyPrefix,
  docRoots: p.docRoots,
  decisionSource: p.decisionSource,
  defaultLeaseMinutes: p.defaultLeaseMinutes,
  defaultReviewRequired: p.defaultReviewRequired,
  archivedAt: p.archivedAt,
});

function Section({ id, title, hint, children }: { id: string; title: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 border-t border-border-subtle pt-6 first:border-t-0 first:pt-0">
      <div className="flex flex-col gap-0.5">
        <h2 id={id} className="text-h2 text-fg-primary">
          {title}
        </h2>
        {hint && <p className="text-body-sm text-fg-tertiary">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

export default async function SettingsPage({ params }: PageProps<"/p/[slug]/settings">) {
  const { slug } = await params;
  const project = loadProject(slug);
  const readOnly = project.archivedAt != null;
  const tasks = listTasks(project);
  const labelUses = (id: number) => tasks.filter((t) => t.labels.some((l) => l.id === id)).length;
  const labels: CatalogItem[] = listLabels(project, true).map((l) => ({ id: l.id, name: l.name, color: l.color, archived: l.archivedAt != null, uses: labelUses(l.id) }));
  const { source, failures } = listDecisions(project);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="flex h-[48px] shrink-0 items-center px-6">
        <h1 className="text-h1 text-fg-primary">Settings</h1>
      </div>
      <div className="flex max-w-[760px] flex-col gap-6 px-6 pt-2 pb-12">
        <Section id="s-project" title={project.name} hint="Doc roots are folders or globs under the projects root. Changes reindex the docs.">
          <ProjectForm key={JSON.stringify(summary(project))} project={summary(project)} />
        </Section>

        <Section id="s-labels" title="Labels">
          <CatalogEditor slug={slug} kind="label" items={labels} colors={LABEL_COLORS} readOnly={readOnly} />
        </Section>

        <Section
          id="s-decisions"
          title="Decision source"
          hint={source.type === "none" ? "No decision source. Pick a table file or an ADR folder above." : `${source.type === "table" ? source.path : source.dir} · rows that didn't parse are listed here and skipped.`}
        >
          {source.type === "none" ? null : failures.length === 0 ? (
            <p className="text-body-sm text-fg-secondary">
              Every row parsed. <Link href={`/p/${slug}/decisions`} className="text-accent hover:underline">Open decisions</Link>
            </p>
          ) : (
            <ul className="flex flex-col rounded-lg border border-border">
              {failures.map((f, i) => (
                <li key={`${f.line}-${i}`} className="flex flex-col gap-0.5 border-b border-border-subtle px-3 py-2 last:border-b-0">
                  <span className="text-body-sm text-danger">
                    {f.line > 0 && <span className="mr-2 font-mono text-[11px] text-fg-tertiary">line {f.line}</span>}
                    {f.error}
                  </span>
                  <code className="truncate font-mono text-[11px] text-fg-secondary">{f.raw}</code>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section id="s-projects" title="Projects" hint="Each project has its own tasks, docs, decisions and agents. Agents connect with the URL on the right.">
          <ProjectList projects={listProjects(true).map(summary)} current={slug} />
        </Section>

        <Section id="s-notifications" title="Notifications" hint="Every change on any project's board, shown while the board is open. Saved in this browser.">
          <NotificationSettings />
        </Section>

        <Section id="s-backups" title="Backups">
          <Backups settings={getSettings()} dir={backupDir()} keep={KEEP_BACKUPS} />
        </Section>
      </div>
    </div>
  );
}
