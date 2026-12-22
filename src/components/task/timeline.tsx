"use client";

import * as React from "react";
import type { Activity, ThreadEntry } from "@/server/db/schema";
import { Avatar, absTime, relTime } from "@/components/kb";
import { Markdown } from "@/components/markdown";
import { useWho } from "@/components/shell/me";
import { cn } from "@/lib/utils";
import { Section } from "./section";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "comments", label: "Comments" },
  { id: "questions", label: "Questions" },
  { id: "reviews", label: "Reviews" },
  { id: "activity", label: "Activity" },
] as const;
type FilterId = (typeof FILTERS)[number]["id"];

type Item = { type: "entry"; at: number; e: ThreadEntry } | { type: "activity"; at: number; a: Activity };

const KIND_LABEL: Record<ThreadEntry["kind"], string> = { comment: "commented", note: "added a note", question: "asked", answer: "answered", review: "reviewed" };

function matches(f: FilterId, it: Item): boolean {
  if (f === "all") return true;
  if (it.type === "activity") return f === "activity";
  const k = it.e.kind;
  return f === "comments" ? k === "comment" || k === "note" : f === "questions" ? k === "question" || k === "answer" : f === "reviews" && k === "review";
}

const short = (v: unknown) => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s && s.length > 60 ? `${s.slice(0, 57)}…` : (s ?? "—");
};

/** Before → after for the keys that changed; activity rows store plain JSON objects. */
function Diff({ before, after }: { before: unknown; after: unknown }) {
  const b = (before && typeof before === "object" ? before : {}) as Record<string, unknown>;
  const a = (after && typeof after === "object" ? after : {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]));
  if (!keys.length) return null;
  return (
    <span className="flex flex-col font-mono text-[11px] leading-[16px] text-fg-tertiary">
      {keys.map((k) => (
        <span key={k} className="truncate">
          {k}: {k in b ? short(b[k]) : "—"} → <span className="text-fg-secondary">{k in a ? short(a[k]) : "—"}</span>
        </span>
      ))}
    </span>
  );
}

export function Timeline({ thread, activity }: { thread: ThreadEntry[]; activity: Activity[] }) {
  const [filter, setFilter] = React.useState<FilterId>("all");
  const who = useWho();
  const items = React.useMemo<Item[]>(
    () => [...thread.map((e): Item => ({ type: "entry", at: e.createdAt, e })), ...activity.map((a): Item => ({ type: "activity", at: a.at, a }))].sort((x, y) => x.at - y.at),
    [thread, activity],
  );
  const shown = items.filter((it) => matches(filter, it));
  return (
    <Section
      title="Timeline"
      aside={
        <div role="radiogroup" aria-label="Show" className="flex gap-0.5 rounded-md bg-surface-1 p-0.5">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="radio"
              aria-checked={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cn("h-6 rounded-sm px-2 text-label-sm text-fg-secondary transition-colors duration-[140ms] hover:text-fg-primary", filter === f.id && "bg-canvas text-fg-primary elev-xs")}
            >
              {f.label}
            </button>
          ))}
        </div>
      }
    >
      {shown.length === 0 && <p className="text-body-sm text-fg-tertiary">Nothing here yet.</p>}
      <ol className="flex flex-col">
        {shown.map((it) =>
          it.type === "entry" ? (
            <li key={`e${it.e.id}`} className={cn("my-1 flex gap-2.5 rounded-md border border-border px-3 py-2.5", it.e.kind === "question" && !it.e.resolved && "border-border-strong bg-accent-tint/40")}>
              <Avatar name={it.e.author} size={22} />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-baseline gap-x-1.5 text-body-sm">
                  <span className="font-medium text-fg-primary">{who(it.e.author)}</span>
                  <span className="text-fg-tertiary">{KIND_LABEL[it.e.kind]}</span>
                  {it.e.kind === "question" && <span className={cn("text-meta", it.e.resolved ? "text-fg-tertiary" : "text-accent-tint-fg")}>{it.e.resolved ? "· answered" : "· waiting on you"}</span>}
                  <time className="ml-auto text-meta text-fg-tertiary" dateTime={new Date(it.at).toISOString()} title={absTime(it.at)}>
                    {relTime(it.at)}
                  </time>
                </p>
                <Markdown className="mt-1 text-body [&_p]:text-body">{it.e.body}</Markdown>
              </div>
            </li>
          ) : (
            <li key={`a${it.a.id}`} className="flex gap-2.5 px-3 py-1.5">
              <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-border-strong" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="flex items-baseline gap-1.5 text-body-sm">
                  <span className="text-fg-secondary">{who(it.a.actor)}</span>
                  <span className="text-fg-tertiary">{it.a.action.replace(/[._]/g, " ")}</span>
                  <time className="ml-auto text-meta text-fg-tertiary" dateTime={new Date(it.at).toISOString()} title={absTime(it.at)}>
                    {relTime(it.at)}
                  </time>
                </p>
                <Diff before={it.a.before} after={it.a.after} />
              </div>
            </li>
          ),
        )}
      </ol>
    </Section>
  );
}
