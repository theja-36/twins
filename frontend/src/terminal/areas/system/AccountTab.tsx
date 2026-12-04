"use client";
/**
 * Account: the signed-in person's identity (name, e-mail and its verification, Trader ID / Admin ID, role), their sign-in method (password change, or the Access Code note for a code
 * sign-in) and sessions (sign out here, sign out everywhere else). Same reads, writes, bodies and wording as the classic Account panel (src/components/AccountPanel.tsx).
 * The password change posts { currentPassword, newPassword } to /api/auth/change-password through the shared same-origin client, exactly as the classic panel does (no hook exists for it);
 * nothing is stored in the browser and the fields are cleared on success. There is no two-factor setting on this platform, so none is shown.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import type { PublicUser } from "@twins/api-contracts";
import { signOut, useAccountProfile, useSignOutOthers } from "@/api/hooks";
import { apiFetch } from "@/api/client";
import { ApiError } from "@/state/dataState";
import { MIN_PASSWORD } from "@/components/auth/NewPassword";
import { Badge, Button, Callout, Grid, KeyValue, Panel, TextField } from "@/ds/components";

/** Change your own password. The server checks the current one and the policy, signs every other device out and keeps this one. */
function ChangePassword({ email }: { email: string }) {
  const [cur, setCur] = useState(""), [next, setNext] = useState(""), [again, setAgain] = useState(""), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const mismatch = again !== "" && again !== next, same = next !== "" && next === cur, ready = cur !== "" && [...next].length >= MIN_PASSWORD && next === again && !same && !busy;
  async function submit(): Promise<void> {
    setBusy(true); setMsg(null);
    try { await apiFetch<void>("/api/auth/change-password", { method: "POST", body: { currentPassword: cur, newPassword: next } }); setCur(""); setNext(""); setAgain(""); setMsg({ ok: true, text: "Password changed. Every other device was signed out; this one stays signed in." }); }
    catch (e) { const a = e instanceof ApiError ? e : null; setMsg({ ok: false, text: a?.code === "WRONG_CURRENT_PASSWORD" ? "The current password is not correct. Nothing was changed." : a?.code === "VALIDATION" ? `The new password does not meet the policy${a.reasons.length ? `: ${a.reasons.join("; ")}` : ""}.` : a?.status === 429 ? "Too many attempts. Wait a few minutes and try again." : "The password was not changed. Please try again." }); }
    finally { setBusy(false); }
  }
  return (
    <form className="sy-form" aria-label="Change password" onSubmit={(e) => { e.preventDefault(); if (ready) void submit(); }}>
      <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
      <TextField id="pw-cur" label="Current password" type="password" autoComplete="current-password" value={cur} maxLength={1024} onChange={(e) => setCur(e.target.value)} />
      <TextField id="pw-new" label={`New password (at least ${MIN_PASSWORD} characters)`} type="password" autoComplete="new-password" value={next} maxLength={1024} onChange={(e) => setNext(e.target.value)} error={same ? "The new password must differ from the current one." : null} />
      <TextField id="pw-again" label="Confirm new password" type="password" autoComplete="new-password" value={again} maxLength={1024} onChange={(e) => setAgain(e.target.value)} error={mismatch ? "The two new passwords do not match." : null} />
      <div><Button type="submit" variant="primary" disabled={!ready} aria-busy={busy}>{busy ? "Changing…" : "Change password"}</Button></div>
      {msg && <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "ds-small" : "ds-small ds-error-text"} data-testid="pw-result"><strong>{msg.text}</strong></p>}
      <p className="ds-small ds-muted">Changing it signs out every other device where you are signed in.</p>
    </form>
  );
}

/** D43: a trader who signs in with an Access Code has no password to change; a lost or exposed code is replaced by their administrator. */
function AccessCodeNote() {
  return (
    <div className="sy-stack-tight">
      <p className="ds-small" data-testid="access-code-note">You sign in with your administrator&apos;s Admin ID, your Trader ID and your Access Code. If you lose the code or think someone else knows it, ask your administrator for a new one: the old code then stops working and you are signed out everywhere.</p>
      <Callout>TWINS keeps only a hash of your Access Code; nobody can read it back.</Callout>
    </div>
  );
}

export function AccountTab({ user }: { user: PublicUser }) {
  const qc = useQueryClient(), router = useRouter(), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), profile = useAccountProfile(), others = useSignOutOthers();
  async function out() { setBusy(true); setErr(null); try { await signOut(); qc.clear(); router.replace("/login"); router.refresh(); } catch { setErr("Sign-out did not complete. You are still signed in; please try again."); setBusy(false); } }
  const p = profile.data, codeSignIn = user.role === "TRADER" || p?.signIn === "ACCESS_CODE", name = user.displayName ?? user.email;
  return (
    <div className="sy-stack" data-testid="account-card">
      <div className="sy-row"><strong>{name}</strong><Badge tone="info">{p?.superAdmin ? "Platform owner" : user.role === "TRADER" ? "Trader" : "Administrator"}</Badge><Badge tone={user.isActive ? "ok" : "bad"}>{user.isActive ? "Active" : "Inactive"}</Badge><Badge>{codeSignIn ? "Signs in with an Access Code" : "Signs in with a password"}</Badge></div>
      <Grid cols={2}>
        <Panel title="You">
          <div className="sy-stack-tight">
            <KeyValue rows={[
              ["Name", user.displayName ?? "—"],
              ["Email", <span key="e" className="sy-row">{user.email}{p ? <span data-testid="email-verified"><Badge tone={p.emailVerified ? "ok" : "warn"}>{p.emailVerified ? "Verified" : "Not verified"}</Badge></span> : null}</span>],
              ...(p?.traderId ? [["Trader ID", <code key="t" className="ds-mono" data-testid="account-trader-id">{p.traderId}</code>] as [string, React.ReactNode]] : []),
              ...(p?.traderAdminId ? [["Your administrator's Admin ID", <code key="ta" className="ds-mono" data-testid="account-trader-admin-id">{p.traderAdminId}</code>] as [string, React.ReactNode]] : []),
              ...(p?.adminId ? [["Admin ID", <code key="a" className="ds-mono" data-testid="account-admin-id">{p.adminId}</code>] as [string, React.ReactNode]] : []),
              ["Role", <span key="r" data-testid="account-role">{p?.superAdmin ? "ADMIN (platform owner)" : user.role}</span>],
              ["Status", user.isActive ? "Active" : "Inactive"],
            ]} />
            {profile.isLoading && <p className="ds-small ds-muted" role="status">Loading your Trader ID, Admin ID and e-mail status…</p>}
            {profile.isError && <p className="ds-small ds-error-text" role="alert" data-testid="account-profile-error">Your Trader ID, Admin ID and e-mail status could not be loaded, so they are not shown.</p>}
            {profile.isError && <div><Button variant="ghost" onClick={() => void profile.refetch()}>Try again</Button></div>}
          </div>
        </Panel>
        <Panel title={codeSignIn ? "Access Code" : "Change password"}>
          {codeSignIn ? <AccessCodeNote /> : <ChangePassword email={user.email} />}
        </Panel>
      </Grid>
      <Panel title="Sessions" actions={<div className="sy-row" role="group" aria-label="Sessions">
        <Button variant="danger" onClick={() => void out()} disabled={busy}>{busy ? "Signing out…" : "Sign out"}</Button>
        <Button onClick={() => others.mutate()} disabled={others.isPending}>Sign out everywhere else</Button>
      </div>}>
        <div className="sy-stack-tight">
          <KeyValue rows={[["This device", "signed in"], ["Other devices", others.isSuccess ? `${others.data.revoked} ended` : "unchanged"]]} />
          <p className="ds-small"><strong>Sign out everywhere else</strong> ends every OTHER session of your account (other browsers and devices); this one stays. <strong>Sign out</strong> ends this session on this device.</p>
          {others.isSuccess && <p role="status" className="ds-small" data-testid="signed-out-others">{others.data.revoked === 0 ? "No other session was open." : `${others.data.revoked} other session${others.data.revoked === 1 ? "" : "s"} ended.`}</p>}
          {others.isError && <p role="alert" className="ds-small ds-error-text">The other sessions were not signed out. Please try again.</p>}
          {err && <p role="alert" className="ds-small ds-error-text">{err}</p>}
        </div>
      </Panel>
    </div>
  );
}
