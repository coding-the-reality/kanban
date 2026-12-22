import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { STATUS_LABEL, StatusIcon } from "@/components/kb";
import { TaskDetail, TaskMenu } from "@/components/task/task-detail";
import { loadProject } from "@/server/load";
import { loadTaskForSheet } from "@/server/task-view";

export const dynamic = "force-dynamic";

/** Full-page task view at /p/<slug>/t/KIO-12. */
export default async function TaskPage({ params }: PageProps<"/p/[slug]/t/[key]">) {
  const { slug, key } = await params;
  const project = loadProject(slug);
  const view = loadTaskForSheet(project, decodeURIComponent(key));
  if (!view.ok) notFound();
  const readOnly = project.archivedAt != null;
  const { task } = view;
  return (
    <div className="overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[760px] flex-col gap-4 px-6 py-5">
        <nav className="flex items-center gap-2 text-body-sm text-fg-tertiary">
          <Link href={`/p/${slug}/board`} className="inline-flex items-center gap-1 rounded-sm px-1 hover:bg-surface-1 hover:text-fg-primary">
            <ChevronLeft className="size-3.5" strokeWidth={1.5} />
            Board
          </Link>
          <span>/</span>
          <StatusIcon status={task.status} />
          <span className="font-mono text-fg-secondary">{task.key}</span>
          <span className="sr-only">{STATUS_LABEL[task.status]}</span>
          <span className="ml-auto">
            <TaskMenu slug={slug} task={task} readOnly={readOnly} />
          </span>
        </nav>
        <TaskDetail slug={slug} task={task} threads={view.threads} options={view.options} readOnly={readOnly} />
      </div>
    </div>
  );
}
