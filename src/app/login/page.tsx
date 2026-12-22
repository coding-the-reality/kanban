import { redirect } from "next/navigation";
import { SignInForm } from "@/components/auth/auth-card";
import { authRequired } from "@/server/auth-cookie";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in · Kanban" };

export default async function Login({ searchParams }: PageProps<"/login">) {
  if (!authRequired()) redirect("/");
  const next = (await searchParams).next;
  // same-site paths only: "//evil.example" and "/\evil.example" would leave the board
  const to = typeof next === "string" && /^\/(?![/\\])/.test(next) ? next : "/";
  return <SignInForm next={to} />;
}
