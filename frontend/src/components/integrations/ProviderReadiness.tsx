"use client";
import { useState } from "react";
import { integrationError, useMarketDataChecks, useProviderReadiness, useRunMarketDataCheck } from "@/api/integrationHooks";
import type { IntegrationInstanceT, MarketDataCheckT, ReadinessRowT } from "@/api/integrationTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Button } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { LoadedAt, Section, label } from "@/components/desk/parts";
import { SummaryBadge } from "./badges";
import { Explain } from "@/ui/primitives";

/**
 * R4-J: PROVIDER READINESS and MARKET-DATA VERIFICATION in the Integration Hub. Everything shown comes from the backend: the documented capability of each provider (official pages, with the date
 * they were read) and the facts recorded for YOUR connections (tests, data flow, provider-reported evidence, verification checks). Nothing is inferred in the browser: a connection that never
 * proved data flow says "never", past evidence is labelled as past, and a capability the provider gates or TWINS deliberately disables says so with its reason.
 */
const LEVEL_TEXT: Record<string, string> = { NONE: "Nothing verified", OFFLINE_CONTRACT_TESTS: "Offline contract tests only", HISTORICAL_EVIDENCE_ONLY: "Past evidence only (not current)" };
const CAP_CLASS: Record<string, string> = { AVAILABLE: "b-ok", REQUIRES_PLAN: "b-neutral", DISABLED: "b-na", NOT_IMPLEMENTED: "b-na", UNKNOWN: "b-warn" };
const FRESH_TEXT: Record<string, string> = { RECENT: "data proven in the last 15 minutes", NOT_RECENT: "data proven earlier, not recently", NEVER: "data flow never proven" };
const VERDICT_CLASS: Record<string, string> = { AGREE: "b-ok", VALID: "b-ok", CONFLICT: "b-warn", INVALID: "b-warn", STALE: "b-neutral", UNVERIFIED: "b-neutral", NOT_COMPARABLE: "b-neutral", UNAVAILABLE: "b-na" };
const VERDICT_TEXT: Record<string, string> = {
  AGREE: "Two providers agree within the tolerance.", CONFLICT: "Two providers DISAGREE beyond the tolerance. Neither is chosen: treat this instrument's price as unverified.", NOT_COMPARABLE: "The observations could not be compared (see the reasons).",
  VALID: "One fresh, exchange-timestamped, valid observation.", STALE: "The observation is valid but too old to be current.", UNVERIFIED: "No exchange timestamp: freshness cannot be proven.", INVALID: "The observation failed validation and is not usable.", UNAVAILABLE: "No observation was received.",
};
export const VerdictBadge = ({ v }: { v: string }) => <span className={`badge ${VERDICT_CLASS[v] ?? "b-neutral"}`} title={VERDICT_TEXT[v] ?? v} data-verdict={v}>{label(v)}</span>;
const when = (v: string | null): React.ReactNode => (v ? <span className="xs">{formatIst(v)}</span> : <span className="muted">never</span>);

/** What depends on this provider (agents, AI agents, pipelines, screens), from the server's wiring map. "Nothing" is said in words; the gate says what must also hold before it is live. */
function Dependents({ p }: { p: ReadinessRowT }) {
  const d = p.dependents;
  if (!d) return null;
  const list = (xs: readonly string[], none: string): React.ReactNode => (xs.length ? xs.join(", ") : <span className="muted">{none}</span>);
  return (
    <div data-testid={`dependents-${p.id}`}>
      <h4 className="small">What depends on {p.name}</h4>
      <dl className="kv stack">
        <dt>Research agents</dt><dd className="xs">{list(d.agents, "none")}</dd>
        <dt>AI agents (advisory)</dt><dd className="xs">{list(d.aiAgents, "none")}</dd>
        <dt>Pipelines</dt><dd className="xs">{list(d.pipelines, "none")}</dd>
        <dt>Screens</dt><dd className="xs">{d.screens.length ? d.screens.map((s, i) => <span key={s}>{i > 0 ? ", " : ""}<a href={s}>{s}</a></span>) : <span className="muted">none</span>}</dd>
        <dt>Live only when</dt><dd className="xs">{d.gate}</dd>
        <dt>If it is unavailable</dt><dd className="xs">{d.ifUnavailable}</dd>
      </dl>
    </div>
  );
}

function ReadinessDetails({ p }: { p: ReadinessRowT }) {
  const ev = p.you.evidence ? Object.entries(p.you.evidence) : [];
  return (
    <details className="card" data-testid={`readiness-${p.id}`}>
      <summary><b>{p.name}</b> <span className="xs muted">· {LEVEL_TEXT[p.verification.level] ?? p.verification.level}</span></summary>
      <div className="grid mt-2">
        <p className="small">{p.verification.note}</p>
        <dl className="kv stack">
          <dt>Authentication</dt><dd>{p.authentication}</dd>
          <dt>Needs</dt><dd>{p.credentials.length ? p.credentials.join(", ") : "no credential"}</dd>
          <dt>Subscription</dt><dd>{p.subscription}</dd>
          <dt>Connection test</dt><dd>{p.connectionTest}</dd>
          <dt>Rate limits</dt><dd>{p.rateLimits}</dd>
          <dt>Pricing</dt><dd>{p.pricing}</dd>
          <dt>Paid calls</dt><dd>{p.paidCalls}</dd>
          <dt>Provenance</dt><dd>{p.provenance}</dd>
          <dt>Documentation</dt><dd><a href={p.docs.url} target="_blank" rel="noopener noreferrer">Official documentation</a> <span className="xs muted">read {p.docs.checked}</span><div className="xs muted">{p.docs.notes}</div></dd>
          {ev.length > 0 && <><dt>Reported by the provider</dt><dd className="xs" data-testid="provider-evidence">{ev.map(([k, v]) => `${label(k)}: ${v === null ? "unknown" : String(v)}`).join(" · ")}</dd></>}
          {p.you.lastErrorCode && <><dt>Last error</dt><dd>{p.you.lastErrorCode}</dd></>}
        </dl>
        {p.dependents && <Dependents p={p} />}
        <DataTable caption={`${p.name} capabilities`} rows={[...p.capabilities]} rowKey={(c) => c.name} columns={[
          { key: "n", header: "Capability", wrap: true, render: (c) => c.name },
          { key: "s", header: "State", render: (c) => <span className={`badge ${CAP_CLASS[c.state] ?? "b-neutral"}`}>{label(c.state)}</span> },
          { key: "r", header: "Why", wrap: true, hideOnMobile: true, render: (c) => <span className="xs">{c.reason}</span> },
        ]} />
      </div>
    </details>
  );
}

export function ProviderReadinessPanel() {
  const q = useProviderReadiness(), rows = q.data?.providers ?? [];
  return (
    <Section id="ih-r" title="Provider readiness" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
      <Banner tone="info" label="EVIDENCE">What each provider can genuinely do, what it needs, and what has actually been proven for your connections. A login is not market-data access, and past evidence is not current verification.</Banner>
      <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: rows.length === 0, privateRoute: true })} what="provider readiness" onRetry={() => void q.refetch()}>
        <DataTable wide caption="Provider readiness" rows={rows} rowKey={(p) => p.id} columns={[
          { key: "n", header: "Provider", wrap: true, render: (p) => <><b>{p.name}</b><div className="xs muted">{LEVEL_TEXT[p.verification.level] ?? p.verification.level}</div></> },
          { key: "s", header: "Your status", render: (p) => (p.you.connections === 0 ? <span className="muted">{p.you.hubSupport === "NONE" ? "deployment level" : "not connected"}</span> : p.you.summary ? <SummaryBadge value={p.you.summary} /> : <span className="muted">unknown</span>) },
          { key: "a", header: "Authentication", hideOnMobile: true, render: (p) => (p.you.auth ? label(p.you.auth) : <span className="muted">none</span>) },
          { key: "d", header: "Data", wrap: true, render: (p) => <span className="xs" data-freshness={p.you.dataFreshness}>{FRESH_TEXT[p.you.dataFreshness]}{p.you.lastDataAt ? ` (${formatIst(p.you.lastDataAt)})` : ""}</span> },
          { key: "t", header: "Last successful test", hideOnMobile: true, render: (p) => when(p.you.lastSuccessfulTestAt) },
          { key: "v", header: "Last verification", hideOnMobile: true, render: (p) => (p.you.lastCheckVerdict ? <VerdictBadge v={p.you.lastCheckVerdict} /> : <span className="muted">none</span>) },
          { key: "m", header: "Missing", wrap: true, hideOnMobile: true, render: (p) => (p.you.credentialMissing ? <span className="badge b-warn">credential</span> : p.adapter === "NOT_IMPLEMENTED" ? <span className="badge b-na">adapter</span> : <span className="muted">nothing</span>) },
        ]} />
        <div className="grid">{rows.map((p) => <ReadinessDetails key={p.id} p={p} />)}</div>
      </DataRegion>
    </Section>
  );
}

const MARKET_PROVIDERS = new Set(["kite", "upstox"]);
const INSTRUMENTS = ["NSE:NIFTY 50", "NSE:NIFTY BANK", "BSE:SENSEX"] as const;
export function CheckResult({ c }: { c: MarketDataCheckT }) {
  return (
    <div className="grid" data-testid="market-check-result">
      <p className="small"><VerdictBadge v={c.verdict} /> {VERDICT_TEXT[c.verdict]}{c.differenceBps !== null ? <span className="xs muted"> · difference {c.differenceBps} bps (tolerance {c.toleranceBps ?? "none"} bps)</span> : null}</p>
      <DataTable wide caption={`Observations for ${c.instrument}`} rows={c.observations} rowKey={(o) => o.instanceId} columns={[
        { key: "p", header: "Provider", render: (o) => <b>{o.provider}</b> },
        { key: "v", header: "Price (INR)", render: (o) => (o.observation?.values.last ? <span className="num">{o.observation.values.last}</span> : <span className="muted">none</span>) },
        { key: "e", header: "Exchange time", wrap: true, render: (o) => (o.observation?.exchangeTimestamp ? <span className="xs">{formatIst(o.observation.exchangeTimestamp)}</span> : <span className="muted">not supplied</span>) },
        { key: "r", header: "Received", hideOnMobile: true, render: (o) => (o.observation ? <span className="xs">{formatIst(o.observation.ingestedAt)}</span> : <span className="muted">none</span>) },
        { key: "q", header: "Quality", render: (o) => (o.ok && o.observation ? <VerdictBadge v={o.observation.quality} /> : <span className="badge b-warn">{o.errorCode ?? "error"}</span>) },
        { key: "i", header: "Issues", wrap: true, hideOnMobile: true, render: (o) => <span className="xs">{o.observation?.issues.map((i) => label(i.code)).join(", ") || (o.ok ? "none" : "request failed")}</span> },
      ]} />
      {c.issues.some((i) => i.code === "RECONCILIATION") && <p className="xs muted">Reasons: {c.issues.filter((i) => i.code === "RECONCILIATION").map((i) => i.detail).join(", ")}</p>}
    </div>
  );
}

export function MarketDataVerification({ instances }: { instances: readonly IntegrationInstanceT[] }) {
  const checks = useMarketDataChecks(), run = useRunMarketDataCheck(), [instrument, setInstrument] = useState<string>(INSTRUMENTS[0]), [picked, setPicked] = useState<string[]>([]);
  const eligible = instances.filter((i) => MARKET_PROVIDERS.has(i.providerId) && !i.disconnected && i.credential.state === "ACTIVE" && i.dimensions.config === "CONFIGURED");
  /** R4.1: a provider whose key for the chosen instrument is not CONFIRMED is not requested at all (the server refuses it too). Unknown (older data) is left to the server. */
  const unconfirmed = (i: IntegrationInstanceT): boolean => i.marketData?.instruments.find((x) => x.id === instrument)?.verified === false;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 2 ? p : [...p, id]));
  const providersPicked = new Set(eligible.filter((i) => picked.includes(i.id)).map((i) => i.providerId)), sameProvider = picked.length === 2 && providersPicked.size < 2;
  const list = checks.data?.checks ?? [], usable = picked.filter((id) => { const i = eligible.find((e) => e.id === id); return !!i && !unconfirmed(i); });
  return (
    <Section id="ih-v" title="Market data verification" aside={<LoadedAt updatedAt={checks.dataUpdatedAt} />}>
      <Explain className="small">Fetches ONE quote, read-only, from each connection you choose, and checks it: an exact decimal price, the exchange&apos;s own timestamp, freshness and instrument identity. Comparing two providers shows whether they agree; TWINS never picks a winner. Each run makes one external read per connection and places no order.</Explain>
      {eligible.length === 0 ? <Banner label="NONE">You have no market-data connection with a stored credential. Connect Kite (Connect plan) or Upstox above, store its daily token and test it first.</Banner> : (
        <form className="grid" onSubmit={(e) => { e.preventDefault(); if (usable.length >= 1 && !sameProvider) run.mutate({ instrument, instanceIds: usable }); }}>
          <div className="field"><label htmlFor="mdv-inst">Instrument</label><select id="mdv-inst" className="input" value={instrument} onChange={(e) => setInstrument(e.target.value)}>{INSTRUMENTS.map((i) => <option key={i} value={i}>{i}</option>)}</select></div>
          <fieldset className="field"><legend>Connections (one, or two different providers)</legend>
            {eligible.map((i) => { const blocked = unconfirmed(i); return <label key={i.id} className="small cluster"><input type="checkbox" checked={picked.includes(i.id) && !blocked} onChange={() => toggle(i.id)} disabled={blocked || (!picked.includes(i.id) && picked.length >= 2)} />{i.name} <span className="xs muted">· {i.providerName}</span>{blocked && <span className="xs" data-testid="instrument-unconfirmed">· not offered: this provider&apos;s key for {instrument} has not been confirmed against its instrument list</span>}</label>; })}
          </fieldset>
          {sameProvider && <p className="xs" role="alert">Choose two DIFFERENT providers to compare them.</p>}
          <div><Button type="submit" variant="primary" disabled={run.isPending || usable.length === 0 || sameProvider} aria-busy={run.isPending}>{run.isPending ? "Checking…" : "Run verification"}</Button></div>
        </form>
      )}
      {run.isError && (() => { const x = integrationError(run.error); return <Banner tone={x.kind === "failure" || x.kind === "unavailable" ? "warn" : "info"} label={x.kind === "conflict" ? "REFUSED" : x.kind === "validation" ? "INVALID" : "FAILED"}><span role="alert"><b>{x.title}.</b> {x.detail}</span></Banner>; })()}
      {run.data && <CheckResult c={run.data.check} />}
      <h3 className="small">Recent verifications</h3>
      <DataRegion state={deriveState({ loading: checks.isLoading, error: checks.error, hasData: !!checks.data, empty: list.length === 0, privateRoute: true })} what="verifications" emptyHint="No verification has been run yet." onRetry={() => void checks.refetch()}>
        <DataTable wide caption="Recent market data verifications" rows={list} rowKey={(c) => c.id} columns={[
          { key: "w", header: "When", render: (c) => <span className="xs">{formatIst(c.createdAt)}</span> },
          { key: "i", header: "Instrument", render: (c) => c.instrument },
          { key: "p", header: "Providers", hideOnMobile: true, render: (c) => c.providers.join(" + ") },
          { key: "v", header: "Verdict", render: (c) => <VerdictBadge v={c.verdict} /> },
          { key: "d", header: "Difference", hideOnMobile: true, render: (c) => (c.differenceBps !== null ? `${c.differenceBps} bps` : <span className="muted">none</span>) },
        ]} />
      </DataRegion>
    </Section>
  );
}
