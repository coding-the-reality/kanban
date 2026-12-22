"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { FolderKanban } from "lucide-react";
import { createProjectAction } from "@/app/actions";
import { Button } from "@/components/kb";
import { ProjectFields, emptyProject, toProjectInput, type ProjectDraft } from "./project-fields";

/** Empty install: the only action is creating a project. */
export function CreateFirstProject() {
  const router = useRouter();
  const [draft, setDraft] = React.useState<ProjectDraft>(emptyProject);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await createProjectAction(toProjectInput(draft)).catch(() => ({ ok: false as const, error: "The board didn't answer." }));
    setBusy(false);
    if (!r.ok) return setError(r.error);
    router.push(`/p/${r.data.slug}/board`);
  };

  return (
    <form onSubmit={submit} className="w-[560px] max-w-full rounded-lg border border-border bg-canvas">
      <header className="flex items-center gap-2 border-b border-border px-4 py-3">
        <FolderKanban className="size-4 text-fg-tertiary" strokeWidth={1.5} />
        <h1 className="text-h2 text-fg-primary">Create your first project</h1>
      </header>
      <div className="flex flex-col gap-3 p-4">
        <ProjectFields draft={draft} onChange={setDraft} />
        {error && (
          <p role="alert" className="text-[12px] text-danger">
            {error}
          </p>
        )}
      </div>
      <footer className="flex justify-end border-t border-border px-4 py-3">
        <Button type="submit" variant="primary" busy={busy}>
          Create project
        </Button>
      </footer>
    </form>
  );
}
