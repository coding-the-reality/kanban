import type * as React from "react";

/** A titled block in the task detail: eyebrow-sized heading, optional right-side meta. */
export function Section({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <header className="flex h-6 items-center justify-between">
        <h3 className="text-label text-fg-primary">{title}</h3>
        {aside}
      </header>
      {children}
    </section>
  );
}
