"use client";
/**
 * Integrations · Providers (terminal). Same data as the classic Data Providers screen (src/components/providers/DataProvidersScreen.tsx, `useDataProviders`): every data source, what it
 * supplies and does not, credential PRESENCE (never a value), connection, source time, data age and the LIVE / DELAYED / FIXTURE / UNAVAILABLE label exactly as the server assigned it.
 * Read-only: it makes no request to a provider and approves nothing.
 */
import Link from "next/link";
import { useState } from "react";
import { useDataProviders } from "@/api/providerHooks";
import type { ProviderRow } from "@/api/providerTypes";
import { formatIst } from "@/lib/format";
import { label } from "@/components/desk/parts";
import { Async, Badge, Button, Callout, DataTable, Drawer, EmptyState, Freshness, KeyValue, Panel, SearchInput, Tabs, Toolbar, type Tone } from "@/ds/components";
import { ageText } from "./parts";

const LABEL_TEXT: Record<string, string> = {
  LIVE: "From a registered real provider source and inside its freshness window. This says nothing about the connection beyond what the evidence column shows.",
  DELAYED: "From a real provider source (or an owner-supplied file) but older than its freshness window.",
  FIXTURE: "Synthetic, test or unrecognised source: never treated as a market.",
  UNAVAILABLE: "Missing, expired, unreadable or not yet received. Dependent decisions must not rely on it.",
};
const LABEL_TONE: Record<string, Tone> = { LIVE: "ok", DELAYED: "warn", FIXTURE: "info", UNAVAILABLE: "off" };
export const DataLabel = ({ value }: { value: string }) => <span title={LABEL_TEXT[value] ?? value}><Badge tone={LABEL_TONE[value] ?? "off"}>{value}</Badge></span>;
const EVIDENCE: Record<string, string> = { NOT_VERIFIED: "not verified", CODE_AND_TESTS_ONLY: "code and tests only", REAL_RESPONSE_SEEN: "a real response was seen", REAL_DATA_VERIFIED: "real data verified" };
const CONNECTION: Record<string, string> = { CONNECTED: "Connected", PARTIAL: "Partly connected", STALE: "Stale", INVALID: "Invalid data", NEVER_CONNECTED: "Never connected", NOT_CONFIGURED: "Not configured" };
const STATE_TEXT: Record<string, string> = { CREDENTIALS_MISSING: "Credentials missing", TOKEN_MISSING: "Daily token missing", TOKEN_UNSAFE: "Token file unsafe", TOKEN_EXPIRED: "Daily token expired", PLAN_RESTRICTED: "Plan does not include market data", READY_UNVERIFIED: "Ready, not yet connected", AUTH_FAILED: "Authentication failed", CONNECTED: "Connected", DEGRADED: "Degraded", STOPPED: "Stopped" };
const CREDS: Record<string, string> = { CREDENTIALS_MISSING: "missing", CONFIGURED: "present", OWNER_FILE: "owner file" };
type Lab = "all" | "LIVE" | "DELAYED" | "FIXTURE" | "UNAVAILABLE";

function Detail({ p }: { p: ProviderRow }) {
  const r = p.runtime, q = p.latestQuote;
  return (
    <>
      <KeyValue rows={[
        ["Domain", label(p.domain)], ["Origin", label(p.origin)], ["Values are", <span key="l" className="ds-status"><DataLabel value={p.label} /><span className="ds-muted ds-small">{LABEL_TEXT[p.label]}</span></span>],
        ["Connection", CONNECTION[p.connection] ?? p.connection], ["Verification", <span key="v"><strong>{EVIDENCE[p.evidence]}</strong><span className="ds-muted"> · {p.evidenceNote}</span></span>],
        ["Credentials", p.credentials.length === 0 ? <span key="c" className="ds-muted">none required</span> : <span key="c">{p.credentials.map((c) => <span key={c.env} className="int-cred"><span className="ds-mono">{c.env}</span> {c.state === "set" ? "set" : <strong>not set</strong>}</span>)}<span className="ds-muted ds-xsmall"> (names and presence only; values are never shown)</span></span>],
        ["Rate limit", p.rateLimit], ["Documentation", p.docUrl ? <a key="d" href={p.docUrl} target="_blank" rel="noopener noreferrer">{p.docUrl}</a> : <span key="d" className="ds-muted">owner-supplied file, no provider</span>],
      ]} />
      <Panel title="Supplies and limits">
        <div className="int-two">
          <div><h3 className="int-h3">Supplies</h3><ul className="int-steps">{p.fields.map((f) => <li key={f}>{f}</li>)}</ul></div>
          <div><h3 className="int-h3">Does not supply / limits</h3><ul className="int-steps">{p.limitations.map((f) => <li key={f}>{f}</li>)}</ul></div>
        </div>
      </Panel>
      {(p.domain === "PRICES" || p.domain === "INSTRUMENTS" || r) && (
        <Panel title="Connection process">
          {!r ? <p className="ds-muted ds-small" data-testid="runtime-none">No connection process has recorded a status for this provider, so its connection state is unknown (not assumed).</p> : (
            <div data-testid="runtime-status"><KeyValue rows={[
              ["Connection process says", <span key="s"><strong>{STATE_TEXT[r.state] ?? r.state}</strong> <span className="ds-muted ds-xsmall">recorded {formatIst(r.updatedAt)} · {ageText(r.ageSeconds)} ago</span></span>],
              ["Last success", r.lastSuccessAt ? formatIst(r.lastSuccessAt) : <span key="n" className="ds-muted">never</span>],
              ["Last error", r.lastErrorCode ? <span key="e"><span className="ds-mono">{r.lastErrorCode}</span> <span className="ds-muted ds-xsmall">{r.lastErrorAt ? formatIst(r.lastErrorAt) : ""} · {r.consecutiveFailures} in a row</span></span> : <span key="e" className="ds-muted">none recorded</span>],
              ["Rate limiting", r.rateLimit.count === 0 ? <span key="r" className="ds-muted">none seen</span> : `${r.rateLimit.count} time${r.rateLimit.count === 1 ? "" : "s"}, last ${r.rateLimit.lastSeenAt ? formatIst(r.rateLimit.lastSeenAt) : "unknown"}`],
              ["Instrument master", r.instrumentMaster.loadedAt ? `loaded ${formatIst(r.instrumentMaster.loadedAt)} · ${r.instrumentMaster.instruments ?? "?"} instruments · ${r.instrumentMaster.indices ?? "?"} indices` : <span key="i" className="ds-muted">not loaded</span>],
              ["Last generation", <span key="g">{r.generation.lastPublished ? <><span className="ds-mono">{r.generation.lastPublished}</span> {r.generation.lastPublishedAt ? formatIst(r.generation.lastPublishedAt) : ""}</> : <span className="ds-muted">none published</span>}{r.generation.lastNotPublishedReason ? <span className="ds-muted ds-xsmall"> · last not published: {r.generation.lastNotPublishedReason}</span> : null}</span>],
              ...(r.missing.length > 0 ? [["Still needed", <ul key="m" className="int-steps">{r.missing.map((x) => <li key={x}>{x}</li>)}</ul>] as [string, React.ReactNode]] : []),
            ]} /></div>
          )}
        </Panel>
      )}
      {p.domain === "PRICES" && (
        <Panel title="Latest quote">
          <div data-testid="latest-quote">
            {!q ? <p className="ds-muted ds-small">No valid quote is published, so none is shown. Nothing is estimated.</p> : <KeyValue rows={[
              ["Instrument", <span key="i" className="ds-status"><strong>{q.key}</strong><DataLabel value={q.label} /></span>], ["Last price", <span key="p" className="ds-num">{q.price}</span>],
              ["Exchange (source) time", formatIst(q.exchangeTimestamp)], ["Ingested at", formatIst(q.ingestedAt)], ["Age of the quote", ageText(q.ageSeconds)], ["Declared source", q.source ? <span key="s" className="ds-mono">{q.source}</span> : <span key="s" className="ds-muted">none</span>],
            ]} />}
            {p.quoteFields && <p className="ds-small ds-mt-2" data-testid="quote-fields"><strong>Provided:</strong> {p.quoteFields.available.join(", ") || "none"} · <strong>Not provided:</strong> {p.quoteFields.unavailable.join(", ") || "none"} <span className="ds-muted">(across {p.quoteFields.instruments} instruments; an unavailable field is never filled in)</span></p>}
          </div>
        </Panel>
      )}
      <Panel title="Feeds" flush>
        <DataTable caption="Feeds" rows={p.feeds} rowKey={(f) => f.kind} empty={<EmptyState title="No feed is declared for this provider" />} columns={[
          { key: "k", header: "Feed", render: (f) => <><strong>{f.kind}</strong> <span className="ds-muted ds-xsmall">{f.file}</span></> },
          { key: "l", header: "Label", render: (f) => <DataLabel value={f.label} /> },
          { key: "s", header: "Status", render: (f) => <>{label(f.status)}{f.code ? <span className="ds-muted ds-xsmall"> · {f.code}</span> : null}</> },
          { key: "src", header: "Declared source", render: (f) => (f.source ? <span className="ds-mono">{f.source}</span> : <span className="ds-muted">none</span>) },
          { key: "a", header: "Source time", render: (f) => (f.asOf ? <span className="ds-xsmall">{formatIst(f.asOf)}</span> : <span className="ds-muted">none</span>) },
          { key: "g", header: "Age", num: true, render: (f) => ageText(f.ageSeconds) },
          { key: "n", header: "Entries", num: true, render: (f) => (f.entries === null ? "none" : f.entries) },
        ]} />
        {p.lastPass && <p className="int-pad ds-small">Last exporter pass: {p.lastPass.outcome} at {formatIst(p.lastPass.at)}{p.lastPass.reason ? ` (${p.lastPass.reason})` : ""}{p.consecutiveFailures ? `, ${p.consecutiveFailures} consecutive failures` : ""}.</p>}
      </Panel>
      {p.notes.length > 0 && <Callout tone="warn">{p.notes.join(" ")}</Callout>}
    </>
  );
}

export function ProvidersTab() {
  const q = useDataProviders(), [open, setOpen] = useState<string | null>(null), [lab, setLab] = useState<Lab>("all"), [text, setText] = useState("");
  const d = q.data, needle = text.trim().toLowerCase(), sel = d?.providers.find((p) => p.id === open) ?? null;
  return (
    <div className="int-stack">
      <Callout>A value is labelled LIVE only when its file declares a real provider source and is inside that source&apos;s freshness window. Fixture, test and unrecognised sources are FIXTURE. Missing or expired data is UNAVAILABLE and dependent decisions must not rely on it. Read-only.</Callout>
      <Async q={q} isEmpty={(x) => x.providers.length === 0} empty={<EmptyState title="No provider is declared" />}>{(x) => {
        const shown = x.providers.filter((p) => (lab === "all" || p.label === lab) && (!needle || `${p.name} ${p.domain}`.toLowerCase().includes(needle)));
        return (
          <Panel title="Data providers" meta={<Freshness at={x.generatedAt} staleAfterSec={120} />} actions={<Toolbar><Link className="ds-btn ds-btn-sm" href="/integrations">Integration hub</Link><Button size="sm" onClick={() => void q.refetch()}>Refresh</Button></Toolbar>} flush>
            <div className="int-pad int-stack">
              <div data-testid="provider-counts"><Tabs label="Providers by data label" value={lab} onChange={setLab} tabs={[{ id: "all", label: "All providers", count: x.providers.length }, ...(["LIVE", "DELAYED", "FIXTURE", "UNAVAILABLE"] as const).map((k) => ({ id: k, label: k, count: x.counts[k] }))]} /></div>
              <SearchInput label="Search providers" value={text} onChange={(e) => setText(e.target.value)} />
            </div>
            <DataTable caption="Data providers" rows={shown} rowKey={(p) => p.id} onOpen={(p) => setOpen(p.id)} selected={open} empty={<EmptyState title="No provider matches" />} columns={[
              { key: "n", header: "Provider", render: (p) => <strong>{p.name}</strong>, sort: (p) => p.name },
              { key: "d", header: "Domain", render: (p) => label(p.domain), sort: (p) => p.domain },
              { key: "l", header: "Values are", render: (p) => <DataLabel value={p.label} />, sort: (p) => p.label },
              { key: "c", header: "Connection", render: (p) => CONNECTION[p.connection] ?? p.connection },
              { key: "cr", header: "Credentials", render: (p) => (p.configuration === "CREDENTIALS_MISSING" ? <strong>missing</strong> : CREDS[p.configuration] ?? "none needed") },
              { key: "t", header: "Source time", render: (p) => (p.lastSourceTimestamp ? <span className="ds-xsmall">{formatIst(p.lastSourceTimestamp)}</span> : <span className="ds-muted">none</span>) },
              { key: "q", header: "Latest quote", render: (p) => (p.latestQuote ? <span className="ds-num">{p.latestQuote.key} {p.latestQuote.price}</span> : <span className="ds-muted">none</span>) },
              { key: "a", header: "Data age", num: true, render: (p) => ageText(p.dataAgeSeconds), sort: (p) => p.dataAgeSeconds },
              { key: "e", header: "Verification", render: (p) => <span className="ds-xsmall">{EVIDENCE[p.evidence]}</span> },
              { key: "x", header: "Details", render: (p) => <Button size="sm" onClick={(e) => { e.stopPropagation(); setOpen(p.id); }} aria-label={`Show details for ${p.name}`}>Details</Button> },
            ]} />
          </Panel>
        );
      }}</Async>
      <Drawer open={!!sel} title={sel ? sel.name : ""} onClose={() => setOpen(null)} footer={sel?.docUrl ? <a className="ds-btn" href={sel.docUrl} target="_blank" rel="noopener noreferrer">Provider documentation</a> : undefined}>
        {sel && <div data-testid="provider-detail"><Detail p={sel} /></div>}
      </Drawer>
    </div>
  );
}
