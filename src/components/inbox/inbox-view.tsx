"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Check, ChevronDown, FileText, Hand, Inbox as InboxIcon, ListChecks, MessagesSquare, Undo2 } from "lucide-react";
import { answerAction, markRepliesSeenAction, markThreadReadAction, releaseAction, replyMessageAction, reviewAction, updateTaskAction } from "@/app/actions";
import type { Inbox, InboxCard, InboxMessage, InboxProject, InboxQuestion, InboxReply } from "@/server/services/inbox";
import { Textarea } from "@/components/form";
import { Avatar, Badge, Button, EmptyState, absTime, relTime } from "@/components/kb";
import { Markdown } from "@/components/markdown";
import { ProjectTile } from "@/components/shell/sidebar";
import { ReasonButton } from "@/components/task/reason-button";
import { docHref } from "@/components/task/refs";
import { useAction } from "@/components/use-action";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

interface FilterProject {
  slug: string;
  name: string;
  keyPrefix: string;
}

const taskHref = (project: InboxProject, key: string) => `/p/${project.slug}/board?task=${encodeURIComponent(key)}`;

function Group({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  if (!count) return null;
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h2 className="flex items-baseline gap-2 text-label text-fg-primary">
        {title}
        <span className="font-mono text-[11px] text-fg-tertiary">{count}</span>
      </h2>
      <ul className="flex flex-col gap-2">{children}</ul>
    </section>
  );
}

/** Project name + task key + title, the header every row shares. */
function RowHead({ project, taskKey, title, at, showProject }: { project: InboxProject; taskKey?: string; title: React.ReactNode; at?: number; showProject: boolean }) {
  return (
    <div className="flex min-w-0 items-baseline gap-2">
      {showProject && <span className="shrink-0 text-meta text-fg-tertiary">{project.name}</span>}
      {taskKey && (
        <Link href={taskHref(project, taskKey)} className="shrink-0 font-mono text-[11px] text-fg-tertiary hover:text-fg-primary">
          {taskKey}
        </Link>
      )}
      <span className="min-w-0 flex-1 truncate text-body-medium text-fg-primary">{title}</span>
      {at != null && (
        <time className="shrink-0 text-meta text-fg-tertiary" dateTime={new Date(at).toISOString()} title={absTime(at)}>
          {relTime(at)}
        </time>
      )}
    </div>
  );
}

const row = "flex flex-col gap-2 rounded-lg border border-border bg-canvas px-4 py-3";

function QuestionRow({ q, showProject }: { q: InboxQuestion; showProject: boolean }) {
  const { run } = useAction();
  const [body, setBody] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    const ok = await run(() => answerAction(q.project.slug, q.key, body.trim(), q.id), `Answer sent to ${q.author}`);
    setBusy(false);
    if (ok !== undefined) setBody("");
  };
  return (
    <li className={row}>
      <RowHead project={q.project} taskKey={q.key} title={q.title} at={q.createdAt} showProject={showProject} />
      <div className="flex gap-2.5">
        <Avatar name={q.author} size={22} />
        <Markdown className="min-w-0 flex-1 text-body [&_p]:text-body">{q.body}</Markdown>
      </div>
      <form onSubmit={submit} className="flex items-end gap-2">
        <Textarea
          aria-label={`Answer ${q.key}`}
          placeholder="Your answer…"
          className="min-h-[36px]"
          rows={1}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <Button type="submit" disabled={!body.trim()} busy={busy}>
          Send answer
        </Button>
      </form>
    </li>
  );
}

function ReviewRow({ c, showProject }: { c: InboxCard; showProject: boolean }) {
  const { run } = useAction();
  const ok = async <T,>(p: Promise<T | undefined>) => (await p) !== undefined;
  return (
    <li className={row}>
      <RowHead project={c.project} taskKey={c.key} title={c.title} at={c.updatedAt} showProject={showProject} />
      <div className="flex flex-wrap items-center gap-2">
        <Avatar name={c.assignee} size={18} />
        <span className="text-body-sm text-fg-secondary">{c.assignee ?? "Unassigned"}</span>
        {c.criteriaTotal > 0 && (
          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-fg-tertiary">
            <ListChecks className="size-3" strokeWidth={1.5} />
            {c.criteriaDone}/{c.criteriaTotal}
          </span>
        )}
        <span className="ml-auto flex gap-2">
          <Button onClick={() => run(() => reviewAction(c.project.slug, c.key, "approve", ""), `${c.key} approved`)}>
            <Check strokeWidth={1.5} />
            Approve
          </Button>
          <ReasonButton label="Request changes" confirm="Send back" placeholder="What needs to change?" icon={<Undo2 strokeWidth={1.5} />} onSubmit={(notes) => ok(run(() => reviewAction(c.project.slug, c.key, "request_changes", notes), "Changes requested"))} />
        </span>
      </div>
    </li>
  );
}

function BlockedRow({ c, showProject }: { c: InboxCard; showProject: boolean }) {
  const { run } = useAction();
  return (
    <li className={row}>
      <RowHead project={c.project} taskKey={c.key} title={c.title} at={c.updatedAt} showProject={showProject} />
      <div className="flex items-start gap-2">
        <Badge tone="danger">Blocked</Badge>
        <p className="min-w-0 flex-1 text-body text-fg-secondary">{c.blockedReason}</p>
        <Button onClick={() => run(() => updateTaskAction(c.project.slug, c.key, { blockedReason: null }), `${c.key} unblocked`)}>Unblock</Button>
      </div>
    </li>
  );
}

function StaleRow({ c, showProject }: { c: InboxCard; showProject: boolean }) {
  const { run } = useAction();
  return (
    <li className={row}>
      <RowHead project={c.project} taskKey={c.key} title={c.title} showProject={showProject} />
      <div className="flex items-center gap-2">
        <Avatar name={c.assignee} size={18} />
        <span className="text-body-sm text-fg-secondary">{c.assignee}</span>
        <Badge tone="danger">No update for {c.staleMinutes} min</Badge>
        <span className="ml-auto">
          <ReasonButton
            label="Release"
            confirm="Release"
            placeholder="Why release it? The agent sees this."
            icon={<Hand strokeWidth={1.5} />}
            onSubmit={async (reason) => (await run(() => releaseAction(c.project.slug, c.key, reason), `${c.key} released to Ready`)) !== undefined}
          />
        </span>
      </div>
    </li>
  );
}

function ReplyRow({ r, showProject }: { r: InboxReply; showProject: boolean }) {
  const { run } = useAction();
  const file = r.path.split("/").at(-1);
  return (
    <li className={row}>
      <RowHead project={r.project} title={<span className="font-normal text-fg-secondary">Reply on your comment in {file}</span>} at={r.createdAt} showProject={showProject} />
      <p className="line-clamp-2 border-l-2 border-border-strong pl-2 text-body-sm text-fg-tertiary">{r.commentBody}</p>
      <div className="flex gap-2.5">
        <Avatar name={r.author} size={22} />
        <Markdown className="min-w-0 flex-1 text-body [&_p]:text-body">{r.body}</Markdown>
      </div>
      <div className="flex justify-end gap-2">
        <Link href={`${docHref(r.project.slug, r.path)}?comment=${r.commentId}#${r.anchor}`} className="inline-flex h-[30px] items-center gap-1.5 rounded-sm px-3 text-body-medium text-fg-secondary transition-colors duration-[140ms] hover:bg-surface-1 hover:text-fg-primary">
          <FileText className="size-3.5" strokeWidth={1.5} />
          Open in Docs
        </Link>
        <Button onClick={() => run(() => markRepliesSeenAction([r.id]))}>
          <Check strokeWidth={1.5} />
          Mark read
        </Button>
      </div>
    </li>
  );
}

const WHY: Record<InboxMessage["reason"], string | null> = { for_you: null, unanswered: "Nobody has answered for over 4 hours", limit: "Agents are stopped until a person replies" };

function MessageRow({ m, showProject }: { m: InboxMessage; showProject: boolean }) {
  const { run } = useAction();
  const [body, setBody] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!body.trim() || busy) return;
    setBusy(true);
    const ok = await run(() => replyMessageAction(m.project.slug, m.thread, body), `Reply posted in ${m.thread}`);
    setBusy(false);
    if (ok !== undefined) setBody("");
  };
  return (
    <li className={row}>
      <RowHead project={m.project} title={m.title} at={m.at} showProject={showProject} />
      {WHY[m.reason] && (
        <p>
          <Badge tone="warning">{WHY[m.reason]}</Badge>
        </p>
      )}
      <div className="flex gap-2.5">
        <Avatar name={m.from} size={22} />
        <Markdown className="min-w-0 flex-1 text-body [&_p]:text-body">{m.body}</Markdown>
      </div>
      <form onSubmit={submit} className="flex items-end gap-2">
        <Textarea
          aria-label={`Reply in ${m.thread}`}
          placeholder="Your reply…"
          className="min-h-[36px]"
          rows={1}
          maxLength={4000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <Button type="submit" disabled={!body.trim()} busy={busy}>
          Reply
        </Button>
      </form>
      <div className="flex justify-end gap-2">
        <Link href={`/p/${m.project.slug}/messages?thread=${m.thread}`} className="inline-flex h-[30px] items-center gap-1.5 rounded-sm px-3 text-body-medium text-fg-secondary transition-colors duration-[140ms] hover:bg-surface-1 hover:text-fg-primary">
          <MessagesSquare className="size-3.5" strokeWidth={1.5} />
          Open {m.thread}
        </Link>
        {m.reason === "for_you" && (
          <Button onClick={() => run(() => markThreadReadAction(m.project.slug, m.thread))}>
            <Check strokeWidth={1.5} />
            Mark read
          </Button>
        )}
      </div>
    </li>
  );
}

function ProjectFilter({ projects, filter }: { projects: FilterProject[]; filter: string | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const current = projects.find((p) => p.slug === filter);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant={current ? "secondary" : "ghost"}>
          {current ? current.name : "All projects"}
          <ChevronDown strokeWidth={1.5} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-[220px]">
        <DropdownMenuLabel>Project</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={filter ?? ""} onValueChange={(v) => router.replace(v ? `${pathname}?project=${v}` : pathname, { scroll: false })}>
          <DropdownMenuRadioItem value="">All projects</DropdownMenuRadioItem>
          {projects.map((p) => (
            <DropdownMenuRadioItem key={p.slug} value={p.slug}>
              <ProjectTile prefix={p.keyPrefix} />
              {p.name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function InboxView({ box, projects, filter }: { box: Inbox; projects: FilterProject[]; filter: string | null }) {
  const showProject = !filter && projects.length > 1;
  const { run } = useAction();
  return (
    <div className="overflow-y-auto">
      <div className="flex h-[48px] items-center gap-2 px-6">
        <h1 className="mr-3 text-h1 text-fg-primary">Inbox</h1>
        <ProjectFilter projects={projects} filter={filter} />
        <span className="text-meta text-fg-tertiary" aria-live="polite">
          {box.count ? `${box.count} waiting on you` : ""}
        </span>
        {box.replies.length > 1 && (
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => run(() => markRepliesSeenAction(box.replies.map((r) => r.id)))}>
            Mark all replies read
          </Button>
        )}
      </div>
      <div className="flex max-w-[860px] flex-col gap-6 px-6 pt-2 pb-8">
        {box.count === 0 && (
          <EmptyState icon={InboxIcon} title="Nothing waiting on you">
            Questions from agents, tasks to review, blocked work, stale leases, messages for you and replies on your doc comments show up here{filter ? " for this project" : " for every project"}.
          </EmptyState>
        )}
        <Group title="Questions" count={box.questions.length}>
          {box.questions.map((q) => (
            <QuestionRow key={q.id} q={q} showProject={showProject} />
          ))}
        </Group>
        <Group title="Messages" count={box.messages.length}>
          {box.messages.map((m) => (
            <MessageRow key={`${m.project.slug}/${m.thread}`} m={m} showProject={showProject} />
          ))}
        </Group>
        <Group title="In review" count={box.inReview.length}>
          {box.inReview.map((c) => (
            <ReviewRow key={`${c.project.slug}/${c.key}`} c={c} showProject={showProject} />
          ))}
        </Group>
        <Group title="Blocked" count={box.blocked.length}>
          {box.blocked.map((c) => (
            <BlockedRow key={`${c.project.slug}/${c.key}`} c={c} showProject={showProject} />
          ))}
        </Group>
        <Group title="Stale leases" count={box.stale.length}>
          {box.stale.map((c) => (
            <StaleRow key={`${c.project.slug}/${c.key}`} c={c} showProject={showProject} />
          ))}
        </Group>
        <Group title="Replies on your doc comments" count={box.replies.length}>
          {box.replies.map((r) => (
            <ReplyRow key={r.id} r={r} showProject={showProject} />
          ))}
        </Group>
      </div>
    </div>
  );
}
