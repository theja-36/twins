"use client";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { PublicUser } from "@twins/api-contracts";
import { signOut, useAccountProfile, useSignOutOthers } from "@/api/hooks";
import { Button, Field, PageHead } from "@/ui/primitives";
import { Icon } from "@/ui/icons";
import { Chip, Figures, KV2, MasterDetail, Note, RecordCard, ReviewPanel, RSection, StatusPill } from "@/ui/reference";
import { MIN_PASSWORD } from "@/components/auth/NewPassword";
import { apiFetch } from "@/api/client";
import { ApiError } from "@/state/dataState";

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
    <>
      <form className="grid" aria-label="Change password" onSubmit={(e) => { e.preventDefault(); if (ready) void submit(); }}>
        <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
        <Field id="pw-cur" label="Current password" type="password" autoComplete="current-password" value={cur} maxLength={1024} onChange={(e) => setCur(e.target.value)} />
        <Field id="pw-new" label={`New password (at least ${MIN_PASSWORD} characters)`} type="password" autoComplete="new-password" value={next} maxLength={1024} onChange={(e) => setNext(e.target.value)} error={same ? "The new password must differ from the current one." : null} />
        <Field id="pw-again" label="Confirm new password" type="password" autoComplete="new-password" value={again} maxLength={1024} onChange={(e) => setAgain(e.target.value)} error={mismatch ? "The two new passwords do not match." : null} />
        <div><Button type="submit" variant="primary" disabled={!ready} aria-busy={busy}>{busy ? "Changing…" : "Change password"}</Button></div>
        {msg && <p role={msg.ok ? "status" : "alert"} className="small" data-testid="pw-result"><b>{msg.text}</b></p>}
        <p className="xs muted m-0">Changing it signs out every other device where you are signed in.</p>
      </form>
    </>
  );
}

/** D43: a trader who signs in with an Access Code has no password to change; a lost or exposed code is replaced by their administrator. */
function AccessCodeNote() {
  return (
    <>
      <p className="small m-0" data-testid="access-code-note">You sign in with your administrator's Admin ID, your Trader ID and your Access Code. If you lose the code or think someone else knows it, ask your administrator for a new one: the old code then stops working and you are signed out everywhere.</p>
      <Note tone="info">TWINS keeps only a hash of your Access Code; nobody can read it back.</Note>
    </>
  );
}

export function AccountPanel({ user }: { user: PublicUser }) {
  const qc = useQueryClient(), router = useRouter(), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), profile = useAccountProfile(), others = useSignOutOthers();
  async function out() { setBusy(true); setErr(null); try { await signOut(); qc.clear(); router.replace("/login"); router.refresh(); } catch { setErr("Sign-out did not complete. You are still signed in; please try again."); setBusy(false); } }
  const codeSignIn = user.role === "TRADER" || profile.data?.signIn === "ACCESS_CODE", name = user.displayName ?? user.email;
  return (
    <>
      <PageHead eyebrow="Settings" title="Account" subtitle="Your sign-in and sessions." status={<><span className="badge b-neutral">{user.role}</span><span className="badge b-neutral">{user.isActive ? "Active" : "Inactive"}</span></>} facts={<span>{user.email}</span>}><p>Your sign-in and session.</p></PageHead>
      <MasterDetail even listLabel="Your account" detailId="acct-review" list={
        <RecordCard kind="Account" label={`Account of ${name}`} testId="account-card" status={<StatusPill tone={user.isActive ? "ok" : "bad"}>{user.isActive ? "Active" : "Inactive"}</StatusPill>}
          title={name} tag={profile.data?.superAdmin ? "OWNER" : user.role} tagTone="info"
          chips={<><Chip icon="mail">{user.email}</Chip>{profile.data ? <Chip icon={profile.data.emailVerified ? "check" : "alert"}>{profile.data.emailVerified ? "E-mail verified" : "E-mail not verified"}</Chip> : null}<Chip icon="key">{codeSignIn ? "Signs in with an Access Code" : "Signs in with a password"}</Chip></>}
          figures={<Figures label="Sessions" items={[{ label: "This device", value: "signed in", tone: "pos" }, { label: "Other devices", value: others.isSuccess ? <span className="num">{others.data.revoked} ended</span> : "unchanged", tone: "muted" }]} />}
          actions={<div className="ractrow" role="group" aria-label="Sessions">
            <Button className="rreject" onClick={out} disabled={busy}><Icon name="logout" />Sign out</Button>
            <Button className="rinfo" onClick={() => others.mutate()} disabled={others.isPending}><Icon name="users" />Sign out everywhere else</Button>
          </div>} />
      } detail={
        <ReviewPanel kind="Account Review" label="Account review" status={<StatusPill tone="info" icon="user">{profile.data?.superAdmin ? "Platform owner" : user.role === "TRADER" ? "Trader" : "Administrator"}</StatusPill>} title={name}>
          <RSection n={1} icon="user" title="You" id="who-h" as="h3">
            <KV2 label="Your identity" cols={1} items={[["Name", user.displayName ?? "—"], ["Email", <span key="e">{user.email} {profile.data ? <span className={`badge ${profile.data.emailVerified ? "b-ok" : "b-na"}`} data-testid="email-verified">{profile.data.emailVerified ? "Verified" : "Not verified"}</span> : null}</span>],
              ...(profile.data?.traderId ? [["Trader ID", <code key="t" className="mono" data-testid="account-trader-id">{profile.data.traderId}</code>] as const] : []),
              ...(profile.data?.traderAdminId ? [["Your administrator's Admin ID", <code key="ta" className="mono" data-testid="account-trader-admin-id">{profile.data.traderAdminId}</code>] as const] : []),
              ...(profile.data?.adminId ? [["Admin ID", <code key="a" className="mono" data-testid="account-admin-id">{profile.data.adminId}</code>] as const] : []),
              ["Role", <span key="r" data-testid="account-role">{profile.data?.superAdmin ? "ADMIN (platform owner)" : user.role}</span>], ["Status", user.isActive ? "Active" : "Inactive"]]} />
            {profile.isLoading && <p className="small muted m-0" role="status">Loading your Trader ID, Admin ID and e-mail status…</p>}
            {profile.isError && <p className="small m-0" role="alert" data-testid="account-profile-error">Your Trader ID, Admin ID and e-mail status could not be loaded, so they are not shown.</p>}
            {profile.isError && <div><Button variant="ghost" onClick={() => void profile.refetch()}>Try again</Button></div>}
          </RSection>
          <RSection n={2} icon="key" title={codeSignIn ? "Access Code" : "Change password"} id={codeSignIn ? "ac-h" : "pw-h"} as="h3">
            {codeSignIn ? <AccessCodeNote /> : <ChangePassword email={user.email} />}
          </RSection>
          <RSection n={3} icon="users" title="Sessions" id="pref-h" as="h3">
            <p className="small m-0"><b>Sign out everywhere else</b> ends every OTHER session of your account (other browsers and devices); this one stays. <b>Sign out</b> ends this session on this device.</p>
            {others.isSuccess && <p role="status" className="small m-0" data-testid="signed-out-others">{others.data.revoked === 0 ? "No other session was open." : `${others.data.revoked} other session${others.data.revoked === 1 ? "" : "s"} ended.`}</p>}
            {err && <div role="alert" className="small t-alert">{err}</div>}
          </RSection>
        </ReviewPanel>
      } />
    </>
  );
}
