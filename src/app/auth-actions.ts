"use server";

import { cookies } from "next/headers";
import { z } from "zod";
import { SESSION_COOKIE, SESSION_MS, signSession } from "@/server/auth-cookie";
import { ServiceError } from "@/server/services/core";
import { acceptInvite, addDevice, invite, revokeDevice, setDeviceWake, setDisabled, signIn } from "@/server/services/users";
import { actor } from "@/server/session";
import type { Result } from "./actions";

/** Sign-in, invites and devices. Sign-in and invite acceptance are the only actions open to signed-out visitors. */
async function run<T>(fn: () => T | Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    if (e instanceof ServiceError) return { ok: false, error: e.message };
    console.error("[kanban] auth action failed:", e);
    return { ok: false, error: "Something went wrong. The server logged the details." };
  }
}

const str = (max: number) => z.string().max(max);
const arg = <T,>(schema: z.ZodType<T>, v: unknown): T => {
  const r = schema.safeParse(v);
  if (!r.success) throw new ServiceError("invalid", "Invalid input");
  return r.data;
};

async function startSession(username: string): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, signSession(username), { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: SESSION_MS / 1000 });
}

export async function signInAction(username: string, password: string) {
  return run(async () => startSession(signIn(arg(str(40), username), arg(str(200), password))));
}

export async function acceptInviteAction(secret: string, password: string) {
  return run(async () => startSession(acceptInvite(arg(str(100), secret), arg(str(200), password))));
}

export async function signOutAction() {
  return run(async () => (await cookies()).delete(SESSION_COOKIE));
}

export async function addDeviceAction(machine: string, planner: boolean) {
  return run(async () => addDevice((await actor()).username, arg(str(30), machine), planner === true));
}

export async function revokeDeviceAction(id: number) {
  return run(async () => revokeDevice((await actor()).username, arg(z.number().int(), id)));
}

export async function setDeviceWakeAction(id: number, wake: boolean) {
  return run(async () => setDeviceWake((await actor()).username, arg(z.number().int(), id), wake === true));
}

async function admin(): Promise<string> {
  const me = await actor();
  if (!me.admin) throw new ServiceError("forbidden", "Only an admin manages people");
  return me.username;
}

/** New person or a password reset: returns the link secret, shown once. */
export async function inviteAction(username: string) {
  return run(async () => {
    await admin();
    return invite(arg(str(40), username));
  });
}

export async function setDisabledAction(username: string, disabled: boolean) {
  return run(async () => setDisabled(arg(str(40), username), disabled === true, await admin()));
}
