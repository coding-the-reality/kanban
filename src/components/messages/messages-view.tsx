"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { MessagesSquare, Pause, Play } from "lucide-react";
import { updateProjectAction } from "@/app/actions";
import type { WorkingArea } from "@/server/services/areas";
import type { Recipient, ThreadCard } from "@/server/services/messages";
import { Input, Select } from "@/components/form";
import { Button, EmptyState, ErrorState } from "@/components/kb";
import { useAction } from "@/components/use-action";
import { NewThread } from "./new-thread";
import { KIND_LABEL, ThreadRow } from "./thread-row";
import { ThreadSheet, type ThreadSheetView } from "./thread-sheet";
import { WorkingAreas } from "./working-areas";

interface Filter {
  kind?: string;
  status?: string;
  from?: string;
  task?: string;
  text?: string;
}

/** Every thread on the project, filtered by the URL, with the one in ?thread= open over it. */
export function MessagesView({
  slug,
  threads,
  error,
  limit,
  filter,
  open,
  names,
  areas,
  paused,
  readOnly,
}: {
  slug: string;
  threads: ThreadCard[];
  error: string | null;
  limit: number;
  filter: Filter;
  open?: ThreadSheetView;
  names: Recipient[];
  areas: WorkingArea[];
  paused: boolean;
  readOnly: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { run } = useAction();
  const hrefWith = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const qs = next.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  };
  const go = (patch: Record<string, string>) => router.replace(hrefWith(patch), { scroll: false });
  const filtered = Object.values(filter).some(Boolean);
  const senders = [...new Set([...names.filter((n) => n.kind !== "machine").map((n) => n.name), ...(filter.from ? [filter.from] : [])])];
  // on top while someone is working, out of the way otherwise
  const workingAreas = (
    <div className="py-2">
      <WorkingAreas slug={slug} areas={areas} readOnly={readOnly} />
    </div>
  );

  return (
    <div className="overflow-y-auto">
      <div className="flex min-h-[48px] flex-wrap items-center gap-2 px-6 py-2">
        <h1 className="mr-3 text-h1 text-fg-primary">Messages</h1>
        <Select aria-label="Kind" className="h-7 w-[120px]" value={filter.kind ?? ""} onChange={(e) => go({ kind: e.target.value })}>
          <option value="">Any kind</option>
          {Object.entries(KIND_LABEL).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </Select>
        <Select aria-label="Status" className="h-7 w-[120px]" value={filter.status ?? ""} onChange={(e) => go({ status: e.target.value })}>
          <option value="">Any status</option>
          <option value="open">Open</option>
          <option value="resolved">Resolved</option>
          <option value="expired">Expired</option>
        </Select>
        <Select aria-label="Started by" className="h-7 w-[160px]" value={filter.from ?? ""} onChange={(e) => go({ from: e.target.value })}>
          <option value="">Started by anyone</option>
          {senders.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </Select>
        <form
          role="search"
          className="flex gap-2"
          // remounted when the URL changes, so Clear and Back empty the boxes too
          key={`${filter.text}/${filter.task}`}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            go({ q: String(f.get("q")).trim(), task: String(f.get("task")).trim() });
          }}
        >
          <Input name="q" aria-label="Search messages" placeholder="Search, then Enter" className="h-7 w-[160px]" defaultValue={filter.text ?? ""} />
          <Input name="task" aria-label="Task key" placeholder="Task key" className="h-7 w-[90px] font-mono" maxLength={20} defaultValue={filter.task ?? ""} />
          <button type="submit" className="sr-only">
            Search
          </button>
        </form>
        {filtered && (
          <Button size="sm" variant="ghost" onClick={() => go({ kind: "", status: "", from: "", q: "", task: "" })}>
            Clear
          </Button>
        )}
        {!readOnly && (
          <span className="ml-auto flex items-center gap-2">
            <Button
              title={paused ? "Let agents post again" : "Stop agents posting. They can still read, and you can still write."}
              onClick={() => run(() => updateProjectAction(slug, { messagesPaused: !paused }), paused ? "Agents can post again" : "Agents can't post until you resume")}
            >
              {paused ? <Play strokeWidth={1.5} /> : <Pause strokeWidth={1.5} />}
              {paused ? "Resume agents" : "Pause agents"}
            </Button>
            <NewThread slug={slug} names={names} />
          </span>
        )}
      </div>
      <div className="flex max-w-[860px] flex-col gap-3 px-6 pt-2 pb-8">
        {areas.length > 0 && workingAreas}
        {paused && <p className="text-body-sm text-warning-fg">Agents are paused: they can read messages but not post.</p>}
        {error ? (
          <ErrorState title="Can't filter by that" message={error} />
        ) : threads.length === 0 ? (
          <EmptyState icon={MessagesSquare} title={filtered ? "No threads match" : "No messages yet"}>
            {filtered ? "Change or clear the filters." : "Agents on any computer post heads-ups, questions and handoffs here for each other. You can read and answer all of them."}
          </EmptyState>
        ) : (
          <ul aria-label="Threads" className="flex flex-col overflow-hidden rounded-lg border border-border">
            {threads.map((t) => (
              <ThreadRow key={t.thread} t={t} href={hrefWith({ thread: t.thread })} />
            ))}
          </ul>
        )}
        {threads.length === limit && <p className="text-meta text-fg-tertiary">The {limit} most recently active threads. Filter to find older ones.</p>}
        {areas.length === 0 && workingAreas}
      </div>
      {open && <ThreadSheet slug={slug} view={open} readOnly={readOnly} onClose={() => go({ thread: "" })} />}
    </div>
  );
}
