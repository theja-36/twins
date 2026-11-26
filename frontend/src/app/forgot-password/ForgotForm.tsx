"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { apiFetch } from "@/api/client";
import { ApiError } from "@/state/dataState";
import { AuthShell } from "@/components/auth/AuthShell";
import { Banner, Button, Field } from "@/ui/primitives";

/**
 * D38: ask for a reset link. The answer is the same whether or not an account uses the address (OWASP), so this page never says which. D48: when this server only writes e-mail to its
 * local outbox, the page says so instead of "on its way".
 */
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
    <AuthShell labelledBy="forgot-title">
      <h1 id="forgot-title">Reset your password</h1>
      {!emailDelivery ? <Banner tone="warn" label="Not available">This server cannot send e-mail, so a reset link cannot reach you. Ask your administrator.</Banner>
        : sent ? <p className="small m-0" role="status" data-testid="forgot-sent">{emailOutbox
          ? "If an active administrator account uses that address, a reset link was written to this server's local outbox (it has no e-mail service yet, so nothing reaches your inbox). Ask the person who runs this TWINS server for it. It works once, for 30 minutes."
          : "If an active account uses that address, a reset link is on its way. It works once, for 30 minutes. Check your spam folder if it does not arrive."}</p>
        : <form onSubmit={submit} noValidate className="vstack g14" aria-label="Ask for a reset link">
            <p className="small muted m-0">We will e-mail you a link to choose a new password.</p>
            <Field id="email" name="email" label="Email" type="email" autoComplete="username" />
            {problem && <div role="alert" className="small t-alert">{problem}</div>}
            <Button type="submit" variant="primary" disabled={busy} aria-busy={busy}>{busy ? "Sending…" : "Send the reset link"}</Button>
          </form>}
      <nav className="auth-links" aria-label="Account help"><Link href="/login">Back to sign in</Link></nav>
    </AuthShell>
  );
}
