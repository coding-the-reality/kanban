import { InboxView } from "@/components/inbox/inbox-view";
import { loadProject } from "@/server/load";
import { inbox } from "@/server/services/inbox";
import { requireUser } from "@/server/session";
import { listProjects } from "@/server/services/projects";

export const dynamic = "force-dynamic";

/** The founder's queue. Defaults to all projects; ?project=<slug> narrows it. */
export default async function InboxPage({ params, searchParams }: PageProps<"/p/[slug]/inbox">) {
  const { slug } = await params;
  const sp = await searchParams;
  loadProject(slug);
  const me = await requireUser();
  const projects = listProjects().map((p) => ({ slug: p.slug, name: p.name, keyPrefix: p.keyPrefix }));
  const filter = typeof sp.project === "string" && projects.some((p) => p.slug === sp.project) ? sp.project : null;
  return <InboxView box={inbox(filter ?? undefined, me.username)} projects={projects} filter={filter} />;
}
