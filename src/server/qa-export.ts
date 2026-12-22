import { asc, eq } from "drizzle-orm";
import writeXlsxFile from "write-excel-file/node";
import { qaCases, qaCovers, qaItems, type QaCase } from "./db/schema";
import { read, type Scope } from "./services/core";
import { listCases, listJourneys, type Journey } from "./services/qa-cases";
import { caseKey } from "./services/qa-inventory";

export interface ExportFilter {
  domain?: string;
  status?: QaCase["status"];
}

/** A case as written down for people: canary flags are left out on purpose, an export may end up where agents can read it. */
export interface CaseExport {
  key: string;
  title: string;
  domain: string;
  risk: string;
  status: string;
  lastResult: string;
  preconditions: string;
  steps: string[];
  expected: string;
  covers: string[];
}

export function exportCases(p: Scope, filter: ExportFilter = {}): CaseExport[] {
  const q = read();
  const rows = listCases(p, filter, false, q);
  const full = new Map(q.select().from(qaCases).where(eq(qaCases.projectId, p.id)).orderBy(asc(qaCases.number)).all().map((c) => [caseKey(p, c.number), c]));
  const covers = new Map<number, string[]>();
  for (const c of q
    .select({ caseId: qaCovers.caseId, dimension: qaCovers.dimension, name: qaItems.name, kind: qaItems.kind, path: qaItems.path, anchor: qaItems.anchor, detail: qaItems.detail })
    .from(qaCovers)
    .innerJoin(qaItems, eq(qaItems.id, qaCovers.itemId))
    .where(eq(qaItems.projectId, p.id))
    .all()) {
    const what = c.kind === "section" && c.path ? `${c.detail || c.name} (${c.path}${c.anchor ? `#${c.anchor}` : ""})` : `${c.kind} ${c.name}`;
    covers.set(c.caseId, [...(covers.get(c.caseId) ?? []), `${what}: ${c.dimension}`]);
  }
  return rows.map((r) => {
    const c = full.get(r.key)!;
    return { key: r.key, title: r.title, domain: r.domain, risk: r.risk, status: r.status, lastResult: r.lastVerdict ?? "not run", preconditions: c.preconditions, steps: c.steps, expected: c.expected, covers: covers.get(c.id) ?? [] };
  });
}

export function exportJourneys(p: Scope): Journey[] {
  return listJourneys(p);
}

// ---------- Markdown ----------

const line = (s: string) => s.replace(/\s*\n\s*/g, " ").trim();

export function casesMarkdown(projectName: string, cases: CaseExport[], filter: ExportFilter): string {
  const scope = [filter.domain && `domain ${filter.domain}`, filter.status && `status ${filter.status}`].filter(Boolean).join(", ");
  const out = [`# ${projectName}: test cases`, "", `${cases.length} cases${scope ? ` (${scope})` : ""}.`];
  for (const domain of [...new Set(cases.map((c) => c.domain))]) {
    out.push("", `## ${domain}`);
    for (const c of cases.filter((x) => x.domain === domain)) {
      out.push("", `### ${c.key}: ${line(c.title)}`, "", `Risk: ${c.risk} · Status: ${c.status} · Last result: ${c.lastResult}`);
      if (c.preconditions.trim()) out.push("", "**Preconditions**", "", c.preconditions.trim());
      out.push("", "**Steps**", "", ...c.steps.map((s, i) => `${i + 1}. ${line(s)}`));
      out.push("", "**Expected**", "", c.expected.trim());
      if (c.covers.length) out.push("", "**Covers**", "", ...c.covers.map((x) => `- ${line(x)}`));
    }
  }
  return `${out.join("\n")}\n`;
}

export function journeysMarkdown(projectName: string, journeys: Journey[]): string {
  const out = [`# ${projectName}: journeys`, "", `${journeys.length} journeys.`];
  for (const j of journeys) {
    out.push("", `## ${j.key}: ${line(j.title)}`, "", `Last result: ${j.lastVerdict ?? "not run"} · ${j.steps.length} steps`, "");
    out.push(...j.steps.map((s, i) => `${i + 1}. ${s.key}: ${line(s.title)} (${s.lastVerdict ?? "not run"})`));
  }
  return `${out.join("\n")}\n`;
}

// ---------- Excel ----------

// Excel refuses a cell longer than this
const cell = (s: string) => ({ value: s.length > 32_000 ? `${s.slice(0, 31_999)}…` : s, wrap: true, alignVertical: "top" as const });
const header = (s: string) => ({ value: s, fontWeight: "bold" as const });

export function casesXlsx(cases: CaseExport[]): Promise<Buffer> {
  const cols: [string, number, (c: CaseExport) => string][] = [
    ["Key", 10, (c) => c.key],
    ["Title", 40, (c) => c.title],
    ["Domain", 14, (c) => c.domain],
    ["Risk", 10, (c) => c.risk],
    ["Status", 10, (c) => c.status],
    ["Last result", 11, (c) => c.lastResult],
    ["Preconditions", 30, (c) => c.preconditions],
    ["Steps", 50, (c) => c.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")],
    ["Expected", 40, (c) => c.expected],
    ["Covers", 40, (c) => c.covers.join("\n")],
  ];
  const data = [cols.map(([h]) => header(h)), ...cases.map((c) => cols.map(([, , f]) => cell(f(c))))];
  return writeXlsxFile(data, { sheet: "Cases", columns: cols.map(([, width]) => ({ width })), stickyRowsCount: 1 }).toBuffer();
}

export function journeysXlsx(journeys: Journey[]): Promise<Buffer> {
  const summary = [
    ["Key", "Journey", "Steps", "Last result", "Path"].map(header),
    ...journeys.map((j) => [cell(j.key), cell(j.title), { value: j.steps.length }, cell(j.lastVerdict ?? "not run"), cell(j.steps.map((s) => s.key).join(" → "))]),
  ];
  const steps = [
    ["Journey", "Step", "Case", "Title", "Last result"].map(header),
    ...journeys.flatMap((j) => j.steps.map((s, i) => [cell(j.key), { value: i + 1 }, cell(s.key), cell(s.title), cell(s.lastVerdict ?? "not run")])),
  ];
  return writeXlsxFile([
    { data: summary, sheet: "Journeys", columns: [{ width: 10 }, { width: 50 }, { width: 7 }, { width: 11 }, { width: 60 }], stickyRowsCount: 1 },
    { data: steps, sheet: "Steps", columns: [{ width: 10 }, { width: 6 }, { width: 10 }, { width: 50 }, { width: 11 }], stickyRowsCount: 1 },
  ]).toBuffer();
}
