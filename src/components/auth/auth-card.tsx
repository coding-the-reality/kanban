"use client";

import * as React from "react";
import { KeyRound } from "lucide-react";
import { Field, Input } from "@/components/form";
import { Button } from "@/components/kb";
import { acceptInviteAction, signInAction } from "@/app/auth-actions";

function Card({ title, onSubmit, error, busy, action, children }: { title: string; onSubmit: (f: FormData) => void; error: string | null; busy: boolean; action: string; children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-surface-1 px-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(new FormData(e.currentTarget));
        }}
        className="w-[380px] max-w-full rounded-lg border border-border bg-canvas elev-sm"
      >
        <header className="flex items-center gap-2 border-b border-border px-5 py-4">
          <KeyRound className="size-4 text-fg-tertiary" strokeWidth={1.5} />
          <h1 className="text-h2 text-fg-primary">{title}</h1>
        </header>
        <div className="flex flex-col gap-3 p-5">
          {children}
          {error && (
            <p role="alert" className="text-[12px] text-danger">
              {error}
            </p>
          )}
        </div>
        <footer className="flex justify-end border-t border-border px-5 py-3">
          <Button type="submit" variant="primary" busy={busy}>
            {action}
          </Button>
        </footer>
      </form>
    </main>
  );
}

const offline = { ok: false as const, error: "The board didn't answer." };

/** A full page load afterwards, so the layout reads the new cookie. */
function useSubmit(call: (f: FormData) => Promise<{ ok: true } | { ok: false; error: string }>, to: string) {
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const submit = async (f: FormData) => {
    setBusy(true);
    setError(null);
    const r = await call(f).catch(() => offline);
    if (!r.ok) {
      setBusy(false);
      return setError(r.error);
    }
    window.location.assign(to);
  };
  return { error, busy, submit };
}

export function SignInForm({ next }: { next: string }) {
  const { error, busy, submit } = useSubmit((f) => signInAction(String(f.get("username") ?? ""), String(f.get("password") ?? "")), next);
  return (
    <Card title="Sign in to the board" onSubmit={submit} error={error} busy={busy} action="Sign in">
      <Field label="Username" htmlFor="username">
        <Input id="username" name="username" autoComplete="username" autoCapitalize="none" required autoFocus />
      </Field>
      <Field label="Password" htmlFor="password">
        <Input id="password" name="password" type="password" autoComplete="current-password" required />
      </Field>
    </Card>
  );
}

export function InviteForm({ secret, username }: { secret: string; username: string }) {
  const { error, busy, submit } = useSubmit(async (f) => {
    const password = String(f.get("password") ?? "");
    if (password !== String(f.get("confirm") ?? "")) return { ok: false, error: "The two passwords differ" };
    return acceptInviteAction(secret, password);
  }, "/");
  return (
    <Card title={`Welcome, ${username}`} onSubmit={submit} error={error} busy={busy} action="Set password and sign in">
      <input type="hidden" name="username" autoComplete="username" value={username} />
      <Field label="New password" htmlFor="password" help="At least 10 characters.">
        <Input id="password" name="password" type="password" autoComplete="new-password" minLength={10} required autoFocus />
      </Field>
      <Field label="Repeat it" htmlFor="confirm">
        <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required />
      </Field>
    </Card>
  );
}

export function LinkProblem() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-surface-1 px-4">
      <p className="w-[380px] max-w-full rounded-lg border border-border bg-canvas px-5 py-4 text-body text-fg-secondary">This link has expired or was already used. Ask the board admin for a new one.</p>
    </main>
  );
}
