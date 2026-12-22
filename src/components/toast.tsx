"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, Bell, CheckCircle2, X } from "lucide-react";

interface ToastItem {
  id: number;
  tone: "error" | "ok" | "info";
  message: string;
  /** info toasts (board notifications): a bold first line and a link to what changed. */
  title?: string;
  href?: string;
}

let listeners: ((items: ToastItem[]) => void)[] = [];
let items: ToastItem[] = [];
let nextId = 1;

function publish(next: ToastItem[]) {
  items = next;
  for (const l of listeners) l(items);
}

const DURATION: Record<ToastItem["tone"], number> = { ok: 3000, error: 6000, info: 6000 };

export function toast(message: string, tone: ToastItem["tone"] = "ok", extra: { title?: string; href?: string } = {}): void {
  const id = nextId++;
  publish([...items, { id, tone, message, ...extra }].slice(-3));
  setTimeout(() => publish(items.filter((t) => t.id !== id)), DURATION[tone]);
}

const ICON = {
  error: <AlertTriangle className="mt-px size-3.5 shrink-0 text-danger" strokeWidth={1.5} />,
  ok: <CheckCircle2 className="mt-px size-3.5 shrink-0 text-success" strokeWidth={1.5} />,
  info: <Bell className="mt-px size-3.5 shrink-0 text-accent" strokeWidth={1.5} />,
};

/** Pack toast: bottom-right, canvas, 10px radius, pop shadow, icon + message + close. */
export function Toaster() {
  const [list, setList] = React.useState<ToastItem[]>([]);
  React.useEffect(() => {
    listeners.push(setList);
    return () => {
      listeners = listeners.filter((l) => l !== setList);
    };
  }, []);
  const dismiss = (id: number) => publish(items.filter((x) => x.id !== id));
  return (
    <div aria-live="polite" className="pointer-events-none fixed right-4 bottom-4 z-80 flex flex-col items-end gap-2">
      {list.map((t) => {
        const text = (
          <>
            {t.title && <span className="block truncate font-medium text-fg-primary">{t.title}</span>}
            <span className={t.title ? "line-clamp-4 text-body-sm whitespace-pre-line text-fg-secondary" : undefined}>{t.message}</span>
          </>
        );
        return (
          <div key={t.id} role={t.tone === "error" ? "alert" : "status"} className="pointer-events-auto flex max-w-[380px] animate-pop items-start gap-2 rounded-lg border border-border bg-canvas px-3 py-2.5 text-body text-fg-primary elev-pop">
            {ICON[t.tone]}
            {t.href ? (
              <Link href={t.href} onClick={() => dismiss(t.id)} className="min-w-0 flex-1 hover:underline">
                {text}
              </Link>
            ) : (
              <span className="min-w-0 flex-1">{text}</span>
            )}
            <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)} className="rounded-xs text-fg-tertiary hover:text-fg-primary">
              <X className="size-3.5" strokeWidth={1.5} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
