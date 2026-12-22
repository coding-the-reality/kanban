export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startBackground } = await import("./server/background");
  startBackground();
  const { authRequired } = await import("./server/auth-cookie");
  if (!authRequired()) return;
  if ((process.env.KANBAN_SECRET ?? "").length < 32) console.error("[kanban] KANBAN_AUTH=required but KANBAN_SECRET is missing or under 32 characters: nobody can sign in");
  // until the founder has a password, every start prints a fresh setup link; only someone who can read the container log sees it
  const { founderSetupInvite } = await import("./server/services/users");
  const secret = founderSetupInvite();
  if (secret) console.log(`[kanban] Sign-in is on. Set the founder's password (valid 7 days): ${process.env.KANBAN_PUBLIC_URL || "http://localhost:4400"}/invite/${secret}`);
}
