"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { createTaskAction } from "@/app/actions";
import { Field, Input, Select, Textarea } from "@/components/form";
import { Button, PRIORITY_LABEL, STATUS_LABEL, type PriorityName, type StatusName } from "@/components/kb";
import { useAction } from "@/components/use-action";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

const blank = { title: "", body: "", status: "backlog" as StatusName, priority: "none" as PriorityName, milestone: "", labels: "", criteria: "" };

const lines = (s: string, sep: RegExp) => s.split(sep).map((x) => x.trim()).filter(Boolean);

/** The board's one primary action. "c" opens it when focus isn't in a field. */
export function NewTask({ slug, milestones }: { slug: string; milestones: string[] }) {
  const [open, setOpen] = React.useState(false);
  const [d, setD] = React.useState(blank);
  const { run } = useAction();
  const [busy, setBusy] = React.useState(false);
  const router = useRouter();
  const pathname = usePathname();

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key !== "c" || e.ctrlKey || e.metaKey || e.altKey || t.closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const card = await run(() =>
      createTaskAction(slug, {
        title: d.title,
        body: d.body || undefined,
        status: d.status,
        priority: d.priority,
        milestone: d.milestone.trim() || undefined,
        labels: lines(d.labels, /,/),
        criteria: lines(d.criteria, /\n/),
      }),
    );
    setBusy(false);
    if (!card) return;
    setOpen(false);
    setD(blank);
    router.push(`${pathname}?task=${card.key}`, { scroll: false });
  };

  const set = (patch: Partial<typeof blank>) => setD((x) => ({ ...x, ...patch }));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="primary" title="New task (C)" aria-keyshortcuts="c">
          <Plus strokeWidth={1.5} />
          New task
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="flex min-h-0 flex-col">
          <DialogHeader>
            <DialogTitle>New task</DialogTitle>
            <DialogDescription>Milestones and labels that don't exist yet are created.</DialogDescription>
          </DialogHeader>
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4 pt-1 pb-4">
            <Field label="Title" htmlFor="nt-title">
              <Input id="nt-title" required autoFocus maxLength={255} value={d.title} onChange={(e) => set({ title: e.target.value })} />
            </Field>
            <Field label="Description" htmlFor="nt-body" help="Markdown">
              <Textarea id="nt-body" value={d.body} onChange={(e) => set({ body: e.target.value })} />
            </Field>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Status" htmlFor="nt-status">
                <Select id="nt-status" value={d.status} onChange={(e) => set({ status: e.target.value as StatusName })}>
                  {(Object.keys(STATUS_LABEL) as StatusName[]).map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABEL[s]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Priority" htmlFor="nt-priority">
                <Select id="nt-priority" value={d.priority} onChange={(e) => set({ priority: e.target.value as PriorityName })}>
                  {(Object.keys(PRIORITY_LABEL) as PriorityName[]).map((p) => (
                    <option key={p} value={p}>
                      {PRIORITY_LABEL[p]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Milestone" htmlFor="nt-milestone">
                <Input id="nt-milestone" list="nt-milestones" value={d.milestone} placeholder="None" onChange={(e) => set({ milestone: e.target.value })} />
                <datalist id="nt-milestones">
                  {milestones.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </Field>
            </div>
            <Field label="Labels" htmlFor="nt-labels" help="Comma separated">
              <Input id="nt-labels" value={d.labels} placeholder="api, web" onChange={(e) => set({ labels: e.target.value })} />
            </Field>
            <Field label="Acceptance criteria" htmlFor="nt-criteria" help="One per line">
              <Textarea id="nt-criteria" value={d.criteria} onChange={(e) => set({ criteria: e.target.value })} />
            </Field>
          </div>
          <DialogFooter>
            <Button type="submit" variant="primary" busy={busy}>
              Create task
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
