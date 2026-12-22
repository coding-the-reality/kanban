import { MilestonesView, type MilestoneRow } from "@/components/milestones/milestones-view";
import { STATUSES, type Status } from "@/server/db/schema";
import { loadProject } from "@/server/load";
import { listMilestones } from "@/server/services/catalog";
import { listTasks } from "@/server/services/tasks";

export const dynamic = "force-dynamic";

/** Every milestone with its progress; ?m=<id> opens one in a sheet, ?m=new creates one. */
export default async function MilestonesPage({ params, searchParams }: PageProps<"/p/[slug]/milestones">) {
  const { slug } = await params;
  const sp = await searchParams;
  const project = loadProject(slug);
  const tasks = listTasks(project);
  const rows: MilestoneRow[] = listMilestones(project, true).map((m) => {
    const mine = tasks.filter((t) => t.milestone?.id === m.id);
    const counts = Object.fromEntries(STATUSES.map((s) => [s, mine.filter((t) => t.status === s).length])) as Record<Status, number>;
    return { id: m.id, name: m.name, description: m.description, archived: m.archivedAt != null, counts };
  });
  const open = typeof sp.m === "string" ? (sp.m === "new" ? "new" : (rows.find((r) => String(r.id) === sp.m) ?? null)) : null;
  const openTasks = open && open !== "new" ? tasks.filter((t) => t.milestone?.id === open.id).map((t) => ({ key: t.key, title: t.title, status: t.status })) : [];
  return <MilestonesView slug={slug} rows={rows} open={open} openTasks={openTasks} readOnly={project.archivedAt != null} />;
}
