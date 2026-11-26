"use client";
/**
 * The connection wizard for ONE provider, driven entirely by the existing control-plane routes. It shows one step at a time: what to do, one primary action, Back and Close. Only the steps
 * that apply to the provider are listed (Start, Connect, Settings, Test, Verify, Turn on), and each step's state comes from the server (`wizardSteps`).
 *
 * Everything else is progressive disclosure: "Learn more" and "Explain permissions" (what the provider is and what TWINS may do with it), "View data details" (the precise status, what is
 * stored and proven, the server's six state dimensions), "Show troubleshooting" (the instant expert) and "More options" (test again, replace the credential, turn off, disconnect).
 *
 * Credentials are write-only: a secret is sent once and this page forgets it; nothing is kept in browser storage and nothing here can read a secret back. Passing the connection test
 * proves the sign-in. A connection is shown as Verified only from the server's own record of real data; a provider TWINS cannot verify stops at Connected and says why in the details.
 */
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { newIdempotencyKey } from "@/api/approvalHooks";
import { integrationError, useCreateIntegration, useIntegrationAction, useRunMarketDataCheck } from "@/api/integrationHooks";
import type { IntegrationInstanceT, IntegrationManifestT, MarketDataCheckT, ReadinessRowT } from "@/api/integrationTypes";
import { KIND_TEXT, failureGuide, retryText } from "@/lib/failureGuide";
import { formatIst } from "@/lib/format";
import { Banner, Button, Explain, Field, Panel } from "@/ui/primitives";
import { Dialog } from "@/ui/dialog";
import { label } from "@/components/desk/parts";
import { CredentialFacts, ProviderFacts, ProviderSignIn, SignInHelp } from "./ConnectionSetup";
import { CheckResult } from "./ProviderReadiness";
import { ExpertBrief } from "./ExpertBrief";
import { ProviderMark } from "./IntegrationCards";
import { HubStatusBadge, PROVENANCE_TEXT, ProvenanceBadge2, SimpleStatusBadge, SummaryBadge } from "./badges";
import { SHORT_REASON, STATUS_TEXT, authProven, authText, canVerify, credentialReady, currentStep, guideFor, hubStatus, setupComplete, simpleStatus, splitFields, suggestName, wizardSteps, type HubEvidence, type WizardStepKey } from "./hubModel";
import { SourceLifecyclePanel } from "./SourceLifecycle";
import { useNewsAction } from "@/api/newsHooks";

type Fields = IntegrationManifestT["fields"];
const LABEL_RULE = /^[A-Za-z0-9 _.-]{1,60}$/;
const CAP_CLS: Record<string, string> = { AVAILABLE: "b-ok", REQUIRES_PLAN: "b-warn", DISABLED: "b-na", NOT_IMPLEMENTED: "b-na", UNKNOWN: "b-neutral" };
const STATE_WORD: Record<string, string> = { done: "done", current: "next", todo: "later" };
const VERDICT_PLAIN: Record<string, string> = {
  VALID: "Verified: a fresh quote with an exchange timestamp arrived from your account.", STALE: "Not verified: the provider answered, but its quote is old. Outside market hours that is expected; run the check again while the market is open.",
  UNVERIFIED: "Not verified: the quote carried no exchange timestamp, so its freshness cannot be proven.", INVALID: "Not verified: the provider's answer failed TWINS's checks and was not used.", UNAVAILABLE: "Not verified: the provider returned no quote.",
};
const TOOLS_TITLE: Record<string, string> = { "telegram-intake": "Webhook and deliveries", "fred-macro": "Series and data", openai: "Models", anthropic: "Models", openrouter: "Models" };
export function ErrorBanner({ e }: { e: unknown }) { const x = integrationError(e); return <Banner tone={x.kind === "failure" || x.kind === "unavailable" ? "warn" : "info"} label={x.kind === "conflict" ? "REFUSED" : x.kind === "validation" ? "INVALID" : "FAILED"}><span role="alert"><b>{x.title}.</b> {x.detail}</span></Banner>; }
function ConfigInputs({ fields, values, onChange, idp }: { fields: Fields; values: Record<string, string>; onChange: (k: string, v: string) => void; idp: string }) {
  return (
    <>
      {fields.map((f) => f.type === "enum" ? (
        <div className="field" key={f.key}><label htmlFor={`${idp}-${f.key}`}>{f.label}{f.required ? " (required)" : ""}</label><select id={`${idp}-${f.key}`} className="input" value={values[f.key] ?? ""} onChange={(e) => onChange(f.key, e.target.value)}><option value="">Choose…</option>{(f.enumValues ?? []).map((v) => <option key={v} value={v}>{v}</option>)}</select>{f.help && <div className="xs muted">{f.help}</div>}</div>
      ) : <Field key={f.key} id={`${idp}-${f.key}`} label={`${f.label}${f.required ? " (required)" : ""}`} value={values[f.key] ?? ""} maxLength={f.maxLength ?? 200} {...(f.help ? { hint: f.help } : {})} onChange={(e) => onChange(f.key, e.target.value)} />)}
    </>
  );
}
/** The configuration to send: every non-secret setting that has a value, in the type the manifest declares. Settings are always sent together, because saving replaces the stored configuration. */
const toConfig = (m: IntegrationManifestT, v: Record<string, string>): Record<string, string | number | boolean> => Object.fromEntries(m.fields.filter((f) => !f.secret && (v[f.key] ?? "") !== "").map((f) => [f.key, f.type === "number" ? Number(v[f.key]) : f.type === "boolean" ? v[f.key] === "true" : (v[f.key] as string)]));
const asText = (c: IntegrationInstanceT["config"] | undefined): Record<string, string> => Object.fromEntries(Object.entries(c ?? {}).map(([k, v]) => [k, String(v)]));

/** What the provider is, what TWINS uses it for and what it needs. Shown only when asked for. */
function LearnMore({ m }: { m: IntegrationManifestT }) {
  const g = guideFor(m);
  return (
    <details className="more" data-testid="learn-more">
      <summary>Learn more</summary>
      <p className="small">{g.what} {m.summary}</p>
      <dl className="kv stack"><dt>What TWINS uses it for</dt><dd>{g.uses}</dd><dt>Plan</dt><dd>{g.plan}</dd><dt>How you sign in</dt><dd>{authText(m)}</dd><dt>Licence note</dt><dd>{m.licensingNote}</dd>{g.admin && <><dt>Administrator</dt><dd>{g.admin}</dd></>}</dl>
      <ul className="small bullets" data-testid="wizard-needs">{g.needs.map((n) => <li key={n}>{n}</li>)}</ul>
      <p className="xs muted">Never paste a key, token or password into a chat, an e-mail or an AI assistant. Enter it only in the Connect step.</p>
      {m.docUrl && <p className="xs"><a href={m.docUrl} target="_blank" rel="noopener noreferrer">{m.name} documentation</a></p>}
    </details>
  );
}

export interface WizardProps {
  m: IntegrationManifestT; inst: IntegrationInstanceT | null; secretStore: boolean; evidence: HubEvidence; readiness: ReadinessRowT | null;
  /** Your other connections to this provider, the names already in use, and the provider's own tools (webhook, models, series), when it has any. */
  siblings?: readonly IntegrationInstanceT[]; takenNames?: readonly string[]; tools?: ReactNode;
  onClose: () => void; onCreated: (id: string) => void;
  /** Opens another connection to this provider, or (null) starts a new one. */
  onOpen?: (id: string | null) => void;
}
export function ConnectionWizard({ m, inst, secretStore, evidence, readiness, siblings = [], takenNames = [], tools, onClose, onCreated, onOpen }: WizardProps) {
  const g = guideFor(m), split = splitFields(m), create = useCreateIntegration(), act = useIntegrationAction(), check = useRunMarketDataCheck(), newsAct = useNewsAction();
  const [seen, setSeen] = useState({ intro: false }), steps = wizardSteps(inst, m, evidence, seen), status = hubStatus(inst, m, evidence), complete = !!inst && setupComplete(steps);
  const [step, setStep] = useState<WizardStepKey>(() => currentStep(wizardSteps(inst, m, evidence, { intro: false })));
  const [done, setDone] = useState<string | null>(null), [name, setName] = useState(() => suggestName(m, takenNames)), [vals, setVals] = useState<Record<string, string>>(() => asText(inst?.config));
  const [secret, setSecret] = useState<Record<string, string>>({}), key = useRef(newIdempotencyKey()), [confirm, setConfirm] = useState<null | "disconnect" | "revoke">(null);
  const [instrument, setInstrument] = useState(""), [lastCheck, setLastCheck] = useState<MarketDataCheckT | null>(null), [explain, setExplain] = useState(false);
  const d = inst?.dimensions, set = (k: string, v: string) => setVals((c) => ({ ...c, [k]: v }));
  const follow = (fresh: IntegrationInstanceT) => setStep(currentStep(wizardSteps(fresh, m, evidence, { intro: true })));
  const run = (action: Parameters<typeof act.mutate>[0]["action"], body: Record<string, unknown> | undefined, msg: string, o: { after?: () => void; stay?: boolean } = {}) => {
    if (!inst) return; setDone(null);
    act.mutate({ id: inst.id, action, ...(body ? { body } : {}) }, { onSuccess: (r) => {
      const why = r.result && !r.result.ok ? failureGuide(r.result.errorCode) : null;
      const noAuth = m.authMethod === "NONE";
      setDone(action === "test" && r.result ? (r.result.ok ? (noAuth ? `Connection test passed: ${m.name === "RSS / Atom news feed" ? "the feed answered" : "the source answered"}.${r.result.receivingData === true ? " It lists entries TWINS can accept as evidence (nothing is stored by a test)." : r.result.receivingData === false ? " Nothing it lists can be accepted yet: see why below." : ""}` : `Connection test passed${r.result.receivingData === false ? " (your sign-in works, but no data was delivered)" : r.result.receivingData === null ? " (your sign-in works; data was not measured)" : ""}.`) : `Connection test failed.${why ? ` ${why.what}` : ""}`) : msg);
      o.after?.(); setConfirm(null); if (!o.stay) follow(r.instance);
    } });
  };
  const testing = act.isPending && act.variables?.action === "test", active = inst?.credential.state === "ACTIVE", live = !!inst && !inst.disconnected;
  const canTest = live && (active || m.authMethod === "NONE") && d?.config === "CONFIGURED";
  const loginFirst = !!inst?.login && active && inst.credential.fields.length > 0 && !inst.login.tokenStored;
  const filled = Object.fromEntries(Object.entries(secret).filter(([, v]) => v !== "")); // only the fields actually entered are sent (sign-in providers have optional fields)
  const hasSecret = split.secret.every((f) => !f.required || (secret[f.key] ?? "").length >= 4) && Object.keys(filled).length > 0 && Object.values(filled).every((v) => v.length >= 4);
  const nameOk = name.trim() !== "" && (!split.label || LABEL_RULE.test(name.trim()));
  const loginNeeds = m.login?.requires.config ?? [], connectMissing = split.connect.filter((f) => f.required && (vals[f.key] ?? "") === ""), loginMissing = loginNeeds.filter((k) => (vals[k] ?? "") === "");
  // what the Connect step still needs, from what the SERVER has saved: a REQUIRED setting, then a credential, then (for a sign-in provider) the provider's own sign-in. A setting that only the
  // provider's sign-in page needs is never demanded first, because a pasted token works without it; and nothing is demanded once the server counts the credential as ready.
  const needConfig = live && !credentialReady(inst, m) && split.connect.some((f) => f.required && inst.config[f.key] === undefined), signInBlocked = (inst?.login?.missing ?? []).some((x) => x.startsWith("config:"));
  const needSecret = live && !needConfig && split.secret.length > 0 && !active, signIn = live && !!inst.login && !needConfig && !needSecret;
  const token = m.login?.produces ?? null, mainSecret = split.secret.filter((f) => f.key !== token), tokenField = split.secret.filter((f) => f.key === token);
  const next = (to: WizardStepKey) => { if (step === "intro") setSeen({ intro: true }); setDone(null); setStep(to); };
  const title = inst ? `${inst.name} · ${inst.providerName}` : `Connect ${m.name}`, guide = failureGuide(inst?.lastTest.ok === false ? inst.lastTest.errorCode : null);
  const verifiable = inst?.marketData?.instruments.filter((i) => i.verified) ?? [], pickedInstrument = instrument || verifiable[0]?.id || "";
  const order = steps.map((s) => s.key), at = order.indexOf(step), prev = at > 0 ? order[at - 1] : null, after = at >= 0 && at < order.length - 1 ? order[at + 1] : null;
  const manage = complete && step === "activate", attention = simpleStatus(status) === "NEEDS_ATTENTION", verifies = canVerify(inst, m), here = steps.find((s) => s.key === step);
  const needInstance = <p className="small muted">Create the connection in the Connect step first.</p>;
  // news feeds and websites: the server's lifecycle says what succeeded, what failed, whether data was received, whether approval is needed, and the next permitted action
  const srcLc = evidence.sourceLifecycle ?? null;
  const lifecycle = inst && srcLc ? <SourceLifecyclePanel lc={srcLc} busy={newsAct.isPending} onRequestApproval={(dates) => { setDone(null); newsAct.mutate({ id: inst.id, path: "licence-request", body: dates ? { dates } : {} }, { onSuccess: () => setDone("Licence approval requested. An administrator decides it; nothing can be turned on before that.") }); }} /> : null;
  // Every primary button has its own key: React must never turn the button that was just clicked into the next step's submit button, or the browser would submit that form with the same click.
  const onward = after ? <Button key="onward" variant="primary" onClick={() => next(after)}>Continue</Button> : null;
  const secretField = (f: Fields[number]) => <Field key={f.key} id={`sec-${f.key}`} type="password" autoComplete="new-password" spellCheck={false} label={`${f.label}${f.required ? " (required)" : ""}`} value={secret[f.key] ?? ""} {...(f.help ? { hint: f.help } : {})} onChange={(e) => setSecret((s) => ({ ...s, [f.key]: e.target.value }))} />;
  const credentialForm = (inner: boolean) => inst && (
    <form id="wz-cred" className="grid" autoComplete="off" onSubmit={(e) => { e.preventDefault(); if (!hasSecret) return; run("credentials", { secret: filled, idempotencyKey: key.current }, inst.login && filled[token ?? ""] === undefined ? `Saved securely. Now sign in with ${inst.providerName}.` : "Saved securely.", { after: () => { setSecret({}); key.current = newIdempotencyKey(); } }); }}>
      {mainSecret.map(secretField)}
      {tokenField.length > 0 && <details className="more"><summary>Paste a token instead</summary>{tokenField.map(secretField)}</details>}
      <p className="xs muted">Encrypted on the server. It cannot be read back, even by you.{active ? " Saving a new version replaces every saved field." : ""}</p>
      {inner && <div><Button type="submit" disabled={act.isPending || !hasSecret || !secretStore}>Replace credential</Button></div>}
    </form>
  );

  let heading = "", body: ReactNode = null, primary: ReactNode = null;
  if (manage && inst) {
    heading = `${inst.name} is on`;
    body = <p data-testid="setup-complete">{SHORT_REASON[status]}{!verifies && !inst.testOnly ? ` TWINS cannot check ${m.name}'s data, so this connection stays at Connected.` : ""}</p>;
    primary = <Button key="done" variant="primary" onClick={onClose}>Done</Button>;
  } else if (step === "intro") {
    heading = "Before you start";
    body = <>
      <p>{g.purpose}</p>
      {g.need.length > 0 && <div><p className="small"><b>You will need</b></p><ul className="bullets" data-testid="wizard-need">{g.need.map((n) => <li key={n}>{n}</li>)}</ul></div>}
      {!inst && <><LearnMore m={m} /><ProviderFacts providerId={m.id} /></>}
    </>;
    primary = after ? <Button key="start" variant="primary" onClick={() => next(after)}>Get started</Button> : null;
  } else if (step === "connect") {
    if (!inst) {
      heading = "Name this connection";
      body = (
        <form id="wz-create" className="grid" onSubmit={(e) => { e.preventDefault(); if (!nameOk || connectMissing.length > 0) return; create.mutate({ providerId: m.id, name: name.trim(), config: toConfig(m, { ...vals, ...(split.label ? { label: name.trim() } : {}) }) }, { onSuccess: (r) => onCreated(r.instance.id) }); }}>
          <Field id="wz-name" label="Connection name (required)" value={name} maxLength={split.label ? 60 : 80} hint="Any name you will recognise." {...(name.trim() !== "" && !nameOk ? { error: "Use letters, digits, spaces and _ . - only." } : {})} onChange={(e) => setName(e.target.value)} />
          <ConfigInputs fields={split.connect} values={vals} onChange={set} idp="wz" />
          <p className="xs muted">Nothing secret is saved in this step.</p>
          {create.isError && <ErrorBanner e={create.error} />}
        </form>
      );
      primary = <Button key="create" type="submit" form="wz-create" variant="primary" disabled={create.isPending || !nameOk || connectMissing.length > 0} aria-busy={create.isPending}>{create.isPending ? "Working…" : "Create connection"}</Button>;
    } else if (inst.disconnected) {
      heading = "Reconnect";
      body = <p>This connection is disconnected. Reconnect it, then save a new credential.</p>;
      primary = <Button key="reconnect" variant="primary" disabled={act.isPending} onClick={() => run("reconnect", {}, "Reconnected. Save a new credential.")}>Reconnect</Button>;
    } else if (needConfig) {
      heading = "Finish the details";
      body = <form id="wz-cn" className="grid" onSubmit={(e) => { e.preventDefault(); run("config", { config: toConfig(m, vals) }, "Saved."); }}><ConfigInputs fields={split.connect} values={vals} onChange={set} idp="cn" /></form>;
      primary = <Button key="cn" type="submit" form="wz-cn" variant="primary" disabled={act.isPending || loginMissing.length > 0}>Save</Button>;
    } else if (needSecret) {
      heading = inst.login ? `Enter your ${m.name} app secret` : "Enter your key";
      body = <>{credentialForm(false)}<SignInHelp inst={inst} /></>;
      primary = <Button key="cred" type="submit" form="wz-cred" variant="primary" disabled={act.isPending || !hasSecret || !secretStore}>Save securely</Button>;
    } else {
      const signedIn = !inst.login || inst.login.tokenStored;
      heading = m.authMethod === "NONE" ? "Nothing to enter" : signIn && !signedIn ? `Sign in with ${m.name}` : "Your credential is saved";
      body = <>
        {m.authMethod === "NONE" && <p>This provider needs no key or sign-in.</p>}
        {signIn && <ProviderSignIn inst={inst} m={m} secretStore={secretStore} pending={null} onDone={(msg) => setDone(msg)} />}
        {signIn && <SignInHelp inst={inst} />}
        {split.connect.length > 0 && <details className="more" data-testid="connection-details" open={signIn && !signedIn && signInBlocked ? true : undefined}><summary>Change the connection details</summary><form className="grid" onSubmit={(e) => { e.preventDefault(); run("config", { config: toConfig(m, vals) }, "Saved."); }}><ConfigInputs fields={split.connect} values={vals} onChange={set} idp="cn" /><div><Button type="submit" disabled={act.isPending || loginMissing.length > 0}>Save</Button></div></form></details>}
        {split.secret.length > 0 && <details className="more" data-testid="replace-credential"><summary>Replace the saved credential</summary>{credentialForm(true)}</details>}
      </>;
      primary = signedIn ? onward : null;
    }
  } else if (step === "configure") {
    heading = "Choose your settings";
    body = !inst ? needInstance : inst.disconnected ? <p className="small muted">Reconnect in the Connect step first.</p> : (
      <form id="wz-cfg" className="grid" onSubmit={(e) => { e.preventDefault(); run("config", { config: toConfig(m, vals) }, "Settings saved."); }}>
        <ConfigInputs fields={split.configure} values={vals} onChange={set} idp="cfg" />
        {d?.config === "CONFIGURED" && <Explain className="xs muted">After a change, the connection is tested again before it can be turned on.</Explain>}
      </form>
    );
    primary = live ? <Button key="cfg" type="submit" form="wz-cfg" variant="primary" disabled={act.isPending}>Save settings</Button> : null;
  } else if (step === "test") {
    heading = "Test the connection";
    body = !inst ? needInstance : <>
      <p>{m.authMethod === "NONE" ? `TWINS sends ${m.name} one read-only request to check that it can be reached and what it lists. Nothing is stored and nothing is charged.` : `TWINS asks ${m.name} one read-only question to check that your sign-in works. Nothing is charged.`}</p>
      {guide && <p className="fail" data-testid="failure-reason"><b>{guide.what}</b> {retryText(guide)}</p>}
      {!canTest && <p className="small muted">{inst.disconnected ? "Reconnect in the Connect step first." : d?.config !== "CONFIGURED" ? "Finish the Settings step first." : "Save a credential in the Connect step first."}</p>}
      {loginFirst && <p className="small muted">Sign in with {m.name} in the Connect step first.</p>}
      {lifecycle}
      {newsAct.isError && <ErrorBanner e={newsAct.error} />}
    </>;
    primary = inst ? (authProven(inst) && !guide && onward ? <><Button key="test" disabled={act.isPending || !canTest || loginFirst} aria-busy={testing} onClick={() => run("test", {}, "")}>{testing ? "Testing…" : "Test connection"}</Button>{onward}</> : <Button key="test" variant="primary" disabled={act.isPending || !canTest || loginFirst} aria-busy={testing} onClick={() => run("test", {}, "")}>{testing ? "Testing…" : "Test connection"}</Button>) : null;
  } else if (step === "verify") {
    heading = status === "VERIFIED" ? "Real data is arriving" : "Check that real data arrives";
    const kind = g.verify.kind;
    body = !inst ? needInstance : !authProven(inst) ? <p className="small muted">Pass the connection test first.</p> : <>
      {kind === "MARKET_QUOTE" && (verifiable.length === 0 ? <p className="small muted">No instrument is confirmed for this provider yet, so nothing can be requested.</p> : (
        <form id="wz-vf" className="grid" onSubmit={(e) => { e.preventDefault(); if (!pickedInstrument) return; check.mutate({ instrument: pickedInstrument, instanceIds: [inst.id] }, { onSuccess: (r) => setLastCheck(r.check) }); }}>
          <p>TWINS requests one read-only quote and checks its exchange time.</p>
          {verifiable.length > 1 && <div className="field"><label htmlFor="vf-inst">Instrument</label><select id="vf-inst" className="input" value={pickedInstrument} onChange={(e) => setInstrument(e.target.value)}>{verifiable.map((i) => <option key={i.id} value={i.id}>{i.id}</option>)}</select></div>}
        </form>
      ))}
      {kind === "MARKET_QUOTE" && check.isError && <ErrorBanner e={check.error} />}
      {kind === "MARKET_QUOTE" && lastCheck && <><p role="status" data-testid="verify-result"><b>{VERDICT_PLAIN[lastCheck.verdict] ?? label(lastCheck.verdict)}</b></p><details className="more" data-testid="check-details"><summary>View this check</summary><CheckResult c={lastCheck} /></details></>}
      {kind === "TELEGRAM_DELIVERY" && <p data-testid="verify-telegram">Register the webhook below, then send a message in an approved chat. <span className={`badge ${evidence.telegramHealth === "RECEIVING" ? "b-ok" : evidence.telegramHealth === "STALE" ? "b-warn" : "b-na"}`}>{label(evidence.telegramHealth ?? "NOT_CHECKED")}</span></p>}
      {kind === "TEST" && !srcLc && <p>{status === "VERIFIED" ? "The connection test received real data." : "The connection test did not receive data. Run it again."}</p>}
      {lifecycle}
    </>;
    const again = inst && authProven(inst) ? (g.verify.kind === "MARKET_QUOTE" && verifiable.length > 0 ? <Button key="vf" type="submit" form="wz-vf" variant={status === "VERIFIED" ? "default" : "primary"} disabled={check.isPending} aria-busy={check.isPending}>{check.isPending ? "Checking…" : "Run data check"}</Button> : g.verify.kind === "TEST" ? <Button key="again" variant={status === "VERIFIED" ? "default" : "primary"} disabled={act.isPending || !canTest} aria-busy={testing} onClick={() => run("test", {}, "")}>{testing ? "Checking…" : "Run the check again"}</Button> : null) : null;
    primary = <>{again}{status === "VERIFIED" || g.verify.kind === "TELEGRAM_DELIVERY" ? onward : null}</>;
  } else {
    const on = d?.admin === "ENABLED";
    heading = on ? "This connection is on" : "Turn it on";
    body = !inst ? needInstance : srcLc ? <>{lifecycle}{newsAct.isError && <ErrorBanner e={newsAct.error} />}</> : <p>{on ? "Finish the remaining step to complete setup." : authProven(inst) ? "The connection test passed. Turn the connection on to start using it." : "A connection can be turned on only after its connection test has passed."}</p>;
    primary = inst && !on ? <Button key="enable" variant="primary" disabled={act.isPending || inst.summary !== "DISABLED"} onClick={() => run("enable", {}, "Turned on.")}>Turn on</Button> : null;
  }

  return (
    <>
      <Panel className="wiz" aria-labelledby="ih-d" data-testid="integration-detail">
        <div className="wiz-head">
          <ProviderMark m={m} />
          <div className="wiz-title">
            <h2 id="ih-d">{title}</h2>
            <p className="m-0" data-testid="connection-status">
              {testing ? <><span className="badge b-neutral">Connecting</span> <span className="small muted">Checking with {m.name}…</span></> : <><SimpleStatusBadge status={status} /> <span className="small muted">{SHORT_REASON[status]}</span></>}
              {m.testOnly && <> <span className="badge b-fix">SIMULATED</span></>}
            </p>
          </div>
        </div>
        <div className="wiz-body">
          {!secretStore && m.authMethod !== "NONE" && <Banner label="STORAGE"><span>Secure credential storage is not configured on this server, so credentials cannot be stored. An administrator must provide the key ring first.</span></Banner>}
          {!manage && (
            <div className="wsteps" role="tablist" aria-label="Setup steps" data-testid="setup-steps">
              {steps.map((s) => (
                <button key={s.key} type="button" role="tab" id={`ws-${s.key}`} className="wstep" aria-selected={step === s.key} aria-controls="ws-panel" aria-current={s.state === "current" ? "step" : undefined} data-step={s.key} data-state={s.state} onClick={() => next(s.key)}>
                  <span className="sr">Step </span><span className="n">{s.n}</span>{" "}<span className="t">{s.title}</span>{" "}<span className="sr">({STATE_WORD[s.state]})</span>
                </button>
              ))}
            </div>
          )}
          {done && <p role="status" className="wiz-done" data-testid="integration-done">{done}</p>}
          {act.isError && confirm === null && <ErrorBanner e={act.error} />}
          <div className="wbody" {...(manage ? {} : { role: "tabpanel", id: "ws-panel", "aria-labelledby": `ws-${step}` })} data-testid={`wizard-${step}`}>
            {here && !manage && <p className="wstep-of">Step {here.n} of {steps.length}</p>}
            <h3>{heading}</h3>
            {body}
            <div className="wnav">
              {prev && !manage ? <Button onClick={() => next(prev)}>Back</Button> : null}
              {!manage && <Button variant="ghost" onClick={onClose}>{inst ? "Close" : "Cancel"}</Button>}
              <span className="sp" />
              <span className="wnav-main" key={`${step}:${manage ? "m" : "s"}`}>{primary}</span>
            </div>
          </div>
          {inst && (
            <div className="wiz-more">
              <div><Button variant={attention ? "default" : "ghost"} aria-expanded={explain} onClick={() => setExplain((x) => !x)}>{explain ? (attention ? "Hide troubleshooting" : "Hide the explanation") : attention ? "Show troubleshooting" : "Explain this connection"}</Button></div>
              {explain && <ExpertBrief m={m} inst={inst} evidence={evidence} secretStore={secretStore} readiness={readiness} />}
              <LearnMore m={m} />
              <ProviderFacts providerId={m.id} />
              <details className="more" data-testid="data-details">
                <summary>View data details</summary>
                <p className="small" data-testid="status-detail"><HubStatusBadge status={status} /> {STATUS_TEXT[status].meaning} <span className="xs muted">Server state: <SummaryBadge value={inst.summary} /> · data <ProvenanceBadge2 value={inst.provenance} /> {PROVENANCE_TEXT[inst.provenance]}</span></p>
                <p className="small" data-testid="verify-state">{status === "VERIFIED" ? <><span className="badge b-ok">VERIFIED</span> Real data was recorded {inst.lastDataAt ? `on ${formatIst(inst.lastDataAt)}` : "by the provider's intake"} with the credential stored now.</> : inst.testOnly ? <><span className="badge b-fix">SIMULATED</span> Simulated data is never verified.</> : <><span className="badge b-na">NOT VERIFIED</span> No real data is on record for the credential stored now.</>}</p>
                {verifies ? <p className="small">{g.verify.text}</p> : !inst.testOnly && <p className="small" data-testid="verify-unavailable">TWINS cannot verify data for {m.name}, so this connection is never shown as verified. {g.verify.text}</p>}
                <h4>Where TWINS uses it</h4>
                <ul className="uses" data-testid="wizard-uses">{g.usedIn.map((u) => <li key={u.label}><span><span className={`badge ${u.active ? "b-ok" : "b-na"}`}>{u.active ? "USED" : "NOT USED YET"}</span> {u.href ? <Link href={u.href}>{u.label}</Link> : <b>{u.label}</b>}</span><span className="xs muted">{u.note}</span></li>)}</ul>
                <h4>What is saved and proven</h4>
                <CredentialFacts inst={inst} m={m} />
                <dl className="kv stack">
                  <dt>Credential</dt><dd data-testid="credential-state">{m.authMethod === "NONE" ? "not needed" : active ? `stored (version ${inst.credential.activeVersion}); the value is never shown` : inst.credential.state === "REVOKED" ? "revoked" : "none"}</dd>
                  <dt>Last test</dt><dd data-testid="last-test">{inst.lastTest.at ? <>{formatIst(inst.lastTest.at)} · {inst.lastTest.ok ? "passed" : `failed (${inst.lastTest.errorCode ?? "error"})`}</> : <span className="muted">never</span>}</dd>
                  {readiness && <><dt>The test</dt><dd>{readiness.connectionTest}</dd></>}
                </dl>
                {guide && <p className="small" data-testid="failure-guide">{KIND_TEXT[guide.kind]}: {guide.what} {retryText(guide)}{guide.adminAction ? " An administrator must act." : ""} {guide.dataNote}</p>}
                {readiness && <><h4>What this provider can do in TWINS</h4><ul className="small bullets" data-testid="wizard-capabilities">{readiness.capabilities.map((c) => <li key={c.name}><span className={`badge ${CAP_CLS[c.state] ?? "b-neutral"}`}>{label(c.state)}</span> <b>{c.name}</b> <span className="xs muted">{c.reason}</span></li>)}</ul></>}
                <h4>Technical state</h4>
                <dl className="kv stack" data-testid="technical-state"><dt>Configuration</dt><dd>{label(inst.dimensions.config)}</dd><dt>Authentication</dt><dd>{label(inst.dimensions.auth)}</dd><dt>Connectivity</dt><dd>{label(inst.dimensions.connectivity)}</dd><dt>Ingestion</dt><dd>{label(inst.dimensions.ingestion)}</dd><dt>Data quality</dt><dd>{label(inst.dimensions.quality)}</dd><dt>Administrative</dt><dd>{label(inst.dimensions.admin)}</dd></dl>
                <p className="xs"><a href="#activity">Open connection activity</a></p>
              </details>
              <details className="more" data-testid="more-options">
                <summary>More options</summary>
                <div className="row">
                  {live && <Button data-goto="test" onClick={() => next("test")}>Test again</Button>}
                  {live && m.authMethod !== "NONE" && <Button data-goto="connect" onClick={() => next("connect")}>{inst.login ? "Sign in again" : "Change credential"}</Button>}
                  {live && order.includes("configure") && <Button data-goto="configure" onClick={() => next("configure")}>Change settings</Button>}
                  {live && order.includes("verify") && <Button data-goto="verify" onClick={() => next("verify")}>Check data</Button>}
                  {live && d?.admin !== "ENABLED" && step !== "activate" && <Button data-goto="activate" onClick={() => next("activate")}>Go to Turn on</Button>}
                  {d?.admin === "ENABLED" && <Button disabled={act.isPending} onClick={() => run("disable", {}, "Turned off.", { stay: true })}>Turn off</Button>}
                  {siblings.map((s) => <Button key={s.id} onClick={() => onOpen?.(s.id)} aria-label={`Open ${s.name}`}>{s.name}</Button>)}
                  {onOpen && <Button onClick={() => onOpen(null)}>Add another connection</Button>}
                  {active && <Button disabled={act.isPending} onClick={() => setConfirm("revoke")}>Revoke credential</Button>}
                  {inst.disconnected ? (step !== "connect" && <Button data-goto="connect" onClick={() => next("connect")}>Go to Reconnect</Button>) : <Button variant="danger" disabled={act.isPending} onClick={() => setConfirm("disconnect")}>Disconnect</Button>}
                </div>
              </details>
            </div>
          )}
        </div>
        <Dialog open={confirm !== null} onClose={() => { if (!act.isPending) setConfirm(null); }} title={confirm === "disconnect" ? "Disconnect this integration?" : "Revoke the stored credential?"} actions={<Button variant="danger" disabled={act.isPending} aria-busy={act.isPending} onClick={() => (confirm === "disconnect" ? run("disconnect", {}, "Disconnected. Credentials are revoked; history is kept.") : run("credentials/revoke", {}, "Credential revoked; the connection is turned off.", { stay: true }))}>{act.isPending ? "Working…" : confirm === "disconnect" ? "Confirm disconnect" : "Confirm revoke"}</Button>}>
          <p>{confirm === "disconnect" ? "Every stored credential is revoked and the integration is switched off. Its history stays. You can reconnect later with a new credential." : "Every stored version is revoked and the integration is switched off until you store and test a new credential."}</p>
          <p className="xs muted">TWINS destroys its own encrypted copy. This does not cancel the key or token at {m.name}: cancel it in the provider&rsquo;s own console if it must stop working now.</p>
          {act.isError && <ErrorBanner e={act.error} />}
        </Dialog>
      </Panel>
      {inst && tools && (
        <details className="more wiz-tools" data-testid="provider-tools" open={step === "verify" && g.verify.kind === "TELEGRAM_DELIVERY" ? true : undefined}>
          <summary>{TOOLS_TITLE[m.id] ?? "Tools"}</summary>
          {tools}
        </details>
      )}
    </>
  );
}
