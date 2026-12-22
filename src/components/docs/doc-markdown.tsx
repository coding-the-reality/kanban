import type { Element } from "hast";
import Link from "next/link";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeSlug from "rehype-slug";
import remarkGfm from "remark-gfm";
import { bundledLanguages, codeToHtml } from "shiki";
import type { DocView } from "@/server/services/docs";
import { StatusIcon, type StatusName } from "@/components/kb";
import { SectionCommentButton } from "./doc-workspace";

/** Fenced code, highlighted on the server. Both themes are emitted; globals.css picks one per theme. */
async function CodeBlock({ node }: { node?: Element }) {
  const code = node?.children[0];
  const el = code?.type === "element" ? code : undefined;
  const text = (el?.children ?? []).map((c) => (c.type === "text" ? c.value : "")).join("").replace(/\n$/, "");
  const cls = el?.properties?.className;
  const lang = (Array.isArray(cls) ? cls.map(String).find((c) => c.startsWith("language-")) : undefined)?.slice(9) ?? "";
  // Shiki escapes the code text, so the HTML is safe to inject.
  const html = await codeToHtml(text, { lang: lang in bundledLanguages ? lang : "text", themes: { light: "github-light", dark: "github-dark" }, defaultColor: false });
  return <div dangerouslySetInnerHTML={{ __html: html }} />;
}

export function Backlinks({ slug, tasks }: { slug: string; tasks: DocView["backlinks"][string] | undefined }) {
  if (!tasks?.length) return null;
  return (
    <p className="flex flex-wrap items-center gap-1.5" aria-label="Tasks that reference this section">
      {tasks.map((t) => (
        <Link
          key={t.key}
          data-plain
          href={`/p/${slug}/board?task=${t.key}`}
          title={t.title}
          className="inline-flex h-5 items-center gap-1 rounded-sm border border-border px-1.5 font-mono text-[11px] text-fg-secondary transition-colors duration-[140ms] hover:bg-surface-1 hover:text-fg-primary"
        >
          <StatusIcon status={t.status as StatusName} className="size-3" />
          {t.key}
        </Link>
      ))}
    </p>
  );
}

const LEVELS = [1, 2, 3, 4, 5, 6] as const;

/**
 * A doc rendered read-only. Heading ids come from rehype-slug (github-slugger, the same as the indexer),
 * so each heading's id is its section anchor: the comment button and backlinks key on it.
 */
export function DocMarkdown({ slug, view, readOnly }: { slug: string; view: DocView; readOnly: boolean }) {
  const headingOf = new Map(view.sections.map((s) => [s.anchor, s.heading]));
  const components: Components = { pre: CodeBlock };
  for (const level of LEVELS) {
    const Tag = `h${level}` as const;
    components[Tag] = function Heading({ id, children }) {
      return (
        <>
          <div className="group/heading relative">
            <Tag id={id}>{children}</Tag>
            {id && !readOnly && <SectionCommentButton anchor={id} heading={headingOf.get(id) ?? id} />}
          </div>
          {id && <Backlinks slug={slug} tasks={view.backlinks[id]} />}
        </>
      );
    };
  }
  return (
    <div className="prose-kb">
      <Backlinks slug={slug} tasks={view.backlinks[""]} />
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSlug]} components={components}>
        {view.content}
      </ReactMarkdown>
    </div>
  );
}
