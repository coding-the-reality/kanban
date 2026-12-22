import { createHash } from "node:crypto";
import GithubSlugger from "github-slugger";
import { toString } from "mdast-util-to-string";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import type { Heading, Root } from "mdast";
import type { DecisionFailure, DocSection } from "./db/schema";

export const sha1 = (s: string): string => createHash("sha1").update(s).digest("hex");

const parser = unified().use(remarkParse).use(remarkGfm);

export function parseMd(md: string): Root {
  return parser.parse(md);
}

/**
 * Splits a document into heading sections. Anchors use github-slugger over the heading's text,
 * the same as rehype-slug, so they match the rendered page and GitHub.
 * A section runs to the next heading of the same or higher level (so it includes its subsections).
 */
export function parseSections(md: string): { title: string | null; sections: DocSection[] } {
  const tree = parseMd(md);
  const slugger = new GithubSlugger();
  const heads = tree.children
    .filter((n): n is Heading => n.type === "heading")
    .map((h) => ({ level: h.depth, heading: toString(h), start: h.position!.start.offset! }));
  const sections = heads.map((h, i) => {
    const next = heads.slice(i + 1).find((n) => n.level <= h.level);
    const end = next?.start ?? md.length;
    return { anchor: slugger.slug(h.heading), heading: h.heading, level: h.level, start: h.start, end, textHash: sha1(md.slice(h.start, end)) };
  });
  return { title: heads.find((h) => h.level === 1)?.heading ?? null, sections };
}

/** Plain text of a markdown fragment with all whitespace removed, for forgiving quote matching. */
export function squash(mdOrText: string, isMarkdown = true): string {
  const plain = isMarkdown ? toString(parseMd(mdOrText)) : mdOrText;
  return plain.replace(/\s+/g, "").toLowerCase();
}

export function sectionText(md: string, sections: DocSection[], anchor: string): string | null {
  const s = sections.find((x) => x.anchor === anchor);
  return s ? md.slice(s.start, s.end) : null;
}

// ---------- Rule 10: outdated doc comments ----------

/** Decision anchors: table codes (D-042) and ADR codes (ADR-007). Section slugs are lowercase, so they never collide. */
export const DECISION_CODE = /^(D|ADR)-\d+$/;

export interface AnchoredComment {
  anchor: string;
  quote: string | null;
}

/**
 * A comment is outdated when its section's anchor is gone, or its quote no longer appears in that section.
 * Decision comments anchor to a decision code (D-242, ADR-007) and check the decision's text instead.
 */
export function isOutdated(
  comment: AnchoredComment,
  doc: { content: string; sections: DocSection[] } | null,
  decisionRow?: (code: string) => string | null,
): boolean {
  let haystack: string | null;
  if (DECISION_CODE.test(comment.anchor) && decisionRow) haystack = decisionRow(comment.anchor);
  else haystack = doc ? sectionText(doc.content, doc.sections, comment.anchor) : null;
  if (haystack == null) return true;
  if (!comment.quote?.trim()) return false;
  return !squash(haystack).includes(squash(comment.quote, false));
}

// ---------- decisions.md ----------

export interface ParsedDecision {
  code: string;
  date: string;
  decision: string;
  rationale: string;
  status: string;
  title: string;
  rawRow: string;
  position: number;
}

export type { DecisionFailure };

/** Splits a GFM table row on unescaped pipes. */
export function splitRow(line: string): string[] {
  const cells = line.trim().split(/(?<!\\)\|/).map((c) => c.trim());
  if (cells[0] === "") cells.shift();
  if (cells.at(-1) === "") cells.pop();
  return cells;
}

export function decisionTitle(decision: string): string {
  const bold = /^\*\*(.+?)\*\*/.exec(decision.trim());
  const raw = bold ? bold[1]! : (decision.split(/(?<=[.!?])\s/)[0] ?? decision);
  const plain = raw.replace(/[`*_]/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[\s:.]+$/, "").trim();
  return plain.length > 140 ? `${plain.slice(0, 139)}…` : plain;
}

/** Every table row whose first cell starts with "D-" is a decision; rows that don't parse are reported, never dropped. */
export function parseDecisions(md: string): { rows: ParsedDecision[]; failures: DecisionFailure[] } {
  const rows: ParsedDecision[] = [];
  const failures: DecisionFailure[] = [];
  const seen = new Set<string>();
  md.split(/\r?\n/).forEach((line, i) => {
    if (!/^\s*\|\s*D-/i.test(line)) return;
    const fail = (error: string) => failures.push({ line: i + 1, raw: line, error });
    const cells = splitRow(line);
    if (cells.length !== 5) return fail(`Expected 5 cells (ID, Date, Decision, Rationale, Status), found ${cells.length}`);
    const [code, date, decision, rationale, status] = cells as [string, string, string, string, string];
    if (!/^D-\d{3,}$/.test(code)) return fail(`"${code}" isn't a decision code like D-001`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail(`"${date}" isn't a date like 2026-10-29`);
    if (!decision) return fail("Decision text is empty");
    if (!status) return fail("Status is empty");
    if (seen.has(code)) return fail(`${code} appears twice`);
    seen.add(code);
    rows.push({ code, date, decision, rationale, status, title: decisionTitle(decision), rawRow: line, position: rows.length });
  });
  return { rows, failures };
}

// ---------- ADR folders ----------

function frontmatter(md: string): Record<string, string> {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  if (!m) return {};
  return Object.fromEntries(
    m[1]!
      .split(/\r?\n/)
      .map((l) => /^([A-Za-z_-]+):\s*(.*)$/.exec(l))
      .filter((x): x is RegExpExecArray => !!x)
      .map((x) => [x[1]!.toLowerCase(), x[2]!.replace(/^["']|["']$/g, "").trim()]),
  );
}

/** Plain text of the first section whose heading is one of `names` (case-insensitive). */
function sectionBody(md: string, names: string[]): string {
  const { sections } = parseSections(md);
  const s = sections.find((x) => names.includes(x.heading.trim().toLowerCase()));
  if (!s) return "";
  return md.slice(s.start, s.end).replace(/^#+[^\n]*\n/, "").trim();
}

/**
 * One ADR file (Nygard or MADR style). Code: ADR-n from the title or filename, else the filename's
 * leading number (0007-use-sqlite.md -> ADR-007). Status and date from front matter, a "Status:" line,
 * or a "## Status" section.
 */
export function parseAdr(fileName: string, md: string, position: number): ParsedDecision | DecisionFailure {
  const fm = frontmatter(md);
  const heading = parseSections(md).sections.find((s) => s.level === 1)?.heading ?? fm.title ?? "";
  const named = /\bADR[-\s]?(\d+)/i.exec(heading) ?? /\bADR[-_]?(\d+)/i.exec(fileName);
  const num = named?.[1] ?? /^(\d+)/.exec(fileName)?.[1];
  if (!num) return { line: 1, raw: fileName, error: "No ADR number in the title or file name (expected 0007-title.md or ADR-007)" };
  const code = `ADR-${String(Number(num)).padStart(3, "0")}`;
  const title = heading.replace(/^\s*(ADR[-\s]?\d+|\d+)[.:)\s-]*/i, "").trim() || fileName.replace(/\.md$/, "");
  const line = (name: string) => new RegExp(`^\\s*\\**${name}\\**\\s*:\\s*\\**\\s*(.+?)\\s*\\**\\s*$`, "im").exec(md)?.[1];
  const status = fm.status || line("status") || sectionBody(md, ["status"]).split(/\r?\n/)[0]?.trim() || "Unknown";
  const date = fm.date || line("date") || "";
  const decision = sectionBody(md, ["decision", "decision outcome"]);
  const rationale = sectionBody(md, ["context", "context and problem statement"]);
  return { code, date, decision, rationale, status, title: decisionTitle(title), rawRow: md, position };
}
