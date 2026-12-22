import { db } from "@/server/db/client";

export const dynamic = "force-dynamic";

export function GET(): Response {
  try {
    db().$client.prepare("select 1").get();
    return Response.json({ ok: true });
  } catch (e) {
    console.error("[kanban] health check failed:", e);
    return Response.json({ ok: false }, { status: 503 });
  }
}
