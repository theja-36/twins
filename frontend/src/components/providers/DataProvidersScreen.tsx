"use client";
import { KeyFigures, Split } from "@/ui/workstation";
import Link from "next/link";
import { useState } from "react";
import { useDataProviders } from "@/api/providerHooks";
import type { ProviderRow } from "@/api/providerTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Button, PageHead, Stat } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { LoadedAt, Section, label } from "@/components/desk/parts";

const LABEL_TEXT: Record<string, string> = {
  LIVE: "From a registered real provider source and inside its freshness window. This says nothing about the connection beyond what the evidence column shows.",
  DELAYED: "From a real provider source (or an owner-supplied file) but older than its freshness window.",
  FIXTURE: "Synthetic, test or unrecognised source: never treated as a market.",
  UNAVAILABLE: "Missing, expired, unreadable or not yet received. Dependent decisions must not rely on it.",
};
export function DataLabelBadge({ value }: { value: string }) {
  const cls = value === "LIVE" ? "b-ok" : value === "DELAYED" ? "b-warn" : value === "FIXTURE" ? "b-fix" : "b-na";
  return <span className={`badge ${cls}`} title={LABEL_TEXT[value] ?? value}>{value}</span>;
}
/** Seconds exactly as the server computed them (no conversion or arithmetic in the browser). */
const age = (s: number | null): string => (s === null ? "none" : `${new Intl.NumberFormat("en-IN").format(s)} s`);
const EVIDENCE: Record<string, string> = { NOT_VERIFIED: "not verified", CODE_AND_TESTS_ONLY: "code and tests only", REAL_RESPONSE_SEEN: "a real response was seen", REAL_DATA_VERIFIED: "real data verified" };
const CONNECTION: Record<string, string> = { CONNECTED: "Connected", PARTIAL: "Partly connected", STALE: "Stale", INVALID: "Invalid data", NEVER_CONNECTED: "Never connected", NOT_CONFIGURED: "Not configured" };

const STATE_TEXT: Record<string, string> = { CREDENTIALS_MISSING: "Credentials missing", TOKEN_MISSING: "Daily token missing", TOKEN_UNSAFE: "Token file unsafe", TOKEN_EXPIRED: "Daily token expired", PLAN_RESTRICTED: "Plan does not include market data", READY_UNVERIFIED: "Ready, not yet connected", AUTH_FAILED: "Authentication failed", CONNECTED: "Connected", DEGRADED: "Degraded", STOPPED: "Stopped" };
function Runtime({ p }: { p: ProviderRow }) {
  const r = p.runtime;
  if (!r) return <p className="small muted" data-testid="runtime-none">No connection process has recorded a status for this provider, so its connection state is unknown (not assumed).</p>;
  return (
    <dl className="kv stack" data-testid="runtime-status">
      <dt>Connection process says</dt><dd><b>{STATE_TEXT[r.state] ?? r.state}</b> <span className="xs muted">recorded {formatIst(r.updatedAt)} · {age(r.ageSeconds)} ago</span></dd>
      <dt>Last success</dt><dd>{r.lastSuccessAt ? formatIst(r.lastSuccessAt) : <span className="muted">never</span>}</dd>
      <dt>Last error</dt><dd>{r.lastErrorCode ? <><code>{r.lastErrorCode}</code> <span className="xs muted">{r.lastErrorAt ? formatIst(r.lastErrorAt) : ""} · {r.consecutiveFailures} in a row</span></> : <span className="muted">none recorded</span>}</dd>
      <dt>Rate limiting</dt><dd>{r.rateLimit.count === 0 ? <span className="muted">none seen</span> : <>{r.rateLimit.count} time{r.rateLimit.count === 1 ? "" : "s"}, last {r.rateLimit.lastSeenAt ? formatIst(r.rateLimit.lastSeenAt) : "unknown"}</>}</dd>
      <dt>Instrument master</dt><dd>{r.instrumentMaster.loadedAt ? <>loaded {formatIst(r.instrumentMaster.loadedAt)} · {r.instrumentMaster.instruments ?? "?"} instruments · {r.instrumentMaster.indices ?? "?"} indices</> : <span className="muted">not loaded</span>}</dd>
      <dt>Last generation</dt><dd>{r.generation.lastPublished ? <><code>{r.generation.lastPublished}</code> {r.generation.lastPublishedAt ? formatIst(r.generation.lastPublishedAt) : ""}</> : <span className="muted">none published</span>}{r.generation.lastNotPublishedReason ? <span className="xs muted"> · last not published: {r.generation.lastNotPublishedReason}</span> : null}</dd>
      {r.missing.length > 0 && <><dt>Still needed</dt><dd><ul className="small bullets">{r.missing.map((m) => <li key={m}>{m}</li>)}</ul></dd></>}
    </dl>
  );
}
function Quote({ p }: { p: ProviderRow }) {
  const q = p.latestQuote;
  if (p.domain !== "PRICES") return null;
  return (
    <div data-testid="latest-quote">
      <h3 className="small">Latest quote</h3>
      {!q ? <p className="small muted">No valid quote is published, so none is shown. Nothing is estimated.</p> : (
        <dl className="kv stack">
          <dt>Instrument</dt><dd><b>{q.key}</b> <DataLabelBadge value={q.label} /></dd>
          <dt>Last price</dt><dd className="num">{q.price}</dd>
          <dt>Exchange (source) time</dt><dd>{formatIst(q.exchangeTimestamp)}</dd>
          <dt>Ingested at</dt><dd>{formatIst(q.ingestedAt)}</dd>
          <dt>Age of the quote</dt><dd className="num">{age(q.ageSeconds)}</dd>
          <dt>Declared source</dt><dd>{q.source ? <code>{q.source}</code> : <span className="muted">none</span>}</dd>
        </dl>
      )}
      {p.quoteFields ? <p className="small" data-testid="quote-fields"><b>Provided:</b> {p.quoteFields.available.join(", ") || "none"} · <b>Not provided:</b> {p.quoteFields.unavailable.join(", ") || "none"} <span className="muted">(across {p.quoteFields.instruments} instruments; an unavailable field is never filled in)</span></p> : null}
    </div>
  );
}
function Detail({ p, onClose }: { p: ProviderRow; onClose: () => void }) {
  return (
    <Section id="pv-d" title={p.name} aside={<Button onClick={onClose}>Close</Button>}>
      <div data-testid="provider-detail" className="grid">
        <dl className="kv stack">
          <dt>Domain</dt><dd>{label(p.domain)}</dd><dt>Origin</dt><dd>{label(p.origin)}</dd>
          <dt>Label</dt><dd><DataLabelBadge value={p.label} /> <span className="xs muted">{LABEL_TEXT[p.label]}</span></dd>
          <dt>Connection</dt><dd>{CONNECTION[p.connection]}</dd>
          <dt>Verification</dt><dd><b>{EVIDENCE[p.evidence]}</b><span className="xs muted"> · {p.evidenceNote}</span></dd>
          <dt>Credentials</dt><dd>{p.credentials.length === 0 ? <span className="muted">none required</span> : p.credentials.map((c) => <span key={c.env} className="xs mr-2.5"><code>{c.env}</code> {c.state === "set" ? "set" : <b>not set</b>}</span>)}<span className="xs muted"> (names and presence only; values are never shown)</span></dd>
          <dt>Rate limit</dt><dd>{p.rateLimit}</dd>
          <dt>Documentation</dt><dd>{p.docUrl ? <a href={p.docUrl} target="_blank" rel="noopener noreferrer">{p.docUrl}</a> : <span className="muted">owner-supplied file, no provider</span>}</dd>
        </dl>
        <div className="grid g2">
          <div><h3 className="small">Supplies</h3><ul className="small bullets">{p.fields.map((f) => <li key={f}>{f}</li>)}</ul></div>
          <div><h3 className="small">Does not supply / limits</h3><ul className="small bullets">{p.limitations.map((f) => <li key={f}>{f}</li>)}</ul></div>
        </div>
        {(p.domain === "PRICES" || p.domain === "INSTRUMENTS" || p.runtime) && <Runtime p={p} />}
        <Quote p={p} />
        {p.notes.length > 0 && <Banner label="NOTE"><span>{p.notes.join(" ")}</span></Banner>}
        <DataTable wide caption="Feeds" rows={p.feeds} rowKey={(f) => f.kind} columns={[
          { key: "k", header: "Feed", render: (f) => <><b>{f.kind}</b> <span className="xs muted">{f.file}</span></> }, { key: "l", header: "Label", render: (f) => <DataLabelBadge value={f.label} /> },
          { key: "s", header: "Status", render: (f) => <>{label(f.status)}{f.code ? <span className="xs muted"> · {f.code}</span> : null}</> }, { key: "src", header: "Declared source", render: (f) => (f.source ? <code>{f.source}</code> : <span className="muted">none</span>) },
          { key: "a", header: "Source time", render: (f) => (f.asOf ? <span className="xs">{formatIst(f.asOf)}</span> : <span className="muted">none</span>) }, { key: "g", header: "Age", align: "right", render: (f) => <span className="num">{age(f.ageSeconds)}</span> },
          { key: "n", header: "Entries", align: "right", render: (f) => (f.entries === null ? <span className="muted">none</span> : <span className="num">{f.entries}</span>) },
        ]} />
        {p.lastPass && <p className="small">Last exporter pass: {p.lastPass.outcome} at {formatIst(p.lastPass.at)}{p.lastPass.reason ? ` (${p.lastPass.reason})` : ""}{p.consecutiveFailures ? `, ${p.consecutiveFailures} consecutive failures` : ""}.</p>}
      </div>
    </Section>
  );
}

/**
 * Data Providers: what every external data source can supply, what it cannot, whether credentials are present (never their values), whether a source is connected, its newest source timestamp and age, and whether the values it supplies are
 * LIVE, DELAYED, FIXTURE or UNAVAILABLE. Read-only evidence from files the platform already holds; it makes no request to any provider and approves nothing. A FIXTURE is never shown as LIVE, and a provider is never shown fresher than its stalest feed.
 */
export function DataProvidersScreen() {
  const q = useDataProviders(), d = q.data, [open, setOpen] = useState<string | null>(null);
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: !!d && d.providers.length === 0, privateRoute: false });
  const sel = d?.providers.find((p) => p.id === open) ?? null;
  return (
    <>
      <PageHead eyebrow="Research workspace" title="Data providers" subtitle="Every data source TWINS can use: what it supplies, its connection and how fresh it is." status={<span className="badge b-neutral">Read-only</span>} actions={<Link className="btn" href="/integrations">Integration Hub</Link>}><p>Where TWINS data comes from, how fresh it is, and what it can and cannot tell you. Paper trading only; nothing here places or approves anything.</p></PageHead>
      <div className="grid">
        <Banner tone="info" label="TRUTH">A value is labelled LIVE only when its file declares a real provider source and is inside that source's freshness window. Fixture, test and unrecognised sources are FIXTURE. Missing or expired data is UNAVAILABLE and dependent decisions must not rely on it.</Banner>
        <Split wideSide sideLabel="Provider detail" side={sel ? <Detail p={sel} onClose={() => setOpen(null)} /> : <Section id="pv-0" title="Provider detail"><p className="small muted m-0">Choose Details on a provider to see its feeds, credentials (presence only), freshness and notes here.</p></Section>}>
          <Section id="pv-s" title="Summary" aside={<span className="inline-row"><LoadedAt updatedAt={q.dataUpdatedAt} /><Button onClick={() => void q.refetch()}>Refresh</Button></span>}>
          <DataRegion state={state} what="provider status" emptyHint="No provider is declared." onRetry={() => void q.refetch()}>
            {d && (
              <>
                <div data-testid="provider-counts" className="mb-4"><KeyFigures label="Providers by data label">{(["LIVE", "DELAYED", "FIXTURE", "UNAVAILABLE"] as const).map((k) => <Stat icon="bars" tone="grey" key={k} label={k} value={<span className="num">{d.counts[k]}</span>} />)}</KeyFigures></div>
                <DataTable wide caption="Data providers" rows={d.providers} rowKey={(p) => p.id} columns={[
                  { key: "n", header: "Provider", wrap: true, render: (p) => <><b>{p.name}</b><span className="xs muted only-phone"> · {label(p.domain)}</span></> }, { key: "d", header: "Domain", hideOnMobile: true, render: (p) => label(p.domain) },
                  { key: "l", header: "Values are", render: (p) => <DataLabelBadge value={p.label} /> }, { key: "c", header: "Connection", render: (p) => CONNECTION[p.connection] },
                  { key: "cr", header: "Credentials", hideOnMobile: true, render: (p) => (p.configuration === "CREDENTIALS_MISSING" ? <b>missing</b> : p.configuration === "CONFIGURED" ? "present" : p.configuration === "OWNER_FILE" ? "owner file" : "none needed") },
                  { key: "t", header: "Source time", hideOnMobile: true, render: (p) => (p.lastSourceTimestamp ? <span className="xs">{formatIst(p.lastSourceTimestamp)}</span> : <span className="muted">none</span>) },
                  { key: "q", header: "Latest quote", hideOnMobile: true, render: (p) => (p.latestQuote ? <span className="num">{p.latestQuote.key} {p.latestQuote.price}</span> : <span className="muted">none</span>) },
                  { key: "a", header: "Data age", align: "right", render: (p) => <span className="num">{age(p.dataAgeSeconds)}</span> },
                  { key: "e", header: "Verification", hideOnMobile: true, render: (p) => <span className="xs">{EVIDENCE[p.evidence]}</span> },
                  { key: "x", header: "Details", render: (p) => <Button onClick={() => setOpen(p.id)} aria-label={`Show details for ${p.name}`}>Details</Button> },
                ]} />
              </>
            )}
          </DataRegion>
        </Section>
        </Split>
      </div>
    </>
  );
}
