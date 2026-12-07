"use client";
/**
 * Sign in (D34-D38, D43, D47, D48). A TRADER signs in with three values: their administrator's Admin ID, their Trader ID and their Access Code. An ADMINISTRATOR signs in with e-mail and
 * password. Wrong values and a lockout look identical on purpose. A 403 from the sign-in relay means the page is open at an address the server does not accept (Origin check), so nothing
 * was checked, and it says so. "Forgot password?" is offered only when this server can send e-mail; the one-time setup only while the platform has no administrator.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { apiFetch } from "@/api/client";
import { ApiError } from "@/state/dataState";
import { Button, Chips, Notice, SecretField, TextField } from "@/design/ui";
import { AuthLayout } from "./AuthLayout";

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

export function LoginForm({ expired, notice, setupOpen, emailDelivery, initialMode, signInAddress = null }: { expired: boolean; notice: "reset" | "registered" | null; setupOpen: boolean; emailDelivery: boolean; initialMode: SignInMode; signInAddress?: string | null }) {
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
      setMessage(status === 403 ? `Sign-in is not accepted at this address, so nothing was checked. Open ${signInAddress ? `${signInAddress}/login` : "TWINS at the address you were given"} and sign in there.`
        : status === 429 ? "Too many attempts. Please wait a few minutes and try again." : status === 503 ? "The service is temporarily unavailable. Please try again shortly."
        : mode === "TRADER" ? "Sign-in failed. Check the Admin ID, Trader ID and Access Code your administrator gave you, or try again later. An Access Code that was replaced, revoked or has expired no longer works."
        : "Sign-in failed. Check the e-mail address (spelling included) and the password, or try again later. A new administrator account can sign in only after the platform owner approves it.");
    } finally { setBusy(false); }
  }
  return (
    <AuthLayout>
      <div><h1>Sign in</h1><p className="lede">{mode === "TRADER" ? "Use the three values your administrator gave you." : "Administrators sign in with e-mail and password."}</p></div>
      <Chips label="Sign in as" value={mode} onChange={switchTo} items={[{ id: "TRADER", label: "Trader" }, { id: "ADMIN", label: "Administrator" }]} />
      {setupOpen && <div data-testid="setup-open"><Notice title="First run.">This platform has no administrator yet. <Link href="/setup">Set up TWINS</Link> with the setup code from the server.</Notice></div>}
      {expired && <Notice title="Session ended.">Please sign in again.</Notice>}
      {notice === "reset" && <div role="status"><Notice tone="ok" title="Password changed.">Sign in with your new password. Every other device was signed out.</Notice></div>}
      {notice === "registered" && <div role="status"><Notice tone="ok" title="Account ready.">Your administrator account is active. Sign in with your e-mail and the password you chose.</Notice></div>}
      {mode === "TRADER" ? (
        <form onSubmit={submit} noValidate aria-label="Trader sign-in" key="trader">
          <TextField id="adminId" name="adminId" label="Admin ID" autoComplete="off" spellCheck={false} placeholder="ADM-XXXX-XXXX" mono hint="It identifies the administrator who manages your account." error={errors.adminId ?? null} />
          <TextField id="traderId" name="traderId" label="Trader ID" autoComplete="username" spellCheck={false} placeholder="TRD-XXXX-XXXX" mono error={errors.traderId ?? null} />
          <SecretField id="accessCode" name="accessCode" label="Access Code" autoComplete="current-password" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" mono toggleLabel="Show the code" hint="24 characters. Dashes and capitals are optional." error={errors.accessCode ?? null} />
          {message && <div role="alert" data-testid="login-error" className="error-text">{message}</div>}
          <Button type="submit" variant="primary" size="lg" disabled={busy} aria-busy={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
        </form>
      ) : (
        <form onSubmit={submit} noValidate aria-label="Administrator sign-in" key="admin">
          <p className="hint" data-testid="admin-approval-hint">Asked for an administrator account? You can sign in once the platform owner has approved the request.</p>
          <TextField id="email" name="email" label="Email" type="email" autoComplete="username" error={errors.email ?? null} />
          <SecretField id="password" name="password" label="Password" autoComplete="current-password" toggleLabel="Show the characters" error={errors.password ?? null} />
          {message && <div role="alert" data-testid="login-error" className="error-text">{message}</div>}
          <Button type="submit" variant="primary" size="lg" disabled={busy} aria-busy={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
        </form>
      )}
      <nav className="auth-links" aria-label="Account help">
        {mode === "TRADER" ? <span className="faint">Lost your Access Code? Ask your administrator for a new one.</span>
          : emailDelivery ? <Link href="/forgot-password">Forgot password?</Link> : <span className="faint">Forgot your password? Ask the platform owner.</span>}
        <Link href={mode === "TRADER" ? "/register" : "/register#as=admin"}>Create account</Link>
      </nav>
    </AuthLayout>
  );
}
