"use client";

import Link from "next/link";
import { X } from "lucide-react";
import { endWorkingAreaAction } from "@/app/actions";
import { Avatar, Badge, Button, absTime, relTime } from "@/components/kb";
import { useAction } from "@/components/use-action";
import type { WorkingArea } from "@/server/services/areas";

/** Which files each agent says it is changing. They warn each other; nothing is locked. */
export function WorkingAreas({ slug, areas, readOnly }: { slug: string; areas: WorkingArea[]; readOnly: boolean }) {
  const { run, pending } = useAction();
  return (
    <section aria-labelledby="working-areas" className="flex flex-col gap-2">
      <div className="flex items-baseline gap-2">
        <h2 id="working-areas" className="text-h2 text-fg-primary">
          Working areas
        </h2>
        <p className="text-body-sm text-fg-tertiary">{areas.length ? "Files agents say they are changing now" : "No agent has said which files it is changing"}</p>
      </div>
      {areas.length > 0 && (
        <ul aria-label="Working areas" className="flex flex-col overflow-hidden rounded-lg border border-border">
          {areas.map((a) => (
            <li key={a.agent} className="flex items-start gap-2.5 border-b border-border-subtle px-3 py-2.5 last:border-b-0">
              <Avatar name={a.agent} size={22} />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex items-baseline gap-2">
                  <span className="min-w-0 truncate text-body-medium text-fg-primary">{a.agent}</span>
                  {a.owner && <span className="shrink-0 text-body-sm text-fg-tertiary">{a.owner}&apos;s agent</span>}
                  {a.task && (
                    <Link href={`/p/${slug}/t/${a.task}`} className="shrink-0 font-mono text-[11px] text-fg-tertiary hover:underline">
                      {a.task}
                    </Link>
                  )}
                  <time className="ml-auto shrink-0 text-meta text-fg-tertiary" dateTime={new Date(a.since).toISOString()} title={`Ends ${absTime(a.expiresAt)} unless the agent keeps working`} suppressHydrationWarning>
                    {relTime(a.since)}
                  </time>
                </div>
                <p className="text-body-sm break-words text-fg-secondary">{a.reason}</p>
                <ul aria-label={`Files of ${a.agent}`} className="flex flex-wrap gap-1">
                  {a.paths.map((x) => (
                    <li key={x} className="max-w-full rounded-sm bg-surface-1 px-1.5 py-0.5 font-mono text-[11px] break-all text-fg-secondary">
                      {x === "." ? "the whole repo" : x}
                    </li>
                  ))}
                </ul>
                {a.overlaps.length > 0 && (
                  <p>
                    <Badge tone="warning">Same files as {a.overlaps.join(", ")}</Badge>
                  </p>
                )}
              </div>
              {!readOnly && (
                <Button size="icon-sm" variant="ghost" disabled={pending} aria-label={`End working area of ${a.agent}`} title="End this working area" onClick={() => run(() => endWorkingAreaAction(slug, a.agent), `Ended ${a.agent}'s working area`)}>
                  <X strokeWidth={1.5} />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
