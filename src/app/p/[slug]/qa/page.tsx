import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

const PAGES = ["gate", "atlas", "cases", "journeys", "runs"];

/** /qa is the release gate. Old ?tab= links (task bodies, defect descriptions) land on the page that replaced the tab. */
export default async function QaPage({ params, searchParams }: PageProps<"/p/[slug]/qa">) {
  const { slug } = await params;
  const sp = await searchParams;
  const tab = typeof sp.tab === "string" && PAGES.includes(sp.tab) ? sp.tab : "gate";
  const rest = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" && k !== "tab" ? [[k, v]] : [])));
  redirect(`/p/${slug}/qa/${tab}${rest.size ? `?${rest}` : ""}`);
}
