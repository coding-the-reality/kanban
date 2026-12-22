import Link from "next/link";
import { Archive } from "lucide-react";
import { BoardToolbar } from "@/components/board/toolbar";
import { ListView } from "@/components/list/list-view";
import { TaskSheet } from "@/components/task/task-sheet";
import { PRIORITIES, STATUSES } from "@/server/db/schema";
import { loadProject } from "@/server/load";
import { listAgents, listLabels, listMilestones } from "@/server/services/catalog";
import { listTasks } from "@/server/services/tasks";
import { FLAGS, filterFrom } from "@/server/task-filter";
import { loadTaskForSheet } from "@/server/task-view";
import { cn } from "@/lib/utils";
import { humanNames } from "@/server/services/core";

export const dynamic = "force-dynamic";

export default async function ListPage({ params, searchParams }: PageProps<"/p/[slug]/list">) {
  const { slug } = await params;
  const sp = await searchParams;
  const project = loadProject(slug);
  const archived = sp.archived === "1";
  const filter = filterFrom(sp);
  const all = listTasks(project, { archived });
  const tasks = listTasks(project, { ...filter, archived });
  const milestones = listMilestones(project);
  const labels = listLabels(project);
  const assignees = [...new Set([...humanNames(), ...listAgents(project).map((a) => a.name), ...all.flatMap((t) => (t.assignee ? [t.assignee] : []))])];
  const taskKey = typeof sp.task === "string" ? sp.task : undefined;
  const readOnly = project.archivedAt != null;

  // The archived toggle keeps the current filters.
  const toggled = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" && k !== "task" && k !== "archived" ? [[k, v]] : [])));
  if (!archived) toggled.set("archived", "1");
  const toggleHref = toggled.size ? `/p/${slug}/list?${toggled.toString()}` : `/p/${slug}/list`;

  return (
    <>
      <BoardToolbar
        slug={slug}
        title="List"
        readOnly={readOnly}
        filter={filter}
        shown={tasks.length}
        total={all.length}
        options={{ statuses: STATUSES, milestones: milestones.map((m) => m.name), labels: labels.map((l) => ({ name: l.name, color: l.color })), assignees, priorities: PRIORITIES, flags: FLAGS }}
        extra={
          <Link
            href={toggleHref}
            aria-pressed={archived}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-sm px-2 text-label-sm transition-colors duration-[140ms] [&_svg]:size-3.5",
              archived ? "border border-border-strong bg-canvas text-fg-primary" : "text-fg-secondary hover:bg-surface-1 hover:text-fg-primary",
            )}
          >
            <Archive strokeWidth={1.5} />
            Archived
          </Link>
        }
      />
      <ListView
        slug={slug}
        tasks={tasks}
        statuses={STATUSES}
        milestones={milestones.map((m) => ({ id: m.id, name: m.name }))}
        labels={labels.map((l) => ({ id: l.id, name: l.name, color: l.color }))}
        archived={archived}
        readOnly={readOnly}
        empty={!archived && all.length === 0}
      />
      {taskKey && <TaskSheet slug={slug} view={loadTaskForSheet(project, taskKey)} readOnly={readOnly} />}
    </>
  );
}
