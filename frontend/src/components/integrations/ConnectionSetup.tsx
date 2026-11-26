"use client";
/**
 * R4.1: the parts of the connection panel that make onboarding possible entirely from the hub. Setup steps (what is done, what is next), credential METADATA (which fields are stored, the last four
 * characters only where the provider manifest allows it, stored time, expiry and its basis, last validation, last data receipt), the provider's permissions, cost and limits, and PROVIDER SIGN-IN
 * (Kite login, Upstox OAuth 2.0). A token never reaches the browser: the hub opens the provider's own sign-in page, and the one-time code that comes back is sent to the server, which exchanges it.
 * Nothing here touches browser storage; the sign-in state lives in memory or in the provider's redirect, and the one-time code is removed from the address as soon as it is read.
 */
import { useEffect, useRef, useState } from "react";
import { PROVIDER_RETURN_PATH } from "@/lib/providerReturn";
import { integrationError, parseLoginCallback, reasonText, useLoginComplete, useLoginStart, useProviderReadiness, type LoginStartT } from "@/api/integrationHooks";
import type { IntegrationInstanceT, IntegrationManifestT } from "@/api/integrationTypes";
import { formatIst } from "@/lib/format";
import { Banner, Button, Field } from "@/ui/primitives";
import { label } from "@/components/desk/parts";

const BASIS_TEXT: Record<string, string> = { PROVIDER_REPORTED: "stated by the provider", DOCUMENTED_DAILY_CUTOFF: "the provider's documented daily expiry; the earliest it can stop working" };
const CAP_CLS: Record<string, string> = { AVAILABLE: "b-ok", REQUIRES_PLAN: "b-warn", DISABLED: "b-na", NOT_IMPLEMENTED: "b-na", UNKNOWN: "b-neutral" };
/** The stored-field list. A response without it (an older server) is treated as "not recorded", never as an error. */
const storedFields = (inst: IntegrationInstanceT): IntegrationInstanceT["credential"]["fields"] => (inst.credential.fields as IntegrationInstanceT["credential"]["fields"] | undefined) ?? [];
const fieldLabel = (m: IntegrationManifestT | undefined, key: string): string => m?.fields.find((f) => f.key === key)?.label ?? key;
const LOGIN_CODE_TEXT: Record<string, string> = {
  AUTH_FAILED: "The provider refused the sign-in code. Check the API key, the API secret and that the redirect address matches your app exactly, then start again.", RATE_LIMITED: "The provider is rate-limiting sign-ins. Wait a minute and start again.",
  TIMEOUT: "The provider did not answer in time. Start the sign-in again.", NETWORK: "The provider could not be reached. Start the sign-in again.", SERVER_ERROR: "The provider reported an error. Start the sign-in again later.", BAD_RESPONSE: "The provider's answer was not in a form TWINS trusts. Nothing was stored.",
};

export type StepState = "done" | "current" | "todo";
export interface SetupStep { key: string; title: string; state: StepState; note: string }
/** The ordered setup steps of one connection, derived only from the server's own state. Exactly one step is "current" until everything is done. */
export function setupSteps(inst: IntegrationInstanceT, m: IntegrationManifestT | undefined): SetupStep[] {
  const d = inst.dimensions, needsSecret = m ? m.authMethod !== "NONE" && m.fields.some((f) => f.secret) : true, stored = inst.credential.state === "ACTIVE";
  const tokenStored = stored && (inst.login?.tokenStored ?? false), proven = d.auth === "AUTHENTICATED" && d.connectivity === "CONNECTED";
  const raw: Array<{ key: string; title: string; done: boolean; note: string; skip?: boolean }> = [
    { key: "configure", title: "Configure", done: d.config === "CONFIGURED", note: "Save the non-secret settings." },
    { key: "credential", title: inst.login ? "Store the app secret (or today's token)" : "Store the credential", done: stored, note: "Encrypted on the server; it can never be read back.", skip: !needsSecret },
    { key: "signin", title: "Sign in with the provider", done: tokenStored, note: "Opens the provider's own page; the token is issued to the server.", skip: !inst.login || (tokenStored && storedFields(inst).length === 1) /* only a pasted token is stored: no sign-in is involved */ },
    { key: "test", title: "Test the connection", done: proven, note: "One read-only request proves the credential. Nothing paid is called." },
    { key: "enable", title: "Enable", done: d.admin === "ENABLED", note: "Data services stay off until a test has passed." },
  ];
  let seen = false;
  return raw.filter((s) => !s.skip).map((s) => { const state: StepState = inst.disconnected ? "todo" : s.done ? "done" : seen ? "todo" : "current"; if (state === "current") seen = true; return { key: s.key, title: s.title, state, note: s.note }; });
}
export function SetupSteps({ inst, m }: { inst: IntegrationInstanceT; m: IntegrationManifestT | undefined }) {
  const steps = setupSteps(inst, m);
  return (
    <ol className="small bullets" aria-label="Setup steps" data-testid="setup-steps">
      {steps.map((s) => <li key={s.key} data-step={s.key} data-state={s.state} aria-current={s.state === "current" ? "step" : undefined}><b>{s.title}</b> <span className={`badge ${s.state === "done" ? "b-ok" : s.state === "current" ? "b-neutral" : "b-na"}`}>{s.state === "done" ? "DONE" : s.state === "current" ? "NEXT" : "LATER"}</span> <span className="xs muted">{s.note}</span></li>)}
    </ol>
  );
}

/** What is stored, without the value: field names, at most the last four characters, times and expiry. */
export function CredentialFacts({ inst, m }: { inst: IntegrationInstanceT; m: IntegrationManifestT | undefined }) {
  const c = inst.credential, fields = storedFields(inst);
  return (
    <dl className="kv stack" data-testid="credential-facts">
      <dt>Stored fields</dt><dd>{c.state !== "ACTIVE" ? <span className="muted">none</span> : fields.length === 0 ? "stored (field list not recorded for this older credential)" : fields.map((f) => <span key={f.key} className="badge b-neutral mr-1.5" data-field={f.key}>{fieldLabel(m, f.key)}{f.hint ? <> · ends <span data-testid="credential-hint">…{f.hint}</span></> : " · hidden"}</span>)}</dd>
      <dt>Stored</dt><dd>{c.storedAt ? formatIst(c.storedAt) : <span className="muted">never</span>}</dd>
      <dt>Expires</dt><dd data-testid="credential-expiry">{c.expiry ? <><span className={`badge ${c.expiry.passed ? "b-warn" : "b-neutral"}`}>{c.expiry.passed ? "EXPIRED" : "VALID UNTIL"}</span> {formatIst(c.expiry.at)} <span className="xs muted">({BASIS_TEXT[c.expiry.basis] ?? c.expiry.basis})</span></> : <span className="muted">{c.state === "ACTIVE" ? "no expiry is documented or reported for this credential" : "not applicable"}</span>}</dd>
      <dt>Last validated</dt><dd data-testid="last-verified">{inst.lastVerifiedAt ? formatIst(inst.lastVerifiedAt) : <span className="muted">never proven by a test</span>}</dd>
      <dt>Last data received</dt><dd data-testid="last-data">{inst.lastDataAt ? formatIst(inst.lastDataAt) : <span className="muted">data receipt has never been proven</span>}</dd>
    </dl>
  );
}

/** The provider's documented permissions, cost, limits and capabilities (the readiness record for this provider). */
export function ProviderFacts({ providerId }: { providerId: string }) {
  const r = useProviderReadiness(), row = r.data?.providers.find((p) => p.hubProviderIds.includes(providerId));
  if (!row) return null;
  return (
    <details className="more" data-testid="provider-facts">
      <summary>Explain permissions</summary>
      <p className="small">TWINS only reads from this provider. It can never place an order, approve a trade or change a risk limit through it.</p>
      <dl className="kv stack">
        <dt>Authentication</dt><dd>{row.authentication}</dd><dt>Plan needed</dt><dd>{row.subscription}</dd><dt>Connection test</dt><dd>{row.connectionTest}</dd>
        <dt>Rate limits</dt><dd>{row.rateLimits}</dd><dt>Cost</dt><dd>{row.pricing}</dd><dt>Paid operations</dt><dd data-testid="paid-calls">{row.paidCalls}</dd><dt>Data provenance</dt><dd>{row.provenance}</dd>
      </dl>
      <ul className="small bullets">{row.capabilities.map((c) => <li key={c.name}><span className={`badge ${CAP_CLS[c.state] ?? "b-neutral"}`}>{label(c.state)}</span> <b>{c.name}</b> <span className="xs muted">{c.reason}</span></li>)}</ul>
    </details>
  );
}

/** What a person does at the provider before signing in: the provider's own steps and the redirect address to register. Shown only when asked for. */
export function SignInHelp({ inst }: { inst: IntegrationInstanceT }) {
  const [origin, setOrigin] = useState("");
  useEffect(() => { setOrigin(window.location.origin); }, []);
  const l = inst.login; if (!l || inst.disconnected) return null;
  return (
    <details className="more" data-testid="signin-help">
      <summary>How to set up your {inst.providerName} app</summary>
      <ol className="small bullets">{l.steps.map((s) => <li key={s}>{s}</li>)}</ol>
      <p className="small">Redirect address to register in your app: <code data-testid="redirect-address">{l.returnUrl ?? (origin ? `${origin}${PROVIDER_RETURN_PATH}` : "this hub's address")}</code></p>
    </details>
  );
}

/**
 * Provider sign-in. Start asks the server for the provider's own sign-in address and opens it. The provider then returns the person to this hub with a one-time code (handled by `useLoginCallback`),
 * or, when the provider app's redirect address points elsewhere, the person pastes the code or the whole redirect address here.
 */
export function ProviderSignIn({ inst, m, secretStore, pending, onDone }: { inst: IntegrationInstanceT; m: IntegrationManifestT | undefined; secretStore: boolean; pending: LoginStartT | null; onDone: (msg: string, ok: boolean) => void }) {
  const start = useLoginStart(), complete = useLoginComplete(), [begun, setBegun] = useState<LoginStartT | null>(pending), [pasted, setPasted] = useState("");
  const [origin, setOrigin] = useState("");
  useEffect(() => { setOrigin(window.location.origin); }, []);
  const l = inst.login; if (!l || inst.disconnected) return null;
  const name = inst.providerName, parsed = pasted.trim() ? parseLoginCallback(pasted) : null, state = parsed?.state ?? begun?.state ?? null;
  const finish = () => { if (!parsed || !state) return; complete.mutate({ id: inst.id, code: parsed.code, state }, { onSuccess: (r) => { setPasted(""); setBegun(null); onDone(r.result.ok ? "Signed in. Today's token is stored encrypted. Run a connection test to prove it." : (LOGIN_CODE_TEXT[r.result.errorCode ?? ""] ?? `Sign-in failed: ${r.result.errorCode ?? "error"}.`), r.result.ok); } }); };
  return (
    <div className="grid" data-testid="provider-signin">
      {l.missing.length > 0 && <Banner tone="info" label="FIRST"><span data-testid="signin-missing">Save these first: {l.missing.map((x) => `${x.startsWith("config:") ? "configuration" : "credential"} “${fieldLabel(m, x.slice(x.indexOf(":") + 1))}”`).join(", ")}.</span></Banner>}
      {start.isError && (() => { const x = integrationError(start.error); return <Banner tone="info" label="REFUSED"><span role="alert"><b>{x.title}.</b> {x.detail}</span></Banner>; })()}
      {complete.isError && (() => { const x = integrationError(complete.error); return <Banner tone="info" label="REFUSED"><span role="alert"><b>{x.title}.</b> {x.detail}</span></Banner>; })()}
      {/* NEVER folded: the provider returns the browser ONLY to the redirect address saved in the person's own app there, and TWINS cannot change or read that setting. A sign-in started with any other address saved cannot come back. */}
      {l.headless ? <p className="small" data-testid="signin-headless">{name} opens in a new tab and shows a code once you approve. Paste that code below: the key is created on the server and never shown.</p> : <p className="small" data-testid="redirect-required">{name} sends you back to the redirect URL saved in your {name} app. Before you sign in, it must be exactly <code>{l.returnUrl ?? (origin ? `${origin}${PROVIDER_RETURN_PATH}` : "this hub's return address")}</code>. With any other address saved there, the sign-in cannot return to TWINS.{l.returnUrl ? " TWINS checks that this address is answering before it opens the sign-in page." : ""}</p>}
      <div className="cluster">
        <Button variant={begun || l.tokenStored ? "default" : "primary"} disabled={!l.ready || !secretStore || start.isPending} aria-busy={start.isPending} onClick={() => start.mutate({ id: inst.id }, { onSuccess: (r) => setBegun(r) })}>{l.tokenStored ? `Sign in again with ${name}` : `Sign in with ${name}`}</Button>
        {begun && <a className="btn primary" href={begun.url} rel="noopener noreferrer" data-testid="signin-link" {...(l.headless ? { target: "_blank" } : {})}>Open {name}&rsquo;s sign-in page</a>}
      </div>
      {begun && <p className="xs muted" role="status">Valid until {formatIst(begun.expiresAt)}, for one use. {name} asks for your password on its own page; TWINS never sees it.</p>}
      <details className="more" data-testid="signin-paste" open={l.headless || undefined}>
        <summary>{l.headless ? `Paste the code ${name} shows` : `${name} did not bring you back here?`}</summary>
        <form className="grid" autoComplete="off" onSubmit={(e) => { e.preventDefault(); finish(); }}>
          <Field id="signin-code" type="password" autoComplete="off" spellCheck={false} label={l.headless ? `The code ${name} showed you` : `If ${name} did not bring you back here: paste the redirect address, or the ${l.codeParam === "code" ? "code" : "request token"}`} value={pasted} maxLength={1000} hint="One-time value. It is sent to the server once and this page forgets it." onChange={(e) => setPasted(e.target.value)} />
          {pasted.trim() !== "" && !parsed && <p className="xs" role="alert">That does not contain a sign-in code.</p>}
          {parsed && !state && <p className="xs" role="alert">Start the sign-in here first, or paste the whole redirect address (it carries the sign-in state).</p>}
          <div><Button type="submit" disabled={complete.isPending || !parsed || !state} aria-busy={complete.isPending}>{complete.isPending ? "Exchanging…" : "Complete sign-in"}</Button></div>
        </form>
      </details>
    </div>
  );
}

export interface LoginCallbackState { instanceId: string | null; status: "idle" | "working" | "done" | "failed"; message: string | null }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, SIGNED_IN_TEXT = "Signed in. Today's token is stored encrypted. Run a connection test to prove it.";
/** The one full-page navigation this hub performs (replaced in tests). `replace` leaves no history entry behind. */
export const hubNavigation = { replace: (url: string): void => { window.location.replace(url); } };
const outcomeUrl = (ok: boolean, id: string | null, reason: string | null): string => `/integrations?signin=${ok ? "done" : "failed"}${id ? `&connection=${id}` : ""}${!ok && reason && /^[A-Za-z_]{3,40}$/.test(reason) ? `&reason=${reason}` : ""}`;
/**
 * Handles the provider's redirect back to the hub, in two page loads.
 *  1. The address carries the one-time code and the state. They are REMOVED from the address at once, sent to the server (which verifies the state and exchanges the code), and then the page is
 *     REPLACED by a clean load of the hub: the first document was rendered from an address that held the code, so it is discarded and leaves no history entry.
 *  2. The clean load carries only an outcome marker (done / failed, the connection id and a fixed reason code, never a credential): the result is shown and the connection opened.
 * The state names the connection (`<connection id>.<random>`); a code that arrives without the state TWINS issued is never used. Runs once per page load.
 */
export function useLoginCallback(): LoginCallbackState {
  const complete = useLoginComplete(), ran = useRef(false), [s, setS] = useState<LoginCallbackState>({ instanceId: null, status: "idle", message: null }), mutate = complete.mutate;
  useEffect(() => {
    if (ran.current) return; ran.current = true;
    const search = window.location.search; if (!search) return;
    const q = new URLSearchParams(search), outcome = q.get("signin");
    if (outcome === "done" || outcome === "failed") { // load 2: the outcome of a sign-in that has already been completed
      const c = q.get("connection") ?? "", id = UUID.test(c) ? c : null, why = q.get("reason") ?? "";
      window.history.replaceState(null, "", window.location.pathname);
      setS({ instanceId: id, status: outcome, message: outcome === "done" ? SIGNED_IN_TEXT : (LOGIN_CODE_TEXT[why] ?? reasonText(why) ?? (why === "no_state" ? "The provider returned a sign-in code without the state TWINS issued, so it was not used. Start the sign-in again from the connection." : "The sign-in was not completed. Start it again from the connection.")) });
      return;
    }
    const cb = parseLoginCallback(search); if (!cb) return;
    window.history.replaceState(null, "", window.location.pathname); // load 1: the one-time code leaves the address before anything else happens
    const id = cb.state ? cb.state.slice(0, cb.state.indexOf(".")) : "";
    if (!cb.state || !UUID.test(id)) { hubNavigation.replace(outcomeUrl(false, null, "no_state")); return; }
    setS({ instanceId: id, status: "working", message: "Completing the provider sign-in…" });
    mutate({ id, code: cb.code, state: cb.state }, {
      onSuccess: (r) => hubNavigation.replace(outcomeUrl(r.result.ok, id, r.result.errorCode)),
      onError: (e) => hubNavigation.replace(outcomeUrl(false, id, e.reasons[0] ?? null)),
    });
  }, [mutate]);
  return s;
}
