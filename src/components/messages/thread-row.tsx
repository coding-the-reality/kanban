import Link from "next/link";
import type { ThreadCard } from "@/server/services/messages";
import { Avatar, Badge, absTime, relTime } from "@/components/kb";

export const KIND_LABEL = { heads_up: "Heads-up", question: "Question", handoff: "Handoff" } as const;

/** Where a thread stands, in words. */
export function ThreadState({ t }: { t: Pick<ThreadCard, "kind" | "status" | "acceptedBy"> }) {
  if (t.status === "resolved") return <Badge>Resolved</Badge>;
  if (t.status === "expired") return <Badge>Expired</Badge>;
  if (t.kind === "handoff") return t.acceptedBy ? <Badge tone="accent">Accepted by {t.acceptedBy}</Badge> : <Badge tone="warning">Not accepted yet</Badge>;
  return t.kind === "question" ? <Badge tone="warning">Open</Badge> : null;
}

export const toText = (to: string[]) => (to.length ? to.join(", ") : "everyone");

/** One thread as a row, on the Messages page and in the task sheet. */
export function ThreadRow({ t, href }: { t: ThreadCard; href: string }) {
  return (
    <li className="border-b border-border-subtle last:border-b-0">
      <Link href={href} scroll={false} className="flex items-start gap-2.5 px-3 py-2.5 transition-colors duration-[140ms] hover:bg-surface-1">
        <Avatar name={t.startedBy} size={22} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline gap-2">
            <span className="shrink-0 font-mono text-[11px] text-fg-tertiary">{t.thread}</span>
            <span className="min-w-0 flex-1 truncate text-body-medium text-fg-primary">{t.title}</span>
            <time className="shrink-0 text-meta text-fg-tertiary" dateTime={new Date(t.updatedAt).toISOString()} title={absTime(t.updatedAt)} suppressHydrationWarning>
              {relTime(t.updatedAt)}
            </time>
          </span>
          <span className="flex min-w-0 items-center gap-2 text-body-sm text-fg-tertiary">
            <span className="shrink-0">{KIND_LABEL[t.kind]}</span>
            <span className="min-w-0 truncate">
              {t.startedBy} to {toText(t.to)}
            </span>
            {t.task && <span className="shrink-0 font-mono text-[11px]">{t.task}</span>}
            <span className="shrink-0">
              {t.messages} {t.messages === 1 ? "message" : "messages"}
            </span>
            <span className="ml-auto shrink-0">
              <ThreadState t={t} />
            </span>
          </span>
        </span>
      </Link>
    </li>
  );
}
