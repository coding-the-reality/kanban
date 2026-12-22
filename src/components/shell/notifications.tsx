"use client";

import * as React from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { Button, relTime } from "@/components/kb";
import { toast } from "@/components/toast";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { Notice } from "@/server/notices";

interface Prefs {
  /** In-app pop-ups (toasts) while the board is on screen. */
  popups: boolean;
  /** System notifications while the board's tab is in the background. */
  browser: boolean;
  /** Also notify about the founder's own changes. */
  mine: boolean;
}
const DEFAULTS: Prefs = { popups: true, browser: false, mine: false };
const PREFS_KEY = "kb-notify";
const KEEP = 100;
// pop-ups for a burst (an agent's bulk write, several agents at once) are grouped into one
const BATCH_MS = 1000;

function loadPrefs(): Prefs {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") };
  } catch {
    return DEFAULTS;
  }
}
function savePrefs(p: Prefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    // private window or blocked storage: the choice lasts for this page only
  }
}

// ---------- store: the notices received since the board was opened ----------

let snap: { list: Notice[]; unread: number } = { list: [], unread: 0 };
let listeners: (() => void)[] = [];
const EMPTY = snap;
function set(next: typeof snap) {
  snap = next;
  for (const l of listeners) l();
}
function subscribe(l: () => void) {
  listeners.push(l);
  return () => {
    listeners = listeners.filter((x) => x !== l);
  };
}

// the viewer, set by Live from the signed-in person
let viewer = "founder";
const who = (actor: string) => (actor === viewer ? "You" : actor);

let pending: Notice[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;

/** Called by Live for every `notices` event: records them, then pops up and/or notifies once per burst. */
export function deliver(items: Notice[], navigate: (href: string) => void, me = "founder"): void {
  viewer = me;
  const prefs = loadPrefs();
  const fresh = prefs.mine ? items : items.filter((n) => n.actor !== me);
  if (!fresh.length) return;
  set({ list: [...[...fresh].reverse(), ...snap.list].slice(0, KEEP), unread: snap.unread + fresh.length });
  pending.push(...fresh);
  timer ??= setTimeout(() => {
    const batch = pending;
    pending = [];
    timer = undefined;
    announce(batch, loadPrefs(), navigate);
  }, BATCH_MS);
}

function summary(batch: Notice[]): { title: string; body: string; href?: string } {
  if (batch.length === 1) {
    const n = batch[0]!;
    return { title: `${who(n.actor)} · ${n.title}`, body: n.body, href: n.href };
  }
  const actors = [...new Set(batch.map((n) => who(n.actor)))];
  const hrefs = new Set(batch.map((n) => n.href));
  const lines = batch.slice(0, 3).map((n) => `${n.key ?? n.projectName}: ${n.body}`);
  return {
    title: `${batch.length} changes by ${actors.slice(0, 3).join(", ")}${actors.length > 3 ? ` +${actors.length - 3}` : ""}`,
    body: lines.join("\n") + (batch.length > 3 ? `\n…and ${batch.length - 3} more` : ""),
    href: hrefs.size === 1 ? batch[0]!.href : undefined,
  };
}

function announce(batch: Notice[], prefs: Prefs, navigate: (href: string) => void): void {
  const s = summary(batch);
  const onScreen = document.visibilityState === "visible";
  if (prefs.popups && onScreen) toast(s.body, "info", { title: s.title, href: s.href });
  if (prefs.browser && "Notification" in window && Notification.permission === "granted" && !(onScreen && document.hasFocus())) {
    // one tag: each burst replaces the last, and several open tabs don't stack copies
    const n = new Notification(s.title, { body: s.body, tag: "kanban-board", icon: "/icon.svg" });
    n.onclick = () => {
      window.focus();
      if (s.href) navigate(s.href);
      n.close();
    };
  }
}

// ---------- the bell in the top bar ----------

type Permission = NotificationPermission | "unsupported";

export function NotificationBell({ slug }: { slug: string }) {
  const { list, unread } = React.useSyncExternalStore(subscribe, () => snap, () => EMPTY);
  const label = unread ? `Notifications, ${unread} unread` : "Notifications";
  const [open, setOpen] = React.useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) set({ ...snap, unread: 0 });
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={label} title={label} className="relative">
          <Bell strokeWidth={1.5} />
          {unread > 0 && (
            <span aria-hidden className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-action px-1 text-center font-mono text-[10px] leading-4 text-action-fg">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      {/* any link inside closes the menu: it navigates away */}
      <PopoverContent align="end" className="flex w-[380px] flex-col gap-2 p-3" onClick={(e) => (e.target as HTMLElement).closest("a") && setOpen(false)}>
        <div className="flex items-baseline justify-between border-b border-border-subtle pb-2">
          <span className="text-body-sm font-medium text-fg-primary">Notifications</span>
          <Link href={`/p/${slug}/settings#s-notifications`} className="text-body-sm text-fg-secondary hover:underline">
            Settings
          </Link>
        </div>
        {list.length === 0 ? (
          <p className="px-1 py-3 text-body-sm text-fg-tertiary">No changes since you opened the board. Every change agents make shows up here.</p>
        ) : (
          <ol className="-mx-1 flex max-h-[380px] flex-col overflow-y-auto">
            {list.map((n, i) => (
              <li key={`${n.at}-${i}`}>
                <Link href={n.href} className="flex flex-col rounded-md px-2 py-1.5 hover:bg-surface-1">
                  <span className="flex items-baseline gap-2 text-body-sm">
                    <span className="min-w-0 flex-1 truncate font-medium text-fg-primary">
                      {who(n.actor)} · {n.title}
                    </span>
                    <time className="shrink-0 text-meta text-fg-tertiary" dateTime={new Date(n.at).toISOString()}>
                      {relTime(n.at)}
                    </time>
                  </span>
                  <span className="line-clamp-2 text-body-sm text-fg-secondary">{n.body}</span>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Settings > Notifications. Stored in this browser (localStorage), like the browser's own permission. */
export function NotificationSettings() {
  const [prefs, setPrefs] = React.useState<Prefs>(DEFAULTS);
  const [perm, setPerm] = React.useState<Permission>("default");
  React.useEffect(() => {
    setPrefs(loadPrefs());
    setPerm("Notification" in window ? Notification.permission : "unsupported");
    // the bell's "Settings" link: the page scrolls inside main, so the browser's own #hash jump misses it
    if (location.hash === "#s-notifications") document.getElementById("s-notifications")?.scrollIntoView({ block: "start" });
  }, []);
  const update = (patch: Partial<Prefs>) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    savePrefs(next);
  };
  const toggleBrowser = async (on: boolean) => {
    if (!on || perm === "unsupported") return update({ browser: false });
    const p = perm === "granted" ? perm : await Notification.requestPermission();
    setPerm(p);
    update({ browser: p === "granted" });
    if (p === "denied") toast("The browser blocks notifications for this site. Allow them in the site settings (the icon left of the address), then turn this on again.", "error");
  };
  return (
    <div className="flex flex-col gap-2 text-body">
      <Toggle checked={prefs.popups} onChange={(v) => update({ popups: v })}>
        Pop-ups while the board is open
      </Toggle>
      <Toggle checked={prefs.browser} disabled={perm === "unsupported"} onChange={toggleBrowser}>
        Browser notifications when the board is in the background
        {perm === "denied" && <span className="block text-body-sm text-warning-fg">Blocked in this browser&apos;s site settings</span>}
        {perm === "unsupported" && <span className="block text-body-sm text-fg-tertiary">Not supported by this browser</span>}
      </Toggle>
      <Toggle checked={prefs.mine} onChange={(v) => update({ mine: v })}>
        Include my own changes
      </Toggle>
    </div>
  );
}

function Toggle({ checked, disabled, onChange, children }: { checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start gap-2 text-fg-primary has-disabled:cursor-default has-disabled:text-fg-tertiary">
      <input type="checkbox" className="mt-0.5 accent-(--color-accent)" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}
