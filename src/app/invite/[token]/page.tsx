import { InviteForm, LinkProblem } from "@/components/auth/auth-card";
import { inviteFor } from "@/server/services/users";

export const dynamic = "force-dynamic";
export const metadata = { title: "Set your password · Kanban" };

export default async function Invite({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const username = inviteFor(token);
  return username ? <InviteForm secret={token} username={username} /> : <LinkProblem />;
}
