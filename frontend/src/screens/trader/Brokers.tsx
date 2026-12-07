"use client";
/**
 * TRADER · Account › Broker & live trading (path /brokers; owner decision 5 Dec 2026, folded into Account 6 Dec 2026). The trader connects THEIR OWN broker account (Kite, Upstox,
 * Dhan, Angel One, Groww), signs in for the day, sets their live limits, and chooses Paper or Live. The section reads as one sentence and four steps:
 *   "You trade on Paper. To trade live: connect your broker → sign in today → set limits → switch."
 * The next step carries the only primary button. The technical activation checklist (every server condition, met or not) and the mode record stay one click away under "Details".
 * Rules shown here and enforced by the server:
 *  - credentials are typed once and sealed on the server; they are never shown again (the page only knows whether they exist);
 *  - Live is effective only when every condition holds (server master switch, a verified broker with a valid session, the kill switch off, live limits set); otherwise Paper;
 *  - choosing Live needs a broker sign-in within the last 30 minutes and the typed confirmation phrase; going back to Paper is one click and immediate.
 * This page is also the broker apps' redirect URL: a returning sign-in (request_token / code / tokenId / auth_token with state) is completed here, then removed from the address bar.
 */
import { Check } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useBrokerSession, useBrokerSignIn, useBrokers, useConnectBroker, useDisconnectBroker, useSelectTradingMode, useSetLiveLimits, useVerifyBroker } from "@/api/brokerHooks";
import type { BrokersT, ConnectionT } from "@/api/brokerTypes";
import { formatIst, formatMoney } from "@/lib/format";
import type { ApiError } from "@/state/dataState";
import { Badge, Button, Card, Dialog, KeyValue, Notice, Region, SecretField, SelectField, Switch, Table, TextField, type Tone } from "@/design/ui";
import { useHeaderArt } from "@/design/pageArt";

const PENDING_KEY = "twins.broker.signin.pending";
const CONDITION_LABEL: Record<string, string> = { MASTER_SWITCH: "Live trading switched on for this server", TRADER_SELECTED: "You selected Live", BROKER_VERIFIED: "Your broker is connected and verified", SESSION_VALID: "Your broker session is valid today",
  KILL_SWITCH_OFF: "The platform kill switch is off", LIMITS_CONFIGURED: "Your live limits are set", VAULT_CONFIGURED: "The server's credential vault is configured" };
/** Why Live is not in effect, as the end of a sentence ("…, because …"). */
const UNMET_WORDS: Record<string, string> = { MASTER_SWITCH: "live trading is switched off on this server", TRADER_SELECTED: "you have not selected Live", BROKER_VERIFIED: "no broker is verified", SESSION_VALID: "you have not signed in to your broker today",
  KILL_SWITCH_OFF: "the platform kill switch is on", LIMITS_CONFIGURED: "your live limits are not set", VAULT_CONFIGURED: "the server's credential vault is not configured" };
const STATUS: Record<string, { text: string; tone: Tone }> = { VERIFIED: { text: "Verified", tone: "ok" }, CONNECTED: { text: "Connected", tone: "info" }, PENDING: { text: "Pending", tone: "off" }, EXPIRED: { text: "Sign-in expired", tone: "warn" },
  ERROR: { text: "Error", tone: "bad" }, DISCONNECTED: { text: "Disconnected", tone: "off" } };
const errText = (e: ApiError | null | undefined): string | null => (e ? `${e.message}${e.reasons.length ? ` (${e.reasons.join(", ")})` : ""}` : null);
type Meta = BrokersT["brokers"][number];
const metaOf = (d: BrokersT, c: ConnectionT): Meta | undefined => d.brokers.find((b) => b.id === c.broker);
/** A verified connection with a session that has not ended: the trader has signed in today. */
const signedIn = (c: ConnectionT, now: number): boolean => c.status === "VERIFIED" && c.hasSession && (!c.sessionExpiresAt || Date.parse(c.sessionExpiresAt) > now);

/** Reads a returning broker sign-in from the address bar (never logged, never stored): the parameters each broker documents for its redirect. */
function readReturn(search: string): { state: string | null; params: Record<string, string> } | null {
  const q = new URLSearchParams(search), params: Record<string, string> = {};
  const rt = q.get("request_token"), code = q.get("code"), tokenId = q.get("tokenId") ?? q.get("tokenid"), auth = q.get("auth_token");
  if (rt) params["requestToken"] = rt; else if (code) params["code"] = code; else if (tokenId) params["tokenId"] = tokenId; else if (auth) { params["authToken"] = auth; const r = q.get("refresh_token"), f = q.get("feed_token"); if (r) params["refreshToken"] = r; if (f) params["feedToken"] = f; }
  return Object.keys(params).length ? { state: q.get("state"), params } : null;
}

function SignInReturn() {
  const session = useBrokerSession(), done = useRef(false), [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (done.current || typeof window === "undefined") return; done.current = true;
    const back = readReturn(window.location.search); if (!back) return;
    let pending: string | null = null; try { pending = window.sessionStorage.getItem(PENDING_KEY); window.sessionStorage.removeItem(PENDING_KEY); } catch { pending = null; }
    window.history.replaceState(null, "", window.location.pathname); // the one-time values leave the address bar at once
    if (!pending) { setMsg("A broker sign-in came back, but this browser did not start it. Start the sign-in again from your connection."); return; }
    session.mutate({ id: pending, state: back.state && /^[0-9a-f]{48}$/.test(back.state) ? back.state : null, params: back.params }, { onSuccess: () => setMsg("Signed in and verified."), onError: (e) => setMsg(errText(e)) });
  }, [session]);
  return msg ? <Notice tone={session.isError ? "bad" : "ok"} title="Broker sign-in">{msg}</Notice> : null;
}

/**
 * The ways to sign in to one connection for today (the broker's own page, a pasted token, or a token from stored keys) and Verify once a session exists. `primary` marks the one
 * action that is the trader's next step. Each instance keeps its own state, so the next-step box and the connection row never share a half-open dialog.
 */
function SignInActions({ c, meta, primary = false }: { c: ConnectionT; meta: Meta | undefined; primary?: boolean }) {
  const signIn = useBrokerSignIn(), session = useBrokerSession(), verify = useVerifyBroker(), [paste, setPaste] = useState(false), [token, setToken] = useState("");
  const redirect = () => signIn.mutate({ id: c.id }, { onSuccess: (r) => { try { window.sessionStorage.setItem(PENDING_KEY, c.id); } catch { /* the return then asks to start again */ } window.location.assign(r.loginUrl); } });
  const pasteField = meta?.sessionFields.find((f) => f.key === "accessToken");
  // only the first offered way is primary: a trader sees one clear next action
  const ways = [meta?.signIn.includes("REDIRECT") ? "redirect" : null, pasteField ? "paste" : null, meta?.signIn.includes("KEY") && c.hasAppCredentials ? "key" : null, c.hasSession && c.status !== "VERIFIED" ? "verify" : c.hasSession ? "reverify" : null].filter(Boolean);
  const lead = primary ? (ways.includes("verify") ? "verify" : ways[0]) : null, v = (w: string) => (lead === w ? "primary" : "default") as "primary" | "default";
  const err = errText(signIn.error ?? session.error ?? verify.error);
  return (
    <>
      {ways.includes("redirect") && <Button size="sm" variant={v("redirect")} onClick={redirect} disabled={signIn.isPending}>Sign in at {meta?.name}</Button>}
      {ways.includes("paste") && <Button size="sm" variant={v("paste")} onClick={() => setPaste(true)}>Paste token</Button>}
      {ways.includes("key") && <Button size="sm" variant={v("key")} onClick={() => session.mutate({ id: c.id, params: {} })} disabled={session.isPending}>Get today&apos;s token</Button>}
      {(ways.includes("verify") || ways.includes("reverify")) && <Button size="sm" variant={v("verify")} onClick={() => verify.mutate({ id: c.id })} disabled={verify.isPending}>Verify</Button>}
      {err && <span role="alert" className="error-text">{err}</span>}
      <Dialog open={paste} title={`Paste your ${meta?.name ?? "broker"} access token`} onClose={() => setPaste(false)} actions={<><Button onClick={() => setPaste(false)}>Cancel</Button><Button variant="primary" disabled={!token || session.isPending} onClick={() => session.mutate({ id: c.id, params: { accessToken: token } }, { onSuccess: () => { setToken(""); setPaste(false); } })}>Save and verify</Button></>}>
        <SecretField id={`tok-${primary ? "n-" : ""}${c.id}`} label={pasteField?.label ?? "Access token"} toggleLabel="Show token" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" mono />
        <p className="hint">Sealed on the server and never shown again.</p>
      </Dialog>
    </>
  );
}

function Disconnect({ c }: { c: ConnectionT }) {
  const disconnect = useDisconnectBroker(), [bye, setBye] = useState(false);
  return (
    <>
      <Button size="sm" variant="danger" onClick={() => setBye(true)}>Disconnect</Button>
      {disconnect.error && <span role="alert" className="error-text">{errText(disconnect.error)}</span>}
      <Dialog open={bye} title="Disconnect this broker?" onClose={() => setBye(false)} actions={<><Button onClick={() => setBye(false)}>Keep</Button><Button variant="danger" onClick={() => disconnect.mutate({ id: c.id }, { onSuccess: () => setBye(false) })} disabled={disconnect.isPending}>Disconnect</Button></>}>
        <p>Open live orders on this connection are cancelled first. If it is your live connection you return to Paper. Your stored credentials are erased.</p>
      </Dialog>
    </>
  );
}

function ConnectForm({ d, onDone }: { d: BrokersT; onDone: () => void }) {
  const connect = useConnectBroker(), free = d.brokers.filter((b) => !d.connections.some((c) => c.broker === b.id)), [picked, setBroker] = useState<string>(""), [label, setLabel] = useState(""), [app, setApp] = useState<Record<string, string>>({});
  // the broker is re-derived from the brokers still free: once one is connected, the form moves to the next free broker instead of keeping the connected one
  const broker = free.some((b) => b.id === picked) ? picked : (free[0]?.id ?? ""), meta = free.find((b) => b.id === broker);
  if (!free.length) return <p className="muted">Every supported broker is connected already.</p>;
  const submit = (e: FormEvent) => { e.preventDefault(); if (!meta) return; const filled = Object.fromEntries(Object.entries(app).filter(([k, v]) => v !== "" && meta.appFields.some((f) => f.key === k))); connect.mutate({ broker: meta.id, label: label || meta.name, app: filled }, { onSuccess: () => { setApp({}); setLabel(""); onDone(); } }); };
  return (
    <form onSubmit={submit} className="stack" aria-label="Connect a broker">
      <div className="grid grid-2">
        <SelectField id="cb-broker" label="Broker" value={broker} onChange={(e) => { setBroker(e.target.value); setApp({}); }} options={free.map((b) => ({ value: b.id, label: b.name }))} />
        <TextField id="cb-label" label="Name for this connection" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} placeholder={meta?.name} />
      </div>
      {meta?.appFields.map((f) => f.secret
        ? <SecretField key={f.key} id={`cb-${f.key}`} label={f.label} toggleLabel={`Show ${f.label}`} value={app[f.key] ?? ""} onChange={(e) => setApp({ ...app, [f.key]: e.target.value })} autoComplete="off" mono />
        : <TextField key={f.key} id={`cb-${f.key}`} label={f.label} value={app[f.key] ?? ""} onChange={(e) => setApp({ ...app, [f.key]: e.target.value })} autoComplete="off" mono />)}
      {meta && meta.notes.length > 0 && <ul className="bullets small muted">{meta.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      <p className="hint">You use your own API app at the broker; its redirect URL must be this page. Secrets are sealed on the server and never shown again.</p>
      {!d.vaultConfigured && <p className="hint" role="status">The server&apos;s credential vault is not configured; connecting is not possible yet.</p>}
      {connect.error && <Notice tone="bad" title="Not connected">{errText(connect.error)}</Notice>}
      <div className="actions-end"><Button onClick={onDone}>Cancel</Button><Button type="submit" variant="primary" disabled={!meta || connect.isPending || !d.vaultConfigured}>Connect</Button></div>
    </form>
  );
}

/** The live limits as one compact form: four figures in two columns, two switches. */
function LimitsCard({ d, primary }: { d: BrokersT; primary: boolean }) {
  const save = useSetLiveLimits(), l = d.limits;
  const [f, setF] = useState({ dailyLossLimit: String(l?.dailyLossLimit ?? ""), maxOrderValue: String(l?.maxOrderValue ?? ""), maxOpenPositions: String(l?.maxOpenPositions ?? "3"), defaultLots: String(l?.defaultLots ?? "1"), marketOrdersAllowed: l?.marketOrdersAllowed ?? false, liveAutoExecute: l?.liveAutoExecute ?? false });
  const nums = useMemo(() => ({ dailyLossLimit: Number(f.dailyLossLimit), maxOrderValue: Number(f.maxOrderValue), maxOpenPositions: Number(f.maxOpenPositions), defaultLots: Number(f.defaultLots) }), [f]);
  const valid = Object.values(nums).every((n) => Number.isFinite(n) && n > 0) && Number.isInteger(nums.maxOpenPositions) && Number.isInteger(nums.defaultLots);
  const submit = (e: FormEvent) => { e.preventDefault(); if (valid) save.mutate({ ...nums, marketOrdersAllowed: f.marketOrdersAllowed, liveAutoExecute: f.liveAutoExecute, expectedVersion: l?.version ?? 0 }); };
  return (
    <Card title="Live limits" id="live-limits" aside={l ? <Badge tone="ok">Version {l.version}</Badge> : <Badge tone="warn">Not set</Badge>}>
      <form onSubmit={submit} className="stack" aria-label="Live limits">
        <div className="grid grid-2 form-tight">
          <TextField id="ll-loss" label="Daily loss limit (₹)" inputMode="decimal" value={f.dailyLossLimit} onChange={(e) => setF({ ...f, dailyLossLimit: e.target.value })} hint="Reached: new live orders stop, open ones are cancelled." />
          <TextField id="ll-order" label="Maximum value of one order (₹)" inputMode="decimal" value={f.maxOrderValue} onChange={(e) => setF({ ...f, maxOrderValue: e.target.value })} />
          <TextField id="ll-pos" label="Maximum open live positions" inputMode="numeric" value={f.maxOpenPositions} onChange={(e) => setF({ ...f, maxOpenPositions: e.target.value })} />
          <TextField id="ll-lots" label="Lots per automatic order" inputMode="numeric" value={f.defaultLots} onChange={(e) => setF({ ...f, defaultLots: e.target.value })} />
        </div>
        <div className="switch-row"><Switch label="Allow market orders (off: limit and stop-limit only)" checked={f.marketOrdersAllowed} onChange={(v) => setF({ ...f, marketOrdersAllowed: v })} /><span>Allow market orders <span className="faint">(off: limit and stop-limit only)</span></span></div>
        <div className="switch-row"><Switch label="Automatic live execution of signals I approve (off: I confirm each order)" checked={f.liveAutoExecute} onChange={(v) => setF({ ...f, liveAutoExecute: v })} /><span>Send the orders of signals I approve automatically <span className="faint">(off: I confirm each order)</span></span></div>
        {save.error && <Notice tone="bad" title="Not saved">{errText(save.error)}</Notice>}
        <div className="actions-end">
          {l && <span className="faint small">Now: loss limit {formatMoney(l.dailyLossLimit)} · one order up to {formatMoney(l.maxOrderValue)} · {l.maxOpenPositions} positions</span>}
          <Button type="submit" variant={primary ? "primary" : "default"} disabled={!valid || save.isPending}>Save limits</Button>
        </div>
      </form>
    </Card>
  );
}

/** The Live confirmation: real money, a verified connection, the typed phrase. */
function LiveDialog({ d, open, onClose }: { d: BrokersT; open: boolean; onClose: () => void }) {
  const select = useSelectTradingMode(), [phrase, setPhrase] = useState(""), verified = d.connections.filter((c) => c.status === "VERIFIED");
  // the chosen connection is re-derived from the current list: a broker verified after the dialog first rendered is offered (and selected) without a reload
  const [picked, setConn] = useState<string>(""), conn = verified.some((c) => c.id === picked) ? picked : (verified[0]?.id ?? "");
  const goLive = () => select.mutate({ mode: "LIVE", expectedVersion: d.mode.version, connectionId: conn || null, confirmation: phrase }, { onSuccess: () => { onClose(); setPhrase(""); } });
  return (
    <Dialog open={open} title="Switch to Live trading" onClose={onClose} actions={<><Button onClick={onClose}>Cancel</Button><Button variant="danger" disabled={phrase !== d.confirmationPhrase || !conn || select.isPending} onClick={goLive}>Switch to Live</Button></>}>
      <Notice tone="bad" title="Real money">Live orders are sent to your own broker account and use real money. Losses are yours. TWINS checks your limits before every order, and you confirm each order&apos;s exact terms unless you turn on automatic live execution.</Notice>
      <p className="small">You must have signed in to your broker within the last 30 minutes. Live takes effect only when every condition under Details is met.</p>
      <SelectField id="live-conn" label="Broker connection" value={conn} onChange={(e) => setConn(e.target.value)} options={verified.map((c) => ({ value: c.id, label: `${c.name} · ${c.label}${c.accountRef ? ` · ${c.accountRef}` : ""}` }))} />
      <TextField id="live-phrase" label={`Type: ${d.confirmationPhrase}`} value={phrase} onChange={(e) => setPhrase(e.target.value)} autoComplete="off" />
      {select.error && <Notice tone="bad" title="Live was not selected">{errText(select.error)}</Notice>}
    </Dialog>
  );
}

function BrokerLive({ d }: { d: BrokersT }) {
  const toPaper = useSelectTradingMode(), [connecting, setConnecting] = useState(false), [liveOpen, setLiveOpen] = useState(false), now = Date.now();
  const active = d.connections.filter((c) => c.status !== "DISCONNECTED"), free = d.brokers.some((b) => !d.connections.some((c) => c.broker === b.id));
  const signed = d.connections.find((c) => signedIn(c, now)) ?? null, liveConn = d.connections.find((c) => c.id === d.mode.connectionId) ?? signed;
  const target = active.find((c) => !signedIn(c, now)) ?? null; // the connection the trader signs in to next
  const live = d.activation.effective === "LIVE", chose = d.mode.requested === "LIVE";
  const done = [active.length > 0, !!signed, !!d.limits, chose], next = done.indexOf(false);
  const steps: Array<{ title: string; state: string }> = [
    { title: "Connect your broker", state: active.length ? active.map((c) => c.name).join(", ") : "No broker yet" },
    { title: "Sign in today", state: signed ? `Signed in${signed.sessionExpiresAt ? ` until ${formatIst(signed.sessionExpiresAt)}` : ""}` : "Not signed in today" },
    { title: "Set your live limits", state: d.limits ? `Loss limit ${formatMoney(d.limits.dailyLossLimit)} a day` : "No limits yet" },
    { title: "Switch to Live", state: live ? "Live in effect" : chose ? "Selected, not in effect" : "You are on Paper" },
  ];
  const why = d.activation.unmet.filter((u) => u !== "TRADER_SELECTED").map((u) => UNMET_WORDS[u] ?? u);
  // the header illustration's link is the real one: green only with a verified session today, red when a connection failed or its sign-in expired, a gap when nothing is linked
  useHeaderArt({ tone: signed ? "ok" : d.connections.some((c) => c.status === "EXPIRED" || c.status === "ERROR") ? "bad" : "off" });
  return (
    <>
      <SignInReturn />
      <section className="live-status" data-mode={live ? "live" : "paper"} aria-label="Your trading mode" data-testid="live-status">
        <p className="live-sentence">
          {live ? <>You trade <b className="down">Live</b>: orders go to your {liveConn ? `${liveConn.name} account` : "broker account"}.</>
            : chose ? <>You chose Live, but you still trade on <b>Paper</b>{why.length ? `: ${why.join("; ")}.` : "."}</>
            : <>You trade on <b>Paper</b>. To trade live: connect your broker → sign in today → set limits → switch.</>}
        </p>
        {chose && <Button onClick={() => toPaper.mutate({ mode: "PAPER", expectedVersion: d.mode.version })} disabled={toPaper.isPending}>Switch to Paper now</Button>}
      </section>
      {toPaper.error && <Notice tone="bad" title="Not changed">{errText(toPaper.error)}</Notice>}
      {!d.masterSwitch && <p className="quiet-line"><b>Live trading is switched off on this server.</b> You can prepare everything now; every order stays paper until the platform owner turns it on.</p>}
      {d.killSwitchActive && <Notice tone="bad" title="Kill switch is on">No new live order can be sent. Cancelling is always allowed.</Notice>}

      <ol className="live-steps" aria-label="Steps to trade live">
        {steps.map((s, i) => { const st = done[i] ? "done" : i === next ? "next" : "todo"; return (
          <li key={s.title} data-state={st} aria-current={st === "next" ? "step" : undefined}>
            <span className="live-step-n" aria-hidden>{done[i] ? <Check /> : i + 1}</span>
            <span className="live-step-text"><b>{s.title}</b><span>{s.state}</span></span>
            <span className="sr-only">{st === "done" ? "(done)" : st === "next" ? "(next step)" : "(later)"}</span>
          </li>); })}
      </ol>

      {next === 0 && <div className="live-next"><p>Connect your own broker account: Kite, Upstox, Dhan, Angel One or Groww. You use your own API app; its secrets are sealed on the server.</p><Button variant="primary" onClick={() => setConnecting(true)}>Connect your broker</Button></div>}
      {next === 1 && target && <div className="live-next"><p>Sign in to <b>{target.name}</b> for today. Broker sessions end every day (Kite and Groww at 06:00 IST), so a live trader signs in each trading morning.</p><div className="row"><SignInActions c={target} meta={metaOf(d, target)} primary /></div></div>}
      {next === 2 && <div className="live-next"><p>Set your live limits below: the most you may lose in a day, the largest single order and how many positions may be open. They are checked before every live order.</p></div>}
      {next === 3 && <div className="live-next"><p>Everything is ready. Switch when you want real orders; switching back to Paper is one click.</p><Button variant="primary" onClick={() => setLiveOpen(true)} disabled={!d.connections.some((c) => c.status === "VERIFIED")}>Switch to Live…</Button></div>}

      {d.connections.length > 0 && (
        <Card title="Your broker connections" flush aside={free ? <Button size="sm" variant="ghost" onClick={() => setConnecting(true)}>Add a broker</Button> : undefined}>
          <Table caption="Broker connections" rows={d.connections} rowKey={(c) => c.id} preview={null}
            columns={[
              { key: "broker", header: "Broker", render: (c) => <span className="cell-2"><b>{c.label}</b><span>{c.name}{c.accountRef ? ` · ${c.accountRef}` : ""}</span></span> },
              { key: "status", header: "Status", render: (c) => <Badge tone={STATUS[c.status]?.tone ?? "off"}>{STATUS[c.status]?.text ?? c.status}</Badge> },
              { key: "session", header: "Signed in until", render: (c) => (c.hasSession && c.sessionExpiresAt ? formatIst(c.sessionExpiresAt) : <span className="faint">Not signed in</span>) },
              { key: "actions", header: "Actions", render: (c) => <span className="row-actions">{c.status !== "DISCONNECTED" && <SignInActions c={c} meta={metaOf(d, c)} />}<Disconnect c={c} /></span> },
            ]} />
        </Card>
      )}

      {(active.length > 0 || d.limits) && <LimitsCard key={d.limits?.version ?? 0} d={d} primary={next === 2} />}

      <Card title="Details" fold testId="live-details">
        <div className="stack">
          <KeyValue label="Mode" rows={[["You selected", chose ? "Live" : "Paper"], ["In effect now", live ? "Live" : "Paper"], ["Selected", d.mode.selectedAt ? formatIst(d.mode.selectedAt) : "Never (Paper is the default)"]]} />
          <ul className="checklist" aria-label="Live trading conditions">
            {d.activation.conditions.map((c) => <li key={c.id}><Badge tone={c.met ? "ok" : "warn"}>{c.met ? "Met" : "Not met"}</Badge> {CONDITION_LABEL[c.id] ?? c.id}</li>)}
          </ul>
          <ul className="bullets small muted">
            <li>Live is in effect only while every condition above is met; otherwise every order is paper.</li>
            <li>Choosing Live needs a broker sign-in within the last 30 minutes and the typed confirmation phrase. Going back to Paper is immediate.</li>
            <li>Your broker accepts API orders only from the static IP registered in your broker app; register this server&apos;s address there.</li>
            <li>Credentials are sealed on the server and never shown again. Cancelling a live order is never blocked.</li>
          </ul>
        </div>
      </Card>

      <Dialog open={connecting} title="Connect a broker" onClose={() => setConnecting(false)}><ConnectForm d={d} onDone={() => setConnecting(false)} /></Dialog>
      <LiveDialog d={d} open={liveOpen} onClose={() => setLiveOpen(false)} />
    </>
  );
}

/** Account › Broker & live trading. */
export function BrokerSection() {
  const q = useBrokers();
  return <Region q={q} what="your broker connections">{(d) => <BrokerLive d={d} />}</Region>;
}
