"use client";

import * as React from "react";
import { MoreHorizontal, Plus } from "lucide-react";
import { addCriterionAction, editCriterionAction, removeCriterionAction } from "@/app/actions";
import type { Criterion } from "@/server/db/schema";
import { Input } from "@/components/form";
import { Avatar, Button, Progress } from "@/components/kb";
import { Markdown } from "@/components/markdown";
import { useAction } from "@/components/use-action";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { Section } from "./section";

export function Criteria({ slug, taskKey, items, readOnly }: { slug: string; taskKey: string; items: Criterion[]; readOnly: boolean }) {
  const { run } = useAction();
  const [draft, setDraft] = React.useState("");
  const [editing, setEditing] = React.useState<number | null>(null);
  const done = items.filter((c) => c.checked).length;

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    if ((await run(() => addCriterionAction(slug, taskKey, draft.trim()))) !== undefined) setDraft("");
  };

  return (
    <Section
      title="Acceptance criteria"
      aside={
        items.length > 0 && (
          <span className="flex items-center gap-2">
            <span className="font-mono text-[11px] text-fg-tertiary">
              {done}/{items.length}
            </span>
            <Progress done={done} total={items.length} className="w-16" />
          </span>
        )
      }
    >
      {items.length === 0 && <p className="text-body-sm text-fg-tertiary">No criteria. The agent can't prove this task done without them.</p>}
      <ul className="flex flex-col">
        {items.map((c) => (
          <li key={c.id} className="group flex gap-2 rounded-md px-1 py-1.5 hover:bg-surface-1/60">
            <input
              type="checkbox"
              className="mt-[3px] size-3.5 shrink-0 accent-(--color-accent)"
              checked={c.checked}
              disabled={readOnly}
              aria-label={`${c.checked ? "Uncheck" : "Check"}: ${c.text}`}
              onChange={(e) => run(() => editCriterionAction(slug, taskKey, c.position, { checked: e.target.checked }))}
            />
            <div className="min-w-0 flex-1">
              {editing === c.position ? (
                <EditText
                  initial={c.text}
                  onCancel={() => setEditing(null)}
                  onSave={async (text) => {
                    if ((await run(() => editCriterionAction(slug, taskKey, c.position, { text }))) !== undefined) setEditing(null);
                  }}
                />
              ) : (
                <p className={cn("text-body text-fg-primary", c.checked && "text-fg-secondary")}>{c.text}</p>
              )}
              {c.evidence && (
                <div className="mt-1 flex gap-1.5 border-l-2 border-border-strong pl-2">
                  {c.checkedBy && <Avatar name={c.checkedBy} size={18} />}
                  <Markdown className="min-w-0 text-body-sm [&_p]:text-body-sm">{c.evidence}</Markdown>
                </div>
              )}
            </div>
            {!readOnly && (
              <DropdownMenu>
                <DropdownMenuTrigger aria-label={`Criterion ${c.position} actions`} className="inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-tertiary opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-surface-2 focus-visible:opacity-100 data-[state=open]:opacity-100">
                  <MoreHorizontal className="size-3.5" strokeWidth={1.5} />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-[180px]">
                  <DropdownMenuItem onSelect={() => setEditing(c.position)}>Edit text</DropdownMenuItem>
                  {c.evidence && <DropdownMenuItem onSelect={() => run(() => editCriterionAction(slug, taskKey, c.position, { checked: false, evidence: null }))}>Clear evidence</DropdownMenuItem>}
                  <DropdownMenuItem className="text-danger data-[highlighted]:text-danger" onSelect={() => run(() => removeCriterionAction(slug, taskKey, c.position))}>
                    Remove
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </li>
        ))}
      </ul>
      {!readOnly && (
        <form onSubmit={add} className="mt-1 flex gap-2">
          <Input aria-label="New criterion" placeholder="Add a criterion" value={draft} onChange={(e) => setDraft(e.target.value)} />
          <Button type="submit" size="md" disabled={!draft.trim()}>
            <Plus strokeWidth={1.5} />
            Add
          </Button>
        </form>
      )}
    </Section>
  );
}

function EditText({ initial, onSave, onCancel }: { initial: string; onSave: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = React.useState(initial);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) onSave(text.trim());
      }}
    >
      <Input autoFocus aria-label="Criterion text" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), onCancel())} onBlur={onCancel} />
    </form>
  );
}
