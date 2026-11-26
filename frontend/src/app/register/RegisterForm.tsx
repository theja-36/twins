"use client";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { apiFetch } from "@/api/client";
import { ApiError } from "@/state/dataState";
import { AuthShell } from "@/components/auth/AuthShell";
import { MIN_PASSWORD, NewPassword, passwordReady } from "@/components/auth/NewPassword";
import { Banner, Button, Field } from "@/ui/primitives";

/**
 * Create account (D44, D45).
 *  - TRADER: your administrator's Admin ID, your name and your e-mail. That sends a REQUEST to that administrator; nothing is active and no Trader ID or Access Code exists until they approve it.
 *    Both are then e-mailed to you. An unknown Admin ID is refused plainly; an e-mail that already has an account or a request gets the same answer as a new one (its owner is told by e-mail).
 *  - ADMINISTRATOR: your name, your e-mail and your own password (12+ characters, typed twice), then the 6-digit code e-mailed to you. The request then waits for the platform owner, or the account
 *    is active at once when the owner authorized that e-mail. Never a platform owner: that is the one-time setup's alone.
 * No field chooses a role or a permission; the server decides everything again.
 * D48: never says a code or an e-mail "was sent to you" when this server only writes e-mail to its local outbox (`emailOutbox`), and says plainly that a confirmed administrator request cannot
 * sign in until the platform owner approves it. The wording is the same whatever happened to the address (a new request, an account, a waiting request), so it reveals nothing.
 */
type Mode = "TRADER" | "ADMIN";
type Start = { requestId: string; emailHint: string; expiresAt: string };
type Verified = { status: "PENDING_APPROVAL" | "ACTIVE"; adminId: string | null };
export function RegisterForm({ emailDelivery, emailOutbox = false }: { emailDelivery: boolean; emailOutbox?: boolean }) {
  const [mode, setMode] = useState<Mode>("TRADER"), [email, setEmail] = useState(""), [pw, setPw] = useState({ a: "", b: "" }), [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null), [reasons, setReasons] = useState<string[]>([]), [sent, setSent] = useState(false);
  const [started, setStarted] = useState<Start | null>(null), [verified, setVerified] = useState<Verified | null>(null), [code, setCode] = useState(""), [cooldown, setCooldown] = useState(0), [note, setNote] = useState<string | null>(null);
  useEffect(() => { // the owner's authorization e-mail links here with "#as=admin" (nothing secret): open the administrator form, then clean the address
    const read = (): void => { const h = new URLSearchParams(window.location.hash.slice(1)); if (h.get("as") === "admin") { setMode("ADMIN"); setProblem(null); window.history.replaceState(null, "", window.location.pathname); } };
    read(); window.addEventListener("hashchange", read); return () => window.removeEventListener("hashchange", read);
  }, []);
  useEffect(() => { if (cooldown <= 0) return; const t = setTimeout(() => setCooldown((c) => c - 1), 1000); return () => clearTimeout(t); }, [cooldown]);
  useEffect(() => { if (started) document.getElementById("code")?.focus(); }, [started]);
  const switchTo = (m: Mode): void => { setMode(m); setProblem(null); setReasons([]); };
  const fail = (err: unknown, where: "trader" | "admin" | "verify" | "resend"): void => {
    const e = err instanceof ApiError ? err : null;
    if (e?.status === 422 && where === "verify") setProblem("That code is not correct. Check the newest e-mail and try again.");
    else if (e?.status === 422) { setProblem("That was not accepted."); setReasons(e.reasons.filter((r) => !/^[a-z_]+:[A-Z_]+$/.test(r))); }
    else if (e?.status === 404 && where === "trader") setProblem("This Admin ID is not recognised. Check it with your administrator: it looks like ADM-XXXX-XXXX.");
    else if (e?.status === 404) { setProblem("This request has expired or is already complete. Start again."); setStarted(null); }
    else if (e?.status === 403) { setProblem("Too many wrong codes: this request has ended. Start again."); setStarted(null); }
    else if (e?.status === 429) setProblem(where === "resend" ? "Wait a minute before asking for another code (at most 5)." : "Too many attempts. Wait a few minutes and try again.");
    else if (e?.status === 503) setProblem("E-mail could not be sent just now. Try again shortly.");
    else setProblem("Something went wrong. Try again.");
  };
  async function requestTrader(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault(); setProblem(null); setReasons([]);
    const f = new FormData(ev.currentTarget), adminId = String(f.get("adminId") ?? "").trim(), name = String(f.get("displayName") ?? "").trim();
    if (adminId.replace(/[\s-]/g, "").length < 8) { setProblem("Enter your administrator's Admin ID (ADM-XXXX-XXXX)."); return; }
    if (!name) { setProblem("Enter your name."); return; }
    if (!/^[^@\s]+@[^@\s]+$/.test(email.trim())) { setProblem("Enter your e-mail address."); return; }
    setBusy(true);
    try { await apiFetch("/api/auth/account-requests/trader", { method: "POST", body: { adminId, displayName: name, email: email.trim() } }); setSent(true); }
    catch (err) { fail(err, "trader"); } finally { setBusy(false); }
  }
  async function requestAdmin(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault(); setProblem(null); setReasons([]);
    const name = String(new FormData(ev.currentTarget).get("displayName") ?? "").trim();
    if (!name) { setProblem("Enter your name."); return; }
    if (!/^[^@\s]+@[^@\s]+$/.test(email.trim())) { setProblem("Enter your e-mail address."); return; }
    if (!passwordReady(pw.a, pw.b)) { setProblem(`Choose a password of at least ${MIN_PASSWORD} characters and type it the same way twice.`); return; }
    setBusy(true);
    try { const r = await apiFetch<Start>("/api/auth/account-requests/admin", { method: "POST", body: { displayName: name, email: email.trim(), password: pw.a } }); setStarted(r); setCooldown(60); setCode(""); }
    catch (err) { fail(err, "admin"); } finally { setBusy(false); }
  }
  async function verify(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault(); setProblem(null); setNote(null); if (!started) return;
    if (!/^[0-9]{6}$/.test(code)) { setProblem("Enter the 6 digits from the e-mail."); return; }
    setBusy(true);
    try { setVerified(await apiFetch<Verified>(`/api/auth/account-requests/admin/${started.requestId}/verify`, { method: "POST", body: { code } })); }
    catch (err) { fail(err, "verify"); } finally { setBusy(false); }
  }
  async function resend() {
    if (!started) return; setProblem(null); setNote(null); setBusy(true);
    try { await apiFetch(`/api/auth/account-requests/admin/${started.requestId}/resend`, { method: "POST", body: {} }); setNote("A new code is on its way. The earlier one no longer works."); setCooldown(60); setCode(""); }
    catch (err) { fail(err, "resend"); } finally { setBusy(false); }
  }
  const errorBox = problem && <div role="alert" data-testid="register-error" className="small t-alert">{problem}{reasons.length > 0 && <ul className="plain mt-1">{reasons.map((r) => <li key={r}>{r}</li>)}</ul>}</div>;
  const seg = (
    <div className="auth-seg" role="group" aria-label="Create an account as">
      <button type="button" aria-pressed={mode === "TRADER"} onClick={() => switchTo("TRADER")}>Trader</button>
      <button type="button" aria-pressed={mode === "ADMIN"} onClick={() => switchTo("ADMIN")}>Administrator</button>
    </div>
  );
  let body;
  if (sent) body = (
    <div className="vstack g14" data-testid="request-sent" role="status">
      <h1 id="register-title">Request sent</h1>
      <p className="small m-0">Your request is waiting for the administrator with that Admin ID. When they approve it, your <b>Trader ID</b> and <b>Access Code</b> are e-mailed to you; you sign in with those and the Admin ID.</p>
      {emailOutbox && <Banner tone="warn" label="No e-mail service">This server has no e-mail service yet: its e-mails stay in a local outbox and do not reach your inbox. Once you are approved, ask your administrator for your sign-in values.</Banner>}
      <p className="small muted m-0">Until then there is nothing to sign in with. If you do not hear back, contact your administrator.</p>
      <Link className="btn" href="/login">Back to sign in</Link>
    </div>
  );
  else if (verified) body = (
    <div className="vstack g14" data-testid="register-done" role="status">
      {verified.status === "ACTIVE" ? <>
        <h1 id="register-title">Your administrator account is active</h1>
        <p className="small m-0">Your Admin ID is <code className="auth-secret" data-testid="new-admin-id">{verified.adminId}</code>. Give it to the traders who should work under you. {emailOutbox ? "Note it now: this server has no e-mail service yet, so its copy stayed in the server's local outbox." : "It was also e-mailed to you."}</p>
        <Link className="btn primary" href="/login?registered=1">Sign in</Link>
      </> : <>
        <h1 id="register-title">E-mail confirmed: waiting for approval</h1>
        <p className="small m-0" data-testid="awaiting-owner">Your request now waits for the platform owner. <b>Your administrator account is not active yet</b>, so signing in fails until the owner approves it. Nothing else is needed from you.</p>
        <p className="small muted m-0">{emailOutbox
          ? "This server has no e-mail service yet, so the decision e-mail stays in its local outbox: ask the platform owner whether your request was approved. Then sign in with this e-mail and the password you chose."
          : "You will get an e-mail when it is decided. Then sign in with this e-mail and the password you chose."}</p>
        <Link className="btn" href="/login">Back to sign in</Link>
      </>}
    </div>
  );
  else if (started) body = (
    <form onSubmit={verify} noValidate className="vstack g14" aria-label="Confirm your e-mail">
      <h1 id="register-title">Check your e-mail</h1>
      {emailOutbox
        ? <p className="small m-0" data-testid="code-outbox">This server has no e-mail service yet, so the e-mail for <b>{started.emailHint}</b> stayed in its local outbox: it did not reach your inbox. Ask the person who runs this TWINS server for the 6-digit code in it (if the address already has an account or a request waiting for a decision, that e-mail says so instead). A code works once, for 10 minutes.</p>
        : <p className="small muted m-0">If this address can ask for an account, we sent a 6-digit code to <b>{started.emailHint}</b>. It works once, for 10 minutes. If the address already has an account or a request waiting for a decision, the e-mail says so instead.</p>}
      <Field id="code" name="code" label="Verification code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="input auth-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
      {note && <p role="status" className="small m-0">{note}</p>}
      {errorBox}
      <Button type="submit" variant="primary" disabled={busy || code.length !== 6} aria-busy={busy}>{busy ? "Checking…" : "Confirm my e-mail"}</Button>
      <div className="cluster"><Button onClick={() => void resend()} disabled={busy || cooldown > 0}>{cooldown > 0 ? `Send a new code (${cooldown}s)` : "Send a new code"}</Button><Button onClick={() => { setStarted(null); setProblem(null); }}>Change details</Button></div>
    </form>
  );
  else if (mode === "TRADER") body = (
    <form onSubmit={requestTrader} noValidate className="vstack g14" aria-label="Trader account request" key="trader">
      <h1 id="register-title">Create account</h1>
      {seg}
      <p className="small muted m-0">Ask your administrator for their Admin ID. Your request goes to them; when they approve it, your Trader ID and Access Code are e-mailed to you.</p>
      <Field id="adminId" name="adminId" label="Admin ID" autoComplete="off" spellCheck={false} placeholder="ADM-XXXX-XXXX" className="input mono" />
      <Field id="displayName" name="displayName" label="Name" autoComplete="name" />
      <Field id="email" name="email" label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      {!emailDelivery && <Banner tone="warn" label="E-mail off">This server cannot send e-mail yet, so your sign-in details cannot reach you after approval. You can still send the request.</Banner>}
      {errorBox}
      <Button type="submit" variant="primary" disabled={busy} aria-busy={busy}>{busy ? "Sending…" : "Send request"}</Button>
    </form>
  );
  else body = (
    <form onSubmit={requestAdmin} noValidate className="vstack g14" aria-label="Administrator account request" key="admin">
      <h1 id="register-title">Create account</h1>
      {seg}
      <p className="small muted m-0">The platform owner approves administrator accounts (or has already authorized your e-mail). Your Admin ID is created when the account is active, and you can sign in only from then on.</p>
      {emailDelivery && emailOutbox && <Banner tone="warn" label="No e-mail service">This server has no e-mail service yet: the confirmation code stays in its local outbox. Ask the person who runs this TWINS server for it.</Banner>}
      {!emailDelivery && <Banner tone="warn" label="Not available">This server cannot send e-mail yet, and an administrator account needs it to confirm your address. Ask the platform owner.</Banner>}
      <Field id="displayName" name="displayName" label="Name" autoComplete="name" />
      <Field id="email" name="email" label="Email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
      <NewPassword idPrefix="reg" email={email} onChange={(a, b) => setPw({ a, b })} />
      {errorBox}
      <Button type="submit" variant="primary" disabled={busy || !emailDelivery} aria-busy={busy}>{busy ? "Sending the code…" : "Continue"}</Button>
    </form>
  );
  return (
    <AuthShell labelledBy="register-title">
      {body}
      <nav className="auth-links" aria-label="Account help"><Link href="/login">Already have an account? Sign in</Link></nav>
    </AuthShell>
  );
}
