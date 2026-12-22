"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Check, ChevronsUpDown, FileText, Flag, Inbox, KeyRound, ListTodo, MessagesSquare, Scale, Settings, ShieldCheck, SquareKanban, Workflow } from "lucide-react";
import { Avatar } from "@/components/kb";
import { useMe } from "./me";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export interface SwitcherProject {
  slug: string;
  name: string;
  keyPrefix: string;
  waiting: number;
}

export const NAV: { href: string; label: string; icon: React.ElementType; children?: { href: string; label: string }[] }[] = [
  { href: "board", label: "Board", icon: SquareKanban },
  { href: "list", label: "List", icon: ListTodo },
  { href: "graph", label: "Graph", icon: Workflow },
  { href: "milestones", label: "Milestones", icon: Flag },
  {
    href: "qa",
    label: "QA",
    icon: ShieldCheck,
    children: [
      { href: "qa/gate", label: "Release gate" },
      { href: "qa/atlas", label: "Atlas" },
      { href: "qa/cases", label: "Cases" },
      { href: "qa/journeys", label: "Journeys" },
      { href: "qa/runs", label: "Runs" },
    ],
  },
  { href: "inbox", label: "Inbox", icon: Inbox },
  { href: "messages", label: "Messages", icon: MessagesSquare },
  { href: "docs", label: "Docs", icon: FileText },
  { href: "decisions", label: "Decisions", icon: Scale },
  { href: "settings", label: "Settings", icon: Settings },
];

export function ProjectTile({ prefix, size = 22 }: { prefix: string; size?: 22 | 28 }) {
  return (
    <span style={{ width: size, height: size }} className="inline-flex shrink-0 items-center justify-center rounded-md bg-accent-tint font-mono text-[11px] font-semibold text-accent-tint-fg">
      {prefix.slice(0, 2)}
    </span>
  );
}

function Count({ n }: { n: number }) {
  if (!n) return null;
  return <span className="ml-auto min-w-[18px] rounded-full bg-action px-1 text-center text-[11px] leading-[18px] font-semibold text-action-fg">{n}</span>;
}

export function Sidebar({ projects, current, inboxCount }: { projects: SwitcherProject[]; current: SwitcherProject; inboxCount: number }) {
  const pathname = usePathname();
  const me = useMe();
  React.useEffect(() => {
    document.cookie = `kb_project=${current.slug}; path=/; max-age=31536000; samesite=lax`;
  }, [current.slug]);
  return (
    <aside className="sticky top-0 flex h-screen w-(--sidebar-w) shrink-0 flex-col border-r border-border bg-surface-1">
      <div className="p-2">
        <DropdownMenu>
          <DropdownMenuTrigger className="flex h-[34px] w-full items-center gap-2 rounded-md px-2 text-left transition-colors duration-[140ms] hover:bg-surface-2/60 data-[state=open]:bg-surface-2/60">
            <ProjectTile prefix={current.keyPrefix} />
            <span className="min-w-0 flex-1 truncate text-body-lg font-medium text-fg-primary">{current.name}</span>
            <ChevronsUpDown className="size-3.5 text-fg-tertiary" strokeWidth={1.5} />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-[236px]">
            <DropdownMenuLabel>Projects</DropdownMenuLabel>
            {projects.map((p) => (
              <DropdownMenuItem key={p.slug} asChild>
                <Link href={`/p/${p.slug}/board`}>
                  <ProjectTile prefix={p.keyPrefix} />
                  <span className="min-w-0 flex-1 truncate">{p.name}</span>
                  {p.waiting > 0 && <span className="text-meta text-fg-tertiary" aria-label={`${p.waiting} waiting on you`}>{p.waiting}</span>}
                  {p.slug === current.slug && <Check strokeWidth={1.5} />}
                </Link>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <nav aria-label="Project" className="flex flex-1 flex-col gap-px overflow-y-auto px-2">
        {NAV.map(({ href, label, icon: Icon, children }) => {
          const to = `/p/${current.slug}/${href}`;
          const inside = pathname === to || pathname.startsWith(`${to}/`);
          // a section with sub-pages marks the sub-page as current, not itself
          const on = inside && !children;
          return (
            <React.Fragment key={href}>
              <Link
                href={children ? `/p/${current.slug}/${children[0]!.href}` : to}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "flex h-[30px] items-center gap-2 rounded-md px-2 text-body-lg font-[450] text-fg-secondary transition-colors duration-[140ms] hover:bg-surface-2/60",
                  on && "bg-canvas text-fg-primary elev-sm hover:bg-canvas",
                  inside && children && "text-fg-primary",
                )}
              >
                <Icon className={cn("size-4", inside ? "text-fg-primary" : "text-fg-tertiary")} strokeWidth={1.5} />
                {label}
                {href === "inbox" && <Count n={inboxCount} />}
              </Link>
              {children?.map((c) => {
                const sub = `/p/${current.slug}/${c.href}`;
                const subOn = pathname === sub || pathname.startsWith(`${sub}/`);
                return (
                  <Link
                    key={c.href}
                    href={sub}
                    aria-current={subOn ? "page" : undefined}
                    className={cn(
                      "ml-[26px] flex h-[28px] items-center rounded-md px-2 text-body font-[450] text-fg-secondary transition-colors duration-[140ms] hover:bg-surface-2/60",
                      subOn && "bg-canvas text-fg-primary elev-sm hover:bg-canvas",
                    )}
                  >
                    {c.label}
                  </Link>
                );
              })}
            </React.Fragment>
          );
        })}
      </nav>
      {me.auth && (
        <div className="border-t border-border p-2">
          <Link href="/account" className="flex h-[34px] items-center gap-2 rounded-md px-2 text-body-lg text-fg-secondary transition-colors duration-[140ms] hover:bg-surface-2/60">
            <Avatar name={me.name} size={20} />
            <span className="min-w-0 flex-1 truncate">{me.name}</span>
            <KeyRound className="size-4 text-fg-tertiary" strokeWidth={1.5} aria-label="Account and devices" />
          </Link>
        </div>
      )}
    </aside>
  );
}
