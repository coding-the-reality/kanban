import type { Metadata } from "next";
import { AgentsStrip } from "@/components/shell/agents-strip";
import { CommandPalette } from "@/components/shell/command-palette";
import { Live } from "@/components/shell/live";
import { MeProvider } from "@/components/shell/me";
import { NotificationBell } from "@/components/shell/notifications";
import { Sidebar } from "@/components/shell/sidebar";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { authRequired } from "@/server/auth-cookie";
import { loadProject } from "@/server/load";
import { listAgents } from "@/server/services/catalog";
import { humanNames } from "@/server/services/core";
import { inbox } from "@/server/services/inbox";
import { listProjects } from "@/server/services/projects";
import { requireUser, sessionUser } from "@/server/session";

export const dynamic = "force-dynamic";

/** Tab title carries the founder's waiting count (all projects), e.g. "(3) Kioku · Kanban". */
export async function generateMetadata({ params }: LayoutProps<"/p/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const project = loadProject(slug);
  const me = await sessionUser(); // the layout itself redirects when signed out
  const n = inbox(undefined, me?.username).count;
  return { title: `${n > 0 ? `(${n}) ` : ""}${project.name} · Kanban` };
}

export default async function ProjectLayout({ children, params }: LayoutProps<"/p/[slug]">) {
  const { slug } = await params;
  // the database check on every full page load; proxy.ts only verifies the cookie's signature
  const me = await requireUser();
  const project = loadProject(slug);
  const box = inbox(undefined, me.username);
  const switcher = listProjects().map((p) => ({ slug: p.slug, name: p.name, keyPrefix: p.keyPrefix, waiting: box.counts[p.slug] ?? 0 }));
  const current = { slug: project.slug, name: project.name, keyPrefix: project.keyPrefix, waiting: box.counts[project.slug] ?? 0 };
  return (
    // the viewport is the frame and main scrolls, so the board's columns can each scroll on their own
    <MeProvider me={{ name: me.username, admin: me.admin, auth: authRequired(), people: humanNames() }}>
      <div className="flex h-screen">
        <Live />
        <Sidebar projects={switcher.some((p) => p.slug === slug) ? switcher : [...switcher, current]} current={current} inboxCount={box.count} />
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="relative z-5 flex h-(--topbar-h) shrink-0 items-center gap-4 border-b border-border bg-canvas px-4">
            <div className="min-w-0 flex-1 overflow-hidden">
              <AgentsStrip agents={listAgents(project)} slug={project.slug} />
            </div>
            {project.archivedAt != null && <span className="text-body-sm text-warning-fg">Archived: read-only</span>}
            <CommandPalette slug={project.slug} projects={switcher} />
            <NotificationBell slug={project.slug} />
            <ThemeToggle />
          </header>
          <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">{children}</main>
        </div>
      </div>
    </MeProvider>
  );
}
