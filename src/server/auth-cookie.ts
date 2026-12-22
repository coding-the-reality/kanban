import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Sign-in cookie, signed with KANBAN_SECRET. Pure crypto, no database, so proxy.ts can check it on
 * every request. Writes, the live stream and the layout re-check the user in the database too
 * (disabled people stop there at once); page reads by a disabled person end when the cookie expires.
 */
export const SESSION_COOKIE = "kb_session";
export const SESSION_MS = 7 * 24 * 60 * 60 * 1000;

/** Off by default: a board that only this machine reaches keeps working without sign-in. */
export const authRequired = (): boolean => process.env.KANBAN_AUTH === "required";

/**
 * An agent's device token: `X-Board-Token: kbt_...`, or `Authorization: Bearer kbt_...`. The first
 * works behind a proxy that uses Authorization for its own Basic auth.
 */
export function presentedToken(h: Headers): string | null {
  return h.get("x-board-token")?.trim() || h.get("authorization")?.match(/^Bearer (\S+)$/)?.[1] || null;
}

/**
 * Rollout window (KANBAN_TOKEN_GRACE_UNTIL, an ISO time): until then /mcp and /api/events still accept
 * calls that send no token at all, as before sign-in. A wrong token is refused either way.
 */
export const tokenGrace = (now = Date.now()): boolean => now < Date.parse(process.env.KANBAN_TOKEN_GRACE_UNTIL ?? "");

function secret(): string {
  const s = process.env.KANBAN_SECRET ?? "";
  // fail closed: without a secret nobody's cookie verifies
  if (s.length < 32) throw new Error("KANBAN_AUTH=required needs KANBAN_SECRET (32+ characters)");
  return s;
}

const mac = (payload: string) => createHmac("sha256", secret()).update(payload).digest("base64url");

export function signSession(username: string, now = Date.now()): string {
  const payload = `${username}.${now + SESSION_MS}`;
  return `${payload}.${mac(payload)}`;
}

/** The username in a valid, unexpired cookie, else null. */
export function verifySession(value: string | undefined, now = Date.now()): string | null {
  const parts = value?.split(".");
  if (parts?.length !== 3) return null;
  const [username, exp, sig] = parts as [string, string, string];
  const want = Buffer.from(mac(`${username}.${exp}`));
  const got = Buffer.from(sig);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  return Number(exp) > now ? username : null;
}
