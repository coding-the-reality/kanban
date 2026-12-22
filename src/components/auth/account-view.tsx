"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, Copy } from "lucide-react";
import { addDeviceAction, inviteAction, revokeDeviceAction, setDeviceWakeAction, setDisabledAction, signOutAction } from "@/app/auth-actions";
import { Field, Input, Select } from "@/components/form";
import { Avatar, Badge, Button, relTime } from "@/components/kb";
import { toast } from "@/components/toast";
import { useAction } from "@/components/use-action";
import { hookSettings } from "@/lib/hook-settings";
import type { DeviceRow, Person, PersonRow } from "@/server/services/users";

function Section({ title, hint, children }: { title: string; hint: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-t border-border-subtle pt-6 first:border-t-0 first:pt-0">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-h2 text-fg-primary">{title}</h2>
        <p className="text-body-sm text-fg-tertiary">{hint}</p>
      </div>
      {children}
    </section>
  );
}

/** A secret shown once, with a copy button. */
function Secret({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-border-strong bg-surface-1 p-3">
      <div className="flex items-center gap-2">
        <span className="text-label-sm text-fg-secondary">{label}</span>
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto"
          onClick={() => navigator.clipboard.writeText(value).then(() => toast("Copied"), () => toast("Copy failed: select the text instead", "error"))}
        >
          <Copy strokeWidth={1.5} /> Copy
        </Button>
      </div>
      <pre className="overflow-x-auto font-mono text-[12px] leading-[1.6] break-all whitespace-pre-wrap text-fg-primary select-all">{value}</pre>
    </div>
  );
}

const origin = () => (typeof window === "undefined" ? "" : window.location.origin);

function Devices({ devices, projects }: { devices: DeviceRow[]; projects: string[] }) {
  const { run, pending } = useAction();
  const [label, setLabel] = React.useState("");
  const [planner, setPlanner] = React.useState(false);
  const [project, setProject] = React.useState(projects[0] ?? "<project>");
  const [minted, setMinted] = React.useState<{ label: string; token: string } | null>(null);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = await run(() => addDeviceAction(label, planner));
    if (token) {
      setMinted({ label: label.trim().toLowerCase(), token });
      setLabel("");
      setPlanner(false);
    }
  };
  const url = minted && `${origin()}/mcp?project=${project}&agent=${minted.label}-dev`;
  const command = minted && `claude mcp add --transport http kanban "${url}" --header "X-Board-Token: ${minted.token}"`;

  return (
    <Section
      title="Your devices"
      hint={
        <>
          One token per machine your agents run on. Agents send it in the <code className="font-mono text-[12px]">X-Board-Token</code> header on every call; revoke it here and they stop at once. Agents using it are named
          after the machine: <code className="font-mono text-[12px]">claude-pc-dev</code>, <code className="font-mono text-[12px]">claude-pc-review</code>. Only a planner token may connect with{" "}
          <code className="font-mono text-[12px]">&amp;role=planner</code>. <b className="font-medium">Can be woken</b> lets a message start an idle agent on that machine, if its message hooks are set up; it uses your tokens while you&apos;re away.
        </>
      }
    >
      <form onSubmit={add} className="flex items-end gap-2">
        <div className="flex-1">
          <Field label="Machine name" htmlFor="device-label">
            <Input id="device-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="claude-pc, rafi-laptop…" pattern="[a-zA-Z0-9][a-zA-Z0-9\-]{1,29}" maxLength={30} required />
          </Field>
        </div>
        <label className="flex h-[30px] items-center gap-1.5 text-body text-fg-secondary">
          <input type="checkbox" checked={planner} onChange={(e) => setPlanner(e.target.checked)} /> Planner
        </label>
        <Button type="submit" variant="primary" busy={pending}>
          Add device
        </Button>
      </form>

      {minted && url && command && (
        <div className="flex flex-col gap-2">
          <p className="text-body-sm text-fg-secondary">
            Token for <b className="font-medium text-fg-primary">{minted.label}</b>. It is shown only now; the board keeps only a hash. Run this in the repo, then restart Claude Code:
          </p>
          {projects.length > 1 && (
            <div className="w-[240px]">
              <Field label="Project" htmlFor="device-project">
                <Select id="device-project" value={project} onChange={(e) => setProject(e.target.value)}>
                  {projects.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </Select>
              </Field>
            </div>
          )}
          <Secret label="Connect Claude Code" value={command} />
          <Secret label="Review watcher (optional)" value={`curl -sN -H "X-Board-Token: ${minted.token}" "${origin()}/api/events?project=${project}&status=in_review"`} />
          <Secret label="Message hooks, 1 of 2 (optional): download the script" value={`curl -fsS "${origin()}/hook.sh" -o ~/.claude/kanban-messages.sh`} />
          <Secret label="Message hooks, 2 of 2: merge into .claude/settings.local.json in the repo" value={hookSettings(url, minted.token)} />
          <Secret label="Token only" value={minted.token} />
        </div>
      )}

      {devices.length > 0 && (
        <ul className="flex flex-col rounded-lg border border-border">
          {devices.map((d) => (
            <li key={d.id} className="flex items-center gap-3 border-b border-border-subtle px-3 py-2 last:border-b-0">
              <span className="min-w-0 flex-1 truncate text-body text-fg-primary">{d.label}</span>
              {d.planner && <Badge>Planner</Badge>}
              <label className="flex items-center gap-1.5 text-body-sm text-fg-secondary" title="A message for an idle agent on this machine wakes it. That uses your tokens while you're away.">
                <input
                  type="checkbox"
                  className="size-3.5 accent-(--color-accent)"
                  aria-label={`Messages can wake ${d.label}`}
                  checked={d.wake}
                  disabled={pending}
                  onChange={(e) => run(() => setDeviceWakeAction(d.id, e.target.checked), e.target.checked ? `Messages can wake idle agents on ${d.label}` : `Messages no longer wake agents on ${d.label}`)}
                />
                Can be woken
              </label>
              <span className="font-mono text-[11px] text-fg-tertiary">{d.prefix}…</span>
              <span className="w-[120px] text-meta text-fg-tertiary">{d.lastUsedAt ? `used ${relTime(d.lastUsedAt)}` : "never used"}</span>
              <Button size="sm" variant="danger" onClick={() => run(() => revokeDeviceAction(d.id), `Revoked ${d.label}`)}>
                Revoke
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function People({ me, people }: { me: Person; people: PersonRow[] }) {
  const { run, pending } = useAction();
  const [username, setUsername] = React.useState("");
  const [link, setLink] = React.useState<{ who: string; url: string } | null>(null);

  const sendLink = async (who: string) => {
    const secret = await run(() => inviteAction(who));
    if (secret) setLink({ who, url: `${origin()}/invite/${secret}` });
    return secret;
  };

  return (
    <Section title="People" hint="Everyone here can do what you can on every project, under their own name. Invite links work once and expire after 7 days; a new link for an existing person resets their password.">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (await sendLink(username.trim().toLowerCase())) setUsername("");
        }}
        className="flex items-end gap-2"
      >
        <div className="flex-1">
          <Field label="Username" htmlFor="invite-username" help="Lower-case letters, digits, - or _. It is their name on everything they do.">
            <Input id="invite-username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="rafi" maxLength={40} required />
          </Field>
        </div>
        <Button type="submit" variant="primary" busy={pending} className="mb-[22px]">
          Invite
        </Button>
      </form>

      {link && <Secret label={`Send this to ${link.who} (works once, 7 days)`} value={link.url} />}

      <ul className="flex flex-col rounded-lg border border-border">
        {people.map((p) => (
          <li key={p.username} className="flex items-center gap-3 border-b border-border-subtle px-3 py-2 last:border-b-0">
            <Avatar name={p.username} size={20} />
            <span className="min-w-0 flex-1 truncate text-body text-fg-primary">
              {p.username}
              {p.username === me.username && <span className="text-fg-tertiary"> (you)</span>}
            </span>
            {p.admin && <Badge>Admin</Badge>}
            {p.disabled ? <Badge tone="danger">Disabled</Badge> : p.invited ? <Badge tone="warning">Invited</Badge> : null}
            <span className="w-[80px] text-meta text-fg-tertiary">{p.devices === 1 ? "1 device" : `${p.devices} devices`}</span>
            <Button size="sm" variant="ghost" onClick={() => sendLink(p.username)}>
              {p.invited ? "New invite link" : "Reset password"}
            </Button>
            {p.username !== me.username && (
              <Button size="sm" variant={p.disabled ? "secondary" : "danger"} onClick={() => run(() => setDisabledAction(p.username, !p.disabled), p.disabled ? `${p.username} can sign in again` : `${p.username} is signed out and their devices stop working`)}>
                {p.disabled ? "Enable" : "Disable"}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function AccountView({ me, devices, people, projects }: { me: Person; devices: DeviceRow[]; people: PersonRow[] | null; projects: string[] }) {
  const { run, pending } = useAction();
  const signOut = async () => {
    await run(() => signOutAction());
    window.location.assign("/login");
  };
  return (
    <div className="min-h-screen">
      <div className="flex h-[48px] items-center gap-3 border-b border-border px-6">
        <Link href="/" className="inline-flex items-center gap-1.5 text-body text-fg-secondary hover:text-fg-primary">
          <ArrowLeft className="size-4" strokeWidth={1.5} /> Board
        </Link>
        <h1 className="text-h1 text-fg-primary">Account</h1>
        <span className="ml-auto text-body-sm text-fg-tertiary">Signed in as {me.username}</span>
        <Button size="sm" onClick={signOut} busy={pending}>
          Sign out
        </Button>
      </div>
      <div className="flex max-w-[760px] flex-col gap-6 px-6 pt-6 pb-12">
        <Devices devices={devices} projects={projects} />
        {people && <People me={me} people={people} />}
      </div>
    </div>
  );
}
