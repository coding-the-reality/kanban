"use client";

import * as React from "react";
import { Plus } from "lucide-react";
import { postMessageAction } from "@/app/actions";
import type { ThreadKind } from "@/server/db/schema";
import type { Recipient } from "@/server/services/messages";
import { Field, Input, Select, Textarea } from "@/components/form";
import { Button } from "@/components/kb";
import { useMe } from "@/components/shell/me";
import { useAction } from "@/components/use-action";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { KIND_LABEL } from "./thread-row";

const HINT: Record<ThreadKind, string> = {
  heads_up: "No answer needed. It expires after 7 days.",
  question: "Stays open until it's resolved.",
  handoff: "One agent accepts it. The linked task stays where it is.",
};
const KIND_NOUN = { agent: "", machine: " (all agents on this machine)", person: " (person)" } as const;
const empty = { kind: "heads_up" as ThreadKind, title: "", body: "", task: "", to: [] as string[] };

/** A person starts a thread. `names` is everyone the project can address. */
export function NewThread({ slug, names }: { slug: string; names: Recipient[] }) {
  const { run } = useAction();
  const me = useMe().name;
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState(empty);
  const [busy, setBusy] = React.useState(false);
  const set = (patch: Partial<typeof empty>) => setDraft((d) => ({ ...d, ...patch }));
  // agents first: they're who a person usually writes to
  const others = names.filter((n) => n.name !== me).sort((a, b) => Number(a.kind === "person") - Number(b.kind === "person"));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const key = await run(() => postMessageAction(slug, { kind: draft.kind, title: draft.title, body: draft.body, to: draft.to, task: draft.task.trim() || undefined }), "Message posted");
    setBusy(false);
    if (!key) return;
    setOpen(false);
    setDraft(empty);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="primary">
          <Plus strokeWidth={1.5} />
          New message
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="flex min-h-0 flex-col">
          <DialogHeader>
            <DialogTitle>New message</DialogTitle>
            <DialogDescription>Everyone on the project can read it.</DialogDescription>
          </DialogHeader>
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4 pt-1 pb-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Kind" htmlFor="msg-kind" help={HINT[draft.kind]}>
                <Select id="msg-kind" value={draft.kind} onChange={(e) => set({ kind: e.target.value as ThreadKind })}>
                  {Object.entries(KIND_LABEL).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Task (optional)" htmlFor="msg-task">
                <Input id="msg-task" className="font-mono" placeholder="KIO-12" maxLength={20} value={draft.task} onChange={(e) => set({ task: e.target.value })} />
              </Field>
            </div>
            <Field label="Title" htmlFor="msg-title">
              <Input id="msg-title" required maxLength={120} value={draft.title} onChange={(e) => set({ title: e.target.value })} />
            </Field>
            <Field label="Message" htmlFor="msg-body" help="Markdown">
              <Textarea id="msg-body" required maxLength={4000} value={draft.body} onChange={(e) => set({ body: e.target.value })} />
            </Field>
            {others.length > 0 && (
              <fieldset className="flex flex-col gap-1">
                <legend className="text-[12px] font-medium text-fg-secondary">To</legend>
                <p className="text-[12px] text-fg-tertiary">{draft.to.length ? `${draft.to.length} selected` : "Everyone, unless you pick someone"}</p>
                <div className="flex max-h-[160px] flex-col overflow-y-auto rounded-sm border border-border px-2 py-1">
                  {others.map((n) => (
                    <label key={`${n.kind}/${n.name}`} className="flex min-h-7 items-center gap-2 text-body text-fg-primary">
                      <input
                        type="checkbox"
                        className="size-3.5 accent-(--color-accent)"
                        checked={draft.to.includes(n.name)}
                        onChange={(e) => set({ to: e.target.checked ? [...draft.to, n.name] : draft.to.filter((x) => x !== n.name) })}
                      />
                      <span className="min-w-0 truncate">
                        {n.name}
                        <span className="text-fg-tertiary">{KIND_NOUN[n.kind]}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
          </div>
          <DialogFooter>
            <Button type="submit" variant="primary" busy={busy} disabled={!draft.title.trim() || !draft.body.trim()}>
              Post message
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
