"use client";

import * as React from "react";
import { MessageSquarePlus } from "lucide-react";
import type { DocSection } from "@/server/db/schema";
import type { CommentView } from "@/server/services/docs";
import { Button } from "@/components/kb";
import { cn } from "@/lib/utils";
import { CommentComposer, CommentThread, Segmented, type CommentDraft } from "./comments";

type Start = (d: Omit<CommentDraft, "path">) => void;
const StartComment = React.createContext<Start | null>(null);

/** Shown on heading hover or focus: comment on that whole section. */
export function SectionCommentButton({ anchor, heading }: { anchor: string; heading: string }) {
  const start = React.useContext(StartComment);
  return (
    <button
      type="button"
      aria-label={`Comment on section: ${heading}`}
      title="Comment on this section"
      onClick={() => start?.({ anchor, heading, quote: null })}
      className="absolute top-0 right-0 inline-flex size-6 items-center justify-center rounded-sm text-fg-tertiary opacity-0 transition-[opacity,color,background-color] duration-[140ms] group-hover/heading:opacity-100 hover:bg-surface-1 hover:text-fg-primary focus-visible:opacity-100"
    >
      <MessageSquarePlus className="size-3.5" strokeWidth={1.5} />
    </button>
  );
}

const HEADINGS = "h1[id],h2[id],h3[id],h4[id],h5[id],h6[id]";

/** The section a selection starts in: the last heading at or before the range start. */
function anchorFor(article: HTMLElement, range: Range): string | null {
  let anchor: string | null = null;
  for (const h of article.querySelectorAll<HTMLElement>(HEADINGS)) {
    const before = h.contains(range.startContainer) || h.compareDocumentPosition(range.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING;
    if (!before) break;
    anchor = h.id;
  }
  return anchor;
}

interface Pick {
  x: number;
  y: number;
  anchor: string;
  quote: string;
}

type Tab = "outline" | "comments";

/**
 * The middle and right panes of Docs. Children are the server-rendered doc; this adds selection
 * commenting, the outline, and the file's comment thread.
 */
export function DocWorkspace({
  slug,
  path,
  sections,
  comments,
  focusId,
  readOnly,
  children,
}: {
  slug: string;
  path: string;
  sections: DocSection[];
  comments: CommentView[];
  focusId: number | null;
  readOnly: boolean;
  children: React.ReactNode;
}) {
  const [draft, setDraft] = React.useState<CommentDraft | null>(null);
  const [tab, setTab] = React.useState<Tab>(focusId != null || comments.some((c) => c.status === "open") ? "comments" : "outline");
  const [pick, setPick] = React.useState<Pick | null>(null);
  const articleRef = React.useRef<HTMLElement>(null);
  const headingOf = React.useMemo(() => new Map(sections.map((s) => [s.anchor, s.heading])), [sections]);

  const start = React.useCallback<Start>(
    (d) => {
      setDraft({ path, ...d });
      setTab("comments");
      setPick(null);
      window.getSelection()?.removeAllRanges();
    },
    [path],
  );

  // A new file starts with a clean composer.
  React.useEffect(() => setDraft(null), [path]);

  const onSelectEnd = () => {
    if (readOnly) return;
    const sel = window.getSelection();
    const article = articleRef.current;
    if (!sel || sel.isCollapsed || !sel.rangeCount || !article) return setPick(null);
    const range = sel.getRangeAt(0);
    const quote = sel.toString().trim().slice(0, 5000);
    const anchor = article.contains(range.commonAncestorContainer) ? anchorFor(article, range) : null;
    if (!quote || !anchor) return setPick(null);
    const r = range.getBoundingClientRect();
    setPick({ x: r.left + r.width / 2, y: r.top, anchor, quote });
  };

  const openCount = comments.filter((c) => c.status === "open").length;
  const countBy = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const c of comments) if (c.status === "open") m.set(c.anchor, (m.get(c.anchor) ?? 0) + 1);
    return m;
  }, [comments]);
  const minLevel = Math.min(...sections.map((s) => s.level), 6);

  return (
    <StartComment.Provider value={start}>
      <article
        ref={articleRef}
        aria-label="Document"
        className="min-w-0 flex-1 overflow-y-auto"
        onMouseUp={onSelectEnd}
        onKeyUp={(e) => (e.key === "Escape" ? setPick(null) : e.shiftKey && onSelectEnd())}
        onMouseDown={() => setPick(null)}
        onScroll={() => pick && setPick(null)}
      >
        <div className="mx-auto max-w-[760px] px-8 pt-4 pb-16">
          <p className="mb-4 truncate font-mono text-[11px] text-fg-tertiary" title={path}>
            {path}
          </p>
          {children}
        </div>
      </article>
      {pick && (
        <Button
          size="sm"
          className="fixed z-70 -translate-x-1/2 -translate-y-[calc(100%+6px)] elev-pop"
          style={{ left: pick.x, top: pick.y }}
          // keep the selection while clicking
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => start({ anchor: pick.anchor, heading: headingOf.get(pick.anchor) ?? pick.anchor, quote: pick.quote })}
        >
          <MessageSquarePlus strokeWidth={1.5} />
          Comment
        </Button>
      )}
      <aside aria-label="Outline and comments" className="flex w-[340px] shrink-0 flex-col border-l border-border">
        <div className="flex h-[44px] shrink-0 items-center px-3">
          <Segmented
            label="Panel"
            value={tab}
            onChange={setTab}
            options={[
              { id: "comments", label: `Comments${openCount ? ` ${openCount}` : ""}` },
              { id: "outline", label: "Outline" },
            ]}
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">
          {tab === "outline" ? (
            <nav aria-label="Outline">
              {sections.length === 0 && <p className="px-1 py-2 text-body-sm text-fg-tertiary">This doc has no headings.</p>}
              <ol className="flex flex-col">
                {sections.map((s) => (
                  <li key={s.anchor}>
                    <a
                      href={`#${s.anchor}`}
                      style={{ paddingLeft: 8 + (s.level - minLevel) * 12 }}
                      className={cn("flex h-7 items-center gap-2 rounded-sm pr-2 text-body-sm text-fg-secondary transition-colors duration-[140ms] hover:bg-surface-1 hover:text-fg-primary", s.level === minLevel && "text-fg-primary")}
                    >
                      <span className="min-w-0 flex-1 truncate">{s.heading}</span>
                      {countBy.get(s.anchor) ? <span className="font-mono text-[11px] text-fg-tertiary">{countBy.get(s.anchor)}</span> : null}
                    </a>
                  </li>
                ))}
              </ol>
            </nav>
          ) : (
            <CommentThread
              key={path}
              slug={slug}
              comments={comments}
              focusId={focusId}
              readOnly={readOnly}
              linkAnchor
              emptyHint="Select text, or hover a heading and use its comment button."
              composer={draft && <CommentComposer key={`${draft.anchor}:${draft.quote}`} slug={slug} draft={draft} onDone={() => setDraft(null)} />}
            />
          )}
        </div>
      </aside>
    </StartComment.Provider>
  );
}
