import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { and, asc, eq, isNull, ne } from "drizzle-orm";
import { agents, devices, users, type User } from "../db/schema";
import { FOUNDER, fail, isHuman, read, write, type Actor } from "./core";

/** Same shape as agent names: a username is the actor string written on everything the person does. */
export const USERNAME = /^[a-z0-9][a-z0-9_-]{1,39}$/;
const INVITE_MS = 7 * 24 * 60 * 60 * 1000;
const MIN_PASSWORD = 10;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const token = (prefix: string) => `${prefix}${randomBytes(32).toString("base64url")}`;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("base64url")}$${scryptSync(password, salt, 32).toString("base64url")}`;
}

export function passwordMatches(password: string, stored: string | null): boolean {
  const [kind, salt, hash] = stored?.split("$") ?? [];
  if (kind !== "scrypt" || !salt || !hash) return false;
  const want = Buffer.from(hash, "base64url");
  const got = scryptSync(password, Buffer.from(salt, "base64url"), want.length);
  return timingSafeEqual(got, want);
}

export type Person = Pick<User, "username" | "admin">;
export interface PersonRow extends Person {
  invited: boolean;
  disabled: boolean;
  devices: number;
}

/** A signed-in person who may still act: exists, has set a password, not disabled. */
export function activeUser(username: string): Person | null {
  const u = read().select().from(users).where(eq(users.username, username)).get();
  return u && u.passwordHash && u.disabledAt == null ? { username: u.username, admin: u.admin } : null;
}

export function listPeople(): PersonRow[] {
  const q = read();
  const counts = new Map<number, number>();
  for (const d of q.select({ userId: devices.userId }).from(devices).where(isNull(devices.revokedAt)).all()) counts.set(d.userId, (counts.get(d.userId) ?? 0) + 1);
  return q
    .select()
    .from(users)
    .orderBy(asc(users.username))
    .all()
    .map((u) => ({ username: u.username, admin: u.admin, invited: u.passwordHash == null, disabled: u.disabledAt != null, devices: counts.get(u.id) ?? 0 }));
}

/**
 * Invites a new person, or gives an existing one a fresh link (a password reset). Returns the
 * secret for /invite/<secret>; only its hash is stored.
 */
export function invite(username: string, admin = false): string {
  const name = username.trim().toLowerCase();
  if (!USERNAME.test(name)) fail("invalid", "A username is 2 to 40 lower-case letters, digits, - or _");
  const secret = token("");
  write((q) => {
    const existing = q.select().from(users).where(eq(users.username, name)).get();
    const set = { inviteHash: sha256(secret), inviteExpiresAt: Date.now() + INVITE_MS };
    if (existing) {
      q.update(users).set(set).where(eq(users.id, existing.id)).run();
      return;
    }
    // an agent's history would turn into a person's
    if (name !== FOUNDER && q.select({ name: agents.name }).from(agents).where(eq(agents.name, name)).get()) fail("conflict", `"${name}" is already an agent's name`);
    q.insert(users).values({ username: name, admin, ...set }).run();
  });
  return secret;
}

/** Who an unexpired invite is for, or null. */
export function inviteFor(secret: string): string | null {
  const u = read().select().from(users).where(eq(users.inviteHash, sha256(secret))).get();
  return u && u.disabledAt == null && (u.inviteExpiresAt ?? 0) > Date.now() ? u.username : null;
}

/** Sets the password and spends the invite. */
export function acceptInvite(secret: string, password: string): string {
  const username = inviteFor(secret);
  if (!username) fail("invalid", "This link has expired or was already used. Ask for a new one.");
  if (password.length < MIN_PASSWORD) fail("invalid", `Use at least ${MIN_PASSWORD} characters`);
  write((q) => q.update(users).set({ passwordHash: hashPassword(password), inviteHash: null, inviteExpiresAt: null }).where(eq(users.username, username!)).run());
  return username!;
}

// shortcut: failed sign-ins are counted in memory per username, so a restart forgets them; fine for one container
const failures = new Map<string, { n: number; since: number }>();
const LOCK_AFTER = 10;
const LOCK_MS = 15 * 60_000;

/** The username when the password is right; refuses after 10 wrong tries in 15 minutes. */
export function signIn(username: string, password: string, now = Date.now()): string {
  const name = username.trim().toLowerCase();
  const f = failures.get(name);
  if (f && now - f.since < LOCK_MS && f.n >= LOCK_AFTER) fail("forbidden", "Too many wrong passwords. Try again in 15 minutes.");
  const u = read().select().from(users).where(eq(users.username, name)).get();
  // hash even for unknown names so timing doesn't tell which usernames exist
  const ok = passwordMatches(password, u?.passwordHash ?? "scrypt$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA") && u != null && u.disabledAt == null;
  if (!ok) {
    failures.set(name, f && now - f.since < LOCK_MS ? { n: f.n + 1, since: f.since } : { n: 1, since: now });
    fail("forbidden", "Wrong username or password");
  }
  failures.delete(name);
  return name;
}

export function setDisabled(username: string, disabled: boolean, by: Actor): void {
  if (username === by) fail("invalid", "You can't disable yourself");
  write((q) => {
    const r = q.update(users).set({ disabledAt: disabled ? Date.now() : null }).where(eq(users.username, username)).run();
    if (!r.changes) fail("not_found", `No person called ${username}`);
  });
}

// ---------- devices: tokens a person's agents send ----------

export interface DeviceRow {
  id: number;
  label: string;
  planner: boolean;
  wake: boolean;
  prefix: string;
  lastUsedAt: number | null;
  createdAt: number;
}

/** The token's owner and its machine: agents are named `<machine>-...`. */
export interface DeviceOwner extends Person {
  machine: string;
  planner: boolean;
  /** Messages may wake its idle agents. */
  wake: boolean;
}

export const MACHINE = /^[a-z0-9][a-z0-9-]{1,29}$/;

const userId = (username: string) => read().select({ id: users.id }).from(users).where(eq(users.username, username)).get()?.id ?? fail("not_found", `No person called ${username}`);

/** `claude` and `claude-pc`: agents of the second would also carry the first's prefix. */
const overlaps = (a: string, b: string) => a === b || a.startsWith(`${b}-`) || b.startsWith(`${a}-`);

/** Mints a token for one machine; the caller shows it once. A machine name, and the agent names under it, belong to one person. */
export function addDevice(username: string, machine: string, planner = false): string {
  const name = machine.trim().toLowerCase();
  if (!MACHINE.test(name)) fail("invalid", "Name the machine in 2 to 30 lower-case letters, digits or -, e.g. claude-pc or rafi-laptop");
  const secret = token("kbt_");
  const id = userId(username);
  write((q) => {
    const theirs = q.select({ label: devices.label }).from(devices).where(and(ne(devices.userId, id), isNull(devices.revokedAt))).all();
    const clash = theirs.find((d) => overlaps(d.label, name))?.label;
    if (clash === name) fail("conflict", `"${name}" is someone else's machine`);
    if (clash) fail("conflict", `"${name}" is too close to someone else's machine "${clash}": their agents' names would overlap`);
    q.insert(devices).values({ userId: id, label: name, planner, tokenHash: sha256(secret), prefix: secret.slice(0, 12) }).run();
  });
  return secret;
}

export function listDevices(username: string): DeviceRow[] {
  return read()
    .select({ id: devices.id, label: devices.label, planner: devices.planner, wake: devices.wake, prefix: devices.prefix, lastUsedAt: devices.lastUsedAt, createdAt: devices.createdAt })
    .from(devices)
    .where(and(eq(devices.userId, userId(username)), isNull(devices.revokedAt)))
    .orderBy(asc(devices.id))
    .all();
}

export function revokeDevice(username: string, id: number): void {
  write((q) => {
    const r = q.update(devices).set({ revokedAt: Date.now() }).where(and(eq(devices.id, id), eq(devices.userId, userId(username)), isNull(devices.revokedAt))).run();
    if (!r.changes) fail("not_found", "No such device");
  });
}

/** Whether messages may wake this machine's idle agents. */
export function setDeviceWake(username: string, id: number, wake: boolean): void {
  write((q) => {
    const r = q.update(devices).set({ wake }).where(and(eq(devices.id, id), eq(devices.userId, userId(username)), isNull(devices.revokedAt))).run();
    if (!r.changes) fail("not_found", "No such device");
  });
}

/** The person and machine behind a device token, or null (unknown, revoked, or the person is disabled). */
export function deviceOwner(secret: string, now = Date.now()): DeviceOwner | null {
  if (!secret.startsWith("kbt_")) return null;
  const row = read()
    .select({ id: devices.id, lastUsedAt: devices.lastUsedAt, machine: devices.label, planner: devices.planner, wake: devices.wake, username: users.username, admin: users.admin, disabledAt: users.disabledAt })
    .from(devices)
    .innerJoin(users, eq(users.id, devices.userId))
    .where(and(eq(devices.tokenHash, sha256(secret)), isNull(devices.revokedAt)))
    .get();
  if (!row || row.disabledAt != null) return null;
  // at most one write a minute per device: reads would otherwise contend for the write lock
  if (!row.lastUsedAt || now - row.lastUsedAt > 60_000) write((q) => q.update(devices).set({ lastUsedAt: now }).where(eq(devices.id, row.id)).run());
  return { username: row.username, admin: row.admin, machine: row.machine, planner: row.planner, wake: row.wake };
}

/**
 * Which agent names a token may use: `<machine>-...` (claude-pc-dev, claude-pc-review), so no agent
 * can pass for another machine's reviewer; never a person's name; planner only on a planner token.
 * With a username it also refuses names under someone else's longer machine name (`claude` and
 * `claude-pc`), which tokens made before addDevice checked for that can still have.
 */
export function agentNameError(owner: Pick<DeviceOwner, "machine" | "planner"> & { username?: string }, agent: string, planner = false): string | null {
  if (isHuman(agent)) return `"${agent}" is a person's name; pick an agent name`;
  if (!agent.startsWith(`${owner.machine}-`) || agent.length === owner.machine.length + 1) return `This token is for machine "${owner.machine}": name the agent ${owner.machine}-<role>, e.g. ${owner.machine}-dev`;
  if (owner.username) {
    const theirs = read()
      .select({ label: devices.label })
      .from(devices)
      .innerJoin(users, eq(users.id, devices.userId))
      .where(and(ne(users.username, owner.username), isNull(devices.revokedAt)))
      .all()
      .find((d) => d.label.length > owner.machine.length && agent.startsWith(`${d.label}-`));
    if (theirs) return `"${agent}" is a name for someone else's machine "${theirs.label}"; pick another role name`;
  }
  if (planner && !owner.planner) return "This token may not use role=planner; ask for a planner token (Account → Devices)";
  return null;
}

/** First start with sign-in on: makes the founder an admin and returns a link secret until a password is set. */
export function founderSetupInvite(): string | null {
  const u = read().select().from(users).where(eq(users.username, FOUNDER)).get();
  if (u?.passwordHash) return null;
  return invite(FOUNDER, true);
}
