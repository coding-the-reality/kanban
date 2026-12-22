import { NextResponse, type NextRequest } from "next/server";
import { authRequired, presentedToken, SESSION_COOKIE, tokenGrace, verifySession } from "@/server/auth-cookie";

// signed-out visitors may only sign in, accept an invite, or read the health check and the agent docs
const OPEN = /^\/(login|invite\/[^/]+|api\/health|llms\.txt|hook\.sh)$/;
// agents send a device token here; the route checks it against the database
const BEARER = /^\/(mcp|api\/events|api\/messages)$/;

/**
 * With KANBAN_AUTH=required, every request needs the signed sign-in cookie (or, for agents, a token).
 * This is the fast gate; server actions, the layout, /mcp and the /api routes check the database as well.
 */
export function proxy(req: NextRequest): NextResponse {
  if (!authRequired()) return NextResponse.next();
  const { pathname, search } = req.nextUrl;
  if (OPEN.test(pathname)) return NextResponse.next();
  if (BEARER.test(pathname) && (presentedToken(req.headers) || tokenGrace())) return NextResponse.next();
  if (verifySession(req.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();
  if (req.method !== "GET" || BEARER.test(pathname) || pathname.startsWith("/api/") || pathname.endsWith("/export")) {
    return NextResponse.json({ error: "Sign in first: a browser session, or an agent token in the X-Board-Token header" }, { status: 401 });
  }
  // Next needs an absolute URL here and sends it back relative when the host matches, so it stays https behind the tunnel
  return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(pathname + search)}`, req.url));
}

export const config = { matcher: ["/((?!_next/static|_next/image|icon.svg|favicon.ico).*)"] };
