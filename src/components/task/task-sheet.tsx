"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Maximize2, X } from "lucide-react";
import type { TaskView } from "@/server/task-view";
import { ErrorState, STATUS_LABEL, StatusIcon } from "@/components/kb";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { TaskDetail, TaskMenu } from "./task-detail";

const iconBtn = "inline-flex size-7 items-center justify-center rounded-sm text-fg-tertiary transition-colors duration-[140ms] hover:bg-surface-1 hover:text-fg-primary";

/** The task detail as a side sheet over the board; open while ?task=KEY is in the URL. */
export function TaskSheet({ slug, view, readOnly }: { slug: string; view: TaskView; readOnly: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const key = view.ok ? view.task.key : view.key;
  const close = () => {
    const next = new URLSearchParams(params.toString());
    next.delete("task");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  // Runs as the sheet unmounts (after the focus trap lets go): focus the card that opened it.
  const refocus = (e: Event) => {
    e.preventDefault();
    document.querySelector<HTMLElement>(`[data-card-key="${key}"]`)?.focus();
  };
  return (
    <Sheet open onOpenChange={(o) => !o && close()}>
      <SheetContent aria-describedby={undefined} onCloseAutoFocus={refocus}>
        <header className="flex h-(--topbar-h) shrink-0 items-center gap-2 border-b border-border px-4">
          {view.ok && <StatusIcon status={view.task.status} />}
          <SheetTitle className="font-mono text-body-sm text-fg-secondary">{key}</SheetTitle>
          {view.ok && <SheetDescription className="sr-only">{`${STATUS_LABEL[view.task.status]}: ${view.task.title}`}</SheetDescription>}
          <span className="ml-auto flex items-center gap-0.5">
            {view.ok && (
              <>
                <Link href={`/p/${slug}/t/${key}`} className={iconBtn} aria-label="Open as page" title="Open as page">
                  <Maximize2 className="size-3.5" strokeWidth={1.5} />
                </Link>
                <TaskMenu slug={slug} task={view.task} readOnly={readOnly} />
              </>
            )}
            <SheetClose className={iconBtn} aria-label="Close">
              <X className="size-3.5" strokeWidth={1.5} />
            </SheetClose>
          </span>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {view.ok ? <TaskDetail slug={slug} task={view.task} threads={view.threads} options={view.options} readOnly={readOnly} /> : <ErrorState title={`Can't open ${key}`} message={view.error} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}
