"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { apiFetch } from "@/api/client";
import { ApiError } from "@/state/dataState";
import { AuthShell } from "@/components/auth/AuthShell";
import { MIN_PASSWORD, NewPassword, passwordReady } from "@/components/auth/NewPassword";
import { Button, Field } from "@/ui/primitives";

/**
 * D37: the first administrator of this platform, who becomes its owner (SUPER_ADMIN). The setup code proves the person runs the server: the operator prints it there (twins-local.sh setup-code);
 * it is valid 30 minutes and 5 tries. This works once: afterwards the page is gone and every other account comes from an invitation.
 */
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
    <AuthShell labelledBy="setup-title">
      <h1 id="setup-title">{done ? "TWINS is set up" : "Set up TWINS"}</h1>
      {done ? (
        <div className="vstack g14" data-testid="setup-done">
          <p className="small m-0">You are the platform owner, <b>{done}</b>. Sign in, then invite administrators and traders from Trader Management. This page will not open again.</p>
          <Link className="btn primary" href="/login">Sign in</Link>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="vstack g14" aria-label="Create the first administrator">
          <p className="small muted m-0">Create the first administrator. This works once.</p>
          <Field id="setupCode" name="setupCode" label="Setup code" autoComplete="off" spellCheck={false} hint="Shown on the server by: twins-local.sh setup-code (valid 30 minutes)." className="input mono" />
          <Field id="displayName" name="displayName" label="Your name" autoComplete="name" />
          <Field id="email" name="email" label="Email (your sign-in name)" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
          <NewPassword idPrefix="setup" email={email} onChange={(a, b) => setPw({ a, b })} />
          {problem && <div role="alert" data-testid="setup-error" className="small t-alert">{problem}{reasons.length > 0 && <ul className="plain mt-1">{reasons.map((r) => <li key={r}>{r}</li>)}</ul>}</div>}
          <Button type="submit" variant="primary" disabled={busy} aria-busy={busy}>{busy ? "Creating…" : "Create the administrator"}</Button>
        </form>
      )}
      <nav className="auth-links" aria-label="Account help"><Link href="/login">Back to sign in</Link></nav>
    </AuthShell>
  );
}
