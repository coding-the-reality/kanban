import { expect, it } from "vitest";
import { GET } from "@/app/llms.txt/route";

it("/llms.txt serves the overview, the setup guide and the agent protocol as markdown", async () => {
  const res = GET();
  expect(res.headers.get("content-type")).toMatch(/^text\/markdown/);
  const text = await res.text();
  const at = (s: string) => text.indexOf(s);
  expect(at("# Kanban")).toBe(0);
  expect(at("# Put another project on the board")).toBeGreaterThan(0);
  expect(at("# Agent protocol")).toBeGreaterThan(at("# Put another project on the board"));
});
