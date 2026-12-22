import { GraphView } from "@/components/graph/graph-view";
import type { GraphTask } from "@/components/graph/layout";
import { TaskSheet } from "@/components/task/task-sheet";
import { loadProject } from "@/server/load";
import { listMilestones } from "@/server/services/catalog";
import { listDependencyLinks, listTasks } from "@/server/services/tasks";
import { loadTaskForSheet } from "@/server/task-view";

export const dynamic = "force-dynamic";

export default async function GraphPage({ params, searchParams }: PageProps<"/p/[slug]/graph">) {
  const { slug } = await params;
  const sp = await searchParams;
  const project = loadProject(slug);
  const tasks: GraphTask[] = listTasks(project).map((t) => ({
    key: t.key,
    n: Number(t.key.slice(t.key.lastIndexOf("-") + 1)),
    title: t.title,
    status: t.status,
    priority: t.priority,
    assignee: t.assignee,
    milestoneId: t.milestone?.id ?? null,
    blocked: t.blockedReason,
    waitingOnFounder: t.waitingOnFounder,
    waitingOn: t.waitingOn.length,
  }));
  const assignees = [...new Set(tasks.flatMap((t) => (t.assignee ? [t.assignee] : [])))].sort();
  const taskKey = typeof sp.task === "string" ? sp.task : undefined;
  return (
    <>
      <GraphView tasks={tasks} links={listDependencyLinks(project)} milestones={listMilestones(project).map((m) => ({ id: m.id, name: m.name }))} assignees={assignees} />
      {taskKey && <TaskSheet slug={slug} view={loadTaskForSheet(project, taskKey)} readOnly={project.archivedAt != null} />}
    </>
  );
}
