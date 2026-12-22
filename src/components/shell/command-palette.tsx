"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, Search } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { searchTasksAction } from "@/app/actions";
import { Kbd, StatusIcon, type StatusName } from "@/components/kb";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { NAV, ProjectTile, type SwitcherProject } from "./sidebar";

type Row = { key: string; title: string; status: StatusName };

/** Ctrl K: search the current project's tasks, jump to a view, or switch project. */
export function CommandPalette({ slug, projects }: { slug: string; projects: SwitcherProject[] }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [rows, setRows] = React.useState<Row[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  React.useEffect(() => {
    if (!open) return;
    setRows(null);
    setError(null);
    searchTasksAction(slug)
      .then((r) => (r.ok ? setRows(r.data) : setError(r.error)))
      .catch(() => setError("Couldn't load tasks"));
  }, [open, slug]);

  const go = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-7 w-[220px] items-center gap-2 rounded-sm border border-border bg-surface-1 pr-1.5 pl-2 text-body text-fg-tertiary transition-colors duration-[140ms] hover:border-border-strong hover:text-fg-secondary"
      >
        <Search className="size-3.5" strokeWidth={1.5} />
        <span>Search or jump to…</span>
        <Kbd className="ml-auto">Ctrl K</Kbd>
      </button>
      <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-60 animate-fade bg-scrim" />
          <DialogPrimitive.Content className="fixed top-[108px] left-1/2 z-60 w-[640px] max-w-[calc(100%-32px)] -translate-x-1/2 animate-pop rounded-xl elev-pop outline-none">
            <DialogPrimitive.Title className="sr-only">Search</DialogPrimitive.Title>
            <Command loop>
              <CommandInput placeholder="Search tasks, views or projects…" />
              <CommandList>
                <CommandEmpty>{error ?? (rows ? "No matches." : "Loading tasks…")}</CommandEmpty>
                {rows && rows.length > 0 && (
                  <CommandGroup heading="Tasks">
                    {rows.map((t) => (
                      <CommandItem key={t.key} value={`${t.key} ${t.title}`} onSelect={() => go(`/p/${slug}/board?task=${t.key}`)}>
                        <StatusIcon status={t.status} />
                        <span className="min-w-0 flex-1 truncate">{t.title}</span>
                        <span className="font-mono text-[11px] text-fg-tertiary">{t.key}</span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )}
                <CommandGroup heading="Go to">
                  {NAV.flatMap(({ href, label, icon: Icon, children }) =>
                    (children?.map((c) => ({ href: c.href, label: `${label}: ${c.label}` })) ?? [{ href, label }]).map((n) => (
                      <CommandItem key={n.href} value={`go ${n.label}`} onSelect={() => go(`/p/${slug}/${n.href}`)}>
                        <Icon strokeWidth={1.5} />
                        {n.label}
                      </CommandItem>
                    )),
                  )}
                </CommandGroup>
                {projects.length > 1 && (
                  <CommandGroup heading="Switch project">
                    {projects
                      .filter((p) => p.slug !== slug)
                      .map((p) => (
                        <CommandItem key={p.slug} value={`switch project ${p.name} ${p.slug}`} onSelect={() => go(`/p/${p.slug}/board`)}>
                          <ArrowRightLeft strokeWidth={1.5} />
                          <ProjectTile prefix={p.keyPrefix} />
                          {p.name}
                        </CommandItem>
                      ))}
                  </CommandGroup>
                )}
              </CommandList>
            </Command>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}
