"use client";
/**
 * Account & Risk · Account (replaces classic AccountPanel for a trader): who you are (name, e-mail and its verification, Trader ID, your administrator's Admin ID, role, status), how you
 * sign in (a trader signs in with an Access Code: there is no password to change, a lost code is replaced by the administrator), and your sessions: sign out, sign out everywhere else.
 * A person who signs in with a PASSWORD (not a trader) gets the classic Account panel embedded as a documented interim, because its password form posts directly and has no hook.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { LogOut, Users } from "lucide-react";
import type { PublicUser } from "@twins/api-contracts";
import { signOut, useAccountProfile, useSignOutOthers } from "@/api/hooks";
import { AccountPanel } from "@/components/AccountPanel";
import { Badge, Button, Callout, Grid, KeyValue, Loading, Panel } from "@/ds/components";

export function AccountTab({ user }: { user: PublicUser }) {
  const qc = useQueryClient(), router = useRouter(), profile = useAccountProfile(), others = useSignOutOthers();
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const codeSignIn = user.role === "TRADER" || profile.data?.signIn === "ACCESS_CODE", name = user.displayName ?? user.email;
  async function out() { setBusy(true); setErr(null); try { await signOut(); qc.clear(); router.replace("/login"); router.refresh(); } catch { setErr("Sign-out did not complete. You are still signed in; please try again."); setBusy(false); } }
  if (!codeSignIn && !profile.isLoading) return <Panel title="Account"><AccountPanel user={user} /></Panel>;
  const p = profile.data;
  return (
    <Grid cols={2}>
      <Panel title="You" meta={<Badge tone={user.isActive ? "ok" : "bad"}>{user.isActive ? "Active" : "Inactive"}</Badge>}>
        <div data-testid="account-card">
          <KeyValue rows={[
            ["Name", user.displayName ?? "—"],
            ["Email", <span key="e">{user.email} {p ? <span className="ds-badge" data-tone={p.emailVerified ? "ok" : "off"} data-testid="email-verified">{p.emailVerified ? "Verified" : "Not verified"}</span> : null}</span>],
            ...(p?.traderId ? [["Trader ID", <code key="t" className="ds-mono" data-testid="account-trader-id">{p.traderId}</code>] as [string, ReactNode]] : []),
            ...(p?.traderAdminId ? [["Your administrator's Admin ID", <code key="ta" className="ds-mono" data-testid="account-trader-admin-id">{p.traderAdminId}</code>] as [string, ReactNode]] : []),
            ...(p?.adminId ? [["Admin ID", <code key="a" className="ds-mono" data-testid="account-admin-id">{p.adminId}</code>] as [string, ReactNode]] : []),
            ["Role", <span key="r" data-testid="account-role">{p?.superAdmin ? "ADMIN (platform owner)" : user.role}</span>],
            ["Status", user.isActive ? "Active" : "Inactive"],
          ]} />
          {profile.isLoading && <Loading rows={2} label="Loading your Trader ID, Admin ID and e-mail status" />}
          {profile.isError && <div className="ds-mt-2"><p className="ds-error-text" role="alert" data-testid="account-profile-error">Your Trader ID, Admin ID and e-mail status could not be loaded, so they are not shown.</p><Button size="sm" onClick={() => void profile.refetch()}>Try again</Button></div>}
        </div>
      </Panel>
      <div className="ds-grid">
        <Panel title="Access Code">
          <p className="ds-small" data-testid="access-code-note">You sign in with your administrator&rsquo;s Admin ID, your Trader ID and your Access Code. If you lose the code or think someone else knows it, ask your administrator for a new one: the old code then stops working and you are signed out everywhere.</p>
          <Callout tone="info"><span>TWINS keeps only a hash of your Access Code; nobody can read it back.</span></Callout>
        </Panel>
        <Panel title={`Sessions of ${name}`}>
          <div className="ds-grid">
            <p className="ds-small"><strong>Sign out everywhere else</strong> ends every OTHER session of your account (other browsers and devices); this one stays. <strong>Sign out</strong> ends this session on this device.</p>
            <div className="ds-toolbar" role="group" aria-label="Sessions">
              <Button variant="danger" onClick={() => void out()} disabled={busy}><LogOut aria-hidden />Sign out</Button>
              <Button onClick={() => others.mutate()} disabled={others.isPending}><Users aria-hidden />Sign out everywhere else</Button>
            </div>
            {others.isSuccess && <p role="status" className="ds-small" data-testid="signed-out-others">{others.data.revoked === 0 ? "No other session was open." : `${others.data.revoked} other session${others.data.revoked === 1 ? "" : "s"} ended.`}</p>}
            {others.isError && <p role="alert" className="ds-error-text">Other sessions could not be signed out. Try again.</p>}
            {err && <p role="alert" className="ds-error-text">{err}</p>}
          </div>
        </Panel>
      </div>
    </Grid>
  );
}
