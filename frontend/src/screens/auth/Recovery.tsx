"use client";
/**
 * Password recovery and first setup (D37, D38, D48).
 *  - ForgotForm: asks for a reset link; the answer is the same whether or not an account uses the address (OWASP). When this server only writes e-mail to its local outbox, it says so.
 *  - ResetForm: the link's token is in the FRAGMENT (never sent to a server or a referrer); success signs the account out everywhere and the person then signs in normally.
 *  - SetupForm: the one-time first administrator (the platform owner), proved by the setup code printed on the server.
 *  - ProviderReturn: where Kite or Upstox send the browser back after their own sign-in; it moves the browser on to the hub once, carrying only the one-time code and state.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiFetch } from "@/api/client";
import { ApiError } from "@/state/dataState";
import { providerReturnTarget } from "@/lib/providerReturn";
import { Button, Notice, TextField } from "@/design/ui";
import { AuthLayout } from "./AuthLayout";
import { MIN_PASSWORD, NewPassword, passwordReady } from "./NewPassword";

const Problem = ({ text, reasons = [], testId }: { text: string | null; reasons?: string[]; testId?: string }) => text ? <div role="alert" className="error-text" data-testid={testId}>{text}{reasons.length > 0 && <ul>{reasons.map((r) => <li key={r}>{r}</li>)}</ul>}</div> : null;

export function ForgotForm({ emailDelivery, emailOutbox = false }: { emailDelivery: boolean; emailOutbox?: boolean }) {
  const [sent, setSent] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setProblem(null);
    const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { setProblem("Enter the e-mail you sign in with."); return; }
    setBusy(true);
    try { await apiFetch("/api/auth/password/forgot", { method: "POST", body: { email } }); setSent(true); }
    catch (err) { setProblem(err instanceof ApiError && err.status === 429 ? "Too many requests. Wait a few minutes and try again." : "Something went wrong. Try again."); }
    finally { setBusy(false); }
  }
  return (
    <AuthLayout>
      <div><h1>Reset your password</h1><p className="lede">We e-mail you a link to choose a new one.</p></div>
      {!emailDelivery ? <Notice tone="warn" title="Not available.">This server cannot send e-mail, so a reset link cannot reach you. Ask your administrator.</Notice>
        : sent ? <p className="lede" role="status" data-testid="forgot-sent">{emailOutbox
          ? "If an active administrator account uses that address, a reset link was written to this server's local outbox (it has no e-mail service). Ask the person who runs this TWINS server for it. It works once, for 30 minutes."
          : "If an active account uses that address, a reset link is on its way. It works once, for 30 minutes. Check your spam folder if it does not arrive."}</p>
        : <form onSubmit={submit} noValidate aria-label="Ask for a reset link">
            <TextField id="email" name="email" label="Email" type="email" autoComplete="username" />
            <Problem text={problem} />
            <Button type="submit" variant="primary" size="lg" disabled={busy} aria-busy={busy}>{busy ? "Sending…" : "Send the reset link"}</Button>
          </form>}
      <nav className="auth-links" aria-label="Account help"><Link href="/login">Back to sign in</Link></nav>
    </AuthLayout>
  );
}

export function ResetForm() {
  const router = useRouter(), [token, setToken] = useState<string | null | undefined>(undefined), [pw, setPw] = useState({ a: "", b: "" }), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null), [reasons, setReasons] = useState<string[]>([]);
  useEffect(() => {
    const read = (initial: boolean): void => { const t = new URLSearchParams(window.location.hash.slice(1)).get("token"); if (!t && !initial) return; setToken(t && /^twr_[A-Za-z0-9_-]{43}$/.test(t) ? t : null); setProblem(null); if (t) window.history.replaceState(null, "", window.location.pathname); };
    read(true); const on = (): void => read(false); window.addEventListener("hashchange", on); return () => window.removeEventListener("hashchange", on);
  }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setProblem(null); setReasons([]); if (!token) return;
    if (!passwordReady(pw.a, pw.b)) { setProblem(`Choose a password of at least ${MIN_PASSWORD} characters and type it the same way twice.`); return; }
    setBusy(true);
    try { await apiFetch("/api/auth/password/reset", { method: "POST", body: { token, password: pw.a } }); router.replace("/login?reset=1"); }
    catch (err) {
      if (err instanceof ApiError && err.status === 422) { setProblem("That password is not accepted."); setReasons(err.reasons); }
      else if (err instanceof ApiError && err.status === 404) setProblem("This link is not valid any more (it was used, replaced by a newer one, or is older than 30 minutes). Ask for a new one.");
      else if (err instanceof ApiError && err.status === 429) setProblem("Too many attempts. Wait a minute and try again.");
      else setProblem("Something went wrong. Try again.");
    } finally { setBusy(false); }
  }
  return (
    <AuthLayout>
      <div><h1>Choose a new password</h1><p className="lede">Afterwards every device signed in to your account is signed out.</p></div>
      {token === null ? <p className="lede" role="alert">This link is incomplete. Open the full link from the e-mail, or <Link href="/forgot-password">ask for a new one</Link>.</p>
        : token === undefined ? <p className="hint">Reading the link…</p>
        : <form onSubmit={submit} noValidate aria-label="Your new password">
            <NewPassword idPrefix="reset" email="" onChange={(a, b) => setPw({ a, b })} />
            <Problem text={problem} reasons={reasons} testId="reset-error" />
            <Button type="submit" variant="primary" size="lg" disabled={busy} aria-busy={busy}>{busy ? "Saving…" : "Save the new password"}</Button>
          </form>}
      <nav className="auth-links" aria-label="Account help"><Link href="/login">Back to sign in</Link></nav>
    </AuthLayout>
  );
}

export function SetupForm() {
  const [email, setEmail] = useState(""), [pw, setPw] = useState({ a: "", b: "" }), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null), [reasons, setReasons] = useState<string[]>([]), [done, setDone] = useState<string | null>(null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setProblem(null); setReasons([]);
    const f = new FormData(e.currentTarget), code = String(f.get("setupCode") ?? "").trim(), name = String(f.get("displayName") ?? "").trim();
    if (code.replace(/[\s-]/g, "").length !== 16) { setProblem("Enter the 16-character setup code shown on the server."); return; }
    if (!passwordReady(pw.a, pw.b)) { setProblem(`Choose a password of at least ${MIN_PASSWORD} characters and type it the same way twice.`); return; }
    setBusy(true);
    try { const r = await apiFetch<{ email: string }>("/api/auth/setup", { method: "POST", body: { setupCode: code, email: email.trim(), password: pw.a, ...(name ? { displayName: name } : {}) } }); setDone(r.email); }
    catch (err) {
      if (err instanceof ApiError && err.status === 422) { setProblem("That was not accepted."); setReasons(err.reasons); }
      else if (err instanceof ApiError && err.status === 404) setProblem("The setup code is not valid, has expired, or has been tried too often, or setup is already complete. Ask the server for a new code.");
      else if (err instanceof ApiError && err.status === 429) setProblem("Too many attempts. Wait a minute and try again.");
      else setProblem("Something went wrong. Try again.");
    } finally { setBusy(false); }
  }
  return (
    <AuthLayout>
      <div><h1>{done ? "TWINS is set up" : "Set up TWINS"}</h1>{!done && <p className="lede">Create the first administrator. This works once.</p>}</div>
      {done ? (
        <div className="stack" data-testid="setup-done">
          <p className="lede">You are the platform owner, <b>{done}</b>. Sign in, then add administrators and traders. This page will not open again.</p>
          <Link className="btn" data-variant="primary" href="/login">Sign in</Link>
        </div>
      ) : (
        <form onSubmit={submit} noValidate aria-label="Create the first administrator">
          <TextField id="setupCode" name="setupCode" label="Setup code" autoComplete="off" spellCheck={false} mono hint="Shown on the server by: twins-local.sh setup-code (valid 30 minutes)." />
          <TextField id="displayName" name="displayName" label="Your name" autoComplete="name" />
          <TextField id="email" name="email" label="Email (your sign-in name)" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
          <NewPassword idPrefix="setup" email={email} onChange={(a, b) => setPw({ a, b })} />
          <Problem text={problem} reasons={reasons} testId="setup-error" />
          <Button type="submit" variant="primary" size="lg" disabled={busy} aria-busy={busy}>{busy ? "Creating…" : "Create the administrator"}</Button>
        </form>
      )}
      <nav className="auth-links" aria-label="Account help"><Link href="/login">Back to sign in</Link></nav>
    </AuthLayout>
  );
}

/** The one full-page navigation the return page performs (replaced in tests). `replace` leaves no history entry for the address that carried the one-time code. */
export const providerReturnNavigation = { replace: (url: string): void => { window.location.replace(url); } };
export function ProviderReturn({ publicOrigin }: { publicOrigin: string | null }) {
  const ran = useRef(false), [stopped, setStopped] = useState(false);
  useEffect(() => {
    if (ran.current) return; ran.current = true;
    const t = providerReturnTarget({ search: window.location.search, origin: window.location.origin, publicOrigin });
    if (t.kind === "stop") { window.history.replaceState(null, "", window.location.pathname); setStopped(true); return; }
    providerReturnNavigation.replace(t.url);
  }, [publicOrigin]);
  return (
    <AuthLayout>
      <h1>TWINS</h1>
      {stopped ? <p role="alert" className="lede" data-testid="provider-return-stopped">This is not the address TWINS is used on, so the sign-in was not continued. Open TWINS at its usual address and start the sign-in again from the connection.</p>
        : <p role="status" className="lede" data-testid="provider-return">Returning to TWINS…</p>}
    </AuthLayout>
  );
}
