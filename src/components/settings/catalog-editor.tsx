"use client";

import * as React from "react";
import { Archive, ArchiveRestore, Plus } from "lucide-react";
import { createLabelAction, createMilestoneAction, updateLabelAction, updateMilestoneAction } from "@/app/actions";
import { Badge, Button, ColorDot } from "@/components/kb";
import { Input, Select } from "@/components/form";
import { useAction } from "@/components/use-action";

export interface CatalogItem {
  id: number;
  name: string;
  color?: string;
  archived: boolean;
  /** Tasks that use it, shown so archiving isn't a surprise. */
  uses: number;
}

type Kind = "milestone" | "label";

function Row({ slug, kind, item, colors, readOnly }: { slug: string; kind: Kind; item: CatalogItem; colors: readonly string[]; readOnly: boolean }) {
  const { run } = useAction();
  const [name, setName] = React.useState(item.name);
  React.useEffect(() => setName(item.name), [item.name]);
  const update = (patch: { name?: string; color?: string; archived?: boolean }, done?: string) =>
    run<unknown>(() => (kind === "milestone" ? updateMilestoneAction(slug, item.id, patch) : updateLabelAction(slug, item.id, patch as Parameters<typeof updateLabelAction>[2])), done);
  const rename = () => {
    const next = name.trim();
    if (!next || next === item.name) return setName(item.name);
    void update({ name: next }, "Renamed");
  };
  return (
    <li className="flex h-11 items-center gap-2 border-b border-border-subtle px-3 last:border-b-0">
      {item.color && <ColorDot color={item.color} />}
      <Input
        aria-label={`${kind} name`}
        value={name}
        disabled={readOnly || item.archived}
        onChange={(e) => setName(e.target.value)}
        onBlur={rename}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") setName(item.name);
        }}
        className="max-w-[280px] border-transparent bg-transparent hover:border-border focus:border-border-strong"
      />
      {item.color && (
        <Select aria-label={`${item.name} color`} value={item.color} disabled={readOnly || item.archived} onChange={(e) => update({ color: e.target.value })} className="w-[104px]">
          {colors.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
      )}
      <span className="text-meta text-fg-tertiary">
        {item.uses} {item.uses === 1 ? "task" : "tasks"}
      </span>
      {item.archived && <Badge>Archived</Badge>}
      <span className="flex-1" />
      {!readOnly && (
        <Button size="sm" variant="ghost" onClick={() => update({ archived: !item.archived }, item.archived ? `${item.name} restored` : `${item.name} archived`)}>
          {item.archived ? <ArchiveRestore strokeWidth={1.5} /> : <Archive strokeWidth={1.5} />}
          {item.archived ? "Restore" : "Archive"}
        </Button>
      )}
    </li>
  );
}

/** Milestones or labels: add, rename in place, recolor, archive or restore. */
export function CatalogEditor({ slug, kind, items, colors = [], readOnly }: { slug: string; kind: Kind; items: CatalogItem[]; colors?: readonly string[]; readOnly: boolean }) {
  const { run, pending } = useAction();
  const [name, setName] = React.useState("");
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    const r = await run<unknown>(() => (kind === "milestone" ? createMilestoneAction(slug, { name: n }) : createLabelAction(slug, { name: n })), `${n} added`);
    if (r) setName("");
  };
  return (
    <div className="flex flex-col gap-2">
      {items.length === 0 ? (
        <p className="text-body-sm text-fg-tertiary">{kind === "milestone" ? "No milestones yet. Agents can add them with create_tasks too." : "No labels yet. Agents can add them with create_tasks too."}</p>
      ) : (
        <ul className="flex flex-col rounded-lg border border-border">
          {items.map((it) => (
            <Row key={it.id} slug={slug} kind={kind} item={it} colors={colors} readOnly={readOnly} />
          ))}
        </ul>
      )}
      {!readOnly && (
        <form onSubmit={add} className="flex items-center gap-2">
          <Input aria-label={`New ${kind} name`} placeholder={kind === "milestone" ? "New milestone" : "New label"} value={name} onChange={(e) => setName(e.target.value)} className="max-w-[280px]" maxLength={80} />
          <Button type="submit" size="sm" busy={pending} disabled={!name.trim()}>
            <Plus strokeWidth={1.5} />
            Add
          </Button>
        </form>
      )}
    </div>
  );
}
