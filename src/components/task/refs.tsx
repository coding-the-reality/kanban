"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronRight, FileText, Plus, X } from "lucide-react";
import { addRefAction, readSectionAction, removeRefAction } from "@/app/actions";
import type { Ref } from "@/server/db/schema";
import { Input } from "@/components/form";
import { Button, Skeleton } from "@/components/kb";
import { Markdown } from "@/components/markdown";
import { useAction } from "@/components/use-action";
import { cn } from "@/lib/utils";
import { Section } from "./section";

export const docHref = (slug: string, path: string, anchor?: string | null) => `/p/${slug}/docs/${path.split("/").map(encodeURIComponent).join("/")}${anchor ? `#${anchor}` : ""}`;

type Preview = { state: "loading" } | { state: "error"; error: string } | { state: "ok"; heading: string | null; text: string };

function RefRow({ slug, taskKey, r, readOnly }: { slug: string; taskKey: string; r: Ref; readOnly: boolean }) {
  const { run } = useAction();
  const [open, setOpen] = React.useState(false);
  const [preview, setPreview] = React.useState<Preview | null>(null);
  const id = `ref-${r.id}`;

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (!next || preview?.state === "ok") return;
    setPreview({ state: "loading" });
    const res = await readSectionAction(slug, r.path, r.anchor ?? undefined).catch(() => ({ ok: false as const, error: "The board didn't answer." }));
    setPreview(res.ok ? { state: "ok", heading: res.data.heading, text: res.data.text } : { state: "error", error: res.error });
  };

  return (
    <li className="rounded-md border border-border">
      <div className="group flex h-8 items-center gap-1.5 px-1.5">
        <button type="button" aria-expanded={open} aria-controls={id} onClick={toggle} className="inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-tertiary hover:bg-surface-1 hover:text-fg-primary" aria-label={open ? "Hide preview" : "Show preview"}>
          <ChevronRight className={cn("size-3.5 transition-transform duration-[140ms]", open && "rotate-90")} strokeWidth={1.5} />
        </button>
        <FileText className="size-3.5 shrink-0 text-fg-tertiary" strokeWidth={1.5} />
        <Link href={docHref(slug, r.path, r.anchor)} className="min-w-0 flex-1 truncate text-body text-fg-primary hover:underline hover:decoration-border-strong hover:underline-offset-2" title={`${r.path}${r.anchor ? `#${r.anchor}` : ""}`}>
          {r.label ?? r.anchor ?? r.path.split("/").at(-1)}
          <span className="ml-2 font-mono text-[11px] text-fg-tertiary">
            {r.path.split("/").slice(-2).join("/")}
            {r.anchor && `#${r.anchor}`}
          </span>
        </Link>
        {!readOnly && (
          <button type="button" aria-label={`Remove ref ${r.label ?? r.path}`} onClick={() => run(() => removeRefAction(slug, taskKey, r.id))} className="inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-tertiary opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-surface-1 hover:text-fg-primary focus-visible:opacity-100">
            <X className="size-3.5" strokeWidth={1.5} />
          </button>
        )}
      </div>
      {open && (
        <div id={id} className="max-h-[320px] overflow-y-auto border-t border-border px-3 py-2.5">
          {preview?.state === "loading" && (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-3 w-2/3" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-5/6" />
            </div>
          )}
          {preview?.state === "error" && (
            <p role="alert" className="text-body-sm text-danger">
              {preview.error}
            </p>
          )}
          {preview?.state === "ok" && <Markdown className="text-body [&_h1]:text-label [&_h2]:text-label">{preview.text}</Markdown>}
        </div>
      )}
    </li>
  );
}

export function Refs({ slug, taskKey, items, readOnly }: { slug: string; taskKey: string; items: Ref[]; readOnly: boolean }) {
  const { run } = useAction();
  const [adding, setAdding] = React.useState(false);
  const [d, setD] = React.useState({ path: "", anchor: "", label: "" });
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await run(() => addRefAction(slug, taskKey, { path: d.path.trim(), anchor: d.anchor.trim().replace(/^#/, "") || undefined, label: d.label.trim() || undefined }));
    if (ok !== undefined) {
      setD({ path: "", anchor: "", label: "" });
      setAdding(false);
    }
  };
  return (
    <Section
      title="Refs"
      aside={
        !readOnly &&
        !adding && (
          <Button size="sm" variant="ghost" onClick={() => setAdding(true)}>
            <Plus strokeWidth={1.5} />
            Add ref
          </Button>
        )
      }
    >
      {items.length === 0 && !adding && <p className="text-body-sm text-fg-tertiary">No doc sections referenced.</p>}
      <ul className="flex flex-col gap-1.5">
        {items.map((r) => (
          <RefRow key={r.id} slug={slug} taskKey={taskKey} r={r} readOnly={readOnly} />
        ))}
      </ul>
      {adding && (
        <form onSubmit={add} className="grid grid-cols-[1fr_140px] gap-2 rounded-md border border-border p-2">
          <Input autoFocus required aria-label="Doc path" placeholder="docs/spec/features/05-work.md" className="font-mono text-body-sm" value={d.path} onChange={(e) => setD({ ...d, path: e.target.value })} />
          <Input aria-label="Heading anchor" placeholder="#w2-create" className="font-mono text-body-sm" value={d.anchor} onChange={(e) => setD({ ...d, anchor: e.target.value })} />
          <Input aria-label="Label" placeholder="Label (optional)" value={d.label} onChange={(e) => setD({ ...d, label: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Button>
            <Button size="sm" type="submit">
              Add
            </Button>
          </div>
        </form>
      )}
    </Section>
  );
}
