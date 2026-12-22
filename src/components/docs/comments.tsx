"use client";

import * as React from "react";
import Link from "next/link";
import { Check, ListPlus, MessageSquare, RotateCcw } from "lucide-react";
import { commentToTaskAction, createCommentAction, replyCommentAction, setCommentStatusAction } from "@/app/actions";
import type { CommentKind } from "@/server/db/schema";
import type { CommentView } from "@/server/services/docs";
import { Textarea } from "@/components/form";
import { Avatar, Badge, Button, absTime, relTime } from "@/components/kb";
import { Markdown } from "@/components/markdown";
import { useWho } from "@/components/shell/me";
import { toast } from "@/components/toast";
import { useAction } from "@/components/use-action";
import { cn } from "@/lib/utils";

export const KIND_LABEL: Record<CommentKind, string> = { comment: "Comment", change_request: "Change request", question: "Question" };

/** A small radio-style toggle group, the same look as the task timeline filter. */
export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-0.5 rounded-md bg-surface-1 p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={cn("h-6 rounded-sm px-2 text-label-sm text-fg-secondary transition-colors duration-[140ms] hover:text-fg-primary", value === o.id && "bg-canvas text-fg-primary elev-xs")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const submitOnCtrlEnter = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    e.currentTarget.form?.requestSubmit();
  }
};

export interface CommentDraft {
  path: string;
  anchor: string;
  heading: string | null;
  quote: string | null;
}

/** New comment on a section (or a decision): kind, body, and the quoted selection if any. */
export function CommentComposer({ slug, draft, onDone }: { slug: string; draft: CommentDraft; onDone: () => void }) {
  const { run } = useAction();
  const [kind, setKind] = React.useState<CommentKind>("comment");
  const [body, setBody] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    const ok = await run(() => createCommentAction(slug, { path: draft.path, anchor: draft.anchor, quote: draft.quote, body: body.trim(), kind }), "Comment added");
    setBusy(false);
    if (ok) onDone();
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-lg border border-border-strong bg-canvas p-3 elev-sm" aria-label="New comment">
      <p className="truncate text-meta text-fg-tertiary">
        On <span className="text-fg-secondary">{draft.heading ?? draft.anchor}</span>
      </p>
      {draft.quote && <blockquote className="line-clamp-3 border-l-2 border-border-strong pl-2 text-body-sm text-fg-tertiary">{draft.quote}</blockquote>}
      <Segmented
        label="Kind"
        value={kind}
        onChange={setKind}
        options={(Object.keys(KIND_LABEL) as CommentKind[]).map((k) => ({ id: k, label: KIND_LABEL[k] }))}
      />
      <Textarea autoFocus aria-label="Comment" placeholder="What should change, or what's unclear?" value={body} onChange={(e) => setBody(e.target.value)} onKeyDown={submitOnCtrlEnter} />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button size="sm" type="submit" variant="primary" disabled={!body.trim()} busy={busy}>
          Add comment
        </Button>
      </div>
    </form>
  );
}

function ReplyForm({ slug, id, onDone }: { slug: string; id: number; onDone: () => void }) {
  const { run } = useAction();
  const [body, setBody] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    const ok = await run(() => replyCommentAction(slug, id, body.trim()));
    setBusy(false);
    if (ok) onDone();
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <Textarea autoFocus aria-label="Reply" placeholder="Reply…" value={body} onChange={(e) => setBody(e.target.value)} onKeyDown={submitOnCtrlEnter} />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button size="sm" type="submit" disabled={!body.trim()} busy={busy}>
          Reply
        </Button>
      </div>
    </form>
  );
}

function Byline({ author, at }: { author: string; at: number }) {
  const who = useWho();
  return (
    <p className="flex min-w-0 items-center gap-1.5 text-body-sm">
      <Avatar name={author} size={18} />
      <span className="truncate font-medium text-fg-primary">{who(author)}</span>
      <time className="ml-auto shrink-0 text-meta text-fg-tertiary" dateTime={new Date(at).toISOString()} title={absTime(at)}>
        {relTime(at)}
      </time>
    </p>
  );
}

export function CommentCard({ slug, c, focused, readOnly, linkAnchor }: { slug: string; c: CommentView; focused?: boolean; readOnly: boolean; linkAnchor?: boolean }) {
  const { run } = useAction();
  const [replying, setReplying] = React.useState(false);
  const ref = React.useRef<HTMLLIElement>(null);
  React.useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: "nearest" });
  }, [focused]);
  const resolved = c.status === "resolved";
  return (
    <li ref={ref} id={`comment-${c.id}`} className={cn("flex flex-col gap-2 rounded-lg border border-border bg-canvas p-3", focused && "border-accent", resolved && "bg-surface-muted")}>
      <Byline author={c.author} at={c.createdAt} />
      <div className="flex flex-wrap items-center gap-1.5">
        {linkAnchor ? (
          <a
            href={`#${c.anchor}`}
            className="min-w-0 truncate text-meta text-fg-secondary underline decoration-border-strong underline-offset-2 hover:text-fg-primary"
          >
            {c.heading ?? c.anchor}
          </a>
        ) : null}
        {c.kind !== "comment" && <Badge tone={c.kind === "question" ? "accent" : "warning"}>{KIND_LABEL[c.kind]}</Badge>}
        {c.outdated && (
          <Badge tone="warning" title="The section was removed or the quoted text changed since this comment was written">
            Outdated
          </Badge>
        )}
        {resolved && <Badge>Resolved</Badge>}
      </div>
      {c.quote && <blockquote className="line-clamp-4 border-l-2 border-border-strong pl-2 text-body-sm text-fg-tertiary">{c.quote}</blockquote>}
      <Markdown className="text-body [&_p]:text-body">{c.body}</Markdown>
      {c.replies.length > 0 && (
        <ol className="flex flex-col gap-2 border-t border-border-subtle pt-2" aria-label="Replies">
          {c.replies.map((r) => (
            <li key={r.id} className="flex flex-col gap-1">
              <Byline author={r.author} at={r.createdAt} />
              <Markdown className="pl-6 text-body [&_p]:text-body">{r.body}</Markdown>
            </li>
          ))}
        </ol>
      )}
      {!readOnly &&
        (replying ? (
          <ReplyForm slug={slug} id={c.id} onDone={() => setReplying(false)} />
        ) : (
          <div className="flex flex-wrap items-center gap-1">
            <Button size="sm" variant="ghost" onClick={() => setReplying(true)}>
              <MessageSquare strokeWidth={1.5} />
              Reply
            </Button>
            {resolved ? (
              <Button size="sm" variant="ghost" onClick={() => run(() => setCommentStatusAction(slug, c.id, "open"), "Comment reopened")}>
                <RotateCcw strokeWidth={1.5} />
                Reopen
              </Button>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => run(() => setCommentStatusAction(slug, c.id, "resolved"), "Comment resolved")}>
                <Check strokeWidth={1.5} />
                Resolve
              </Button>
            )}
            {c.taskKey ? (
              <Link href={`/p/${slug}/board?task=${c.taskKey}`} className="ml-auto font-mono text-[11px] text-fg-tertiary hover:text-fg-primary">
                {c.taskKey}
              </Link>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto"
                onClick={async () => {
                  const card = await run(() => commentToTaskAction(slug, c.id));
                  if (card) toast(`Created ${card.key} in Backlog`);
                }}
              >
                <ListPlus strokeWidth={1.5} />
                Make task
              </Button>
            )}
          </div>
        ))}
    </li>
  );
}

type StatusFilter = "open" | "resolved" | "all";

/** A file's (or a decision's) comments with an open/resolved filter. */
export function CommentThread({
  slug,
  comments,
  focusId,
  readOnly,
  linkAnchor,
  composer,
  emptyHint,
}: {
  slug: string;
  comments: CommentView[];
  focusId?: number | null;
  readOnly: boolean;
  linkAnchor?: boolean;
  composer?: React.ReactNode;
  emptyHint?: string;
}) {
  const focusedStatus = comments.find((c) => c.id === focusId)?.status;
  const [filter, setFilter] = React.useState<StatusFilter>(focusedStatus ?? "open");
  const open = comments.filter((c) => c.status === "open").length;
  const shown = filter === "all" ? comments : comments.filter((c) => c.status === filter);
  return (
    <div className="flex flex-col gap-2">
      <Segmented
        label="Show comments"
        value={filter}
        onChange={setFilter}
        options={[
          { id: "open", label: `Open ${open}` },
          { id: "resolved", label: `Resolved ${comments.length - open}` },
          { id: "all", label: "All" },
        ]}
      />
      {composer}
      {shown.length === 0 && !composer && (
        <p className="px-1 py-2 text-body-sm text-fg-tertiary">
          {comments.length === 0 ? `No comments yet.${readOnly || !emptyHint ? "" : ` ${emptyHint}`}` : `No ${filter} comments.`}
        </p>
      )}
      <ul className="flex flex-col gap-2">
        {shown.map((c) => (
          <CommentCard key={c.id} slug={slug} c={c} focused={c.id === focusId} readOnly={readOnly} linkAnchor={linkAnchor} />
        ))}
      </ul>
    </div>
  );
}
