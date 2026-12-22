import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { CreateFirstProject } from "@/components/create-first-project";
import { listProjects } from "@/server/services/projects";

export const dynamic = "force-dynamic";

/** Opens the last project used (cookie), else the first one; an empty install offers only "Create your first project". */
export default async function Home() {
  const projects = listProjects();
  if (projects.length) {
    const last = (await cookies()).get("kb_project")?.value;
    const target = projects.find((p) => p.slug === last) ?? projects[0]!;
    redirect(`/p/${target.slug}/board`);
  }
  return (
    <main className="min-h-screen px-[38px] pt-6">
      <CreateFirstProject />
    </main>
  );
}
