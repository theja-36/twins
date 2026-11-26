"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { apiFetch } from "@/api/client";
import { ApiError } from "@/state/dataState";
import { AuthShell } from "@/components/auth/AuthShell";
import { Banner, Button, Field } from "@/ui/primitives";

/**
 * A secret input (Access Code, password) with a show / hide switch. The switch is named "Show the code" / "Show the characters" (never the field's own label), so it is a separate control for
 * assistive technology and the field keeps its single label. The value never leaves the form except in the sign-in request.
 */
function SecretField({ id, name, label, autoComplete, placeholder, className = "input", error, hint, toggleLabel }: { id: string; name: string; label: string; autoComplete: string; placeholder?: string; className?: string; error: string | null; hint?: string; toggleLabel: string }) {
  const [shown, setShown] = useState(false), desc = [hint ? `${id}-hint` : null, error ? `${id}-err` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="secret-wrap"><input id={id} name={name} type={shown ? "text" : "password"} autoComplete={autoComplete} spellCheck={false} autoCapitalize="off" placeholder={placeholder} className={className} aria-invalid={error ? true : undefined} aria-describedby={desc} />
        <button type="button" className="secret-toggle" aria-pressed={shown} aria-controls={id} aria-label={toggleLabel} onClick={() => setShown(!shown)}>{shown ? "Hide" : "Show"}</button></div>
      {hint && <div id={`${id}-hint`} className="xs muted">{hint}</div>}
      {error && <div id={`${id}-err`} className="xs t-alert" role="alert">{error}</div>}
    </div>
  );
}

// The browser bundle runs under a strict CSP: without `jitless`, Zod probes `new Function` and the browser reports a (caught) script-src violation.
z.config({ jitless: true });
const EmailForm = z.object({ email: z.string().trim().min(3, "Enter your email address").max(254), password: z.string().min(1, "Enter your password").max(1024) });
const TraderForm = z.object({
  adminId: z.string().trim().refine((v) => v.replace(/[\s-]/g, "").length >= 8, "Enter your administrator's Admin ID (ADM-XXXX-XXXX)").pipe(z.string().max(32)),
  traderId: z.string().trim().refine((v) => v.replace(/[\s-]/g, "").length >= 8, "Enter your Trader ID (TRD-XXXX-XXXX)").pipe(z.string().max(32)),
  accessCode: z.string().trim().refine((v) => v.replace(/[\s-]/g, "").length === 24, "Enter the 24-character Access Code your administrator gave you").pipe(z.string().max(64)),
});
export type SignInMode = "TRADER" | "ADMIN";
type Errors = Partial<Record<"email" | "password" | "adminId" | "traderId" | "accessCode", string>>;

/**
 * Sign in (D34-D38, D43). A TRADER signs in with three values: their administrator's Admin ID, their Trader ID and their Access Code (all e-mailed when the administrator approved them). An
 * ADMINISTRATOR signs in with e-mail and password (D47: only administrators have a password; a trader's e-mail and password are refused like any wrong value). Wrong values and a lockout look
 * identical to the browser on purpose. "Forgot password?" is offered only when this server can send e-mail; the one-time setup only while the platform has no administrator.
 */
export function LoginForm({ expired, notice, setupOpen, emailDelivery, initialMode, signInAddress = null }: { expired: boolean; notice: "reset" | "registered" | null; setupOpen: boolean; emailDelivery: boolean; initialMode: SignInMode; /** The configured public origin (e.g. http://localhost:3300), named when this page was opened at another address. */ signInAddress?: string | null }) {
  const router = useRouter(), qc = useQueryClient();
  const [mode, setMode] = useState<SignInMode>(initialMode), [errors, setErrors] = useState<Errors>({}), [message, setMessage] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const switchTo = (m: SignInMode): void => { setMode(m); setErrors({}); setMessage(null); };
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setMessage(null);
    const data = new FormData(e.currentTarget);
    const parsed = mode === "TRADER" ? TraderForm.safeParse({ adminId: data.get("adminId") ?? "", traderId: data.get("traderId") ?? "", accessCode: data.get("accessCode") ?? "" }) : EmailForm.safeParse({ email: data.get("email") ?? "", password: data.get("password") ?? "" });
    if (!parsed.success) { const f = parsed.error.flatten().fieldErrors as Record<string, string[] | undefined>; setErrors(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v?.[0] ?? ""]).filter(([, v]) => v)) as Errors); return; }
    setErrors({}); setBusy(true);
    try { await apiFetch(mode === "TRADER" ? "/api/auth/trader-login" : "/api/auth/login", { method: "POST", body: parsed.data }); qc.clear(); router.replace("/"); router.refresh(); }
    catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      // 403 from the sign-in BFF means only one thing: this page is open at an address the server does not accept (Origin check), so the values were never checked (sign-in incident, 22 Nov 2026).
      setMessage(status === 403 ? `Sign-in is not accepted at this address, so nothing was checked. Open ${signInAddress ? `${signInAddress}/login` : "TWINS at the address you were given"} and sign in there.`
        : status === 429 ? "Too many attempts. Please wait a few minutes and try again." : status === 503 ? "The service is temporarily unavailable. Please try again shortly."
        : mode === "TRADER" ? "Sign-in failed. Check the Admin ID, Trader ID and Access Code your administrator gave you (or e-mailed), or try again later. An Access Code that was replaced, revoked or has expired no longer works."
        : "Sign-in failed. Check the e-mail address (spelling included) and the password, or try again later. A new administrator account can sign in only after the platform owner approves it."); // D48: the same text for every refusal
    } finally { setBusy(false); }
  }
  return (
    <AuthShell labelledBy="signin-title">
      <h1 id="signin-title">Sign in</h1>
      <div className="auth-seg mb-3" role="group" aria-label="Sign in as">
        <button type="button" aria-pressed={mode === "TRADER"} onClick={() => switchTo("TRADER")}>Trader</button>
        <button type="button" aria-pressed={mode === "ADMIN"} onClick={() => switchTo("ADMIN")}>Administrator</button>
      </div>
      {setupOpen && <div className="mb-3" data-testid="setup-open"><Banner tone="info" label="First run">This platform has no administrator yet. <Link href="/setup">Set up TWINS</Link> with the setup code from the server.</Banner></div>}
      {expired && <div className="mb-3"><Banner tone="info" label="Session ended">Please sign in again.</Banner></div>}
      {notice === "reset" && <div className="mb-3" role="status"><Banner tone="info" label="Password changed">Sign in with your new password. Every other device was signed out.</Banner></div>}
      {notice === "registered" && <div className="mb-3" role="status"><Banner tone="info" label="Account ready">Your administrator account is active. Sign in with your e-mail and the password you chose.</Banner></div>}
      {mode === "TRADER" ? (
        <form onSubmit={submit} noValidate className="vstack g14" aria-label="Trader sign-in" key="trader">
          <p className="small muted m-0">Traders sign in with three values from their administrator: given to you directly or e-mailed when your account was created or approved.</p>
          <Field id="adminId" name="adminId" label="Admin ID" autoComplete="off" spellCheck={false} placeholder="ADM-XXXX-XXXX" className="input mono" hint="Provided by your administrator. It identifies who manages your account." error={errors.adminId ?? null} />
          <Field id="traderId" name="traderId" label="Trader ID" autoComplete="username" spellCheck={false} placeholder="TRD-XXXX-XXXX" className="input mono" hint="Generated when your trader account was created." error={errors.traderId ?? null} />
          <SecretField id="accessCode" name="accessCode" label="Access Code" autoComplete="current-password" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" className="input mono" hint="24 characters, issued by your administrator in Trader Management; they give it to you or it is e-mailed to you. It may have an end date. Dashes and capitals are optional." toggleLabel="Show the code" error={errors.accessCode ?? null} />
          {message && <div role="alert" data-testid="login-error" className="small t-alert">{message}</div>}
          <Button type="submit" variant="primary" disabled={busy} aria-busy={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
        </form>
      ) : (
        <form onSubmit={submit} noValidate className="vstack g14" aria-label="Administrator sign-in" key="admin">
          <p className="small muted m-0">Administrators sign in with e-mail and password. Traders sign in on the Trader tab with the three values from their approval e-mail.</p>
          <p className="small muted m-0" data-testid="admin-approval-hint">Asked for an administrator account? Confirming your e-mail is not enough: you can sign in once the platform owner has approved the request.</p>
          <Field id="email" name="email" label="Email" type="email" autoComplete="username" error={errors.email ?? null} />
          <SecretField id="password" name="password" label="Password" autoComplete="current-password" toggleLabel="Show the characters" error={errors.password ?? null} />
          {message && <div role="alert" data-testid="login-error" className="small t-alert">{message}</div>}
          <Button type="submit" variant="primary" disabled={busy} aria-busy={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
        </form>
      )}
      <nav className="auth-links" aria-label="Account help">
        {mode === "TRADER" ? <span className="muted">Lost your Access Code? Ask your administrator to issue a new one; the old one then stops working.</span>
          : emailDelivery ? <Link href="/forgot-password">Forgot password?</Link> : <span className="muted">Forgot your password? Ask the platform owner.</span>}
        <Link href={mode === "TRADER" ? "/register" : "/register#as=admin"}>No account yet? Create account</Link>
      </nav>
    </AuthShell>
  );
}
