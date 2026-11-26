"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { apiFetch } from "@/api/client";
import { ApiError } from "@/state/dataState";
import { AuthShell } from "@/components/auth/AuthShell";
import { MIN_PASSWORD, NewPassword, passwordReady } from "@/components/auth/NewPassword";
import { Button } from "@/ui/primitives";

/** D38: choose a new password with the one-time link. Success signs the account out everywhere; the person then signs in normally (never automatically: OWASP). */
export function ResetForm() {
  const router = useRouter(), [token, setToken] = useState<string | null | undefined>(undefined), [pw, setPw] = useState({ a: "", b: "" }), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null), [reasons, setReasons] = useState<string[]>([]);
  useEffect(() => { // the token is in the fragment; read it on load and whenever only the fragment changes (a link opened over this page)
    const read = (initial: boolean): void => { const t = new URLSearchParams(window.location.hash.slice(1)).get("token"); if (!t && !initial) return; setToken(t && /^twr_[A-Za-z0-9_-]{43}$/.test(t) ? t : null); setProblem(null); if (t) window.history.replaceState(null, "", window.location.pathname); };
    read(true); const on = (): void => read(false); window.addEventListener("hashchange", on); return () => window.removeEventListener("hashchange", on);
  }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setProblem(null); setReasons([]);
    if (!token) return;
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
    <AuthShell labelledBy="reset-title">
      <h1 id="reset-title">Choose a new password</h1>
      {token === null ? <p className="small m-0" role="alert">This link is incomplete. Open the full link from the e-mail, or <Link href="/forgot-password">ask for a new one</Link>.</p>
        : token === undefined ? <p className="small muted m-0">Reading the link…</p>
        : <form onSubmit={submit} noValidate className="vstack g14" aria-label="Your new password">
            <p className="small muted m-0">After this, every device signed in to your account is signed out.</p>
            <NewPassword idPrefix="reset" email="" onChange={(a, b) => setPw({ a, b })} />
            {problem && <div role="alert" data-testid="reset-error" className="small t-alert">{problem}{reasons.length > 0 && <ul className="plain mt-1">{reasons.map((r) => <li key={r}>{r}</li>)}</ul>}</div>}
            <Button type="submit" variant="primary" disabled={busy} aria-busy={busy}>{busy ? "Saving…" : "Save the new password"}</Button>
          </form>}
      <nav className="auth-links" aria-label="Account help"><Link href="/login">Back to sign in</Link></nav>
    </AuthShell>
  );
}
