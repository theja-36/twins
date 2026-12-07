"use client";
/**
 * ADMIN · Connections (paths /integrations, /integrations?view=all, /providers, /admin/data-sources, /admin/news-approvals, /quant/data). Rebuilt on the owner's feedback (5 Dec 2026):
 *  - /integrations: ONE page with one card per thing the owner connects (the market-data source choice, then Kite, Upstox, Dhan, Telegram, the AI provider, e-mail, news and RSS sources;
 *    ConnectCards.tsx), each with a status chip,
 *    its purpose in one line, its last activity and one button that starts the real connect flow. Below them, a short list of the deeper pages.
 *  - /integrations?view=all: every connection on the owner's account with its key, test, on/off, history and "Add a connection" (the shared Integration Hub panel), plus what needs
 *    attention and every account's connections by provider.
 *  - /providers (market-data feeds), /admin/data-sources (incoming data), /admin/news-approvals (all approvals) and /quant/data (research data, which now also holds the shared
 *    datasets and the options coverage) are secondary pages, each opening with its key figures and a link back to Connections.
 * The Integration Experts and Marketplace review pages were removed from the admin interface (ADMIN_SCREEN_AUDIT.md); their API routes are unchanged.
 * Writes go only through the existing hooks and each one is confirmed in a dialog that says what happens and what it may cost. A paid call (an Apify collection) or a crawl never starts
 * without that confirmation. Secrets never appear: credentials are write-only. Test data is labelled; a failed read is never shown as zero.
 */
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";

import type { PublicUser } from "@twins/api-contracts";
import { useDataProviders } from "@/api/providerHooks";
import type { ProviderRow } from "@/api/providerTypes";
import { useAdminDataSources } from "@/api/adminHooks";
import { useIntegrationInstances } from "@/api/integrationHooks";
import type { IntegrationInstanceT } from "@/api/integrationTypes";
import { useOpsProviders } from "@/api/opsHooks";
import { ApiError } from "@/state/dataState";
import { newsCode, newsError, useAdminNewsApprovals, useNewsAction, useNewsSources, type AdminNewsApprovalT, type NewsSourceT } from "@/api/newsHooks";
import { useAdminDecideWebRules, useAdminWebRules, useWebCrawl, useWebGovernance, useWebSources, webCode, webError, type AdminWebRuleT, type WebSourceRowT } from "@/api/webHooks";
import { useDataCentre, useOptionCoverage, usePlatformData } from "@/api/quantIntelHooks";
import { useQuantDatasets } from "@/api/quantHooks";
import { formatIst, formatQty } from "@/lib/format";
import { Badge, Button, Card, Dialog, Empty, Freshness, KeyValue, Notice, Region, Sheet, Table, TextField, type Tone } from "@/design/ui";
import { DataFlowArt } from "@/design/art";
import { ConsolePage, Fig, Report, Summary } from "./console";
import { IntegrationsPanel } from "../shared/Integrations";
import { attemptKey, mayOpen, words } from "../shared/parts";
import { ConnectionCards, Confirm, DecideApproval } from "./ConnectCards";

const BACK = { href: "/integrations", label: "Connections" };
/** The deeper pages, listed under the cards. */
const DEEPER: Array<{ href: string; path: string; label: string; what: string }> = [
  { href: "/integrations?view=all", path: "/integrations", label: "All connections and keys", what: "Every connection with its key, test, on/off switch and history; add a broker, data or news connection." },
  { href: "/admin/news-approvals", path: "/admin/news-approvals", label: "All approvals", what: "News licences, paid Apify actors and website rules waiting for you, and what was decided." },
  { href: "/admin/data-sources", path: "/admin/data-sources", label: "Incoming data", what: "Whether Telegram, news feeds and websites are delivering, with Collect now and Crawl now." },
  { href: "/providers", path: "/providers", label: "Market-data feeds", what: "Each market-data source: real, delayed or test data, and how fresh it is." },
  { href: "/quant/data", path: "/quant/data", label: "Research data", what: "Historical bars, instruments, fees, shared datasets and options coverage used by research." },
];
const TITLE: Record<string, [string, string]> = {
  "/integrations": ["Connections", "What TWINS connects to. Each card says whether it works, what it is for, when it last did something, and the one thing to do next."],
  all: ["All connections and keys", "Every connection on your account: its key (write-only), test, on/off switch and history. Add a connection here."],
  "/providers": ["Market-data feeds", "Each market-data source: what it supplies, whether it is reachable, how fresh its data is and what it cannot do."],
  "/admin/data-sources": ["Incoming data", "Where TWINS's information comes in (Telegram, news feeds, websites): whether it is arriving, and what to do when it is not."],
  "/admin/news-approvals": ["Approvals", "Requests that wait for an administrator: news licences, paid Apify actors and website extraction rules."],
  "/quant/data": ["Research data", "Historical data available to research: providers, instruments, fees, shared datasets and options coverage."],
};

export function ConnectionsScreen({ user, path }: { user: PublicUser; path: string }) {
  const sp = useSearchParams(), all = path === "/integrations" && sp?.get("view") === "all", key = all ? "all" : TITLE[path] ? path : "/integrations", [title, sub] = TITLE[key] ?? ["Connections", ""];
  return (
    <ConsolePage path={path} title={title} purpose={sub} {...(key !== "/integrations" ? { back: BACK } : {})}>
      {key === "/integrations" ? <Overview user={user} /> : key === "all" ? <AllConnections user={user} /> : <><Figures path={path} /><Body path={path} /></>}
    </ConsolePage>
  );
}

function Overview({ user }: { user: PublicUser }) {
  return (<>
    <ConnectionCards />
    <Report title="Deeper pages" note="For the rare day something needs more than the card above. Each opens its own page.">
      <ul className="cs-needs" aria-label="Deeper connection pages">{DEEPER.filter((m) => mayOpen(user.role, m.path)).map((m) => (
        <li key={m.href}><div className="cs-need-main"><div className="cs-need-title"><Link href={m.href}>{m.label}</Link></div><div className="cs-need-sub">{m.what}</div></div></li>
      ))}</ul>
    </Report>
  </>);
}

function AllConnections({ user }: { user: PublicUser }) {
  return (<>
    <NeedsYou />
    <IntegrationsPanel role={user.role} />
    <AllAccounts />
  </>);
}

function Body({ path }: { path: string }) {
  switch (path) {
    case "/providers": return <Providers />;
    case "/admin/data-sources": return <DataSources />;
    case "/admin/news-approvals": return <Approvals />;
    case "/quant/data": return <><DataCentre /><Datasets /><OptionsCoverage /></>;
    default: return null;
  }
}

/* ── key figures (one row per secondary page, directly under the header) ── */
type Q = { isLoading: boolean; error: unknown };
/** Why a figure has no value: still loading, not for this role, or the read failed. Never a number. */
const why = (q: Q): string => (q.isLoading ? "Loading…" : q.error instanceof ApiError && (q.error.status === 403 || q.error.status === 404) ? "Not available to your role" : "Could not be read");
const attn = (n: number | null, bad = false): Tone => (n === null ? "off" : n > 0 ? (bad ? "bad" : "warn") : "ok");
const str = (n: number | null | undefined): string | null => (n === null || n === undefined ? null : String(n));
const Purpose = ({ children }: { children: ReactNode }) => <p className="muted small">{children}</p>;

function Figures({ path }: { path: string }) {
  switch (path) {
    case "/providers": return <ProviderFigures />;
    case "/admin/data-sources": return <SourceFigures />;
    case "/admin/news-approvals": return <ApprovalFigures />;
    case "/quant/data": return <DataCentreFigures />;
    default: return null;
  }
}

/* The hub's own states, in plain words (the summary is derived by the server from six dimensions). */
const HUB: Record<string, { text: string; tone: Tone }> = {
  NOT_CONFIGURED: { text: "Not set up", tone: "off" }, CONFIGURED: { text: "Set up, not proven yet", tone: "info" }, AUTHENTICATION_PENDING: { text: "Sign-in needed", tone: "warn" }, AUTHENTICATED: { text: "Signed in", tone: "ok" },
  CONNECTED: { text: "Connected", tone: "ok" }, RECEIVING_DATA: { text: "Receiving data", tone: "ok" }, DELAYED: { text: "Data arriving late", tone: "warn" }, DEGRADED: { text: "Data failing checks", tone: "warn" },
  FAILED: { text: "Failing", tone: "bad" }, EXPIRED: { text: "Sign-in expired", tone: "bad" }, DISCONNECTED: { text: "Disconnected", tone: "off" }, DISABLED: { text: "Switched off", tone: "off" },
};
const BROKEN = new Set(["FAILED", "EXPIRED", "DEGRADED", "DELAYED", "AUTHENTICATION_PENDING"]);
const hubState = (s: string) => HUB[s] ?? { text: words(s), tone: "off" as Tone };
/** What to do about a connection that needs attention. Every action named here is a button on that connection's card in "Your connections". */
function hubNext(i: IntegrationInstanceT): string {
  const who = i.providerName.split(" ")[0] ?? i.providerName;
  switch (i.summary) {
    case "EXPIRED": return i.login ? `Sign in again: press "Sign in with ${who}" on its card below.` : "Replace its key on its card below, then press Test.";
    case "AUTHENTICATION_PENDING": return i.login ? `Finish the sign-in: press "Sign in with ${who}" on its card below.` : "Press Test on its card below to prove the stored key works.";
    case "FAILED": return "Press Test on its card below. If it fails again, replace the key or check the provider's status page.";
    case "DEGRADED": return "Data arrives but fails quality checks. Open History on its card below to see which check.";
    case "DELAYED": return "Data is arriving late. Press Test on its card below; if it passes, the provider itself is slow.";
    default: return "Open its card below.";
  }
}
/** "Needs you": only the connections that are broken, each with its state, when it last worked and the next step. */
function NeedsYou() {
  const inst = useIntegrationInstances(), list = (inst.data?.instances ?? []).filter((i) => BROKEN.has(i.summary));
  if (!inst.data) return null;
  return (
    <Card title="Needs you" id="needs-you" flush testId="hub-needs-you">
      <div className="card-body"><Purpose>Your connections that are not working right now, with what to do. Connections you switched off on purpose are not listed.</Purpose></div>
      {list.length === 0 ? <Empty title="Nothing needs you">Every connection that is switched on is signed in, connected or receiving data.</Empty> : (
        <ul className="list" aria-label="Connections that need attention">{list.map((i) => { const s = hubState(i.summary); return (
          <li key={i.id}>
            <div className="li-main">
              <div className="li-title">{i.name} <span className="faint small">· {i.providerName}</span></div>
              <div className="li-sub">Last worked: {i.lastDataAt ? `data ${formatIst(i.lastDataAt)}` : i.lastVerifiedAt ? `verified ${formatIst(i.lastVerifiedAt)}` : "never"} · last test {i.lastTest.at ? `${formatIst(i.lastTest.at)} (${i.lastTest.ok ? "passed" : `failed${i.lastTest.errorCode ? `: ${words(i.lastTest.errorCode)}` : ""}`})` : "never run"}</div>
              <div className="li-sub strong">Next: {hubNext(i)}</div>
            </div>
            <div className="li-aside"><Badge tone={s.tone}>{s.text}</Badge></div>
          </li>
        ); })}</ul>
      )}
    </Card>
  );
}

/* The six stored dimensions, in plain words (operations view across every account). */
const AUTH: Record<string, { text: string; tone: Tone }> = { NONE: { text: "Not signed in", tone: "off" }, PENDING: { text: "Sign-in not proven", tone: "warn" }, AUTHENTICATED: { text: "Signed in", tone: "ok" }, EXPIRED: { text: "Sign-in expired", tone: "bad" }, REVOKED: { text: "Sign-in ended", tone: "off" }, NOT_REQUIRED: { text: "No sign-in needed", tone: "ok" } };
const REACH: Record<string, { text: string; tone: Tone }> = { UNKNOWN: { text: "Not tested yet", tone: "off" }, CONNECTED: { text: "Reachable", tone: "ok" }, FAILED: { text: "Cannot reach", tone: "bad" } };
const INGEST: Record<string, { text: string; tone: Tone }> = { NONE: { text: "No data yet", tone: "off" }, RECEIVING: { text: "Receiving data", tone: "ok" }, DELAYED: { text: "Data late", tone: "warn" }, STALE: { text: "Data stale", tone: "warn" } };
const ADMIN_SW: Record<string, { text: string; tone: Tone }> = { ENABLED: { text: "On", tone: "ok" }, DISABLED: { text: "Off", tone: "off" } };
const Dim = ({ map, v }: { map: Record<string, { text: string; tone: Tone }>; v: string }) => { const x = map[v] ?? { text: words(v), tone: "off" as Tone }; return <Badge tone={x.tone}>{x.text}</Badge>; };
const OPS_TEXT: Record<string, string> = { HEALTHY: "Healthy", DEGRADED: "Degraded", FAILED: "Failed", STALE: "Stale", UNKNOWN: "No evidence yet", UNAVAILABLE: "Unavailable" };

function AllAccounts() {
  const q = useOpsProviders();
  return (
    <Card title="Every account's connections" id="all-accounts" fold flush aside={q.data ? <Freshness at={q.data.asOf} staleAfterSec={600} /> : undefined}>
      <div className="card-body"><Purpose>All connections on the platform, grouped by provider and state, from recorded tests and data. Nothing here contacts a provider.</Purpose></div>
      <Region q={q} what="the platform connections">{(d) => !d.integrations.data ? <Empty title="Not reported">{OPS_TEXT[d.integrations.state] ?? words(d.integrations.state)}{d.integrations.reason ? `: ${words(d.integrations.reason)}` : ""}.</Empty> : (
        <Table caption="Connections across every account, by provider and state" rows={d.integrations.data} rowKey={(r) => `${r.providerId}-${r.adminState}-${r.authState}-${r.connectivityState}-${r.ingestionState}`} empty={<Empty title="No account has a connection yet" icon={<DataFlowArt tone="off" />}>Connections appear here once anyone adds one in the hub.</Empty>} columns={[
          { key: "p", header: "Provider", render: (r) => <span className="strong">{words(r.providerId)}</span>, sort: (r) => r.providerId },
          { key: "n", header: "Connections", num: true, render: (r) => String(r.instances), sort: (r) => r.instances },
          { key: "a", header: "Sign-in", render: (r) => <Dim map={AUTH} v={r.authState} /> },
          { key: "c", header: "Reachable", render: (r) => <Dim map={REACH} v={r.connectivityState} /> },
          { key: "i", header: "Data", render: (r) => <Dim map={INGEST} v={r.ingestionState} /> },
          { key: "s", header: "Switched", render: (r) => <Dim map={ADMIN_SW} v={r.adminState} /> },
          { key: "t", header: "Tests", render: (r) => <span className="small">{r.lastTestOk} passed · {r.lastTestFailed} failed</span> },
          { key: "w", header: "Last tested", render: (r) => (r.newestTestAt ? <Freshness at={r.newestTestAt} staleAfterSec={86_400} badAfterSec={7 * 86_400} /> : <span className="faint">Never</span>), sort: (r) => r.newestTestAt },
        ]} />
      )}</Region>
    </Card>
  );
}

/* ── shared bits ─────────────────────────────────────────────────────────── */
const LABEL: Record<string, { text: string; tone: Tone }> = { LIVE: { text: "Live", tone: "ok" }, DELAYED: { text: "Delayed", tone: "warn" }, FIXTURE: { text: "Test data", tone: "warn" }, UNAVAILABLE: { text: "Unavailable", tone: "off" }, REAL: { text: "Real", tone: "ok" }, SIMULATED: { text: "Simulated", tone: "warn" }, MIXED: { text: "Mixed", tone: "warn" } };
const Prov = ({ p }: { p: string }) => { const l = LABEL[p] ?? { text: words(p), tone: "off" as Tone }; return <Badge tone={l.tone}>{l.text}</Badge>; };
const usd = (v: number | null | undefined): string => (v === null || v === undefined ? "—" : `$${v.toFixed(2)}`);
const count = (v: number | null | undefined): string => (v === null || v === undefined ? "—" : formatQty(v));

/* ── providers ───────────────────────────────────────────────────────────── */
const CONN: Record<string, { text: string; tone: Tone }> = { CONNECTED: { text: "Connected", tone: "ok" }, PARTIAL: { text: "Partial", tone: "warn" }, STALE: { text: "Stale", tone: "warn" }, INVALID: { text: "Invalid", tone: "bad" }, NEVER_CONNECTED: { text: "Never connected", tone: "off" }, NOT_CONFIGURED: { text: "Not set up", tone: "off" } };
const EVIDENCE: Record<string, string> = { NOT_VERIFIED: "Not verified", CODE_AND_TESTS_ONLY: "Code and tests only", REAL_RESPONSE_SEEN: "Real response seen", REAL_DATA_VERIFIED: "Real data verified" };

const PROV_BROKEN = new Set(["INVALID", "STALE", "PARTIAL"]), PROV_IDLE = new Set(["NEVER_CONNECTED", "NOT_CONFIGURED"]);
/** The next step for a provider, by its connection state. Only "/integrations" (the hub) is linked: it is where keys and tests live. */
const PROV_NEXT: Record<string, { text: string; hub: boolean }> = {
  CONNECTED: { text: "Nothing to do.", hub: false }, PARTIAL: { text: "Some keys or feeds are missing; open the row to see which.", hub: false }, STALE: { text: "It answered before but has sent nothing fresh since; open the row to check its feed files.", hub: false },
  INVALID: { text: "A key is wrong or refused: replace it in Connections, then Test.", hub: true }, NEVER_CONNECTED: { text: "Never reached: set it up in Connections, then Test.", hub: true }, NOT_CONFIGURED: { text: "Not set up: add it in Connections if you need this data.", hub: true },
};
const missingKeys = (p: ProviderRow): number => p.credentials.filter((c) => c.state !== "set").length;
const ProvNext = ({ p }: { p: ProviderRow }) => { const x = PROV_NEXT[p.connection] ?? { text: "Open the row for details.", hub: false }; return x.hub ? <span className="small">{x.text} <Link href="/integrations?view=all" onClick={(e) => e.stopPropagation()}>Open All connections and keys</Link></span> : <span className="small muted">{x.text}</span>; };

function ProviderFigures() {
  const q = useDataProviders(), list = q.data?.providers, n = (f: (p: ProviderRow) => boolean): number | null => (list ? list.filter(f).length : null);
  const working = n((p) => p.connection === "CONNECTED"), broken = n((p) => PROV_BROKEN.has(p.connection)), idle = n((p) => PROV_IDLE.has(p.connection)), keys = n((p) => missingKeys(p) > 0), c = q.data?.counts;
  return (
    <Summary label="Providers at a glance">
      <Fig label="Connected" value={str(working)} sub={list ? `of ${list.length} provider${list.length === 1 ? "" : "s"}` : undefined} missing={why(q)} tone={working ? "ok" : "off"} />
      <Fig label="Need attention" value={str(broken)} sub="invalid key, stale feed or partly set up" missing={why(q)} tone={attn(broken, true)} href={broken ? "#provider-attention" : undefined} testId="kpi-providers-attention" />
      <Fig label="Not set up" value={str(idle)} sub="never connected or not configured" missing={why(q)} tone="off" />
      <Fig label="Missing a key" value={str(keys)} sub="providers with at least one key not set" missing={why(q)} tone={attn(keys)} />
      <Fig label="Real data flowing" value={c ? String(c.LIVE) : null} sub={c ? `${c.DELAYED} delayed · ${c.UNAVAILABLE} unavailable` : undefined} missing={why(q)} tone={c ? (c.LIVE > 0 ? "ok" : "warn") : "off"} href="#provider-list" />
      <Fig label="Test data only" value={c ? String(c.FIXTURE) : null} sub="fixtures, never real prices" missing={why(q)} tone={c && c.FIXTURE > 0 ? "warn" : "off"} />
    </Summary>
  );
}

function Providers() {
  const q = useDataProviders(), [open, setOpen] = useState<string | null>(null), row = q.data?.providers.find((p) => p.id === open) ?? null;
  return (
    <Region q={q} what="the provider status" isEmpty={(d) => d.providers.length === 0} empty={<Card><Empty title="No provider is described yet">Providers appear here once their status files are installed on the server.</Empty></Card>}>{(d) => { const broken = d.providers.filter((p) => PROV_BROKEN.has(p.connection)); return (<>
      {broken.length > 0 && <Card title="Needs you" id="provider-attention" flush>
        <div className="card-body"><Purpose>Providers that are set up but not working, with what to do.</Purpose></div>
        <ul className="list" aria-label="Providers that need attention">{broken.map((p) => { const c = CONN[p.connection] ?? { text: words(p.connection), tone: "off" as Tone }; return (
          <li key={p.id}>
            <div className="li-main">
              <div className="li-title">{p.name}</div>
              <div className="li-sub">Last data {p.lastSourceTimestamp ? formatIst(p.lastSourceTimestamp) : "never"} · last check {p.lastPass ? `${formatIst(p.lastPass.at)} (${words(p.lastPass.outcome)})` : "none recorded"}{p.consecutiveFailures ? ` · ${p.consecutiveFailures} failure${p.consecutiveFailures === 1 ? "" : "s"} in a row` : ""}</div>
              <div className="li-sub"><ProvNext p={p} /></div>
            </div>
            <div className="li-aside"><Badge tone={c.tone}>{c.text}</Badge><Button size="sm" variant="ghost" onClick={() => setOpen(p.id)}>Details</Button></div>
          </li>
        ); })}</ul>
      </Card>}
      <Card title="Every provider" id="provider-list" aside={<Freshness at={d.generatedAt} staleAfterSec={120} badAfterSec={900} />} flush>
        <div className="card-body"><Purpose>One row per market-data source. &quot;Data&quot; says whether its prices are real, delayed or test data; &quot;Connection&quot; says whether TWINS can reach it. A row opens what it supplies and what it cannot do.</Purpose></div>
        <Table caption="Data providers (a row opens its detail)" rows={d.providers} rowKey={(p) => p.id} onOpen={(p) => setOpen(p.id)} preview={null} columns={[
          { key: "n", header: "Provider", render: (p) => <span><span className="strong">{p.name}</span><br /><span className="faint xsmall">{words(p.domain)}</span></span>, sort: (p) => p.name },
          { key: "l", header: "Data", render: (p) => <Prov p={p.label} />, sort: (p) => p.label },
          { key: "c", header: "Connection", render: (p) => { const c = CONN[p.connection] ?? { text: words(p.connection), tone: "off" as Tone }; return <Badge tone={c.tone}>{c.text}</Badge>; }, sort: (p) => p.connection },
          { key: "a", header: "Latest data", render: (p) => (p.lastSourceTimestamp ? <Freshness at={p.lastSourceTimestamp} /> : <span className="faint">None yet</span>), sort: (p) => p.lastSourceTimestamp },
          { key: "w", header: "Last check", render: (p) => (p.lastPass ? <span className="small">{formatIst(p.lastPass.at)}<br /><span className="faint xsmall">{words(p.lastPass.outcome)}</span></span> : <span className="faint">None recorded</span>), sort: (p) => p.lastPass?.at ?? null },
          { key: "k", header: "Keys", render: (p) => (p.credentials.length === 0 ? <span className="faint">None needed</span> : `${p.credentials.length - missingKeys(p)} of ${p.credentials.length} set`) },
          { key: "x", header: "Next step", render: (p) => <ProvNext p={p} /> },
          { key: "e", header: "Evidence", render: (p) => <span className="muted small">{EVIDENCE[p.evidence] ?? words(p.evidence)}</span> },
        ]} />
      </Card>
      <p className="faint small">Read-only: this page reads status files and never calls a provider. Key values are never shown, only whether each is set.</p>
      {row && <ProviderSheet p={row} onClose={() => setOpen(null)} />}
    </>); }}</Region>
  );
}

function ProviderSheet({ p, onClose }: { p: ProviderRow; onClose: () => void }) {
  return (
    <Sheet open title={p.name} onClose={onClose}>
      <div className="stack">
        <div className="row"><Prov p={p.label} /><Badge tone={CONN[p.connection]?.tone ?? "off"}>{CONN[p.connection]?.text ?? words(p.connection)}</Badge><span className="faint small">{words(p.origin)}</span></div>
        <KeyValue rows={[
          ["Supplies", words(p.domain)], ["Configuration", words(p.configuration)], ["Rate limit", p.rateLimit || "—"], ["Evidence", `${EVIDENCE[p.evidence] ?? words(p.evidence)}. ${p.evidenceNote}`],
          ["Latest source time", p.lastSourceTimestamp ? formatIst(p.lastSourceTimestamp) : "None yet"], ["Last ingested", p.lastIngestedAt ? formatIst(p.lastIngestedAt) : "Never"],
          ["Last pass", p.lastPass ? `${formatIst(p.lastPass.at)} · ${words(p.lastPass.outcome)}${p.lastPass.reason ? ` (${words(p.lastPass.reason)})` : ""}` : "None recorded"],
          ["Failures in a row", p.consecutiveFailures === null ? "—" : String(p.consecutiveFailures)],
          ...(p.latestQuote ? [["Latest quote", <span key="q" className="num">{p.latestQuote.key}: {p.latestQuote.price} <span className="faint">({LABEL[p.latestQuote.label]?.text ?? p.latestQuote.label}, {formatIst(p.latestQuote.exchangeTimestamp)})</span></span>] as [string, ReactNode]] : []),
        ]} />
        {p.credentials.length > 0 && <div><h3 className="small strong">Keys (presence only)</h3><ul className="bullets small">{p.credentials.map((c) => <li key={c.env}><code>{c.env}</code>: {c.state === "set" ? "set" : "not set"}</li>)}</ul></div>}
        {p.feeds.length > 0 && <Table caption="Feed files" rows={p.feeds} rowKey={(f) => f.file} preview={null} columns={[
          { key: "k", header: "Feed", render: (f) => words(f.kind) }, { key: "s", header: "State", render: (f) => <Badge tone={f.status === "OK" ? "ok" : f.status === "STALE" || f.status === "EXPIRED" ? "warn" : "bad"}>{words(f.status)}</Badge> },
          { key: "a", header: "As of", render: (f) => (f.asOf ? <Freshness at={f.asOf} /> : "—") }, { key: "l", header: "Data", render: (f) => <Prov p={f.label} /> },
        ]} />}
        {p.fields.length > 0 && <div><h3 className="small strong">What it supplies</h3><ul className="bullets small">{p.fields.map((f, k) => <li key={k}>{f}</li>)}</ul></div>}
        {p.limitations.length > 0 && <div><h3 className="small strong">What it cannot do</h3><ul className="bullets small">{p.limitations.map((f, k) => <li key={k}>{f}</li>)}</ul></div>}
        {p.notes.length > 0 && <ul className="bullets small faint">{p.notes.map((f, k) => <li key={k}>{f}</li>)}</ul>}
      </div>
    </Sheet>
  );
}

/* ── data sources ────────────────────────────────────────────────────────── */
const LIFE: Record<string, Tone> = { ACTIVE: "ok", VERIFIED: "ok", TEST_PASSED: "info", CONFIGURED: "info", WAITING_FOR_DATA: "warn", WAITING_FOR_LICENCE_APPROVAL: "warn", PAUSED: "off", NOT_CONFIGURED: "off", CONNECTION_FAILED: "bad", BLOCKED: "bad", DISCONNECTED: "off" };
const NEXT: Record<string, string> = { COMPLETE_SETTINGS: "Complete the settings", RUN_TEST: "Run a test", FIX_ADDRESS: "Fix the address", RETRY_LATER: "Retry later", WAIT_FOR_PUBLISHER: "Wait for the publisher", REQUEST_APPROVAL_WITH_TIME_ZONE: "Request approval with the publisher's time zone", REQUEST_APPROVAL: "Request approval", WAIT_FOR_ADMIN: "Waiting for an administrator", REQUEST_APPROVAL_AGAIN: "Request approval again", REQUEST_TERMS_REVIEW: "Request a terms review", WAIT_FOR_RULES_APPROVAL: "Waiting for rules approval", TURN_ON: "Turn it on", COLLECT: "Ready to collect", OBTAIN_PERMISSION: "Obtain permission", NONE: "Nothing to do", RECONNECT: "Reconnect" };
/* Lifecycle states in plain words (the server derives them from the connection's tests, approvals and collections). */
const LIFE_TEXT: Record<string, string> = { ACTIVE: "Collecting", VERIFIED: "Verified, not collecting yet", TEST_PASSED: "Test passed", CONFIGURED: "Set up, not tested", WAITING_FOR_DATA: "Waiting for its first data", WAITING_FOR_LICENCE_APPROVAL: "Waiting for licence approval", PAUSED: "Paused", NOT_CONFIGURED: "Not set up", CONNECTION_FAILED: "Cannot connect", BLOCKED: "Blocked", DISCONNECTED: "Disconnected" };
const LIFE_BAD = new Set(["CONNECTION_FAILED", "BLOCKED"]);
const SCAN: Record<string, { text: string; tone: Tone }> = { COMPLETED: { text: "Finished", tone: "ok" }, FAILED: { text: "Failed", tone: "bad" }, RUNNING: { text: "Running", tone: "info" }, PENDING: { text: "Waiting to start", tone: "info" } };
const TERMS: Record<string, { text: string; tone: Tone }> = { NONE: { text: "Not requested", tone: "off" }, PENDING: { text: "Waiting for approval", tone: "warn" }, APPROVED: { text: "Approved", tone: "ok" }, REJECTED: { text: "Rejected", tone: "bad" }, REVOKED: { text: "Revoked", tone: "off" } };
type ConnRow = { id: string; name: string; source: NewsSourceT; lifecycle: NewsSourceT["connections"][number]["lifecycle"] };
const crawlable = (s: WebSourceRowT): boolean => s.terms.fetchAllowed && !!s.approvedVersion && s.hold === "NONE" && !s.disconnected;

function SourceFigures() {
  const ing = useAdminDataSources(), news = useNewsSources(), web = useWebSources(), tg = ing.data?.telegram, box = ing.data?.intakeOutbox;
  const conns = news.data ? news.data.sources.flatMap((s) => s.connections) : null, st = (set: (s: string) => boolean): number | null => (conns ? conns.filter((c) => !!c.lifecycle && set(c.lifecycle.state)).length : null);
  const active = st((s) => s === "ACTIVE"), bad = st((s) => LIFE_BAD.has(s)), sites = web.data?.sources, ready = sites ? sites.filter(crawlable).length : null, held = sites ? sites.filter((s) => s.hold !== "NONE").length : null;
  return (
    <Summary label="Data sources at a glance">
      <Fig label="Telegram, 24 h" value={tg && tg.available ? String(tg.messagesLast24h) : null} sub={tg && tg.available ? (tg.lastMessageAt ? `newest ${formatIst(tg.lastMessageAt)}` : "no message yet") : undefined} missing={tg && !tg.available ? "Could not be read" : why(ing)} tone={tg && tg.available ? (tg.messagesLast24h > 0 ? "ok" : "warn") : "off"} href="/channels" />
      <Fig label="Intake waiting" value={box && box.available ? String(box.pending) : null} sub={box && box.available ? `${box.deadLetter} dead-lettered (gave up)` : undefined} missing={box && !box.available ? "Could not be read" : why(ing)} tone={box && box.available ? (box.deadLetter > 0 ? "bad" : box.pending > 0 ? "warn" : "ok") : "off"} href="#ingest" />
      <Fig label="Feeds collecting" value={str(active)} sub={conns ? `of ${conns.length} feed and news connection${conns.length === 1 ? "" : "s"}` : undefined} missing={why(news)} tone={active ? "ok" : "off"} href="#feeds" />
      <Fig label="Feeds broken" value={str(bad)} sub="cannot connect or blocked" missing={why(news)} tone={attn(bad, true)} href="#feeds" />
      <Fig label="Websites ready" value={str(ready)} sub={sites ? `of ${sites.length} · ${held ?? 0} on hold` : undefined} missing={why(web)} tone={held ? "warn" : ready ? "ok" : "off"} href="#websites" />
      <Fig label="Paid collection, this month" value={news.data ? usd(news.data.usage.monthActualUsd) : null} sub={news.data ? `${usd(news.data.usage.monthReservedUsd)} reserved · cap ${usd(news.data.usage.platformRunCapUsd)} per run` : undefined} missing={why(news)} tone="info" />
    </Summary>
  );
}

function DataSources() {
  const ing = useAdminDataSources(), news = useNewsSources(), web = useWebSources(), [collect, setCollect] = useState<ConnRow | null>(null), [crawl, setCrawl] = useState<WebSourceRowT | null>(null);
  const rows = useMemo<ConnRow[]>(() => (news.data?.sources ?? []).flatMap((s) => s.connections.map((c) => ({ id: c.id, name: c.name, source: s, lifecycle: c.lifecycle }))), [news.data]);
  return (<>
    <Card title="Ingest freshness" id="ingest" aside={ing.data ? <Freshness at={ing.data.asOf} staleAfterSec={300} /> : undefined}>
      <Purpose>Whether messages are still coming in, how much is queued for processing, and the last opportunity scans that used them.</Purpose>
      <Region q={ing} what="the ingest freshness">{(d) => (<>
        <KeyValue rows={[
          ["Last Telegram message", d.telegram.available ? (d.telegram.lastMessageAt ? <span key="t">{formatIst(d.telegram.lastMessageAt)} · <Freshness at={d.telegram.lastMessageAt} staleAfterSec={3600} badAfterSec={86_400} /></span> : "None yet") : "Could not be read"],
          ["Intake queue", d.intakeOutbox.available ? `${d.intakeOutbox.pending} waiting to be processed · ${d.intakeOutbox.deadLetter} gave up after retries${d.intakeOutbox.deadLetter > 0 ? " (needs the operator)" : ""}` : "Could not be read"],
          ["Recent scans", d.scans.available ? (d.scans.recent.length === 0 ? "None yet: scans appear after the scheduler runs one." : `${d.scans.recent.length} shown below`) : "Could not be read"],
        ]} />
        {d.scans.available && d.scans.recent.length > 0 && <Table caption="Recent opportunity scans" rows={d.scans.recent} rowKey={(s) => s.id} columns={[
          { key: "k", header: "Scan", render: (s) => words(s.kind) }, { key: "s", header: "State", render: (s) => { const x = SCAN[s.status] ?? { text: words(s.status), tone: "info" as Tone }; return <Badge tone={x.tone}>{x.text}</Badge>; } },
          { key: "d", header: "Data", render: (s) => <Prov p={s.dataSource} /> }, { key: "c", header: "Found", num: true, render: (s) => count(s.candidateCount) },
          { key: "t", header: "Started", render: (s) => formatIst(s.startedAt), sort: (s) => s.startedAt }, { key: "e", header: "Error", render: (s) => (s.errorKind ? words(s.errorKind) : "—") },
        ]} />}
      </>)}</Region>
    </Card>
    <Card title="Feed and news sources" id="feeds" flush aside={news.data ? <span className="faint small">This month: {usd(news.data.usage.monthActualUsd)} spent · {usd(news.data.usage.monthReservedUsd)} reserved</span> : undefined}>
      <div className="card-body"><Purpose>Each RSS, news or Apify connection: whether it is collecting, when it last collected, and the next step the server suggests. &quot;Collect now&quot; appears only on a collecting source.</Purpose></div>
      <Region q={news} what="the news sources" isEmpty={() => rows.length === 0} empty={<Empty title="No feed or news connection yet" icon={<DataFlowArt tone="off" />}>Feeds you add in Connections (an RSS feed, a news service or an Apify actor) appear here with their state.</Empty>}>{() => (
        <Table caption="Feed and news connections with their lifecycle" rows={rows} rowKey={(r) => r.id} columns={[
          { key: "n", header: "Connection", render: (r) => <span><span className="strong">{r.name}</span><br /><span className="faint xsmall">{r.source.name}{r.source.paid ? " · paid" : ""}</span></span>, sort: (r) => r.name },
          { key: "s", header: "State", render: (r) => (r.lifecycle ? <Badge tone={LIFE[r.lifecycle.state] ?? "off"}>{LIFE_TEXT[r.lifecycle.state] ?? words(r.lifecycle.state)}</Badge> : <span className="faint">Unknown</span>), sort: (r) => r.lifecycle?.state ?? null },
          { key: "x", header: "Next step", render: (r) => (r.lifecycle ? NEXT[r.lifecycle.next] ?? words(r.lifecycle.next) : "—") },
          { key: "c", header: "Last collected", render: (r) => (r.lifecycle?.collection.lastAt ? `${formatIst(r.lifecycle.collection.lastAt)}${r.lifecycle.collection.lastErrorCode ? ` · ${newsCode(r.lifecycle.collection.lastErrorCode)}` : ""}` : "Never") },
          { key: "d", header: "Latest data", render: (r) => (r.lifecycle?.collection.lastDataAt ? <Freshness at={r.lifecycle.collection.lastDataAt} staleAfterSec={6 * 3600} badAfterSec={3 * 86_400} /> : <span className="faint">None yet</span>) },
          { key: "a", header: "", render: (r) => (r.lifecycle?.state === "ACTIVE" ? <Button size="sm" onClick={() => setCollect(r)}>Collect now</Button> : null) },
        ]} />
      )}</Region>
    </Card>
    <Card title="Websites" id="websites" flush aside={web.data ? <span className="faint small">{web.data.queue.processing} crawling · {web.data.queue.deadLetters} dead-lettered</span> : undefined}>
      <div className="card-body"><Purpose>Websites TWINS may read. A site is crawled only when its terms are approved, its extraction rules are approved and nothing has put it on hold.</Purpose></div>
      <Region q={web} what="the website sources" isEmpty={(d) => d.sources.length === 0} empty={<Empty title="No website source yet" icon={<DataFlowArt tone="off" />}>A website added in Connections appears here; it needs approved terms and rules (under Approvals) before it can be crawled.</Empty>}>{(d) => (<>
        {!d.engine.httpAvailable && <Notice tone="warn" title="Crawling is not available on this server.">The crawl engine reports no HTTP fetcher.</Notice>}
        <Table caption="Website sources" rows={d.sources} rowKey={(s) => s.id} columns={[
          { key: "n", header: "Website", render: (s) => <span><span className="strong">{s.name}</span><br /><span className="faint xsmall">{s.startUrl ?? "No address"}</span></span>, sort: (s) => s.name },
          { key: "t", header: "Terms", render: (s) => { const x = s.terms.approved ? { text: "Approved", tone: "ok" as Tone } : TERMS[s.terms.status] ?? { text: words(s.terms.status), tone: "off" as Tone }; return <Badge tone={x.tone}>{x.text}</Badge>; } },
          { key: "r", header: "Rules", render: (s) => (s.approvedVersion ? `Version ${s.approvedVersion.version}` : s.draftVersion ? "Draft waiting for approval" : "None yet") },
          { key: "h", header: "Hold", render: (s) => (s.hold === "NONE" ? <span className="faint">None</span> : <Badge tone="warn">{webCode(s.hold)}</Badge>) },
          { key: "j", header: "Last crawl", render: (s) => (s.lastJob ? `${formatIst(s.lastJob.finishedAt ?? s.lastJob.updatedAt)} · ${s.lastJob.outcome ? webCode(s.lastJob.outcome) : words(s.lastJob.status)}` : "Never") },
          { key: "a", header: "Next step", render: (s) => (crawlable(s) ? <Button size="sm" onClick={() => setCrawl(s)}>Crawl now</Button>
            : <span className="small muted">{s.disconnected ? "Reconnect it in Connections." : !s.terms.approved ? (s.terms.status === "PENDING" ? <>Decide its terms in <Link href="/admin/news-approvals">Approvals</Link>.</> : "Request a terms review in Connections.") : !s.approvedVersion ? (s.draftVersion ? <>Decide its rules in <Link href="/admin/news-approvals">Approvals</Link>.</> : "Write extraction rules in Connections.") : s.hold !== "NONE" ? "On hold: fix the cause, then crawl again." : "Waiting for permission to fetch."}</span>) },
        ]} />
      </>)}</Region>
    </Card>
    {collect && <CollectDialog r={collect} usage={news.data?.usage ?? null} onClose={() => setCollect(null)} />}
    {crawl && <CrawlDialog s={crawl} onClose={() => setCrawl(null)} />}
  </>);
}

function CollectDialog({ r, usage, onClose }: { r: ConnRow; usage: { monthActualUsd: number; monthReservedUsd: number; platformRunCapUsd: number } | null; onClose: () => void }) {
  const act = useNewsAction(), [key] = useState(attemptKey), paid = r.source.paid || r.source.collector === "APIFY_ACTOR";
  if (act.data?.run) return <Dialog open title="Collection started" onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}><p>Run {words(act.data.run.status)}{act.data.run.errorCode ? `: ${newsCode(act.data.run.errorCode)}` : ""}. Its result appears in the table when it finishes.</p></Dialog>;
  return (
    <Confirm title={`Collect ${r.name} now?`} label={paid ? "Collect and accept the cost" : "Collect now"} busy={act.isPending} error={act.error} as={newsError} onClose={onClose} onConfirm={() => act.mutate({ id: r.id, path: "collect", body: { idempotencyKey: key } })}>
      <p>TWINS collects from {r.source.name} once, now. Anything collected is checked before it becomes evidence.</p>
      {paid ? <Notice tone="warn" title="This may cost money.">The collection runs a paid service ({r.source.provider}). It is charged to the connection&apos;s account, up to the approved cap for one run{usage ? ` (platform cap ${usd(usage.platformRunCapUsd)} per run; this month ${usd(usage.monthActualUsd)} spent, ${usd(usage.monthReservedUsd)} reserved)` : ""}.</Notice>
        : <p className="small muted">This source has no provider charge. It does contact the publisher and counts against its rate limit ({r.source.rateLimit || "not stated"}).</p>}
    </Confirm>
  );
}

function CrawlDialog({ s, onClose }: { s: WebSourceRowT; onClose: () => void }) {
  const crawl = useWebCrawl(), [key] = useState(attemptKey);
  if (crawl.data) return <Dialog open title="Crawl requested" onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}><p>{crawl.data.reason ? webCode(crawl.data.reason) : crawl.data.queued ? "Queued. The worker crawls it shortly; the result appears in the table." : `Job ${words(crawl.data.job.status)}.`}</p></Dialog>;
  return (
    <Confirm title={`Crawl ${s.name} now?`} label="Crawl and accept the cost" busy={crawl.isPending} error={crawl.error} as={webError} onClose={onClose} onConfirm={() => crawl.mutate({ sourceId: s.id, idempotencyKey: key })}>
      <p>TWINS fetches pages from {s.startUrl ?? "this website"} once, now, within the approved rules (version {s.approvedVersion?.version ?? "—"}) and the allowed domains ({s.allowedDomains.join(", ") || "none"}). A challenge page or a refusal stops the crawl; nothing is bypassed.</p>
      <Notice tone="warn" title="This may cost money.">No paid service is called, but the crawl uses this server&apos;s bandwidth and browser time, which your host may bill.</Notice>
    </Confirm>
  );
}

/* ── approvals ───────────────────────────────────────────────────────────── */
const BLOCKED: Record<string, string> = { NO_SNAPSHOT: "The request does not name the website and its terms page.", CONNECTION_GONE: "The connection no longer exists.", OUTDATED: "The connection points at another website now.", SECOND_ADMIN_REQUIRED: "A second administrator must decide this." };
const APPROVAL_TONE: Record<string, Tone> = { PENDING: "warn", APPROVED: "ok", REJECTED: "bad", REVOKED: "off" };
const APPROVAL_TEXT: Record<string, string> = { PENDING: "Waiting", APPROVED: "Approved", REJECTED: "Rejected", REVOKED: "Revoked" };

function ApprovalFigures() {
  const q = useAdminNewsApprovals(), rules = useAdminWebRules(), all = q.data?.approvals, pending = all ? all.filter((a) => a.status === "PENDING") : null;
  const drafts = rules.data ? rules.data.versions.filter((v) => v.status === "DRAFT").length : null, blocked = pending ? pending.filter((a) => !a.approvable).length : null;
  return (
    <Summary label="Approvals at a glance">
      <Fig label="Waiting for a decision" value={pending ? String(pending.length) : null} sub="licences, paid actors and website terms" missing={why(q)} tone={attn(pending ? pending.length : null)} href="#waiting" testId="kpi-approvals-waiting" />
      <Fig label="Paid actors waiting" value={pending ? String(pending.filter((a) => a.kind === "ACTOR").length) : null} sub="each run would be billed by Apify" missing={why(q)} tone={pending && pending.some((a) => a.kind === "ACTOR") ? "warn" : "off"} href="#waiting" />
      <Fig label="Website rules waiting" value={str(drafts)} sub="draft extraction rules" missing={why(rules)} tone={attn(drafts)} href="#rules" />
      <Fig label="Cannot be approved by you" value={str(blocked)} sub="need a second administrator or a fresh request" missing={why(q)} tone={blocked ? "warn" : "off"} href="#waiting" />
      <Fig label="Decided" value={all ? String(all.length - (pending?.length ?? 0)) : null} sub="approved, rejected or revoked" missing={why(q)} tone="off" href="#decided" />
    </Summary>
  );
}

function Approvals() {
  const q = useAdminNewsApprovals(), rules = useAdminWebRules(), gov = useWebGovernance(), [dec, setDec] = useState<{ a: AdminNewsApprovalT; d: "APPROVED" | "REJECTED" } | null>(null), [rule, setRule] = useState<{ v: AdminWebRuleT; d: "APPROVED" | "REJECTED" } | null>(null);
  return (<>
    <Card title="Waiting for a decision" id="waiting" flush>
      <div className="card-body"><Purpose>Each request lets one connection use a news licence, run a paid Apify actor or read a website. Approving starts nothing by itself; a paid run starts only when someone collects.</Purpose></div>
      <Region q={q} what="the approval requests">{(d) => { const pending = d.approvals.filter((a) => a.status === "PENDING"); return pending.length === 0 ? <Empty title="Nothing is waiting for a decision">When someone asks to use a licensed feed, a paid Apify actor or a website, the request appears here.</Empty> : (
        <ul className="list" aria-label="Approval requests waiting">{pending.map((a) => (
          <li key={a.id}>
            <div className="li-main">
              <div className="li-title">{a.kind === "ACTOR" ? "Paid Apify actor" : a.site ? "Website terms" : "News licence"}: {a.subject}</div>
              <div className="li-sub">Asked by {a.requestedBySelf ? "you" : a.requesterRef} · {formatIst(a.requestedAt)}{a.kind === "ACTOR" ? ` · at most ${a.maxItems ?? "—"} items, ${usd(a.maxCostUsd)} per run` : ""}{a.site ? ` · ${a.site.startUrl ?? a.site.name}` : ""}</div>
              {!a.approvable && a.blockedReason && <div className="li-sub down">{BLOCKED[a.blockedReason] ?? words(a.blockedReason)}</div>}
            </div>
            <div className="li-aside">
              <Button size="sm" variant="approve" disabled={!a.approvable} onClick={() => setDec({ a, d: "APPROVED" })}>Approve</Button>
              <Button size="sm" variant="danger" onClick={() => setDec({ a, d: "REJECTED" })}>Reject</Button>
            </div>
          </li>
        ))}</ul>
      ); }}</Region>
    </Card>
    <Card title="Website extraction rules" id="rules" flush aside={rules.data ? <span className="faint small">{rules.data.requireSecondAdmin ? "A second administrator decides" : "Any administrator decides"}</span> : undefined}>
      <div className="card-body"><Purpose>Rules say which parts of a website TWINS extracts. Scheduled crawls use only the approved version.</Purpose></div>
      <Region q={rules} what="the website rules" isEmpty={(d) => d.versions.filter((v) => v.status === "DRAFT").length === 0} empty={<Empty title="No rules are waiting">Draft rules written for a website in Connections appear here for a decision.</Empty>}>{(d) => (
        <ul className="list" aria-label="Rule versions waiting">{d.versions.filter((v) => v.status === "DRAFT").map((v) => (
          <li key={v.id}>
            <div className="li-main">
              <div className="li-title">{v.connection?.name ?? "Connection removed"} · version {v.version}{v.stale ? " · written for another website" : ""}</div>
              <div className="li-sub">Proposed by {v.ownProposal ? "you" : v.ownerRef} · {formatIst(v.createdAt)}{v.connection ? ` · ${v.connection.startUrl}` : ""}{v.note ? ` · ${v.note}` : ""}</div>
              {!v.approvable && v.blockedReason && <div className="li-sub down">{BLOCKED[v.blockedReason] ?? words(v.blockedReason)}</div>}
            </div>
            <div className="li-aside"><Button size="sm" variant="approve" disabled={!v.approvable} onClick={() => setRule({ v, d: "APPROVED" })}>Approve</Button><Button size="sm" variant="danger" onClick={() => setRule({ v, d: "REJECTED" })}>Reject</Button></div>
          </li>
        ))}</ul>
      )}</Region>
    </Card>
    <Card title="Decided" id="decided" fold flush>
      <Region q={q} what="the decisions" isEmpty={(d) => d.approvals.every((a) => a.status === "PENDING")} empty={<Empty title="Nothing decided yet">Approved, rejected and revoked requests are kept here with who decided and why.</Empty>}>{(d) => (
        <Table caption="Decided approval requests" rows={d.approvals.filter((a) => a.status !== "PENDING")} rowKey={(a) => a.id} columns={[
          { key: "s", header: "Request", render: (a) => <span><span className="strong">{a.subject}</span><br /><span className="faint xsmall">{a.kind === "ACTOR" ? "Paid Apify actor" : a.site ? "Website terms" : "News licence"}</span></span> },
          { key: "d", header: "Decision", render: (a) => <Badge tone={APPROVAL_TONE[a.status] ?? "off"}>{APPROVAL_TEXT[a.status] ?? words(a.status)}</Badge>, sort: (a) => a.status },
          { key: "b", header: "By", render: (a) => (a.decidedBySelf ? "You" : a.decidedByRef ?? "Not recorded") },
          { key: "t", header: "When", render: (a) => formatIst(a.revokedAt ?? a.decidedAt), sort: (a) => a.decidedAt },
          { key: "n", header: "Note", render: (a) => <span className="faint small">{a.revocationReason ?? a.note ?? "—"}</span> },
        ]} />
      )}</Region>
    </Card>
    {gov.data && <p className="faint small">Website governance policy, version {gov.data.policy.version}: {gov.data.policy.requireSecondAdmin ? "a second administrator must approve website rules and terms" : "any administrator may approve"}. Only the platform owner changes it.</p>}
    {dec && <DecideApproval a={dec.a} d={dec.d} onClose={() => setDec(null)} />}
    {rule && <DecideRule v={rule.v} d={rule.d} onClose={() => setRule(null)} />}
  </>);
}

function DecideRule({ v, d, onClose }: { v: AdminWebRuleT; d: "APPROVED" | "REJECTED"; onClose: () => void }) {
  const act = useAdminDecideWebRules(), [note, setNote] = useState("");
  if (act.data) return <Dialog open title="Decision recorded" onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}><p>Version {v.version}: {words(act.data.version.status)}.</p></Dialog>;
  return (
    <Confirm title={d === "APPROVED" ? `Approve rules version ${v.version}?` : `Reject rules version ${v.version}?`} label={d === "APPROVED" ? "Approve" : "Reject"} variant={d === "APPROVED" ? "approve" : "danger"} busy={act.isPending} error={act.error} as={webError} onClose={onClose} onConfirm={() => act.mutate({ versionId: v.id, decision: d, ...(note.trim() ? { note: note.trim() } : {}) })}>
      <p>{d === "APPROVED" ? `Scheduled crawls of ${v.connection?.name ?? "this website"} then use these rules, replacing any earlier approved version. Nothing is crawled now.` : "The draft is refused; the approved version, if any, stays in force."}</p>
      <TextField id="rule-note" label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
    </Confirm>
  );
}

/* ── shared datasets, options coverage, data centre (read-only) ──────────── */
function Datasets() {
  const q = usePlatformData();
  return (
    <Region q={q} what="the shared datasets">{(d) => (<>
      <p className="faint small">{d.licenceRule}</p>
      <Card title="Historical bars" id="bars" flush><div className="card-body"><Purpose>Price history every account may use for research. &quot;Checks&quot; says whether the import passed its gap and order checks.</Purpose></div><Table caption="Shared bar datasets" rows={d.datasets} rowKey={(x) => x.id} empty={<Empty title="No shared bar dataset" />} columns={[
        { key: "k", header: "Dataset", render: (x) => <span><span className="strong">{x.datasetKey}</span> <span className="faint xsmall">v{x.version}</span></span>, sort: (x) => x.datasetKey },
        { key: "p", header: "Data", render: (x) => <Prov p={x.provenance} /> }, { key: "s", header: "Provider", render: (x) => x.provider },
        { key: "b", header: "Bars", num: true, render: (x) => count(x.barCount), sort: (x) => x.barCount }, { key: "q", header: "Checks", render: (x) => <Badge tone={x.quality === "OK" ? "ok" : "warn"}>{x.quality === "OK" ? "Passed" : "Warnings"}</Badge> },
        { key: "r", header: "Retrieved", render: (x) => formatIst(x.retrievedAt), sort: (x) => x.retrievedAt },
      ]} /></Card>
      <Card title="Option datasets" fold flush><Table caption="Shared option datasets" rows={d.options} rowKey={(x) => x.id} empty={<Empty title="No shared option dataset" />} columns={[
        { key: "k", header: "Dataset", render: (x) => `${x.datasetKey} v${x.version}` }, { key: "p", header: "Data", render: (x) => <Prov p={x.provenance} /> }, { key: "s", header: "Provider", render: (x) => x.provider }, { key: "r", header: "Retrieved", render: (x) => formatIst(x.retrievedAt) },
      ]} /></Card>
      <Card title="Sizing terms" fold flush><Table caption="Lot and tick sizes by instrument" rows={d.sizingTerms} rowKey={(x) => x.id} empty={<Empty title="No sizing term" />} columns={[
        { key: "u", header: "Instrument", render: (x) => `${x.exchange}:${x.underlying}`, sort: (x) => x.underlying }, { key: "t", header: "Type", render: (x) => words(x.instrumentType) },
        { key: "l", header: "Lot", num: true, render: (x) => count(x.lotSize) }, { key: "k", header: "Tick", num: true, render: (x) => x.tickSize },
        { key: "f", header: "From", render: (x) => x.effectiveFrom }, { key: "s", header: "Source", render: (x) => <Badge tone={x.verified ? "ok" : "warn"}>{x.verified ? "Official" : words(x.sourceKind)}</Badge> }, { key: "i", header: "In force", render: (x) => (x.inForce ? "Yes" : "No") },
      ]} /></Card>
      {d.contractMaster && <Card title="Options contract master" fold>
        <p className="small muted">{d.contractMaster.statement}</p>
        <Table caption="Contract master by provider" rows={d.contractMaster.providers} rowKey={(x) => x.provider} preview={null} columns={[
          { key: "p", header: "Provider", render: (x) => words(x.provider) }, { key: "c", header: "Contracts", num: true, render: (x) => count(x.contractsListed) },
          { key: "d", header: "Data date", render: (x) => x.lastImport.dataDate }, { key: "a", header: "Age", render: (x) => <Badge tone={x.ageDays > 7 ? "warn" : "ok"}>{x.ageDays} days</Badge> },
          { key: "x", header: "Lot sizes agree", render: (x) => `${x.sizingCrossCheck.filter((c) => c.status === "AGREES").length} of ${x.sizingCrossCheck.length}` },
        ]} />
      </Card>}
      <p className="faint small">Imports (bars, instruments, fees, option files, the contract master) take a prepared file and stay with the operator&apos;s tools for now.</p>
    </>)}</Region>
  );
}

function OptionsCoverage() {
  const q = useOptionCoverage();
  return (
    <Region q={q} what="the options coverage">{(d) => (<>
      {d.realDataValidation === "BLOCKED" && <Notice tone="warn" title="Validation on real option data is blocked.">{d.blockedBecause}</Notice>}
      <p className="faint small">Observations from {formatIst(d.snapshots.first)} to {formatIst(d.snapshots.last)}. Greeks: {count(d.snapshots.greeksProviderReported)} provider reported, {count(d.snapshots.greeksModelDerived)} model derived.</p>
      <Card title="By underlying" id="underlyings" flush><div className="card-body"><Purpose>How many option contracts and expiries are held for each index or stock.</Purpose></div><Table caption="Option contracts by underlying" rows={d.underlyings} rowKey={(u) => u.underlying} empty={<Empty title="No option contract is held">Contracts appear after an options file or the contract master is imported with the operator&apos;s tools.</Empty>} columns={[
        { key: "u", header: "Underlying", render: (u) => <span className="strong">{u.underlying}</span>, sort: (u) => u.underlying }, { key: "c", header: "Contracts", num: true, render: (u) => count(u.contracts), sort: (u) => u.contracts },
        { key: "e", header: "Expiries", num: true, render: (u) => count(u.expiries) }, { key: "f", header: "First expiry", render: (u) => u.firstExpiry ?? "—" }, { key: "l", header: "Last expiry", render: (u) => u.lastExpiry ?? "—" },
      ]} /></Card>
      <Card title="Datasets" flush><Table caption="Option datasets" rows={d.datasets} rowKey={(x) => x.id} empty={<Empty title="No option dataset" />} columns={[
        { key: "k", header: "Dataset", render: (x) => `${x.datasetKey} v${x.version}` }, { key: "p", header: "Data", render: (x) => <Prov p={x.provenance} /> }, { key: "v", header: "Shared", render: (x) => (x.visibility === "PLATFORM" ? "Yes" : "Private") },
        { key: "s", header: "Provider", render: (x) => x.provider }, { key: "r", header: "Retrieved", render: (x) => formatIst(x.retrievedAt) },
      ]} /></Card>
    </>)}</Region>
  );
}

function DataCentreFigures() {
  const q = useDataCentre(), ds = useQuantDatasets(), d = q.data, on = d ? d.providers.filter((p) => p.enabled).length : null, sets = ds.data?.datasets;
  return (
    <Summary label="Research data at a glance">
      <Fig label="Provider import" value={d ? (d.providerImport === "ENABLED" ? "On" : "Off") : null} sub={d ? `${on ?? 0} of ${d.providers.length} providers switched on` : undefined} missing={why(q)} tone={d ? (d.providerImport === "ENABLED" ? "ok" : "off") : "off"} href="#dc-providers" />
      <Fig label="Datasets" value={sets ? String(sets.length) : null} sub={sets ? `${sets.filter((x) => x.quality !== "OK").length} with check warnings` : undefined} missing={why(ds)} tone={sets && sets.length > 0 ? "info" : "off"} href="#dc-datasets" />
      <Fig label="Instruments" value={d ? String(d.instruments.length) : null} missing={why(q)} tone="info" />
      <Fig label="Fee schedules" value={d ? String(d.fees.length) : null} sub={d && d.fees.some((f) => f.sourceKind === "FIXTURE") ? "includes test data" : undefined} missing={why(q)} tone={d && d.fees.some((f) => f.sourceKind === "FIXTURE") ? "warn" : "info"} />
      <Fig label="CSV limit" value={d ? `${count(d.csv.maxRows)} rows` : null} missing={why(q)} tone="off" />
    </Summary>
  );
}

function DataCentre() {
  const q = useDataCentre(), ds = useQuantDatasets();
  return (<>
    <Region q={q} what="the data centre">{(d) => (<>
      <Card title="Providers" id="dc-providers" flush><div className="card-body"><Purpose>Where historical bars for research can be imported from, and whether each is switched on.</Purpose></div><Table caption="Historical data providers" rows={d.providers} rowKey={(p) => p.provider} preview={null} columns={[
        { key: "p", header: "Provider", render: (p) => <span className="strong">{words(p.provider)}</span> }, { key: "s", header: "Supported", render: (p) => (p.supported ? "Yes" : "No") },
        { key: "e", header: "State", render: (p) => <Badge tone={p.enabled ? "ok" : "off"}>{p.enabled ? "On" : "Off"}</Badge> }, { key: "n", header: "Note", render: (p) => <span className="faint small">{p.note}</span> },
      ]} /></Card>
      <Card title="Fee schedules" fold flush><Table caption="Fee schedules" rows={d.fees} rowKey={(f) => f.id} empty={<Empty title="No fee schedule" />} columns={[
        { key: "v", header: "Version", render: (f) => f.feeVersion }, { key: "s", header: "Segment", render: (f) => f.segment }, { key: "k", header: "Source", render: (f) => (f.sourceKind === "FIXTURE" ? <Badge tone="warn">Test data</Badge> : words(f.sourceKind)) },
        { key: "f", header: "From", render: (f) => formatIst(f.effectiveFrom) }, { key: "t", header: "To", render: (f) => (f.effectiveTo ? formatIst(f.effectiveTo) : "Open") },
      ]} /></Card>
    </>)}</Region>
    <Card title="Datasets" id="dc-datasets" flush><Region q={ds} what="the datasets" isEmpty={(d) => d.datasets.length === 0} empty={<Empty title="No dataset yet">Datasets appear after a CSV, JSON or provider import with the operator&apos;s tools.</Empty>}>{(d) => (
      <Table caption="Historical datasets" rows={d.datasets} rowKey={(x) => x.id} columns={[
        { key: "k", header: "Dataset", render: (x) => <span><span className="strong">{x.datasetKey}</span> <span className="faint xsmall">v{x.version}</span></span>, sort: (x) => x.datasetKey },
        { key: "p", header: "Data", render: (x) => <Prov p={x.provenance} /> }, { key: "v", header: "Shared", render: (x) => (x.visibility === "PLATFORM" ? "Yes" : x.mine ? "Mine" : "Private") },
        { key: "b", header: "Bars", num: true, render: (x) => count(x.barCount), sort: (x) => x.barCount }, { key: "q", header: "Checks", render: (x) => <Badge tone={x.quality === "OK" ? "ok" : "warn"}>{x.quality === "OK" ? "Passed" : "Warnings"}</Badge> },
        { key: "c", header: "Added", render: (x) => formatIst(x.createdAt), sort: (x) => x.createdAt },
      ]} />
    )}</Region></Card>
    <p className="faint small">Imports (CSV, JSON or a connected provider) take a prepared file and are not offered on this page yet.</p>
  </>);
}
