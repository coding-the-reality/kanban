import { Board } from "@/components/board/board";
import { BoardToolbar } from "@/components/board/toolbar";
import { MilestoneProgress } from "@/components/board/milestone-progress";
import { TaskSheet } from "@/components/task/task-sheet";
import { PRIORITIES, STATUSES } from "@/server/db/schema";
import { loadProject } from "@/server/load";
import { listAgents, listLabels, listMilestones } from "@/server/services/catalog";
import { listTasks } from "@/server/services/tasks";
import { FLAGS, filterFrom, hasFilter } from "@/server/task-filter";
import { loadTaskForSheet } from "@/server/task-view";
import { humanNames } from "@/server/services/core";

export const dynamic = "force-dynamic";

export default async function BoardPage({ params, searchParams }: PageProps<"/p/[slug]/board">) {
  const { slug } = await params;
  const sp = await searchParams;
  const project = loadProject(slug);
  // the columns are the statuses, so a status filter doesn't apply here
  const filter = { ...filterFrom(sp), status: [] };
  const all = listTasks(project);
  const active = hasFilter(filter);
  const tasks = active ? listTasks(project, filter) : all;
  const milestones = listMilestones(project);
  const labels = listLabels(project);
  const agentNames = listAgents(project).map((a) => a.name);
  const assignees = [...new Set([...humanNames(), ...agentNames, ...all.flatMap((t) => (t.assignee ? [t.assignee] : []))])];
  const taskKey = typeof sp.task === "string" ? sp.task : undefined;
  const readOnly = project.archivedAt != null;

  return (
    <>
      <BoardToolbar
        slug={slug}
        readOnly={readOnly}
        filter={filter}
        shown={tasks.length}
        total={all.length}
        options={{ milestones: milestones.map((m) => m.name), labels: labels.map((l) => ({ name: l.name, color: l.color })), assignees, priorities: PRIORITIES, flags: FLAGS }}
      />
      <MilestoneProgress tasks={all} milestones={milestones.map((m) => ({ id: m.id, name: m.name }))} selected={filter.milestone ?? []} />
      <Board slug={slug} keyPrefix={project.keyPrefix} tasks={tasks} statuses={STATUSES} readOnly={readOnly} filtered={active} empty={all.length === 0} />
      {taskKey && <TaskSheet slug={slug} view={loadTaskForSheet(project, taskKey)} readOnly={readOnly} />}
    </>
  );
}
