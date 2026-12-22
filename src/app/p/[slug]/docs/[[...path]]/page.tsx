import Link from "next/link";
import { FileText, FolderSearch } from "lucide-react";
import { DocMarkdown } from "@/components/docs/doc-markdown";
import { DocTree } from "@/components/docs/doc-tree";
import { DocWorkspace } from "@/components/docs/doc-workspace";
import { EmptyState, ErrorState } from "@/components/kb";
import { loadProject } from "@/server/load";
import { ServiceError } from "@/server/services/core";
import { docTree, docView, type DocView } from "@/server/services/docs";

export const dynamic = "force-dynamic";

const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** Docs: tree | rendered doc | outline + comments. The URL path is the doc's path (see docHref). */
export default async function DocsPage({ params, searchParams }: PageProps<"/p/[slug]/docs/[[...path]]">) {
  const { slug, path } = await params;
  const sp = await searchParams;
  const project = loadProject(slug);
  const readOnly = project.archivedAt != null;
  const tree = docTree(project);
  const rel = path?.map(decode).join("/") || null;

  let view: DocView | null = null;
  let error: string | null = null;
  if (rel) {
    try {
      view = docView(project, rel);
    } catch (e) {
      if (!(e instanceof ServiceError)) throw e;
      error = e.message;
    }
  }
  const focus = Number(sp.comment);

  return (
    <div className="flex h-[calc(100dvh-var(--topbar-h))] min-h-0">
      {tree.length > 0 && <DocTree slug={slug} entries={tree} current={view?.path ?? null} />}
      {view ? (
        <DocWorkspace slug={slug} path={view.path} sections={view.sections} comments={view.comments} focusId={Number.isInteger(focus) ? focus : null} readOnly={readOnly}>
          <DocMarkdown slug={slug} view={view} readOnly={readOnly} />
        </DocWorkspace>
      ) : (
        <div className="flex-1 overflow-y-auto px-8 pt-8">
          <div className="max-w-[560px]">
            {error ? (
              <ErrorState title="Can't open this doc" message={error} />
            ) : tree.length === 0 ? (
              <EmptyState icon={FolderSearch} title="No docs indexed" action={<Link href={`/p/${slug}/settings`} className="text-body-medium text-fg-primary underline decoration-border-strong underline-offset-2">Check the doc roots in Settings</Link>}>
                None of this project&apos;s doc roots match a markdown file yet. New files show up within a few seconds.
              </EmptyState>
            ) : (
              <EmptyState icon={FileText} title="Pick a doc">
                {tree.length} docs from this project&apos;s roots. Select text or hover a heading to comment; agents read your comments with list_doc_feedback.
              </EmptyState>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
