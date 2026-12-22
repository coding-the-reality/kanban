"use client";

import * as React from "react";
import Link from "next/link";
import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import { draggable, dropTargetForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { attachClosestEdge, extractClosestEdge, type Edge } from "@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge";
import { ArrowDownToLine, ArrowUpToLine, ListChecks, MoreHorizontal } from "lucide-react";
import type { TaskCard as Card } from "@/server/services/tasks";
import { Avatar, Badge, LabelChip, PriorityGlyph, STATUS_LABEL, StatusIcon, type StatusName } from "@/components/kb";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export interface CardDragData {
  [k: string | symbol]: unknown;
  kind: "card";
  key: string;
  status: StatusName;
}
export const isCardData = (d: Record<string | symbol, unknown>): d is CardDragData => d.kind === "card";

export interface CardProps {
  card: Card;
  href: string;
  statuses: readonly StatusName[];
  readOnly: boolean;
  onMove: (status: StatusName, index: number | "end") => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLAnchorElement>) => void;
}

/** Board card (pack: radius 8, padding 10x12, shadow-sm, lifts 1px on hover). The link opens the task sheet. */
export function TaskCardView({ card, href, statuses, readOnly, onMove, onKeyDown }: CardProps) {
  const ref = React.useRef<HTMLAnchorElement>(null);
  const [edge, setEdge] = React.useState<Edge | null>(null);
  const [dragging, setDragging] = React.useState(false);

  React.useEffect(() => {
    const el = ref.current;
    if (!el || readOnly) return;
    const data: CardDragData = { kind: "card", key: card.key, status: card.status };
    return combine(
      draggable({ element: el, getInitialData: () => data, onDragStart: () => setDragging(true), onDrop: () => setDragging(false) }),
      dropTargetForElements({
        element: el,
        canDrop: ({ source }) => isCardData(source.data) && source.data.key !== card.key,
        getData: ({ input, element }) => attachClosestEdge(data, { input, element, allowedEdges: ["top", "bottom"] }),
        onDrag: ({ self }) => setEdge(extractClosestEdge(self.data)),
        onDragLeave: () => setEdge(null),
        onDrop: () => setEdge(null),
      }),
    );
  }, [card.key, card.status, readOnly]);

  const more = card.labels.length - 2;
  return (
    <div className="group relative">
      {edge && <span aria-hidden className={cn("absolute right-1 left-1 z-1 h-0.5 rounded-full bg-accent", edge === "top" ? "-top-[5px]" : "-bottom-[5px]")} />}
      <Link
        ref={ref}
        href={href}
        scroll={false}
        data-card-key={card.key}
        data-status={card.status}
        onKeyDown={onKeyDown}
        aria-keyshortcuts={readOnly ? undefined : "Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown"}
        className={cn(
          "flex flex-col gap-1.5 rounded-base bg-canvas p-3 elev-sm transition-[transform,box-shadow] duration-[140ms] hover:-translate-y-px hover:elev-md",
          dragging && "opacity-40",
        )}
      >
        <span className="flex items-center justify-between gap-2 pr-6">
          <span className="font-mono text-[11px] text-fg-tertiary">{card.key}</span>
          <span>
            <Avatar name={card.assignee} size={18} />
          </span>
        </span>
        <span className="line-clamp-2 text-body-medium text-fg-primary">{card.title}</span>
        {(card.blockedReason || card.waitingOnFounder || card.stale || card.waitingOn.length > 0 || card.reviewer) && (
          <span className="flex flex-wrap gap-1">
            {card.blockedReason && (
              <Badge tone="danger" title={card.blockedReason}>
                Blocked
              </Badge>
            )}
            {card.waitingOnFounder && <Badge tone="accent">Waiting on you</Badge>}
            {card.stale && <Badge tone="danger">Stale {card.staleMinutes}m</Badge>}
            {card.waitingOn.length > 0 && <Badge tone="neutral">Waits on {card.waitingOn.join(", ")}</Badge>}
            {card.reviewer && <Badge tone="neutral">Reviewing: {card.reviewer}</Badge>}
          </span>
        )}
        <span className="flex min-w-0 items-center gap-1.5">
          <PriorityGlyph priority={card.priority} />
          {card.labels.slice(0, 2).map((l) => (
            <LabelChip key={l.id} name={l.name} color={l.color} />
          ))}
          {more > 0 && <span className="text-meta text-fg-tertiary">+{more}</span>}
          <span className="flex-1" />
          {card.criteriaTotal > 0 && (
            <span className={cn("inline-flex items-center gap-1 font-mono text-[11px]", card.criteriaDone === card.criteriaTotal ? "text-status-done" : "text-fg-tertiary")} aria-label={`${card.criteriaDone} of ${card.criteriaTotal} criteria met`}>
              <ListChecks className="size-3" strokeWidth={1.5} />
              {card.criteriaDone}/{card.criteriaTotal}
            </span>
          )}
        </span>
      </Link>
      {!readOnly && (
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={`Move ${card.key}`}
            className="absolute top-1.5 right-1.5 inline-flex size-6 items-center justify-center rounded-sm text-fg-tertiary opacity-0 transition-[opacity,background-color] duration-[140ms] group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-surface-1 hover:text-fg-primary focus-visible:opacity-100 data-[state=open]:opacity-100"
          >
            <MoreHorizontal className="size-3.5" strokeWidth={1.5} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-[200px]">
            <DropdownMenuLabel>Move to</DropdownMenuLabel>
            {statuses
              .filter((s) => s !== card.status)
              .map((s) => (
                <DropdownMenuItem key={s} onSelect={() => onMove(s, 0)}>
                  <StatusIcon status={s} />
                  {STATUS_LABEL[s]}
                </DropdownMenuItem>
              ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onMove(card.status, 0)}>
              <ArrowUpToLine strokeWidth={1.5} />
              Top of column
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onMove(card.status, "end")}>
              <ArrowDownToLine strokeWidth={1.5} />
              Bottom of column
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
