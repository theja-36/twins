"use client";
/**
 * Connections (Integration Hub) for both roles: the person's OWN connections as cards with their real state (configured, signed in, receiving data, expired, failed...) and the
 * actions the control plane allows (provider sign-in, test, enable / disable, store a credential, configure, disconnect / reconnect), plus adding a connection from the catalogue.
 * Credentials are WRITE-ONLY: a secret is sent once and the fields are cleared; nothing ever reads a secret back (only the last four characters where the provider allows).
 * Provider sign-in: the provider's own page opens in a new tab; the one-time code comes back to the server (never stored in the browser). The price-bar and option-data refreshes run
 * only when pressed and only for the feed owner (the server refuses anyone else). Every refusal is shown in plain words (integrationError / reasonText).
 */
import { useMemo, useState, type FormEvent } from "react";
import { ExternalLink, Plus } from "lucide-react";
import type { Role } from "@twins/api-contracts";
import { integrationError, parseLoginCallback, useCreateIntegration, useIntegrationAction, useIntegrationCatalogue, useIntegrationHistory, useIntegrationInstances, useLoginComplete, useLoginStart, useRefreshOptionData, useRefreshOwnerFeed, type LoginStartT } from "@/api/integrationHooks";
import type { IntegrationInstanceT } from "@/api/integrationTypes";
import { formatIst } from "@/lib/format";
import { Badge, Button, Card, Dialog, Empty, KeyValue, Notice, Region, SelectField, Stat, Stats, TextField, type Tone } from "@/design/ui";
import { DataFlowArt } from "@/design/art";
import { useHeaderArt } from "@/design/pageArt";
import { attemptKey, words } from "./parts";

const STATE: Record<string, { text: string; tone: Tone }> = {
  NOT_CONFIGURED: { text: "Not set up", tone: "off" }, CONFIGURED: { text: "Set up", tone: "info" }, AUTHENTICATION_PENDING: { text: "Sign-in needed", tone: "warn" }, AUTHENTICATED: { text: "Signed in", tone: "ok" },
  CONNECTED: { text: "Connected", tone: "ok" }, RECEIVING_DATA: { text: "Receiving data", tone: "ok" }, DELAYED: { text: "Delayed", tone: "warn" }, DEGRADED: { text: "Degraded", tone: "warn" },
  FAILED: { text: "Failed", tone: "bad" }, EXPIRED: { text: "Sign-in expired", tone: "bad" }, DISCONNECTED: { text: "Disconnected", tone: "off" }, DISABLED: { text: "Off", tone: "off" },
};
const GOOD = new Set(["AUTHENTICATED", "CONNECTED", "RECEIVING_DATA"]), BAD = new Set(["FAILED", "EXPIRED", "DEGRADED", "DELAYED", "AUTHENTICATION_PENDING"]);
const Err = ({ e }: { e: unknown }) => { if (!e) return null; const x = integrationError(e); return <p role="alert" className="error-text"><b>{x.title}.</b> {x.detail}</p>; };

export function IntegrationsPanel({ role }: { role: Role }) {
  const inst = useIntegrationInstances(), cat = useIntegrationCatalogue(), [adding, setAdding] = useState(false);
  const list = inst.data?.instances ?? [], good = list.filter((i) => GOOD.has(i.summary)).length, bad = list.filter((i) => BAD.has(i.summary)).length;
  useHeaderArt({ tone: !inst.data ? undefined : bad > 0 ? "bad" : good > 0 ? "ok" : "off" }); // the header illustration follows the same counts as the figures below
  return (
    <>
      {cat.data && !cat.data.secretStore.configured && <Notice tone="warn" title="Secure credential storage is not configured on this server.">Connections that need a key or a sign-in cannot store one until an administrator sets it up.</Notice>}
      <Stats label="Your connections">
        <Stat label="Connections" value={inst.data ? String(list.length) : null} missing="Not loaded" />
        <Stat label="Working" value={inst.data ? String(good) : null} sub="Signed in, connected or receiving data" missing="Not loaded" />
        <Stat label="Need attention" value={inst.data ? String(bad) : null} tone={bad ? "down" : undefined} missing="Not loaded" />
      </Stats>
      <section className="section" aria-label="Your connections list">
        <div className="section-head"><h2>Your connections</h2><div className="aside"><Button size="sm" variant="primary" onClick={() => setAdding(true)}><Plus aria-hidden />Add a connection</Button></div></div>
        <Region q={inst} what="your connections" isEmpty={(d) => d.instances.length === 0} empty={<Card><Empty title="No connection yet" icon={<DataFlowArt tone="off" />} action={<Button size="sm" onClick={() => setAdding(true)}>Add a connection</Button>}>Connect a broker account (read-only), a market-data provider or a source.</Empty></Card>}>{(d) => (
          <div className="grid grid-2">{d.instances.map((i) => <Connection key={i.id} i={i} role={role} />)}</div>
        )}</Region>
      </section>
      {adding && <AddConnection onClose={() => setAdding(false)} />}
    </>
  );
}

const CONFIRM: Record<"enable" | "disable" | "disconnect" | "reconnect", { title: string; text: (n: string) => string }> = {
  enable: { title: "Turn on", text: (n) => `${n} starts being used again. Nothing is ordered; broker connections stay read-only.` },
  disable: { title: "Turn off", text: (n) => `${n} stops being used until it is turned on again. The stored key is kept.` },
  disconnect: { title: "Disconnect", text: (n) => `${n} is disconnected and its sign-in is ended. You can reconnect it later.` },
  reconnect: { title: "Reconnect", text: (n) => `${n} is connected again. You may need to sign in or test it afterwards.` },
};
function Connection({ i, role }: { i: IntegrationInstanceT; role: Role }) {
  const act = useIntegrationAction(), st = STATE[i.summary] ?? { text: words(i.summary), tone: "off" as Tone }, [dlg, setDlg] = useState<null | "login" | "credential" | "history" | "feed">(null);
  const can = (a: string) => act.mutate({ id: i.id, action: a as "test" });
  const [ask, setAsk] = useState<null | "enable" | "disable" | "disconnect" | "reconnect">(null);
  const market = !!i.marketData, expiry = i.credential.expiry;
  return (
    <Card title={i.name} aside={<Badge tone={st.tone}>{st.text}</Badge>} testId="connection">
      <div className="stack">
        <p className="faint small">{i.providerName}{i.testOnly ? " · practice provider" : ""}{i.provenance === "SIMULATED" ? " · simulated data" : ""}</p>
        <KeyValue rows={[
          ["Key", i.credential.state === "ACTIVE" ? `Stored${i.credential.fields.some((f) => f.hint) ? ` (ends ${i.credential.fields.map((f) => f.hint).filter(Boolean).join(", ")})` : ""}` : i.credential.state === "REVOKED" ? "Revoked" : "None"],
          ...(expiry ? [["Sign-in valid until", <span key="e" className={expiry.passed ? "down" : undefined}>{formatIst(expiry.at)}{expiry.passed ? " (expired)" : ""}</span>] as [string, React.ReactNode]] : []),
          ["Last data", i.lastDataAt ? formatIst(i.lastDataAt) : "None yet"],
          ["Last test", i.lastTest.at ? `${formatIst(i.lastTest.at)} · ${i.lastTest.ok ? "passed" : `failed${i.lastTest.errorCode ? ` (${words(i.lastTest.errorCode)})` : ""}`}` : "Never"],
        ]} />
        {i.hubSupport === "STATUS_ONLY" ? <p className="faint small">This provider is managed outside the hub; only its status is shown.</p> : (
          <div className="row">
            {i.login && <Button size="sm" variant={i.summary === "EXPIRED" || i.summary === "AUTHENTICATION_PENDING" ? "primary" : "default"} onClick={() => setDlg("login")}>Sign in with {i.providerName.split(" ")[0]}</Button>}
            <Button size="sm" onClick={() => setDlg("credential")}>{i.credential.state === "ACTIVE" ? "Replace key" : "Add key"}</Button>
            <Button size="sm" onClick={() => can("test")} disabled={act.isPending}>Test</Button>
            {i.summary === "DISABLED" ? <Button size="sm" onClick={() => setAsk("enable")} disabled={act.isPending}>Turn on</Button> : <Button size="sm" variant="ghost" onClick={() => setAsk("disable")} disabled={act.isPending}>Turn off</Button>}
            {i.disconnected ? <Button size="sm" variant="ghost" onClick={() => setAsk("reconnect")} disabled={act.isPending}>Reconnect</Button> : <Button size="sm" variant="ghost" onClick={() => setAsk("disconnect")} disabled={act.isPending}>Disconnect</Button>}
            {market && role === "ADMIN" && <Button size="sm" variant="ghost" onClick={() => setDlg("feed")}>Refresh market data</Button>}
            <Button size="sm" variant="ghost" onClick={() => setDlg("history")}>History</Button>
          </div>
        )}
        {act.data?.result && <p role="status" className={act.data.result.ok ? "small up" : "small down"}>Test {act.data.result.ok ? "passed" : `failed${act.data.result.errorCode ? `: ${words(act.data.result.errorCode)}` : ""}`}{act.data.result.latencyMs !== null ? ` · ${act.data.result.latencyMs} ms` : ""}.</p>}
        <Err e={act.error} />
      </div>
      {ask && <Dialog open title={CONFIRM[ask].title} onClose={() => setAsk(null)} actions={<><Button onClick={() => setAsk(null)}>Cancel</Button><Button variant={ask === "disable" || ask === "disconnect" ? "danger" : "primary"} disabled={act.isPending} onClick={() => { can(ask); setAsk(null); }}>{CONFIRM[ask].title}</Button></>}><p>{CONFIRM[ask].text(i.name)}</p></Dialog>}
      {dlg === "login" && i.login && <Login i={i} onClose={() => setDlg(null)} />}
      {dlg === "credential" && <Credential i={i} onClose={() => setDlg(null)} />}
      {dlg === "history" && <History id={i.id} onClose={() => setDlg(null)} />}
      {dlg === "feed" && <Feed id={i.id} onClose={() => setDlg(null)} />}
    </Card>
  );
}

function Login({ i, onClose }: { i: IntegrationInstanceT; onClose: () => void }) {
  const start = useLoginStart(), done = useLoginComplete(), [s, setS] = useState<LoginStartT | null>(null), [paste, setPaste] = useState(""), parsed = paste ? parseLoginCallback(paste) : null;
  const l = i.login;
  if (!l) return null;
  return (
    <Dialog open title={`Sign in with ${i.providerName}`} onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}>
      {!l.ready ? <Notice tone="warn" title="Not ready to sign in.">{l.missing.map((m) => words(m.split(":")[1] ?? m)).join(", ")} must be saved first.</Notice> : done.data?.result.ok ? <Notice tone="ok" title="Signed in.">The provider sign-in is stored on the server for today.</Notice> : <>
        <ol className="bullets">{l.steps.map((t, k) => <li key={k}>{t}</li>)}</ol>
        {!s ? <Button variant="primary" disabled={start.isPending} onClick={() => start.mutate({ id: i.id }, { onSuccess: (r) => { setS(r); window.open(r.url, "_blank", "noopener,noreferrer"); } })}>Open the provider&apos;s sign-in<ExternalLink aria-hidden /></Button>
          : <>
            <p className="small">The provider&apos;s page opened in a new tab. {l.returnUrl ? "When it sends you back, TWINS finishes the sign-in by itself." : "After signing in, copy the address it sends you to (or just the code) and paste it here."}</p>
            <TextField id="login-paste" label="Address or code from the provider" value={paste} onChange={(e) => setPaste(e.target.value)} autoComplete="off" spellCheck={false} />
            <Button variant="primary" disabled={!parsed || done.isPending} onClick={() => parsed && s && done.mutate({ id: i.id, code: parsed.code, state: parsed.state ?? s.state })}>Finish sign-in</Button>
            {done.data && !done.data.result.ok && <p role="alert" className="error-text">The provider refused: {words(done.data.result.errorCode ?? "unknown")}.</p>}
          </>}
        <Err e={start.error ?? done.error} />
      </>}
    </Dialog>
  );
}

function Credential({ i, onClose }: { i: IntegrationInstanceT; onClose: () => void }) {
  const cat = useIntegrationCatalogue(), act = useIntegrationAction(), m = cat.data?.manifests.find((x) => x.id === i.providerId), fields = (m?.fields ?? []).filter((f) => f.secret), [vals, setVals] = useState<Record<string, string>>({}), [key] = useState(attemptKey);
  const submit = (e: FormEvent) => { e.preventDefault(); act.mutate({ id: i.id, action: "credentials", body: { secret: vals, idempotencyKey: key } }, { onSuccess: () => setVals({}) }); };
  return (
    <Dialog open title={`Key for ${i.name}`} onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}>
      {fields.length === 0 ? <p className="faint">This provider needs no key.</p> : <form className="stack" onSubmit={submit} aria-label="Store the key">
        <p className="small muted">Sent once to the server and stored encrypted. TWINS never shows it again.</p>
        {fields.map((f) => <TextField key={f.key} id={`cred-${f.key}`} label={f.label} type="password" autoComplete="off" value={vals[f.key] ?? ""} onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value.trim() }))} hint={f.help ?? undefined} />)}
        <Button type="submit" variant="primary" disabled={act.isPending || fields.some((f) => f.required && !vals[f.key])}>Store the key</Button>
        {act.data && !act.error && <p role="status" className="small up">Stored.</p>}
        <Err e={act.error} />
      </form>}
    </Dialog>
  );
}

function History({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useIntegrationHistory(id);
  return (
    <Dialog open title="Connection history" onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}>
      <Region q={q} what="the history" isEmpty={(d) => d.events.length === 0} empty={<Empty title="Nothing recorded yet" />}>{(d) => (
        <ul className="list" aria-label="Events">{d.events.slice(0, 30).map((e, k) => <li key={k}><div className="li-main"><div className="li-title">{words(e.kind)}{e.to ? `: ${words(e.to)}` : ""}</div><div className="li-sub">{e.actor}</div></div><div className="li-aside faint xsmall">{formatIst(e.at)}</div></li>)}</ul>
      )}</Region>
    </Dialog>
  );
}

function Feed({ id, onClose }: { id: string; onClose: () => void }) {
  const bars = useRefreshOwnerFeed(), opts = useRefreshOptionData();
  return (
    <Dialog open title="Refresh market data" onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}>
      <p className="small muted">Runs once, now, through this connection. Only the feed owner may run it; nothing repeats on its own.</p>
      <div className="row"><Button variant="primary" disabled={bars.isPending} onClick={() => bars.mutate({ instanceId: id })}>Refresh prices</Button><Button disabled={opts.isPending} onClick={() => opts.mutate({ instanceId: id })}>Refresh option data</Button></div>
      {bars.data && <p role="status" className="small">{bars.data.status === "WRITTEN" ? "Prices written" : "Nothing usable"} · {bars.data.instruments.filter((x) => x.status === "OK").length} of {bars.data.instruments.length} instruments OK.</p>}
      {opts.data && <p role="status" className="small">{opts.data.status === "PROVIDER_ERROR" ? `Provider error at ${words(opts.data.stage)}` : opts.data.status === "WRITTEN" ? `Option data written (${opts.data.written.map(words).join(", ")})` : "Nothing usable"}.</p>}
      <Err e={bars.error ?? opts.error} />
    </Dialog>
  );
}

function AddConnection({ onClose }: { onClose: () => void }) {
  const cat = useIntegrationCatalogue(), create = useCreateIntegration(), [pid, setPid] = useState(""), [name, setName] = useState(""), [cfg, setCfg] = useState<Record<string, string>>({});
  const manifests = useMemo(() => (cat.data?.manifests ?? []).filter((m) => m.hubSupport === "FULL"), [cat.data]), m = manifests.find((x) => x.id === pid);
  const fields = (m?.fields ?? []).filter((f) => !f.secret), ok = !!m && name.trim().length >= 2 && fields.every((f) => !f.required || (cfg[f.key] ?? "") !== "");
  const submit = (e: FormEvent) => { e.preventDefault(); if (!m) return; const config: Record<string, string | number | boolean> = {}; for (const f of fields) { const v = cfg[f.key]; if (v === undefined || v === "") continue; config[f.key] = f.type === "number" ? Number(v) : f.type === "boolean" ? v === "true" : v; } create.mutate({ providerId: m.id, name: name.trim(), config }, { onSuccess: onClose }); };
  return (
    <Dialog open title="Add a connection" onClose={onClose} actions={<Button onClick={onClose}>Cancel</Button>}>
      <Region q={cat} what="the catalogue">{() => (
        <form className="stack" onSubmit={submit} aria-label="New connection">
          <SelectField id="add-provider" label="Provider" value={pid} onChange={(e) => { setPid(e.target.value); setCfg({}); }} options={[{ value: "", label: "Choose…" }, ...manifests.map((x) => ({ value: x.id, label: `${x.name} · ${words(x.category)}${x.testOnly ? " (practice)" : ""}` }))]} />
          {m && <><p className="small muted">{m.summary}</p>{m.licensingNote && <p className="faint xsmall">{m.licensingNote}</p>}
            <TextField id="add-name" label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder={`My ${m.name}`} />
            {fields.map((f) => f.type === "enum" && f.enumValues ? <SelectField key={f.key} id={`add-${f.key}`} label={f.label} value={cfg[f.key] ?? ""} onChange={(e) => setCfg((c) => ({ ...c, [f.key]: e.target.value }))} options={[{ value: "", label: "Choose…" }, ...f.enumValues.map((v) => ({ value: v, label: v }))]} />
              : <TextField key={f.key} id={`add-${f.key}`} label={`${f.label}${f.required ? "" : " (optional)"}`} value={cfg[f.key] ?? ""} onChange={(e) => setCfg((c) => ({ ...c, [f.key]: e.target.value }))} hint={f.help ?? undefined} />)}
            <Button type="submit" variant="primary" disabled={!ok || create.isPending}>Add the connection</Button></>}
          <Err e={create.error} />
        </form>
      )}</Region>
    </Dialog>
  );
}
