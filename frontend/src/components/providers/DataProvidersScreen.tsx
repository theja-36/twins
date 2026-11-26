"use client";
import Link from "next/link";
import { useState } from "react";
import { useDataProviders } from "@/api/providerHooks";
import type { ProviderRow } from "@/api/providerTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Button, PageHead } from "@/ui/primitives";
import { FilterTabs, KV2, MasterDetail, Note, RefToolbar, ReviewPanel, RSection, SearchBox, revealDetail } from "@/ui/reference";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { LoadedAt, label } from "@/components/desk/parts";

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
    <ReviewPanel kind="Provider Review" label={`Provider review: ${p.name}`} testId="provider-detail" onBack={onClose} backLabel="Close the provider" status={<DataLabelBadge value={p.label} />} title={p.name} meta={<><span>{label(p.domain)}</span><span>{label(p.origin)}</span></>}
      footer={<div className="ractrow"><Button onClick={onClose}>Close</Button>{p.docUrl ? <a className="btn rinfo" href={p.docUrl} target="_blank" rel="noopener noreferrer">Provider documentation</a> : null}</div>}>
      <RSection n={1} icon="plug" title="Provider overview" id="pv-d" as="h3">
        <KV2 label="Provider overview" cols={1} items={[["Domain", label(p.domain)], ["Origin", label(p.origin)], ["Label", <span key="l"><DataLabelBadge value={p.label} /> <span className="xs muted">{LABEL_TEXT[p.label]}</span></span>], ["Connection", CONNECTION[p.connection] ?? p.connection],
          ["Verification", <span key="v"><b>{EVIDENCE[p.evidence]}</b><span className="xs muted"> · {p.evidenceNote}</span></span>],
          ["Credentials", <span key="c">{p.credentials.length === 0 ? <span className="muted">none required</span> : p.credentials.map((c) => <span key={c.env} className="xs mr-2.5"><code>{c.env}</code> {c.state === "set" ? "set" : <b>not set</b>}</span>)}<span className="xs muted"> (names and presence only; values are never shown)</span></span>],
          ["Rate limit", p.rateLimit], ["Documentation", p.docUrl ? <a key="d" href={p.docUrl} target="_blank" rel="noopener noreferrer">{p.docUrl}</a> : <span key="d" className="muted">owner-supplied file, no provider</span>]]} />
      </RSection>
      <RSection n={2} icon="list" title="Supplies and limits" as="h3">
        <div className="grid g2"><div><h4 className="small m-0">Supplies</h4><ul className="small bullets">{p.fields.map((f) => <li key={f}>{f}</li>)}</ul></div><div><h4 className="small m-0">Does not supply / limits</h4><ul className="small bullets">{p.limitations.map((f) => <li key={f}>{f}</li>)}</ul></div></div>
      </RSection>
      {(p.domain === "PRICES" || p.domain === "INSTRUMENTS" || p.runtime) && <RSection n={3} icon="server" title="Connection process" as="h3"><Runtime p={p} /></RSection>}
      {p.domain === "PRICES" && <RSection n={4} icon="trend" title="Latest quote" as="h3"><Quote p={p} /></RSection>}
      <RSection n={5} icon="source" title="Feeds" as="h3">
        <DataTable wide caption="Feeds" rows={p.feeds} rowKey={(f) => f.kind} columns={[
          { key: "k", header: "Feed", render: (f) => <><b>{f.kind}</b> <span className="xs muted">{f.file}</span></> }, { key: "l", header: "Label", render: (f) => <DataLabelBadge value={f.label} /> },
          { key: "s", header: "Status", render: (f) => <>{label(f.status)}{f.code ? <span className="xs muted"> · {f.code}</span> : null}</> }, { key: "src", header: "Declared source", render: (f) => (f.source ? <code>{f.source}</code> : <span className="muted">none</span>) },
          { key: "a", header: "Source time", render: (f) => (f.asOf ? <span className="xs">{formatIst(f.asOf)}</span> : <span className="muted">none</span>) }, { key: "g", header: "Age", align: "right", render: (f) => <span className="num">{age(f.ageSeconds)}</span> },
          { key: "n", header: "Entries", align: "right", render: (f) => (f.entries === null ? <span className="muted">none</span> : <span className="num">{f.entries}</span>) },
        ]} />
        {p.lastPass && <p className="small m-0">Last exporter pass: {p.lastPass.outcome} at {formatIst(p.lastPass.at)}{p.lastPass.reason ? ` (${p.lastPass.reason})` : ""}{p.consecutiveFailures ? `, ${p.consecutiveFailures} consecutive failures` : ""}.</p>}
        {p.notes.length > 0 && <Note tone="pending">{p.notes.join(" ")}</Note>}
      </RSection>
    </ReviewPanel>
  );
}

/**
 * Data Providers: what every external data source can supply, what it cannot, whether credentials are present (never their values), whether a source is connected, its newest source timestamp and age, and whether the values it supplies are
 * LIVE, DELAYED, FIXTURE or UNAVAILABLE. Read-only evidence from files the platform already holds; it makes no request to any provider and approves nothing. A FIXTURE is never shown as LIVE, and a provider is never shown fresher than its stalest feed.
 */
export function DataProvidersScreen() {
  const q = useDataProviders(), d = q.data, [open, setOpen] = useState<string | null>(null);
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: !!d && d.providers.length === 0, privateRoute: false });
  const sel = d?.providers.find((p) => p.id === open) ?? null, [lab, setLab] = useState<string>("all"), [text, setText] = useState(""), needle = text.trim().toLowerCase();
  const shown = (d?.providers ?? []).filter((p) => (lab === "all" || p.label === lab) && (!needle || `${p.name} ${p.domain}`.toLowerCase().includes(needle)));
  return (
    <>
      <PageHead eyebrow="Research workspace" title="Data providers" subtitle="Every data source TWINS can use: what it supplies, its connection and how fresh it is." status={<span className="badge b-neutral">Read-only</span>} actions={<Link className="btn" href="/integrations">Integration Hub</Link>}><p>Where TWINS data comes from, how fresh it is, and what it can and cannot tell you. Paper trading only; nothing here places or approves anything.</p></PageHead>
      <RefToolbar label="Provider filters" tabs={<div data-testid="provider-counts"><FilterTabs label="Providers by data label" value={lab} onChange={(v) => setLab(v)} items={[{ id: "all", label: "All providers", count: d ? d.providers.length : null },
        ...(["LIVE", "DELAYED", "FIXTURE", "UNAVAILABLE"] as const).map((k) => ({ id: k, label: k, count: d ? d.counts[k] : null, tone: (k === "LIVE" ? "ok" : k === "DELAYED" ? "pending" : k === "FIXTURE" ? "info" : "bad") as "ok" | "pending" | "info" | "bad" }))]} /></div>}>
        <SearchBox id="pv-q" label="Search providers" placeholder="Search providers…" value={text} onChange={setText} />
        <Button onClick={() => void q.refetch()}>Refresh</Button>
      </RefToolbar>
      <div className="grid">
        <Note tone="info" icon="info">A value is labelled LIVE only when its file declares a real provider source and is inside that source's freshness window. Fixture, test and unrecognised sources are FIXTURE. Missing or expired data is UNAVAILABLE and dependent decisions must not rely on it.</Note>
        <DataRegion state={state} what="provider status" emptyHint="No provider is declared." onRetry={() => void q.refetch()}>
          {d && <MasterDetail wide listLabel="Data providers" detailId="pv-review" list={
            <RSection n={1} icon="plug" title="Providers" id="pv-s" className="page-block" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
              {shown.length === 0 ? <p className="small muted m-0" role="status">No provider matches.</p> : <DataTable wide caption="Data providers" rows={shown} rowKey={(p) => p.id} selectedKey={open ?? undefined} columns={[
                { key: "n", header: "Provider", wrap: true, render: (p) => <><b>{p.name}</b><span className="xs muted only-phone"> · {label(p.domain)}</span></> }, 
{ key: "x", header: "Details", render: (p) => <Button onClick={() => { setOpen(p.id); revealDetail("pv-review"); }} aria-label={`Show details for ${p.name}`}>Details</Button> },
                { key: "d", header: "Domain", hideOnMobile: true, render: (p) => label(p.domain) },
                { key: "l", header: "Values are", render: (p) => <DataLabelBadge value={p.label} /> }, { key: "c", header: "Connection", render: (p) => CONNECTION[p.connection] },
                { key: "cr", header: "Credentials", hideOnMobile: true, render: (p) => (p.configuration === "CREDENTIALS_MISSING" ? <b>missing</b> : p.configuration === "CONFIGURED" ? "present" : p.configuration === "OWNER_FILE" ? "owner file" : "none needed") },
                { key: "t", header: "Source time", hideOnMobile: true, render: (p) => (p.lastSourceTimestamp ? <span className="xs">{formatIst(p.lastSourceTimestamp)}</span> : <span className="muted">none</span>) },
                { key: "q", header: "Latest quote", hideOnMobile: true, render: (p) => (p.latestQuote ? <span className="num">{p.latestQuote.key} {p.latestQuote.price}</span> : <span className="muted">none</span>) },
                { key: "a", header: "Data age", align: "right", render: (p) => <span className="num">{age(p.dataAgeSeconds)}</span> },
                { key: "e", header: "Verification", hideOnMobile: true, render: (p) => <span className="xs">{EVIDENCE[p.evidence]}</span> },
              ]} />}
            </RSection>
          } detail={sel ? <Detail p={sel} onClose={() => setOpen(null)} /> : <p className="rempty" id="pv-0">Choose Details on a provider to see its feeds, credentials (presence only), freshness and notes here.</p>} />}
        </DataRegion>
      </div>
    </>
  );
}
