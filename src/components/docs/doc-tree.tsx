"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronRight, FileText, Folder } from "lucide-react";
import type { DocTreeEntry } from "@/server/services/docs";
import { Input } from "@/components/form";
import { docHref } from "@/components/task/refs";
import { cn } from "@/lib/utils";
import { buildTree, type TreeNode } from "./tree";

const row = "flex h-7 items-center gap-1.5 rounded-sm pr-2 text-body-sm transition-colors duration-[140ms]";

function FileLink({ slug, e, current, depth, label }: { slug: string; e: DocTreeEntry; current: string | null; depth: number; label: string }) {
  const on = e.path === current;
  return (
    <Link
      href={docHref(slug, e.path)}
      aria-current={on ? "page" : undefined}
      title={`${e.title}\n${e.path}`}
      style={{ paddingLeft: 8 + depth * 12 }}
      className={cn(row, on ? "bg-canvas text-fg-primary elev-sm" : "text-fg-secondary hover:bg-surface-1 hover:text-fg-primary")}
    >
      <FileText className="size-3.5 shrink-0 text-fg-tertiary" strokeWidth={1.5} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {e.openComments > 0 && (
        <span className="font-mono text-[11px] text-fg-tertiary" aria-label={`${e.openComments} open comments`}>
          {e.openComments}
        </span>
      )}
    </Link>
  );
}

function Nodes({ slug, nodes, current, depth }: { slug: string; nodes: TreeNode<DocTreeEntry>[]; current: string | null; depth: number }) {
  return (
    <ul className="flex flex-col">
      {nodes.map((n) =>
        n.entry ? (
          <li key={n.key}>
            <FileLink slug={slug} e={n.entry} current={current} depth={depth} label={n.name} />
          </li>
        ) : (
          <li key={n.key}>
            <details open className="group/folder">
              <summary style={{ paddingLeft: 8 + depth * 12 }} className={cn(row, "cursor-pointer list-none text-fg-secondary hover:bg-surface-1 hover:text-fg-primary [&::-webkit-details-marker]:hidden")}>
                <ChevronRight className="size-3 shrink-0 transition-transform duration-[140ms] group-open/folder:rotate-90" strokeWidth={1.5} />
                <Folder className="size-3.5 shrink-0 text-fg-tertiary" strokeWidth={1.5} />
                <span className="truncate">{n.name}</span>
              </summary>
              <Nodes slug={slug} nodes={n.children} current={current} depth={depth + 1} />
            </details>
          </li>
        ),
      )}
    </ul>
  );
}

/** Docs from the project's roots, as folders; typing filters to a flat list. */
export function DocTree({ slug, entries, current }: { slug: string; entries: DocTreeEntry[]; current: string | null }) {
  const [q, setQ] = React.useState("");
  const tree = React.useMemo(() => buildTree(entries), [entries]);
  const needle = q.trim().toLowerCase();
  const hits = needle ? entries.filter((e) => e.path.toLowerCase().includes(needle) || e.title.toLowerCase().includes(needle)) : [];
  return (
    <nav aria-label="Docs" className="flex w-[260px] shrink-0 flex-col border-r border-border">
      <div className="flex h-[44px] shrink-0 items-center px-3">
        <Input aria-label="Filter docs" placeholder={`Filter ${entries.length} docs`} value={q} onChange={(e) => setQ(e.target.value)} className="h-7" />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-6">
        {needle ? (
          hits.length ? (
            <ul className="flex flex-col">
              {hits.map((e) => (
                <li key={e.path}>
                  <FileLink slug={slug} e={e} current={current} depth={0} label={e.path.split("/").at(-1)!} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-2 py-2 text-body-sm text-fg-tertiary">No docs match “{q.trim()}”.</p>
          )
        ) : (
          <Nodes slug={slug} nodes={tree} current={current} depth={0} />
        )}
      </div>
    </nav>
  );
}
