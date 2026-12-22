import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { authRequired, SESSION_COOKIE, verifySession } from "./auth-cookie";
import { FOUNDER, ServiceError } from "./services/core";
import { activeUser, type Person } from "./services/users";

/** Without KANBAN_AUTH=required everyone is the founder, as before sign-in existed. */
const NO_AUTH: Person = { username: FOUNDER, admin: true };

/** The signed-in person, checked against the database (disabled people stop here), or null. */
export async function sessionUser(): Promise<Person | null> {
  if (!authRequired()) return NO_AUTH;
  const name = verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  return name ? activeUser(name) : null;
}

/** For server actions: throws, which run() turns into an error toast. */
export async function actor(): Promise<Person> {
  const me = await sessionUser();
  if (!me) throw new ServiceError("forbidden", "You are signed out. Reload the page and sign in again.");
  return me;
}

/** For pages and layouts. */
export async function requireUser(): Promise<Person> {
  return (await sessionUser()) ?? redirect("/login");
}
