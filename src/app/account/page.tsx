import { redirect } from "next/navigation";
import { AccountView } from "@/components/auth/account-view";
import { MeProvider } from "@/components/shell/me";
import { authRequired } from "@/server/auth-cookie";
import { humanNames } from "@/server/services/core";
import { listProjects } from "@/server/services/projects";
import { listDevices, listPeople } from "@/server/services/users";
import { requireUser } from "@/server/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Account · Kanban" };

/** Your devices (agent tokens) and, for an admin, the people who can sign in. */
export default async function Account() {
  if (!authRequired()) redirect("/");
  const me = await requireUser();
  return (
    <MeProvider me={{ name: me.username, admin: me.admin, auth: true, people: humanNames() }}>
      <AccountView
        me={me}
        devices={listDevices(me.username)}
        people={me.admin ? listPeople() : null}
        projects={listProjects().filter((p) => p.archivedAt == null).map((p) => p.slug)}
      />
    </MeProvider>
  );
}
