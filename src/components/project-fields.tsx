"use client";

import { Field, Input, Select, Textarea } from "./form";

export interface ProjectDraft {
  name: string;
  slug: string;
  keyPrefix: string;
  docRoots: string;
  sourceType: "none" | "table" | "adr";
  sourcePath: string;
  lease: string;
  review: boolean;
  /** Slug and prefix follow the name until the founder edits them. */
  touched: { slug: boolean; keyPrefix: boolean };
}

export const emptyProject: ProjectDraft = { name: "", slug: "", keyPrefix: "", docRoots: "", sourceType: "none", sourcePath: "", lease: "30", review: true, touched: { slug: false, keyPrefix: false } };

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
const prefixOf = (s: string) => s.replace(/[^a-zA-Z]/g, "").slice(0, 3).toUpperCase();

export function toProjectInput(d: ProjectDraft) {
  const roots = d.docRoots.split("\n").map((r) => r.trim()).filter(Boolean);
  const path = d.sourcePath.trim();
  const decisionSource = d.sourceType === "table" ? { type: "table" as const, path } : d.sourceType === "adr" ? { type: "adr" as const, dir: path } : { type: "none" as const };
  return { name: d.name, slug: d.slug, keyPrefix: d.keyPrefix, docRoots: roots, decisionSource, defaultLeaseMinutes: Number(d.lease) || 30, defaultReviewRequired: d.review };
}

export function ProjectFields({ draft, onChange, editing = false, idPrefix = "pf" }: { draft: ProjectDraft; onChange: (d: ProjectDraft) => void; editing?: boolean; idPrefix?: string }) {
  const id = (k: string) => `${idPrefix}-${k}`;
  const set = (patch: Partial<ProjectDraft>) => onChange({ ...draft, ...patch });
  return (
    <>
      <Field label="Name" htmlFor={id("name")}>
        <Input
          id={id("name")}
          autoFocus={!editing}
          required
          value={draft.name}
          placeholder="Kioku"
          onChange={(e) => {
            const name = e.target.value;
            set({
              name,
              slug: draft.touched.slug || editing ? draft.slug : slugify(name),
              keyPrefix: draft.touched.keyPrefix || editing ? draft.keyPrefix : prefixOf(name),
            });
          }}
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Slug" htmlFor={id("slug")} help="Used in URLs and the MCP URL">
          <Input id={id("slug")} required disabled={editing} value={draft.slug} className="font-mono" onChange={(e) => set({ slug: e.target.value, touched: { ...draft.touched, slug: true } })} />
        </Field>
        <Field label="Key prefix" htmlFor={id("prefix")} help="2–5 capital letters, e.g. KIO">
          <Input id={id("prefix")} required value={draft.keyPrefix} className="font-mono" onChange={(e) => set({ keyPrefix: e.target.value.toUpperCase(), touched: { ...draft.touched, keyPrefix: true } })} />
        </Field>
      </div>
      <Field label="Doc roots" htmlFor={id("roots")} help="One per line, relative to the projects root, e.g. misc/pms/docs/spec/**/*.md">
        <Textarea id={id("roots")} value={draft.docRoots} className="font-mono text-body-sm" placeholder="myapp/docs/**/*.md" onChange={(e) => set({ docRoots: e.target.value })} />
      </Field>
      <div className="grid grid-cols-[160px_1fr] gap-3">
        <Field label="Decisions" htmlFor={id("src")}>
          <Select id={id("src")} value={draft.sourceType} onChange={(e) => set({ sourceType: e.target.value as ProjectDraft["sourceType"] })}>
            <option value="none">None</option>
            <option value="table">Markdown table</option>
            <option value="adr">ADR folder</option>
          </Select>
        </Field>
        {draft.sourceType !== "none" && (
          <Field label={draft.sourceType === "table" ? "Table file" : "ADR folder"} htmlFor={id("src-path")}>
            <Input id={id("src-path")} required value={draft.sourcePath} className="font-mono" placeholder={draft.sourceType === "table" ? "misc/pms/docs/spec/decisions.md" : "myapp/docs/adr"} onChange={(e) => set({ sourcePath: e.target.value })} />
          </Field>
        )}
      </div>
      <Field label="Lease length (minutes)" htmlFor={id("lease")} help="How long a claim lasts without a write before it shows as stale">
        <Input id={id("lease")} type="number" min={1} max={1440} value={draft.lease} className="w-[120px]" onChange={(e) => set({ lease: e.target.value })} />
      </Field>
      <Field label="Review" htmlFor={id("review")} help="New tasks start with this; each task can still change it. Off: a submitted task goes straight to done">
        <label className="inline-flex h-7 items-center gap-2 text-body text-fg-primary">
          <input id={id("review")} type="checkbox" className="size-3.5 accent-(--color-accent)" checked={draft.review} onChange={(e) => set({ review: e.target.checked })} />
          Founder review required
        </label>
      </Field>
    </>
  );
}
