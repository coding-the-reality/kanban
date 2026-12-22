"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Plus, X } from "lucide-react";
import { addDependencyAction, removeDependencyAction } from "@/app/actions";
import type { TaskDetail } from "@/server/services/tasks";
import { Input } from "@/components/form";
import { Button, StatusIcon } from "@/components/kb";
import { useAction } from "@/components/use-action";
import { Section } from "./section";

type Dep = TaskDetail["dependsOn"][number];

/** Same view (sheet or full page), different task. */
function useTaskHref() {
  const pathname = usePathname();
  const params = useSearchParams();
  return (key: string) => {
    if (/\/t\/[^/]+$/.test(pathname)) return pathname.replace(/[^/]+$/, key);
    const next = new URLSearchParams(params.toString());
    next.set("task", key);
    return `${pathname}?${next.toString()}`;
  };
}

function DepList({ items, onRemove, label }: { items: Dep[]; onRemove?: (key: string) => void; label: string }) {
  const href = useTaskHref();
  return (
    <ul className="flex flex-col" aria-label={label}>
      {items.map((d) => (
        <li key={d.key} className="group flex h-8 items-center gap-2 rounded-md px-1.5 hover:bg-surface-1/60">
          <StatusIcon status={d.status} />
          <Link href={href(d.key)} scroll={false} className="flex min-w-0 flex-1 items-baseline gap-2 text-body text-fg-primary">
            <span className="font-mono text-[11px] text-fg-tertiary">{d.key}</span>
            <span className="truncate">{d.title}</span>
          </Link>
          {onRemove && (
            <button type="button" aria-label={`Remove dependency on ${d.key}`} onClick={() => onRemove(d.key)} className="inline-flex size-6 items-center justify-center rounded-sm text-fg-tertiary opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-surface-2 hover:text-fg-primary focus-visible:opacity-100">
              <X className="size-3.5" strokeWidth={1.5} />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

export function Dependencies({ slug, task, readOnly }: { slug: string; task: TaskDetail; readOnly: boolean }) {
  const { run } = useAction();
  const [key, setKey] = React.useState("");
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((await run(() => addDependencyAction(slug, task.key, key.trim().toUpperCase()))) !== undefined) setKey("");
  };
  return (
    <Section title="Dependencies">
      <p className="text-body-sm text-fg-tertiary">{task.dependsOn.length ? "Waits on" : "Waits on nothing."}</p>
      <DepList label="Waits on" items={task.dependsOn} onRemove={readOnly ? undefined : (k) => run(() => removeDependencyAction(slug, task.key, k))} />
      {!readOnly && (
        <form onSubmit={add} className="flex gap-2">
          <Input aria-label="Depends on task key" placeholder={`${task.key.split("-")[0]}-1`} className="font-mono" value={key} onChange={(e) => setKey(e.target.value)} />
          <Button type="submit" disabled={!key.trim()}>
            <Plus strokeWidth={1.5} />
            Add
          </Button>
        </form>
      )}
      {task.blocks.length > 0 && (
        <>
          <p className="mt-1 text-body-sm text-fg-tertiary">Blocks</p>
          <DepList label="Blocks" items={task.blocks} />
        </>
      )}
    </Section>
  );
}
