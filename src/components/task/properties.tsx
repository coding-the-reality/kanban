"use client";

import * as React from "react";
import { ChevronDown, ExternalLink, GitBranch } from "lucide-react";
import { moveTaskAction, updateTaskAction } from "@/app/actions";
import type { TaskDetail } from "@/server/services/tasks";
import type { TaskOptions } from "@/server/task-view";
import { Avatar, Badge, ColorDot, LabelChip, PRIORITY_LABEL, PriorityGlyph, STATUS_LABEL, StatusIcon, absTime, relTime, type PriorityName, type StatusName } from "@/components/kb";
import { useMe } from "@/components/shell/me";
import { useAction } from "@/components/use-action";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { FounderTaskPatch } from "@/server/services/tasks";

const trigger =
  "inline-flex h-7 max-w-full items-center gap-1.5 rounded-sm px-1.5 text-body text-fg-primary transition-colors duration-[140ms] hover:bg-surface-1 disabled:hover:bg-transparent data-[state=open]:bg-surface-1 [&>svg:last-child]:text-fg-tertiary";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="flex h-7 items-center text-body-sm text-fg-tertiary">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-1">{children}</dd>
    </>
  );
}

function Pick({ value, readOnly, children }: { value: React.ReactNode; readOnly: boolean; children: React.ReactNode }) {
  if (readOnly) return <span className={trigger}>{value}</span>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={trigger}>
        {value}
        <ChevronDown className="size-3" strokeWidth={1.5} />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-[220px]">{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}

export function Properties({ slug, task, options, readOnly }: { slug: string; task: TaskDetail; options: TaskOptions; readOnly: boolean }) {
  const { run } = useAction();
  const me = useMe().name;
  const patch = (p: FounderTaskPatch) => run(() => updateTaskAction(slug, task.key, p));
  const labelIds = task.labels.map((l) => l.id);
  return (
    <dl className="grid grid-cols-[104px_1fr] gap-x-2 gap-y-0.5">
      <Row label="Status">
        <Pick
          readOnly={readOnly}
          value={
            <>
              <StatusIcon status={task.status} />
              {STATUS_LABEL[task.status]}
            </>
          }
        >
          {(Object.keys(STATUS_LABEL) as StatusName[]).map((s) => (
            <DropdownMenuItem key={s} disabled={s === task.status} onSelect={() => run(() => moveTaskAction(slug, task.key, s))}>
              <StatusIcon status={s} />
              {STATUS_LABEL[s]}
            </DropdownMenuItem>
          ))}
        </Pick>
      </Row>
      <Row label="Priority">
        <Pick
          readOnly={readOnly}
          value={
            <>
              <PriorityGlyph priority={task.priority} />
              {PRIORITY_LABEL[task.priority]}
            </>
          }
        >
          {(Object.keys(PRIORITY_LABEL) as PriorityName[]).map((p) => (
            <DropdownMenuItem key={p} onSelect={() => patch({ priority: p })}>
              <PriorityGlyph priority={p} />
              {PRIORITY_LABEL[p]}
            </DropdownMenuItem>
          ))}
        </Pick>
      </Row>
      <Row label="Assignee">
        <Pick
          readOnly={readOnly}
          value={
            <>
              <Avatar name={task.assignee} size={18} />
              {task.assignee ?? <span className="text-fg-tertiary">Unassigned</span>}
            </>
          }
        >
          <DropdownMenuItem onSelect={() => patch({ assignee: null })}>
            <Avatar name={null} size={18} />
            Unassigned
          </DropdownMenuItem>
          {options.assignees.map((a) => (
            <DropdownMenuItem key={a} onSelect={() => patch({ assignee: a })}>
              <Avatar name={a} size={18} />
              {a === me ? `${a} (you)` : a}
            </DropdownMenuItem>
          ))}
        </Pick>
        {task.status === "in_progress" && task.leaseExpiresAt != null && (
          <span className="text-meta text-fg-tertiary" title={absTime(task.leaseExpiresAt)}>
            {task.stale ? <Badge tone="danger">Lease ran out {task.staleMinutes}m ago</Badge> : `lease until ${absTime(task.leaseExpiresAt)}`}
          </span>
        )}
      </Row>
      {task.reviewer && (
        <Row label="Reviewer">
          <span className="inline-flex items-center gap-1.5 text-body text-fg-primary">
            <Avatar name={task.reviewer} size={18} />
            {task.reviewer}
          </span>
        </Row>
      )}
      <Row label="Milestone">
        <Pick readOnly={readOnly} value={task.milestone?.name ?? <span className="text-fg-tertiary">None</span>}>
          <DropdownMenuItem onSelect={() => patch({ milestoneId: null })}>None</DropdownMenuItem>
          {options.milestones.map((m) => (
            <DropdownMenuItem key={m.id} onSelect={() => patch({ milestoneId: m.id })}>
              {m.name}
            </DropdownMenuItem>
          ))}
        </Pick>
      </Row>
      <Row label="Labels">
        <Pick
          readOnly={readOnly}
          value={task.labels.length ? task.labels.map((l) => <LabelChip key={l.id} name={l.name} color={l.color} />) : <span className="text-fg-tertiary">None</span>}
        >
          {options.labels.length === 0 && <p className="px-2 py-1.5 text-body-sm text-fg-tertiary">No labels yet. Add them in Settings, or via create_tasks.</p>}
          {options.labels.map((l) => (
            <DropdownMenuCheckboxItem
              key={l.id}
              checked={labelIds.includes(l.id)}
              onSelect={(e) => e.preventDefault()}
              onCheckedChange={(c) => patch({ labels: c ? [...labelIds, l.id] : labelIds.filter((x) => x !== l.id) })}
            >
              <ColorDot color={l.color} />
              {l.name}
            </DropdownMenuCheckboxItem>
          ))}
        </Pick>
      </Row>
      <Row label="Review">
        <label className="inline-flex h-7 items-center gap-2 px-1.5 text-body text-fg-primary">
          <input type="checkbox" className="size-3.5 accent-(--color-accent)" checked={task.reviewRequired} disabled={readOnly} onChange={(e) => patch({ reviewRequired: e.target.checked })} />
          Founder review required
        </label>
      </Row>
      {(task.branch || task.prUrl || task.commits.length > 0) && (
        <Row label="Code">
          {task.branch && (
            <span className="inline-flex items-center gap-1 px-1.5 font-mono text-body-sm text-fg-secondary">
              <GitBranch className="size-3 text-fg-tertiary" strokeWidth={1.5} />
              {task.branch}
            </span>
          )}
          {task.prUrl && (
            <a href={task.prUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 px-1.5 text-body-sm text-fg-primary underline decoration-border-strong underline-offset-2 hover:decoration-fg-primary">
              Pull request
              <ExternalLink className="size-3" strokeWidth={1.5} />
            </a>
          )}
          {task.commits.length > 0 && (
            <span className="px-1.5 font-mono text-body-sm text-fg-tertiary" title={task.commits.join("\n")}>
              {task.commits.length} commit{task.commits.length === 1 ? "" : "s"} · {task.commits.at(-1)!.slice(0, 7)}
            </span>
          )}
        </Row>
      )}
      <Row label="Updated">
        <span className="px-1.5 text-body-sm text-fg-secondary" title={absTime(task.updatedAt)}>
          {relTime(task.updatedAt)}
        </span>
      </Row>
    </dl>
  );
}
