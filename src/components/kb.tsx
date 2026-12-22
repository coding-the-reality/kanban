import * as React from "react";
import { AlertTriangle, Bot, Inbox as InboxIcon, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useMe } from "@/components/shell/me";

// ---------- buttons ----------

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
type ButtonSize = "sm" | "md" | "icon" | "icon-sm";

const variants: Record<ButtonVariant, string> = {
  primary: "bg-action text-action-fg hover:bg-action-hover",
  secondary: "border border-border-strong bg-canvas text-fg-primary hover:bg-surface-1",
  ghost: "text-fg-secondary hover:bg-surface-1 hover:text-fg-primary",
  danger: "border border-border-strong bg-canvas text-danger hover:bg-surface-1",
};
const sizes: Record<ButtonSize, string> = {
  sm: "h-7 px-2 text-label-sm",
  md: "h-[30px] px-3 text-body-medium",
  icon: "size-7 justify-center",
  "icon-sm": "size-6 justify-center",
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  busy?: boolean;
}

/** Pack button: 6px radius, 140ms color transition, one primary per view. */
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", busy, className, children, disabled, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-sm whitespace-nowrap transition-colors duration-[140ms] ease-[ease] [&_svg]:size-3.5 [&_svg]:shrink-0",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    >
      {busy ? <Loader2 className="animate-spin" strokeWidth={1.5} /> : null}
      {children}
    </button>
  );
});

export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return <kbd className={cn("rounded-xs border border-border bg-canvas px-1 font-mono text-[11px] leading-[16px] text-fg-secondary", className)}>{children}</kbd>;
}

// ---------- status & priority glyphs ----------

export const STATUS_LABEL = {
  backlog: "Backlog",
  ready: "Ready",
  in_progress: "In progress",
  in_review: "In review",
  done: "Done",
  canceled: "Canceled",
} as const;
export type StatusName = keyof typeof STATUS_LABEL;

/** Pack status glyphs: dashed / empty / half / ring+dot / check; currentColor from --color-status-*. */
export function StatusIcon({ status, className }: { status: StatusName; className?: string }) {
  const color = {
    backlog: "text-status-backlog",
    ready: "text-status-todo",
    in_progress: "text-status-progress",
    in_review: "text-status-review",
    done: "text-status-done",
    canceled: "text-fg-tertiary",
  }[status];
  return (
    <svg viewBox="0 0 14 14" className={cn("size-3.5 shrink-0", color, className)} fill="none" stroke="currentColor" strokeWidth={1.5} aria-label={STATUS_LABEL[status]} role="img">
      {status === "backlog" && <circle cx="7" cy="7" r="5.5" strokeDasharray="2.2 2.2" />}
      {status === "ready" && <circle cx="7" cy="7" r="5.5" />}
      {status === "in_progress" && (
        <>
          <circle cx="7" cy="7" r="5.5" />
          <path d="M7 3.5a3.5 3.5 0 0 1 0 7z" fill="currentColor" stroke="none" />
        </>
      )}
      {status === "in_review" && (
        <>
          <circle cx="7" cy="7" r="5.5" />
          <circle cx="7" cy="7" r="1.8" fill="currentColor" stroke="none" />
        </>
      )}
      {status === "done" && (
        <>
          <circle cx="7" cy="7" r="6" fill="currentColor" stroke="none" />
          <path d="M4.5 7.2l1.7 1.7 3.4-3.6" className="stroke-canvas" />
        </>
      )}
      {status === "canceled" && (
        <>
          <circle cx="7" cy="7" r="5.5" />
          <path d="M5 5l4 4M9 5l-4 4" />
        </>
      )}
    </svg>
  );
}

export const PRIORITY_LABEL = { urgent: "Urgent", high: "High", medium: "Medium", low: "Low", none: "No priority" } as const;
export type PriorityName = keyof typeof PRIORITY_LABEL;

/** 3 ascending bars, or the red urgent square. */
export function PriorityGlyph({ priority, className }: { priority: PriorityName; className?: string }) {
  if (priority === "urgent")
    return (
      <span role="img" aria-label="Urgent" className={cn("inline-flex size-3.5 shrink-0 items-center justify-center rounded-[3px] bg-priority-urgent text-[10px] leading-none font-semibold text-fg-inverse", className)}>
        !
      </span>
    );
  const filled = { high: 3, medium: 2, low: 1, none: 0 }[priority];
  const tone = { high: "bg-priority-high", medium: "bg-priority-medium", low: "bg-priority-low", none: "" }[priority];
  return (
    <span role="img" aria-label={PRIORITY_LABEL[priority]} className={cn("inline-flex h-3 w-3 shrink-0 items-end gap-[1.5px]", className)}>
      {[4, 7, 10].map((h, i) => (
        <span key={h} style={{ height: h }} className={cn("w-[2px] rounded-[1px]", i < filled ? tone : "bg-priority-low opacity-40")} />
      ))}
    </span>
  );
}

// ---------- avatars & chips ----------

const TINTS = ["blue", "pink", "green", "amber", "purple", "teal"] as const;
const tintClass: Record<string, string> = {
  blue: "bg-tint-blue-bg text-tint-blue-fg",
  pink: "bg-tint-pink-bg text-tint-pink-fg",
  green: "bg-tint-green-bg text-tint-green-fg",
  amber: "bg-tint-amber-bg text-tint-amber-fg",
  purple: "bg-tint-purple-bg text-tint-purple-fg",
  teal: "bg-tint-teal-bg text-tint-teal-fg",
  indigo: "bg-accent-tint text-accent-tint-fg",
};
const dotClass: Record<string, string> = {
  blue: "bg-info",
  pink: "bg-hue-pink",
  green: "bg-success",
  amber: "bg-warning",
  purple: "bg-hue-purple",
  teal: "bg-tint-teal-fg",
  indigo: "bg-accent",
};

function hashTint(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TINTS[h % TINTS.length]!;
}

/** People (the founder and anyone who signs in) are round indigo avatars; agents are rounded-square tinted tiles with a bot glyph. */
export function Avatar({ name, size = 20, className }: { name: string | null; size?: 18 | 20 | 22 | 24; className?: string }) {
  const { people } = useMe();
  if (!name)
    return (
      <span title="Unassigned" aria-label="Unassigned" role="img" style={{ width: size, height: size }} className={cn("inline-block shrink-0 rounded-full border border-dashed border-border-strong", className)} />
    );
  const font = size >= 24 ? "text-[10px]" : size >= 20 ? "text-[9px]" : "text-[8px]";
  if (name === "founder" || people.includes(name)) {
    const label = name === "founder" ? "Founder" : name;
    return (
      <span title={label} role="img" aria-label={label} style={{ width: size, height: size }} className={cn("inline-flex shrink-0 items-center justify-center rounded-full bg-accent-tint font-semibold text-accent-tint-fg", font, className)}>
        {name.slice(0, 2).toUpperCase()}
      </span>
    );
  }
  return (
    <span title={`Agent: ${name}`} role="img" aria-label={`Agent ${name}`} style={{ width: size, height: size }} className={cn("inline-flex shrink-0 items-center justify-center rounded-[5px]", tintClass[hashTint(name)], className)}>
      <Bot style={{ width: size * 0.62, height: size * 0.62 }} strokeWidth={1.5} />
    </span>
  );
}

export function LabelChip({ name, color }: { name: string; color: string }) {
  return (
    <span className={cn("inline-flex h-[18px] items-center gap-1 rounded-xs px-1.5 text-[11px] leading-none font-medium text-fg-secondary", "bg-surface-1")}>
      <span className={cn("size-1.5 rounded-full", dotClass[color] ?? "bg-info")} />
      {name}
    </span>
  );
}

export function ColorDot({ color, className }: { color: string; className?: string }) {
  return <span className={cn("inline-block size-1.5 shrink-0 rounded-full", dotClass[color] ?? "bg-info", className)} />;
}

type BadgeTone = "danger" | "warning" | "neutral" | "accent";
const badgeTone: Record<BadgeTone, string> = {
  danger: "text-danger [&>i]:bg-danger",
  warning: "text-warning-fg [&>i]:bg-warning",
  neutral: "text-fg-secondary [&>i]:bg-fg-tertiary",
  accent: "text-accent-tint-fg [&>i]:bg-accent",
};

/** Bordered pill with a 6px dot and a label (status is never color alone). */
export function Badge({ tone = "neutral", children, title }: { tone?: BadgeTone; children: React.ReactNode; title?: string }) {
  return (
    <span title={title} className={cn("inline-flex h-[18px] max-w-full items-center gap-1 rounded-full border border-border-strong px-1.5 text-[11px] leading-none font-medium whitespace-nowrap", badgeTone[tone])}>
      <i className="size-1.5 shrink-0 rounded-full" />
      <span className="truncate">{children}</span>
    </span>
  );
}

export function Progress({ done, total, className }: { done: number; total: number; className?: string }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <span className={cn("block h-1 overflow-hidden rounded-full bg-surface-2", className)} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <span className="block h-full rounded-full bg-accent transition-[width] duration-[260ms] ease-[cubic-bezier(.23,1,.32,1)]" style={{ width: `${pct}%` }} />
    </span>
  );
}

// ---------- states ----------

export function EmptyState({ icon: Icon = InboxIcon, title, children, action }: { icon?: React.ElementType; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-border-strong px-5 py-6">
      <span className="inline-flex size-7 items-center justify-center rounded-md border border-border bg-surface-1 text-fg-tertiary">
        <Icon className="size-3.5" strokeWidth={1.5} />
      </span>
      <p className="text-h2 text-fg-primary">{title}</p>
      {children ? <div className="max-w-[460px] text-body text-fg-tertiary">{children}</div> : null}
      {action}
    </div>
  );
}

export function ErrorState({ title = "Something went wrong", message, action }: { title?: string; message: string; action?: React.ReactNode }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-2 rounded-lg border border-border bg-canvas px-5 py-5">
      <span className="flex items-center gap-2 text-h2 text-fg-primary">
        <AlertTriangle className="size-3.5 text-danger" strokeWidth={1.5} />
        {title}
      </span>
      <p className="text-body text-fg-secondary">{message}</p>
      {action}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden className={cn("block animate-pulse rounded-md bg-surface-1", className)} />;
}

export function Eyebrow({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("text-eyebrow text-fg-tertiary uppercase", className)}>{children}</div>;
}

// ---------- time ----------

export function relTime(ms: number, nowMs = Date.now()): string {
  const s = Math.round((nowMs - ms) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d === 1) return "Yesterday";
  if (d < 7) return `${d}d ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function absTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
