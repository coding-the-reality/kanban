"use client";

import Link from "next/link";
import { Avatar, relTime } from "@/components/kb";
import { cn } from "@/lib/utils";

export interface StripAgent {
  name: string;
  lastSeenAt: number;
  task: { key: string; title: string } | null;
  stale: boolean;
  staleMinutes: number;
}

/** "What's happening right now": each agent, its current task and last-seen time; stale ones in red. */
export function AgentsStrip({ agents, slug }: { agents: StripAgent[]; slug: string }) {
  if (!agents.length) return <span className="text-body-sm text-fg-tertiary">No agents connected yet</span>;
  const shown = agents.slice(0, 4);
  return (
    <ul aria-label="Agents" className="flex min-w-0 items-center gap-3">
      {shown.map((a) => (
        <li key={a.name} className="flex min-w-0 items-center gap-1.5 text-body-sm">
          <Avatar name={a.name} size={18} />
          <span className={cn("truncate font-medium", a.stale ? "text-danger" : "text-fg-primary")}>{a.name}</span>
          {a.task ? (
            <Link href={`/p/${slug}/board?task=${a.task.key}`} title={a.task.title} className={cn("font-mono text-[11px] hover:underline", a.stale ? "text-danger" : "text-fg-secondary")}>
              {a.task.key}
            </Link>
          ) : (
            <span className="text-fg-tertiary">idle</span>
          )}
          <span suppressHydrationWarning className={cn("whitespace-nowrap", a.stale ? "text-danger" : "text-fg-tertiary")} title={a.stale ? `Lease expired ${a.staleMinutes}m ago` : undefined}>
            {a.stale ? `stale ${a.staleMinutes}m` : relTime(a.lastSeenAt)}
          </span>
        </li>
      ))}
      {agents.length > shown.length && <li className="text-body-sm text-fg-tertiary">+{agents.length - shown.length}</li>}
    </ul>
  );
}
