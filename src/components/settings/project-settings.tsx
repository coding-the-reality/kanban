"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, Plus } from "lucide-react";
import { createProjectAction, previewRootsAction, updateProjectAction } from "@/app/actions";
import type { Project } from "@/server/db/schema";
import { Badge, Button } from "@/components/kb";
import { ProjectFields, emptyProject, toProjectInput, type ProjectDraft } from "@/components/project-fields";
import { ProjectTile } from "@/components/shell/sidebar";
import { useAction } from "@/components/use-action";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

export type ProjectSummary = Pick<Project, "slug" | "name" | "keyPrefix" | "docRoots" | "decisionSource" | "defaultLeaseMinutes" | "defaultReviewRequired" | "archivedAt">;

function draftOf(p: ProjectSummary): ProjectDraft {
  const src = p.decisionSource;
  return {
    name: p.name,
    slug: p.slug,
    keyPrefix: p.keyPrefix,
    docRoots: p.docRoots.join("\n"),
    sourceType: src.type,
    sourcePath: src.type === "table" ? src.path : src.type === "adr" ? src.dir : "",
    lease: String(p.defaultLeaseMinutes),
    review: p.defaultReviewRequired,
    touched: { slug: true, keyPrefix: true },
  };
}

/** Live count of files the roots match, so a typo in a glob shows before saving. */
function RootsPreview({ roots }: { roots: string }) {
  const [state, setState] = React.useState<{ count: number; sample: string[] } | { error: string } | null>(null);
  React.useEffect(() => {
    const list = roots.split("\n").map((r) => r.trim()).filter(Boolean);
    if (!list.length) return setState({ count: 0, sample: [] });
    const t = setTimeout(async () => {
      const r = await previewRootsAction(list).catch(() => null);
      setState(r ? (r.ok ? r.data : { error: r.error }) : { error: "The board didn't answer." });
    }, 400);
    return () => clearTimeout(t);
  }, [roots]);
  if (!state) return <p className="text-meta text-fg-tertiary">Checking roots…</p>;
  if ("error" in state) return <p className="text-meta text-danger">{state.error}</p>;
  return (
    <details className="text-meta text-fg-tertiary" aria-live="polite">
      <summary className="cursor-pointer">
        Matches <span className="text-fg-primary">{state.count}</span> markdown {state.count === 1 ? "file" : "files"}
      </summary>
      {state.sample.length > 0 && (
        <ul className="mt-1 flex flex-col font-mono text-[11px]">
          {state.sample.map((s) => (
            <li key={s} className="truncate">
              {s}
            </li>
          ))}
          {state.count > state.sample.length && <li>…and {state.count - state.sample.length} more</li>}
        </ul>
      )}
    </details>
  );
}

/** The current project's configuration. Remounted by the page when the saved project changes. */
export function ProjectForm({ project }: { project: ProjectSummary }) {
  const { run } = useAction();
  const saved = React.useMemo(() => draftOf(project), [project]);
  const [draft, setDraft] = React.useState(saved);
  const [busy, setBusy] = React.useState(false);
  const archived = project.archivedAt != null;
  const dirty = JSON.stringify(toProjectInput(draft)) !== JSON.stringify(toProjectInput(saved));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const { slug: _slug, ...patch } = toProjectInput(draft);
    setBusy(true);
    await run(() => updateProjectAction(project.slug, patch), "Project saved");
    setBusy(false);
  };
  return (
    <form onSubmit={save} className="flex flex-col gap-3" aria-label="Project settings">
      <ProjectFields draft={draft} onChange={setDraft} editing idPrefix="edit" />
      <RootsPreview roots={draft.docRoots} />
      <div className="flex items-center gap-2 pt-1">
        <Button type="submit" variant="primary" disabled={!dirty} busy={busy}>
          Save changes
        </Button>
        {dirty && (
          <Button variant="ghost" onClick={() => setDraft(saved)}>
            Discard
          </Button>
        )}
        <span className="flex-1" />
        <span>
          {archived ? (
            <Button onClick={() => run(() => updateProjectAction(project.slug, { archived: false }), `${project.name} restored`)}>
              <ArchiveRestore strokeWidth={1.5} />
              Restore project
            </Button>
          ) : (
            <Button variant="danger" onClick={() => run(() => updateProjectAction(project.slug, { archived: true }), `${project.name} archived: read-only, hidden from the switcher`)}>
              <Archive strokeWidth={1.5} />
              Archive project
            </Button>
          )}
        </span>
      </div>
    </form>
  );
}

function NewProject() {
  const router = useRouter();
  const { run } = useAction();
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState<ProjectDraft>(emptyProject);
  const [busy, setBusy] = React.useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const r = await run(() => createProjectAction(toProjectInput(draft)), `${draft.name} created`);
    setBusy(false);
    if (!r) return;
    setOpen(false);
    setDraft(emptyProject);
    router.push(`/p/${r.slug}/board`);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus strokeWidth={1.5} />
          New project
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="flex min-h-0 flex-col">
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
            <DialogDescription>Its tasks, docs, decisions and agents stay separate from every other project.</DialogDescription>
          </DialogHeader>
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4 pt-1 pb-4">
            <ProjectFields draft={draft} onChange={setDraft} idPrefix="new" />
            <RootsPreview roots={draft.docRoots} />
          </div>
          <DialogFooter>
            <Button type="submit" variant="primary" busy={busy}>
              Create project
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ProjectList({ projects, current }: { projects: ProjectSummary[]; current: string }) {
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col rounded-lg border border-border">
        {projects.map((p) => (
          <li key={p.slug} className="flex h-11 items-center gap-2 border-b border-border-subtle px-3 last:border-b-0">
            <ProjectTile prefix={p.keyPrefix} />
            <Link href={`/p/${p.slug}/settings`} aria-current={p.slug === current ? "page" : undefined} className="min-w-0 truncate text-body-medium text-fg-primary hover:underline hover:decoration-border-strong hover:underline-offset-2">
              {p.name}
            </Link>
            <span className="font-mono text-[11px] text-fg-tertiary">{p.slug}</span>
            {p.slug === current && <Badge tone="accent">Current</Badge>}
            {p.archivedAt != null && <Badge>Archived</Badge>}
            <span className="flex-1" />
            <span className="truncate font-mono text-[11px] text-fg-tertiary">{`/mcp?project=${p.slug}&agent=<name>`}</span>
          </li>
        ))}
      </ul>
      <div>
        <NewProject />
      </div>
    </div>
  );
}
