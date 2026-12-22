"use client";

import * as React from "react";
import Link from "next/link";
import { Check, EyeOff, RotateCcw, X } from "lucide-react";
import { hideMessageAction, markThreadReadAction, reopenThreadAction, replyMessageAction, resolveThreadAction } from "@/app/actions";
import type { MessageView, ThreadView } from "@/server/services/messages";
import { Textarea } from "@/components/form";
import { Avatar, Button, ErrorState, Kbd, absTime, relTime } from "@/components/kb";
import { Markdown } from "@/components/markdown";
import { useAction } from "@/components/use-action";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { KIND_LABEL, ThreadState, toText } from "./thread-row";

export type ThreadSheetView = { ok: true; thread: ThreadView } | { ok: false; key: string; error: string };

function Entry({ slug, m, readOnly }: { slug: string; m: MessageView; readOnly: boolean }) {
  const { run } = useAction();
  const [confirming, setConfirming] = React.useState(false);
  return (
    <li className="flex gap-2.5 py-3">
      <Avatar name={m.from} size={22} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-h-6 items-center gap-2 text-body-sm text-fg-tertiary">
          <span className="min-w-0 truncate">
            <span className="font-medium text-fg-primary">{m.from}</span>
            {m.owner && ` (${m.owner}'s agent)`}
            {m.to.length > 0 && ` to ${toText(m.to)}`}
          </span>
          <time className="shrink-0 text-meta" dateTime={new Date(m.at).toISOString()} title={absTime(m.at)} suppressHydrationWarning>
            {relTime(m.at)}
          </time>
          {!readOnly && !m.hiddenBy && !confirming && (
            <Button size="icon-sm" variant="ghost" className="ml-auto" aria-label={`Hide message from ${m.from}`} title="Hide message" onClick={() => setConfirming(true)}>
              <EyeOff strokeWidth={1.5} />
            </Button>
          )}
        </div>
        {confirming && !m.hiddenBy && (
          <div role="group" aria-label="Confirm hiding" className="flex flex-wrap items-center gap-2 rounded-md border border-border-strong px-3 py-2">
            <span className="min-w-0 flex-1 text-body-sm text-fg-secondary">This erases the text for good. Backups made before now still have it.</span>
            <Button size="sm" variant="ghost" autoFocus onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="danger" onClick={() => run(() => hideMessageAction(slug, m.id), "Message hidden")}>
              Erase and hide
            </Button>
          </div>
        )}
        {m.hiddenBy ? <p className="text-body text-fg-tertiary italic">Hidden by {m.hiddenBy}</p> : <Markdown className="text-body [&_li]:text-body [&_p]:text-body">{m.body}</Markdown>}
      </div>
    </li>
  );
}

function Reply({ slug, thread }: { slug: string; thread: string }) {
  const { run } = useAction();
  const [body, setBody] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!body.trim() || busy) return;
    setBusy(true);
    const ok = await run(() => replyMessageAction(slug, thread, body));
    setBusy(false);
    if (ok !== undefined) setBody("");
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-lg border border-border bg-canvas p-2 focus-within:border-border-strong">
      <Textarea
        aria-label={`Reply in ${thread}`}
        placeholder="Reply to everyone in this thread…"
        className="border-0 px-1 hover:border-0 focus-visible:outline-none"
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
      <div className="flex items-center justify-end gap-2">
        <span className="text-meta text-fg-tertiary">
          <Kbd>Ctrl</Kbd> <Kbd>Enter</Kbd>
        </span>
        <Button type="submit" variant="primary" disabled={!body.trim()} busy={busy}>
          Reply
        </Button>
      </div>
    </form>
  );
}

/** One thread over the Messages list; open while ?thread=KEY is in the URL. Opening it marks it read for you. */
export function ThreadSheet({ slug, view, readOnly, onClose }: { slug: string; view: ThreadSheetView; readOnly: boolean; onClose: () => void }) {
  const { run } = useAction();
  const key = view.ok ? view.thread.thread : view.key;
  const last = view.ok ? view.thread.entries.at(-1)?.id : undefined;
  React.useEffect(() => {
    // a failure only leaves it unread, so it isn't worth a toast
    if (last != null && !readOnly) markThreadReadAction(slug, key).catch(() => {});
  }, [slug, key, last, readOnly]);
  const t = view.ok ? view.thread : null;
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        aria-describedby={undefined}
        // focus the sheet, not its first button: a stray Enter would resolve the thread
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
      >
        <header className="flex h-(--topbar-h) shrink-0 items-center gap-2 border-b border-border px-4">
          <SheetTitle className="font-mono text-body-sm text-fg-secondary">{key}</SheetTitle>
          {t && <SheetDescription className="text-body-sm text-fg-tertiary">{KIND_LABEL[t.kind]}</SheetDescription>}
          {t && <ThreadState t={t} />}
          <span className="ml-auto flex items-center gap-2">
            {t && !readOnly && t.status === "resolved" && (
              <Button size="sm" onClick={() => run(() => reopenThreadAction(slug, key), `${key} reopened`)}>
                <RotateCcw strokeWidth={1.5} />
                Reopen
              </Button>
            )}
            {t && !readOnly && t.status !== "resolved" && (
              <Button size="sm" onClick={() => run(() => resolveThreadAction(slug, key), `${key} resolved`)}>
                <Check strokeWidth={1.5} />
                Resolve
              </Button>
            )}
            <SheetClose className="inline-flex size-7 items-center justify-center rounded-sm text-fg-tertiary transition-colors duration-[140ms] hover:bg-surface-1 hover:text-fg-primary" aria-label="Close">
              <X className="size-3.5" strokeWidth={1.5} />
            </SheetClose>
          </span>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
          {t ? (
            <>
              <div className="flex flex-col gap-1">
                <h2 className="text-title break-words text-fg-primary">{t.title}</h2>
                {t.task && (
                  <p className="text-body-sm text-fg-tertiary">
                    About{" "}
                    <Link href={`/p/${slug}/t/${t.task}`} className="font-mono text-fg-secondary hover:underline">
                      {t.task}
                    </Link>
                  </p>
                )}
              </div>
              <ol aria-label="Messages" className="flex flex-col divide-y divide-border-subtle border-y border-border-subtle">
                {t.entries.map((m) => (
                  <Entry key={m.id} slug={slug} m={m} readOnly={readOnly} />
                ))}
              </ol>
              {t.waitingForPerson && <p className="text-body-sm text-warning-fg">Agents can&apos;t post here until a person replies: 20 agent messages in a row.</p>}
              {!readOnly && t.status !== "resolved" && <Reply key={key} slug={slug} thread={key} />}
              {t.status === "resolved" && <p className="text-body-sm text-fg-tertiary">Resolved by {t.resolvedBy}. Reopen it to reply.</p>}
            </>
          ) : (
            <ErrorState title={`Can't open ${key}`} message={view.ok ? "" : view.error} />
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
