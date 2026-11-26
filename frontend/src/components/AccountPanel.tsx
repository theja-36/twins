"use client";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { PublicUser } from "@twins/api-contracts";
import { signOut, useAccountProfile, useSignOutOthers } from "@/api/hooks";
import { Button, Field, PageHead, Panel } from "@/ui/primitives";
import { MIN_PASSWORD } from "@/components/auth/NewPassword";
import { apiFetch } from "@/api/client";
import { ApiError } from "@/state/dataState";
import { Facts, Split } from "@/ui/workstation";

/** Change your own password. The server checks the current one and the policy, signs every other device out and keeps this one; nothing is stored in the browser. */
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
    <Panel aria-labelledby="pw-h">
      <h2 id="pw-h" className="mb-3">Change password</h2>
      <form className="grid" aria-label="Change password" onSubmit={(e) => { e.preventDefault(); if (ready) void submit(); }}>
        <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
        <Field id="pw-cur" label="Current password" type="password" autoComplete="current-password" value={cur} maxLength={1024} onChange={(e) => setCur(e.target.value)} />
        <Field id="pw-new" label={`New password (at least ${MIN_PASSWORD} characters)`} type="password" autoComplete="new-password" value={next} maxLength={1024} onChange={(e) => setNext(e.target.value)} error={same ? "The new password must differ from the current one." : null} />
        <Field id="pw-again" label="Confirm new password" type="password" autoComplete="new-password" value={again} maxLength={1024} onChange={(e) => setAgain(e.target.value)} error={mismatch ? "The two new passwords do not match." : null} />
        <div><Button type="submit" variant="primary" disabled={!ready} aria-busy={busy}>{busy ? "Changing…" : "Change password"}</Button></div>
        {msg && <p role={msg.ok ? "status" : "alert"} className="small" data-testid="pw-result"><b>{msg.text}</b></p>}
        <p className="xs muted m-0">Changing it signs out every other device where you are signed in.</p>
      </form>
    </Panel>
  );
}

/** D43: a trader who signs in with an Access Code has no password to change; a lost or exposed code is replaced by their administrator. */
function AccessCodeNote() {
  return (
    <Panel aria-labelledby="ac-h">
      <h2 id="ac-h" className="mb-3">Access Code</h2>
      <p className="small m-0" data-testid="access-code-note">You sign in with your administrator's Admin ID, your Trader ID and your Access Code. If you lose the code or think someone else knows it, ask your administrator for a new one: the old code then stops working and you are signed out everywhere.</p>
    </Panel>
  );
}

export function AccountPanel({ user }: { user: PublicUser }) {
  const qc = useQueryClient(), router = useRouter(), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), profile = useAccountProfile(), others = useSignOutOthers();
  async function out() { setBusy(true); setErr(null); try { await signOut(); qc.clear(); router.replace("/login"); router.refresh(); } catch { setErr("Sign-out did not complete. You are still signed in; please try again."); setBusy(false); } }
  return (
    <>
      <PageHead eyebrow="Settings" title="Account" subtitle="Your sign-in and sessions." status={<><span className="badge b-neutral">{user.role}</span><span className="badge b-neutral">{user.isActive ? "Active" : "Inactive"}</span></>} facts={<span>{user.email}</span>}><p>Your sign-in and session.</p></PageHead>
      <Split sideLabel="Sign-in" side={<>
        {user.role === "TRADER" || profile.data?.signIn === "ACCESS_CODE" ? <AccessCodeNote /> : <ChangePassword email={user.email} />}
      </>}>
        <Panel aria-labelledby="who-h">
          <h2 id="who-h" className="mb-3">You</h2>
          <Facts label="Your identity" items={[["Name", user.displayName ?? "—"], ["Email", <span key="e">{user.email} {profile.data ? <span className={`badge ${profile.data.emailVerified ? "b-ok" : "b-na"}`} data-testid="email-verified">{profile.data.emailVerified ? "Verified" : "Not verified"}</span> : null}</span>],
            ...(profile.data?.traderId ? [["Trader ID", <code key="t" className="mono" data-testid="account-trader-id">{profile.data.traderId}</code>] as const] : []),
            ...(profile.data?.traderAdminId ? [["Your administrator's Admin ID", <code key="ta" className="mono" data-testid="account-trader-admin-id">{profile.data.traderAdminId}</code>] as const] : []),
            ...(profile.data?.adminId ? [["Admin ID", <code key="a" className="mono" data-testid="account-admin-id">{profile.data.adminId}</code>] as const] : []),
            ["Role", <span key="r" data-testid="account-role">{profile.data?.superAdmin ? "ADMIN (platform owner)" : user.role}</span>], ["Status", user.isActive ? "Active" : "Inactive"]]} />
          {profile.isLoading && <p className="small muted m-0 mt-2" role="status">Loading your Trader ID, Admin ID and e-mail status…</p>}
          {profile.isError && <p className="small m-0 mt-2" role="alert" data-testid="account-profile-error">Your Trader ID, Admin ID and e-mail status could not be loaded, so they are not shown.</p>}
          {profile.isError && <div className="mt-2"><Button variant="ghost" onClick={() => void profile.refetch()}>Try again</Button></div>}
        </Panel>
        <Panel aria-labelledby="pref-h">
          <h2 id="pref-h" className="mb-3">Sessions</h2>
          <div className="vstack">
            <div className="hrow"><span className="small muted">Ends every OTHER session of your account (other browsers and devices); this one stays.</span><Button onClick={() => others.mutate()} disabled={others.isPending}>Sign out everywhere else</Button></div>
            {others.isSuccess && <p role="status" className="small m-0" data-testid="signed-out-others">{others.data.revoked === 0 ? "No other session was open." : `${others.data.revoked} other session${others.data.revoked === 1 ? "" : "s"} ended.`}</p>}
            <div className="hrow"><span className="small muted">Ends this session on this device.</span><Button variant="danger" onClick={out} disabled={busy}>Sign out</Button></div>
            {err && <div role="alert" className="small t-alert">{err}</div>}
          </div>
        </Panel>
      </Split>
    </>
  );
}
