"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Archive, ArchiveRestore, Flag, X } from "lucide-react";
import { createMilestoneAction, updateMilestoneAction } from "@/app/actions";
import type { Status } from "@/server/db/schema";
import { Badge, Button, Progress, StatusIcon } from "@/components/kb";
import { Segmented } from "@/components/docs/comments";
import { Field, Input, Textarea } from "@/components/form";
import { Markdown } from "@/components/markdown";
import { useAction } from "@/components/use-action";
import { Sheet, SheetClose, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { StatusCounts, progressOf, type MilestoneRow } from "./milestones-view";

export interface MilestoneTask {
  key: string;
  title: string;
  status: Status;
}

const iconBtn = "inline-flex size-7 items-center justify-center rounded-sm text-fg-tertiary transition-colors duration-[140ms] hover:bg-surface-1 hover:text-fg-primary";

/** Create (milestone = null) or edit one milestone; open while ?m= is in the URL. */
export function MilestoneSheet({ slug, milestone: m, tasks, readOnly }: { slug: string; milestone: MilestoneRow | null; tasks: MilestoneTask[]; readOnly: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const { run, pending } = useAction();
  const [name, setName] = React.useState(m?.name ?? "");
  const [description, setDescription] = React.useState(m?.description ?? "");
  const [tab, setTab] = React.useState<"write" | "preview">("write");
  const close = () => router.replace(pathname, { scroll: false });
  const editable = !readOnly && !m?.archived;
  const dirty = name.trim() !== (m?.name ?? "") || description !== (m?.description ?? "");

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    if (!m) {
      const created = await run(() => createMilestoneAction(slug, { name: n, description }), `${n} created`);
      if (created) router.replace(`${pathname}?m=${created.id}`, { scroll: false });
    } else await run(() => updateMilestoneAction(slug, m.id, { name: n, description }), "Milestone saved");
  };
  const setArchived = (archived: boolean) => m && run(() => updateMilestoneAction(slug, m.id, { archived }), archived ? `${m.name} archived` : `${m.name} restored`);

  return (
    <Sheet open onOpenChange={(o) => !o && close()}>
      <SheetContent aria-describedby={undefined} className="w-[600px]">
        <header className="flex h-(--topbar-h) shrink-0 items-center gap-2 border-b border-border px-4">
          <Flag className="size-3.5 text-fg-tertiary" strokeWidth={1.5} />
          <SheetTitle className="truncate text-body-medium text-fg-primary">{m ? m.name : "New milestone"}</SheetTitle>
          {m?.archived && <Badge>Archived</Badge>}
          <SheetClose className={`${iconBtn} ml-auto`} aria-label="Close">
            <X className="size-3.5" strokeWidth={1.5} />
          </SheetClose>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 py-5">
          <form onSubmit={save} className="flex flex-col gap-3" aria-label={m ? `Edit ${m.name}` : "New milestone"}>
            <Field label="Name" htmlFor="ms-name">
              <Input id="ms-name" required maxLength={80} autoFocus={!m} disabled={!editable} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-2">
                <label htmlFor="ms-description" className="text-label text-fg-primary">
                  Description
                </label>
                <span className="flex-1" />
                {editable && <Segmented label="Description view" value={tab} options={[{ id: "write", label: "Write" }, { id: "preview", label: "Preview" }]} onChange={setTab} />}
              </div>
              {editable && tab === "write" ? (
                <Textarea id="ms-description" rows={10} maxLength={5000} value={description} placeholder={"Goal: what this milestone delivers.\n\nDemo: the sentence you'll show at the end."} onChange={(e) => setDescription(e.target.value)} className="text-body-sm" />
              ) : description ? (
                <Markdown className="rounded-md border border-border-subtle px-3 py-2 text-body-sm">{description}</Markdown>
              ) : (
                <p className="text-body-sm text-fg-tertiary">No description</p>
              )}
              <p className="text-meta text-fg-tertiary">Markdown. Agents read it in board_summary.</p>
            </div>
            {editable && (
              <div className="flex items-center gap-2">
                <Button type="submit" variant="primary" busy={pending} disabled={!dirty || !name.trim()}>
                  {m ? "Save changes" : "Create milestone"}
                </Button>
                <Button variant="ghost" onClick={close}>
                  Cancel
                </Button>
              </div>
            )}
          </form>

          {m && (
            <section aria-labelledby="ms-tasks" className="flex flex-col gap-2 border-t border-border-subtle pt-5">
              <div className="flex items-center gap-2">
                <h2 id="ms-tasks" className="text-h2 text-fg-primary">
                  Tasks
                </h2>
                <span className="ml-auto font-mono text-[11px] text-fg-tertiary">
                  {progressOf(m.counts).done}/{progressOf(m.counts).total} done
                </span>
              </div>
              <Progress done={progressOf(m.counts).done} total={progressOf(m.counts).total} />
              <StatusCounts counts={m.counts} />
              {tasks.length > 0 && (
                <ul className="flex flex-col rounded-lg border border-border">
                  {tasks.map((t) => (
                    <li key={t.key} className="border-b border-border-subtle last:border-b-0">
                      <Link href={`/p/${slug}/t/${t.key}`} className="flex h-9 items-center gap-2 px-3 hover:bg-surface-1">
                        <StatusIcon status={t.status} />
                        <span className="font-mono text-[11px] text-fg-tertiary">{t.key}</span>
                        <span className="min-w-0 truncate text-body text-fg-primary">{t.title}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {m && !readOnly && (
            <div className="border-t border-border-subtle pt-5">
              {m.archived ? (
                <Button onClick={() => setArchived(false)}>
                  <ArchiveRestore strokeWidth={1.5} />
                  Restore milestone
                </Button>
              ) : (
                <Button variant="danger" onClick={() => setArchived(true)}>
                  <Archive strokeWidth={1.5} />
                  Archive milestone
                </Button>
              )}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
