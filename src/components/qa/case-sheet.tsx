"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bird, X } from "lucide-react";
import { setCanaryAction } from "@/app/actions";
import { Badge, Button } from "@/components/kb";
import { Input, Select } from "@/components/form";
import { Sheet, SheetClose, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useAction } from "@/components/use-action";
import { cn } from "@/lib/utils";
import type { CaseDetail } from "@/server/services/qa-cases";
import { LocalTime } from "./local-time";
import { ResultPill, RiskText } from "./shared";
import { useHref } from "./table";

const iconBtn = "inline-flex size-7 items-center justify-center rounded-sm text-fg-tertiary transition-colors duration-[140ms] hover:bg-surface-1 hover:text-fg-primary";

/** A test case as a side sheet over the Cases or Journeys list; open while ?case=KEY is in the URL. */
export function CaseSheet({ slug, c, readOnly }: { slug: string; c: CaseDetail; readOnly: boolean }) {
  const router = useRouter();
  const href = useHref();
  const close = () => router.replace(href({ case: null }), { scroll: false });
  const caseLink = (key: string) => (
    <Link key={key} href={href({ case: key })} scroll={false} className="font-mono text-body-sm text-fg-secondary hover:underline">
      {key}
    </Link>
  );
  return (
    <Sheet open onOpenChange={(o) => !o && close()}>
      <SheetContent aria-describedby={undefined} onCloseAutoFocus={(e) => (e.preventDefault(), document.querySelector<HTMLElement>(`[data-case-key="${c.key}"]`)?.focus())}>
        <header className="flex h-(--topbar-h) shrink-0 items-center gap-2 border-b border-border px-4">
          <SheetTitle className="font-mono text-body-sm text-fg-secondary">{c.key}</SheetTitle>
          <RiskText risk={c.risk} />
          <span className="text-meta text-fg-tertiary">v{c.version}</span>
          {c.status !== "active" && <Badge>{c.status}</Badge>}
          <SheetClose className={cn(iconBtn, "ml-auto")} aria-label="Close">
            <X className="size-3.5" strokeWidth={1.5} />
          </SheetClose>
        </header>
        {/* key: switching cases inside the sheet resets the canary form */}
        <CaseBody key={c.key} slug={slug} c={c} caseLink={caseLink} readOnly={readOnly} />
      </SheetContent>
    </Sheet>
  );
}

function CaseBody({ slug, c, caseLink, readOnly }: { slug: string; c: CaseDetail; caseLink: (k: string) => React.ReactNode; readOnly: boolean }) {
  const { run, pending } = useAction();
  const [verdict, setVerdict] = React.useState<"pass" | "fail">((c.canaryVerdict as "pass" | "fail") ?? "fail");
  const [defect, setDefect] = React.useState(c.canaryDefect ?? "");
  const links = Object.entries({ "Set up by": c.links.setUpBy, "Sets up": c.links.setsUp, Steps: c.links.steps, "Part of journeys": c.links.journeys, Related: c.links.related }).filter(([, v]) => v.length);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
      <div className="flex flex-col gap-1">
        <h2 className="text-h2 text-fg-primary">{c.title}</h2>
        <p className="text-body-sm text-fg-tertiary">
          {c.domain} · by {c.createdBy}
        </p>
        {c.duplicateOf && <p className="text-body-sm text-fg-tertiary">Duplicate of {caseLink(c.duplicateOf)}</p>}
        {c.candidates.length > 0 && <p className="text-body-sm text-warning-fg">Looks like: {c.candidates.map((x) => x.key).join(", ")} (awaiting resolve_duplicate)</p>}
      </div>
      {c.preconditions && <Block title="Preconditions">{c.preconditions}</Block>}
      <Block title="Steps">
        <ol className="list-decimal pl-5">
          {c.steps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
      </Block>
      <Block title="Expected">{c.expected}</Block>
      <Block title="Covers">
        <ul className="flex flex-col gap-0.5">
          {c.targets.map((t) => (
            <li key={`${t.item}-${t.dimension}`} className="flex items-center gap-1.5">
              <span className="font-mono text-[11px] text-fg-tertiary">#{t.item}</span>
              {t.kind === "section" && t.path ? (
                <Link href={`/p/${slug}/docs/${t.path}#${t.anchor}`} title={`${t.path}#${t.anchor}`} className="min-w-0 truncate hover:underline">
                  {t.detail || `${t.path}#${t.anchor}`}
                </Link>
              ) : (
                <span className="min-w-0 truncate">{t.name}</span>
              )}
              <span className="text-meta text-fg-tertiary">{t.dimension}</span>
              {t.suspect && <Badge tone="warning">source changed</Badge>}
            </li>
          ))}
        </ul>
      </Block>
      {links.length > 0 && (
        <Block title="Links">
          {links.map(([k, v]) => (
            <div key={k} className="flex flex-wrap items-center gap-1.5">
              <span className="text-fg-tertiary">{k}:</span>
              {v.map((x) => caseLink(x))}
            </div>
          ))}
        </Block>
      )}
      <Block title={`Results (${c.results.length})`}>
        {c.results.length ? (
          <ul className="flex flex-col gap-1.5">
            {c.results.map((r, i) => (
              <li key={i} className="flex flex-col gap-0.5">
                <span className="flex items-center gap-1.5">
                  <Link href={`/p/${slug}/qa/runs?run=${r.run}`} className="text-fg-secondary hover:underline">
                    Run {r.run}
                  </Link>
                  <ResultPill verdict={r.final} />
                  <span className="text-fg-tertiary">{r.executor ?? ""}</span>
                  {r.verifyVerdict && (
                    <span className={cn("text-body-sm", r.verifyVerdict === r.verdict ? "text-fg-tertiary" : "text-danger")}>
                      verified {r.verifyVerdict} by {r.verifier}
                    </span>
                  )}
                  {r.defect && (
                    <Link href={`/p/${slug}/t/${r.defect}`} className="font-mono text-fg-secondary hover:underline">
                      {r.defect}
                    </Link>
                  )}
                  {r.at && <LocalTime ms={r.at} className="ml-auto text-meta text-fg-tertiary" />}
                </span>
                {(r.notes || r.evidence) && <span className="line-clamp-2 text-body-sm text-fg-tertiary">{r.notes ?? r.evidence}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <span className="text-fg-tertiary">Not run yet</span>
        )}
      </Block>
      {!readOnly && c.status === "active" && (
        <Block title="Canary">
          <p className="text-body-sm text-fg-tertiary">A hidden holdout: agents can&apos;t tell. An agent whose verdict differs from the known one has its unverified results thrown out.</p>
          <div className="flex flex-wrap items-center gap-2">
            <Select aria-label="Known verdict" value={verdict} onChange={(e) => setVerdict(e.target.value as "pass" | "fail")} className="h-7 w-[110px]">
              <option value="fail">must fail</option>
              <option value="pass">must pass</option>
            </Select>
            <Input aria-label="Known defect key" placeholder="Known defect, e.g. KIO-40" value={defect} onChange={(e) => setDefect(e.target.value)} className="h-7 w-[170px]" />
            <Button size="sm" busy={pending} onClick={() => run(() => setCanaryAction(slug, c.key, { canary: true, verdict, defect: defect.trim() || null }), "Canary set")}>
              <Bird strokeWidth={1.5} />
              {c.canary ? "Update" : "Make canary"}
            </Button>
            {c.canary && (
              <Button size="sm" variant="ghost" busy={pending} onClick={() => run(() => setCanaryAction(slug, c.key, { canary: false }), "Canary removed")}>
                Remove
              </Button>
            )}
          </div>
        </Block>
      )}
      <Block title="Timeline">
        <ul className="flex flex-col gap-0.5">
          {c.activity.map((a) => (
            <li key={a.id} className="flex gap-2 text-body-sm">
              <span className="text-fg-secondary">{a.actor}</span>
              <span className="text-fg-tertiary">{a.action.replace(/^qa\./, "").replace(/[._]/g, " ")}</span>
              <LocalTime ms={a.at} className="ml-auto text-meta text-fg-tertiary" />
            </li>
          ))}
        </ul>
      </Block>
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-eyebrow text-fg-tertiary uppercase">{title}</span>
      <div className="text-body whitespace-pre-wrap text-fg-primary">{children}</div>
    </div>
  );
}
