"use client";

import * as React from "react";
import { Check, Copy, Hand, MoreHorizontal, OctagonX, Undo2 } from "lucide-react";
import { blockAction, releaseAction, reviewAction, updateTaskAction } from "@/app/actions";
import type { TaskDetail as Task } from "@/server/services/tasks";
import type { ThreadCard } from "@/server/services/messages";
import type { TaskOptions } from "@/server/task-view";
import { Input, Textarea } from "@/components/form";
import { Badge, Button } from "@/components/kb";
import { Markdown } from "@/components/markdown";
import { ThreadRow } from "@/components/messages/thread-row";
import { toast } from "@/components/toast";
import { useAction } from "@/components/use-action";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Composer } from "./composer";
import { Criteria } from "./criteria";
import { Dependencies } from "./dependencies";
import { Properties } from "./properties";
import { ReasonButton } from "./reason-button";
import { Refs } from "./refs";
import { Section } from "./section";
import { Timeline } from "./timeline";

function Title({ slug, task, readOnly }: { slug: string; task: Task; readOnly: boolean }) {
  const { run } = useAction();
  const [editing, setEditing] = React.useState(false);
  const [text, setText] = React.useState(task.title);
  React.useEffect(() => setText(task.title), [task.title]);
  if (readOnly || !editing)
    return (
      <h2 className="text-title text-fg-primary">
        {readOnly ? (
          task.title
        ) : (
          <button type="button" onClick={() => setEditing(true)} className="-mx-1 rounded-sm px-1 text-left hover:bg-surface-1" title="Edit title">
            {task.title}
          </button>
        )}
      </h2>
    );
  const save = async () => {
    const t = text.trim();
    if (t && t !== task.title && (await run(() => updateTaskAction(slug, task.key, { title: t }))) === undefined) return;
    setEditing(false);
  };
  return (
    <Input
      autoFocus
      aria-label="Title"
      className="h-9 text-title"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") save();
        if (e.key === "Escape") {
          e.stopPropagation();
          setText(task.title);
          setEditing(false);
        }
      }}
    />
  );
}

function Body({ slug, task, readOnly }: { slug: string; task: Task; readOnly: boolean }) {
  const { run } = useAction();
  const [editing, setEditing] = React.useState(false);
  const [text, setText] = React.useState(task.body);
  const [busy, setBusy] = React.useState(false);
  const save = async () => {
    setBusy(true);
    const ok = await run(() => updateTaskAction(slug, task.key, { body: text }));
    setBusy(false);
    if (ok !== undefined) setEditing(false);
  };
  return (
    <Section
      title="Description"
      aside={
        !readOnly &&
        !editing && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setText(task.body);
              setEditing(true);
            }}
          >
            Edit
          </Button>
        )
      }
    >
      {editing ? (
        <div className="flex flex-col gap-2">
          <Textarea
            autoFocus
            aria-label="Description (markdown)"
            className="min-h-[180px] font-mono text-body-sm"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save();
              if (e.key === "Escape") {
                e.stopPropagation();
                setEditing(false);
              }
            }}
          />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button size="sm" busy={busy} onClick={save}>
              Save
            </Button>
          </div>
        </div>
      ) : task.body.trim() ? (
        <Markdown>{task.body}</Markdown>
      ) : (
        <p className="text-body-sm text-fg-tertiary">No description.</p>
      )}
    </Section>
  );
}

/** Review, release and block: the founder's workflow actions for the task's current state. */
function Actions({ slug, task, hasOpenQuestion }: { slug: string; task: Task; hasOpenQuestion: boolean }) {
  const { run } = useAction();
  const ok = async <T,>(p: Promise<T | undefined>) => (await p) !== undefined;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {task.status === "in_review" && (
        <>
          <Button variant={hasOpenQuestion ? "secondary" : "primary"} onClick={() => run(() => reviewAction(slug, task.key, "approve", ""), `${task.key} approved`)}>
            <Check strokeWidth={1.5} />
            Approve
          </Button>
          <ReasonButton label="Request changes" confirm="Send back" placeholder="What needs to change?" onSubmit={(notes) => ok(run(() => reviewAction(slug, task.key, "request_changes", notes), "Changes requested"))} icon={<Undo2 strokeWidth={1.5} />} />
        </>
      )}
      {task.status === "in_progress" && task.assignee && (
        <ReasonButton label="Release" confirm="Release" placeholder="Why release it? The agent sees this." onSubmit={(reason) => ok(run(() => releaseAction(slug, task.key, reason)))} icon={<Hand strokeWidth={1.5} />} />
      )}
      {task.blockedReason ? (
        <Button onClick={() => run(() => updateTaskAction(slug, task.key, { blockedReason: null }))}>Unblock</Button>
      ) : (
        task.status !== "done" &&
        task.status !== "canceled" && <ReasonButton label="Block" confirm="Block" placeholder="What is it blocked on?" onSubmit={(reason) => ok(run(() => blockAction(slug, task.key, reason)))} icon={<OctagonX strokeWidth={1.5} />} />
      )}
    </div>
  );
}

export function TaskMenu({ slug, task, readOnly }: { slug: string; task: Task; readOnly: boolean }) {
  const { run } = useAction();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="Task actions" className="inline-flex size-7 items-center justify-center rounded-sm text-fg-tertiary hover:bg-surface-1 hover:text-fg-primary data-[state=open]:bg-surface-1">
        <MoreHorizontal className="size-3.5" strokeWidth={1.5} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[200px]">
        <DropdownMenuItem onSelect={() => navigator.clipboard.writeText(task.key).then(() => toast(`Copied ${task.key}`))}>
          <Copy strokeWidth={1.5} />
          Copy key
        </DropdownMenuItem>
        {!readOnly && (
          <DropdownMenuItem onSelect={() => run(() => updateTaskAction(slug, task.key, { archived: task.archivedAt == null }), task.archivedAt == null ? `${task.key} archived` : `${task.key} restored`)}>
            {task.archivedAt == null ? "Archive task" : "Restore task"}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function TaskDetail({ slug, task, threads, options, readOnly }: { slug: string; task: Task; threads: ThreadCard[]; options: TaskOptions; readOnly: boolean }) {
  const hasOpenQuestion = task.thread.some((e) => e.kind === "question" && !e.resolved);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <Title slug={slug} task={task} readOnly={readOnly} />
        {(task.blockedReason || task.archivedAt != null || task.waitingOn.length > 0) && (
          <div className="flex flex-col gap-1.5">
            {task.blockedReason && (
              <p className="flex items-start gap-2 text-body text-fg-secondary">
                <Badge tone="danger">Blocked</Badge>
                {task.blockedReason}
              </p>
            )}
            {task.waitingOn.length > 0 && (
              <p className="flex items-center gap-2 text-body-sm text-fg-secondary">
                <Badge>Waits on {task.waitingOn.join(", ")}</Badge>
                Agents can't claim it until those are done.
              </p>
            )}
            {task.archivedAt != null && (
              <p className="flex items-center gap-2 text-body-sm text-fg-secondary">
                <Badge>Archived</Badge>
                Hidden from the board and from claims.
              </p>
            )}
          </div>
        )}
        {!readOnly && <Actions slug={slug} task={task} hasOpenQuestion={hasOpenQuestion} />}
      </div>
      <Properties slug={slug} task={task} options={options} readOnly={readOnly} />
      <Body key={`body-${task.key}`} slug={slug} task={task} readOnly={readOnly} />
      <Criteria slug={slug} taskKey={task.key} items={task.criteria} readOnly={readOnly} />
      <Refs slug={slug} taskKey={task.key} items={task.refs} readOnly={readOnly} />
      <Dependencies slug={slug} task={task} readOnly={readOnly} />
      {threads.length > 0 && (
        <Section title="Messages">
          <ul className="flex flex-col overflow-hidden rounded-lg border border-border">
            {threads.map((t) => (
              <ThreadRow key={t.thread} t={t} href={`/p/${slug}/messages?thread=${t.thread}`} />
            ))}
          </ul>
        </Section>
      )}
      <Timeline thread={task.thread} activity={task.activity} />
      {!readOnly && <Composer key={`composer-${task.key}`} slug={slug} taskKey={task.key} thread={task.thread} />}
    </div>
  );
}
