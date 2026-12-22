"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { MessageSquare, MessageSquarePlus, Scale, X } from "lucide-react";
import type { CommentView, DecisionRow } from "@/server/services/docs";
import { Input } from "@/components/form";
import { Button, EmptyState, ErrorState } from "@/components/kb";
import { Markdown } from "@/components/markdown";
import { Section } from "@/components/task/section";
import { docHref } from "@/components/task/refs";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { CommentComposer, CommentThread } from "./comments";

export type DecisionDetail = { ok: true; code: string; raw: string; comments: CommentView[] } | { ok: false; code: string; error: string };

const CODE = /\b((?:D|ADR)-\d+)\b/g;

/** "Accepted — refined by D-242": codes that exist become links to their row. */
function StatusText({ status, known, hrefOf }: { status: string; known: Set<string>; hrefOf: (code: string) => string }) {
  const parts = status.split(CODE);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 && known.has(part) ? (
          <Link key={i} href={hrefOf(part)} scroll={false} onClick={(e) => e.stopPropagation()} className="font-mono text-[11px] text-fg-primary underline decoration-border-strong underline-offset-2 hover:decoration-fg-primary">
            {part}
          </Link>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        ),
      )}
    </>
  );
}

const iconBtn = "inline-flex size-7 items-center justify-center rounded-sm text-fg-tertiary transition-colors duration-[140ms] hover:bg-surface-1 hover:text-fg-primary";

function DecisionSheet({ slug, row, detail, known, hrefOf, readOnly, onClose }: { slug: string; row: DecisionRow | undefined; detail: DecisionDetail; known: Set<string>; hrefOf: (code: string) => string; readOnly: boolean; onClose: () => void }) {
  const [composing, setComposing] = React.useState(false);
  const refocus = (e: Event) => {
    e.preventDefault();
    document.querySelector<HTMLElement>(`[data-decision="${detail.code}"]`)?.focus();
  };
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent aria-describedby={undefined} onCloseAutoFocus={refocus}>
        <header className="flex h-(--topbar-h) shrink-0 items-center gap-2 border-b border-border px-4">
          <SheetTitle className="font-mono text-body-sm text-fg-secondary">{detail.code}</SheetTitle>
          {row && <SheetDescription className="sr-only">{row.title}</SheetDescription>}
          <SheetClose className={`${iconBtn} ml-auto`} aria-label="Close">
            <X className="size-3.5" strokeWidth={1.5} />
          </SheetClose>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 py-5">
          {!detail.ok || !row ? (
            <ErrorState title={`Can't open ${detail.code}`} message={detail.ok ? `${detail.code} isn't in the decision list` : detail.error} />
          ) : (
            <>
              <div className="flex flex-col gap-2">
                <h2 className="text-title text-fg-primary">{row.title}</h2>
                <dl className="grid grid-cols-[88px_1fr] gap-y-1.5 text-body-sm">
                  <dt className="text-fg-tertiary">Status</dt>
                  <dd className="text-fg-primary">
                    <StatusText status={row.status || "—"} known={known} hrefOf={hrefOf} />
                  </dd>
                  <dt className="text-fg-tertiary">Date</dt>
                  <dd className="text-fg-primary">{row.date || "—"}</dd>
                  <dt className="text-fg-tertiary">Source</dt>
                  <dd className="min-w-0 truncate font-mono text-[11px] leading-5">
                    <Link href={docHref(slug, row.path)} className="text-fg-secondary underline decoration-border-strong underline-offset-2 hover:text-fg-primary">
                      {row.path}
                    </Link>
                  </dd>
                </dl>
              </div>
              {row.decision || row.rationale ? (
                <>
                  {row.decision && (
                    <Section title="Decision">
                      <Markdown>{row.decision}</Markdown>
                    </Section>
                  )}
                  {row.rationale && (
                    <Section title="Rationale">
                      <Markdown>{row.rationale}</Markdown>
                    </Section>
                  )}
                </>
              ) : (
                <Markdown>{detail.raw}</Markdown>
              )}
              <Section
                title="Comments"
                aside={
                  !readOnly &&
                  !composing && (
                    <Button size="sm" variant="ghost" onClick={() => setComposing(true)}>
                      <MessageSquarePlus strokeWidth={1.5} />
                      Comment
                    </Button>
                  )
                }
              >
                <CommentThread
                  key={detail.code}
                  slug={slug}
                  comments={detail.comments}
                  readOnly={readOnly}
                  composer={composing && <CommentComposer slug={slug} draft={{ path: row.path, anchor: row.code, heading: `${row.code} ${row.title}`, quote: null }} onDone={() => setComposing(false)} />}
                />
              </Section>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** D-001… as a searchable table; ?d=CODE opens one decision with its comment thread. */
export function DecisionsView({
  slug,
  rows,
  failures,
  hasSource,
  detail,
  readOnly,
}: {
  slug: string;
  rows: DecisionRow[];
  failures: number;
  hasSource: boolean;
  detail: DecisionDetail | null;
  readOnly: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = React.useState("");
  const known = React.useMemo(() => new Set(rows.map((r) => r.code)), [rows]);
  const hrefOf = React.useCallback((code: string) => `${pathname}?d=${encodeURIComponent(code)}`, [pathname]);
  const needle = q.trim().toLowerCase();
  const shown = needle ? rows.filter((r) => [r.code, r.title, r.status, r.decision].some((s) => s.toLowerCase().includes(needle))) : rows;

  return (
    <div className="flex h-[calc(100dvh-var(--topbar-h))] min-h-0 flex-col">
      <div className="flex h-[48px] shrink-0 items-center gap-3 px-6">
        <h1 className="text-h1 text-fg-primary">Decisions</h1>
        {rows.length > 0 && (
          <>
            <Input aria-label="Search decisions" placeholder={`Search ${rows.length} decisions`} value={q} onChange={(e) => setQ(e.target.value)} className="h-7 w-[260px]" />
            <span className="text-meta text-fg-tertiary" aria-live="polite">
              {needle ? `${shown.length} of ${rows.length}` : ""}
            </span>
          </>
        )}
        {failures > 0 && (
          <Link href={`/p/${slug}/settings`} className="ml-auto text-body-sm text-warning-fg underline decoration-border-strong underline-offset-2">
            {failures} {failures === 1 ? "row" : "rows"} didn&apos;t parse
          </Link>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-8">
        {!hasSource ? (
          <EmptyState icon={Scale} title="No decision source" action={<Link href={`/p/${slug}/settings`} className="text-body-medium text-fg-primary underline decoration-border-strong underline-offset-2">Set one in Settings</Link>}>
            Point this project at a markdown decision table or an ADR folder to list its decisions here.
          </EmptyState>
        ) : rows.length === 0 ? (
          <EmptyState icon={Scale} title="No decisions yet">
            The decision source has no rows that parse. Rows that fail are listed in Settings.
          </EmptyState>
        ) : (
          <table className="w-full max-w-[1100px] border-separate border-spacing-0 text-body-sm">
            <thead className="sticky top-0 z-1 bg-canvas">
              <tr className="text-left text-label-sm text-fg-tertiary">
                <th scope="col" className="h-8 w-[88px] border-b border-border px-2 font-medium">Code</th>
                <th scope="col" className="h-8 border-b border-border px-2 font-medium">Title</th>
                <th scope="col" className="h-8 w-[260px] border-b border-border px-2 font-medium">Status</th>
                <th scope="col" className="h-8 w-[104px] border-b border-border px-2 font-medium">Date</th>
                <th scope="col" className="h-8 w-[48px] border-b border-border px-2 font-medium">
                  <span className="sr-only">Open comments</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.code} onClick={() => router.push(hrefOf(r.code), { scroll: false })} className="cursor-pointer transition-colors duration-[140ms] hover:bg-surface-1">
                  <td className="h-9 border-b border-border-subtle px-2">
                    <Link href={hrefOf(r.code)} scroll={false} data-decision={r.code} onClick={(e) => e.stopPropagation()} className="rounded-xs font-mono text-[11px] text-fg-secondary hover:text-fg-primary">
                      {r.code}
                    </Link>
                  </td>
                  <td className="h-9 max-w-0 truncate border-b border-border-subtle px-2 text-fg-primary">{r.title}</td>
                  <td className="h-9 max-w-0 truncate border-b border-border-subtle px-2 text-fg-secondary">
                    <StatusText status={r.status} known={known} hrefOf={hrefOf} />
                  </td>
                  <td className="h-9 border-b border-border-subtle px-2 font-mono text-[11px] text-fg-tertiary">{r.date}</td>
                  <td className="h-9 border-b border-border-subtle px-2 text-right">
                    {r.openComments > 0 && (
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] text-fg-tertiary" aria-label={`${r.openComments} open comments`}>
                        <MessageSquare className="size-3" strokeWidth={1.5} />
                        {r.openComments}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {rows.length > 0 && shown.length === 0 && <p className="px-2 py-4 text-body-sm text-fg-tertiary">No decisions match “{q.trim()}”.</p>}
      </div>
      {detail && <DecisionSheet slug={slug} row={rows.find((r) => r.code === detail.code)} detail={detail} known={known} hrefOf={hrefOf} readOnly={readOnly} onClose={() => router.replace(pathname, { scroll: false })} />}
    </div>
  );
}
