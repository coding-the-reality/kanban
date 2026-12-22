"use client";

import * as React from "react";
import { answerAction, commentAction } from "@/app/actions";
import type { ThreadEntry } from "@/server/db/schema";
import { Textarea } from "@/components/form";
import { Button, Kbd } from "@/components/kb";
import { useAction } from "@/components/use-action";
import { cn } from "@/lib/utils";

/** Comment, or answer the oldest open question when there is one (rule 5: answering clears waiting-on-founder). */
export function Composer({ slug, taskKey, thread }: { slug: string; taskKey: string; thread: ThreadEntry[] }) {
  const { run } = useAction();
  const open = thread.filter((e) => e.kind === "question" && !e.resolved);
  const [mode, setMode] = React.useState<"answer" | "comment">(open.length ? "answer" : "comment");
  const [body, setBody] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const answering = mode === "answer" && open.length > 0;

  React.useEffect(() => {
    if (!open.length) setMode("comment");
  }, [open.length]);

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = body.trim();
    if (!text) return;
    setBusy(true);
    const ok = await run(() => (answering ? answerAction(slug, taskKey, text, open[0]!.id) : commentAction(slug, taskKey, text)), answering ? "Answer sent" : undefined);
    setBusy(false);
    if (ok !== undefined) setBody("");
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-lg border border-border bg-canvas p-2 focus-within:border-border-strong">
      {open.length > 0 && (
        <div role="radiogroup" aria-label="Reply as" className="flex gap-0.5 self-start rounded-md bg-surface-1 p-0.5">
          {(["answer", "comment"] as const).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)} className={cn("h-6 rounded-sm px-2 text-label-sm text-fg-secondary hover:text-fg-primary", mode === m && "bg-canvas text-fg-primary elev-xs")}>
              {m === "answer" ? `Answer question${open.length > 1 ? ` (1 of ${open.length})` : ""}` : "Comment"}
            </button>
          ))}
        </div>
      )}
      {answering && <p className="line-clamp-2 border-l-2 border-accent pl-2 text-body-sm text-fg-secondary">{open[0]!.body}</p>}
      <Textarea
        aria-label={answering ? "Your answer" : "Comment"}
        placeholder={answering ? "Answer the agent…" : "Leave a comment for the agent…"}
        className="border-0 px-1 hover:border-0 focus-visible:outline-none"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            submit();
          }
        }}
      />
      <div className="flex items-center justify-end gap-2">
        <span className="text-meta text-fg-tertiary">
          <Kbd>Ctrl</Kbd> <Kbd>Enter</Kbd>
        </span>
        <Button type="submit" variant={answering ? "primary" : "secondary"} disabled={!body.trim()} busy={busy}>
          {answering ? "Send answer" : "Comment"}
        </Button>
      </div>
    </form>
  );
}
