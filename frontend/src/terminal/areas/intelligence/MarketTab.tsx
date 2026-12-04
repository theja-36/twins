"use client";
/**
 * Intelligence · Market (replaces classic src/components/desk/MarketScreen.tsx with its OptionChainPanel and OptionsAnalyticsPanel). The same hooks: channel health, scans, candidates,
 * market regime, option chain, IV term structure and the calculated options analytics. Read-only. Every figure is the server's; a missing value says why, nothing streams.
 */
import Link from "next/link";
import { useState } from "react";
import { useCandidates, useChannels, useScans } from "@/api/hooks";
import { useMarketRegime, useOptionChain, useOptionsAnalytics, useTermStructure } from "@/api/providerHooks";
import type { OptionChainT } from "@/api/providerTypes";
import { formatIst } from "@/lib/format";
import { SOURCE_LABEL, label } from "@/components/desk/parts";
import { Async, Badge, Callout, DataTable, EmptyState, Freshness, Grid, KeyValue, Metric, Metrics, Panel, SelectField, type Tone } from "@/ds/components";
import { at } from "./shared";

const NOT_AVAILABLE: ReadonlyArray<[string, string]> = [
  ["Streaming quotes", "Only the feed's last snapshot price is shown, with its age; nothing here streams or refreshes faster than the feed's own refresh."],
  ["News feed", "News is collected only through approved news sources (Integrations → News approvals and Data sources), with its own status there; this page shows no news items. Telegram claims are parsed signals, not news."],
  ["Technical indicators", "Not served as a standalone feed. Any technical reading appears only inside a candidate’s recorded evidence."],
  ["Option Greeks", "The provider sends none, and TWINS computes none of its own until a risk-free rate is set (decision D9). The option chain and implied volatility by expiry are shown above, with any missing value said."],
  ["Economic events calendar", "No events source is connected."],
  ["Instrument reference data", "No general instrument master is shown here; an options contract master can be imported under Integrations → Datasets. Elsewhere instruments appear as named on a candidate."],
];
const FRESH_BAD = new Set(["STALE", "SILENT", "NO_DATA"]);
const HEALTH_TONE: Record<string, Tone> = { ACTIVE: "ok", STALE: "warn", SILENT: "warn", NO_DATA: "off" };
const ageText = (s: number): string => (s < 120 ? `${s} s old` : s < 7200 ? `${(s / 60).toFixed(0)} min old` : `${(s / 3600).toFixed(0)} h old`);
const REGIME_TEXT: Record<string, string> = { NO_SNAPSHOT: "No OHLC snapshot from the market feed yet. Refresh the feed in the Integration Hub: nothing is estimated.", UNREADABLE: "The feed's OHLC snapshot failed the strict checks, so no regime is shown." };
const SHAPE: Record<string, string> = { CONTANGO: "Contango: later expiries priced at higher volatility (the usual calm-market shape)", BACKWARDATION: "Backwardation: the nearest expiry priced dearest (stress, or an event before it)", FLAT: "Flat: volatility about the same across expiries", HUMPED: "Humped: rises then falls across expiries" };
const WHY_NO_IV: Record<string, string> = { NO_IMPLIED_VOLATILITY: "no implied volatility in the provider's rows", NO_ATM_IV: "no at-the-money volatility", EXPIRED_AT_SNAPSHOT: "already expired when the snapshot was taken" };
const FRESH_TONE: Record<string, Tone> = { FRESH: "ok", STALE: "warn", UNKNOWN: "off", INVALID: "bad" };

export function MarketTab() {
  const ch = useChannels(), scans = useScans(5), cands = useCandidates({ limit: 50, offset: 0 });
  const channels = ch.data?.channels ?? [], bad = channels.filter((c) => FRESH_BAD.has(c.health.status)).length, scanRows = scans.data?.scans ?? [], list = cands.data?.candidates ?? [];
  const by = (s: string): number => list.filter((c) => c.source === s).length;
  return (
    <>
      <Metrics label="Intelligence at a glance">
        <Metric label="Telegram channels" source="Channel registry (/intelligence/channels)" value={ch.data ? String(channels.length) : null} missingReason={ch.isLoading ? "Loading" : "Channels not loaded"} />
        <Metric label="Stale, silent or no data" source="Channel health (server)" value={ch.data ? String(bad) : null} sub={ch.data && bad > 0 ? `${bad} of ${channels.length} need attention` : undefined} missingReason={ch.isLoading ? "Loading" : "Channels not loaded"} />
        <Metric label="Latest scan" source="Opportunity scans" value={scanRows[0] ? label(scanRows[0].status) : null} sub={scanRows[0] ? formatIst(scanRows[0].startedAt) : undefined} missingReason={scans.isLoading ? "Loading" : "No scan has run yet"} />
        <Metric label="Candidates loaded" source="Opportunity candidates (latest 50)" value={cands.data ? String(list.length) : null} missingReason={cands.isLoading ? "Loading" : "Candidates not loaded"} />
        <Metric label="Channel reliability" source="Needs resolved real outcomes" value={null} missingReason="Not available: it needs resolved real outcomes" />
      </Metrics>
      <Callout tone="warn">No live market data: nothing here streams. Prices and regimes come from the market feed&apos;s last snapshot, each with its time. Channel reliability is NOT AVAILABLE: it needs resolved real outcomes.</Callout>
      <RegimePanel />
      <OptionChain />
      <TermStructure />
      <OptionsAnalytics />
      <Grid cols={2}>
        <Panel title="Candidates found" meta={<Freshness at={at(cands.dataUpdatedAt)} staleAfterSec={300} />} actions={<Link className="ds-btn ds-btn-sm ds-btn-ghost" href="/opportunities">Opportunities</Link>}>
          <Async q={cands} isEmpty={(d) => d.candidates.length === 0} empty={<EmptyState title="No candidates yet" />}>{() => (
            <>
              <KeyValue rows={(["TELEGRAM", "INDEPENDENT", "ADMIN_IDEA"] as const).map((s) => [SOURCE_LABEL[s] ?? label(s), <span key={s} className="ds-num">{by(s)}</span>])} />
              <p className="ds-muted ds-small ds-mt-2">Counts are of the {list.length} most recent candidates loaded, not an all-time total. <Link href="/opportunities">Browse the opportunities</Link> to see each one with its evidence.</p>
            </>
          )}</Async>
        </Panel>
        <Panel title="Not available" flush>
          <ul className="ds-list">{NOT_AVAILABLE.map(([t, why]) => (
            <li key={t}><Badge tone="off">Unavailable</Badge><div className="ds-list-main"><div className="ds-list-title">{t}</div><div className="ds-list-sub">{why}</div></div></li>
          ))}</ul>
        </Panel>
      </Grid>
      <Panel title="Channel health" meta={<Freshness at={at(ch.dataUpdatedAt)} staleAfterSec={300} />} actions={<Link className="ds-btn ds-btn-sm ds-btn-ghost" href="/channels">Telegram channels</Link>} flush>
        <Async q={ch} isEmpty={(d) => d.channels.length === 0} empty={<EmptyState title="No Telegram channel is connected yet">So no channel evidence exists.</EmptyState>}>{(d) => (
          <>
            {bad > 0 && <Callout tone="warn">{bad === channels.length ? "Every channel is stale or silent; the latest messages may be old." : `${bad} of ${channels.length} channels are stale, silent or have no data; the others are active.`}</Callout>}
            <DataTable caption="Telegram channels" rows={d.channels} rowKey={(c) => c.id} columns={[
              { key: "n", header: "Channel", render: (c) => <><div className="ds-strong">{c.name ?? "Unnamed"}</div><div className="ds-muted ds-mono ds-xsmall">{c.channel}</div></>, sort: (c) => c.name ?? "" },
              { key: "st", header: "Activity", render: (c) => <Badge tone={HEALTH_TONE[c.health.status] ?? "off"}>{label(c.health.status)}</Badge>, sort: (c) => c.health.status },
              { key: "last", header: "Last message", render: (c) => (c.lastMessageAt ? formatIst(c.lastMessageAt) : <span className="ds-muted">none</span>), sort: (c) => c.lastMessageAt },
              { key: "m24", header: "Messages 24 h", num: true, render: (c) => c.messages24h, sort: (c) => c.messages24h },
              { key: "cap", header: "Capture", render: (c) => label(c.health.capture) },
              { key: "cl", header: "Claims (parsed / ambiguous / unsupported)", num: true, render: (c) => `${c.claims.claim} / ${c.claims.ambiguous} / ${c.claims.unsupported}` },
              { key: "rel", header: "Reliability", render: () => <Badge tone="off">Not available</Badge> },
            ]} />
            <p className="ds-muted ds-small intelligence-pad">{d.reliabilityNote}</p>
          </>
        )}</Async>
      </Panel>
      <Panel title="Opportunity scans" meta={<Freshness at={at(scans.dataUpdatedAt)} staleAfterSec={300} />} flush>
        <Async q={scans} isEmpty={(d) => d.scans.length === 0} empty={<EmptyState title="No scan has run yet" />}>{(d) => (
          <>
            {d.scans[0] && d.scans[0].status !== "COMPLETED" && <Callout tone="warn">The most recent scan did not complete.</Callout>}
            <DataTable caption="Latest opportunity scans" rows={d.scans} rowKey={(s) => s.id} columns={[
              { key: "k", header: "Scan", render: (s) => label(s.kind) },
              { key: "st", header: "Status", render: (s) => <Badge tone={s.status === "COMPLETED" ? "ok" : s.status === "FAILED" ? "bad" : "warn"}>{label(s.status)}</Badge> },
              { key: "d", header: "Data", render: (s) => <Badge tone={s.dataSource === "FIXTURE" ? "warn" : "off"}>{s.dataSource === "FIXTURE" ? "Contains test data" : label(String(s.dataSource))}</Badge> },
              { key: "u", header: "Universe", num: true, render: (s) => s.universeSize },
              { key: "c", header: "Candidates", num: true, render: (s) => s.candidates, sort: (s) => s.candidates },
              { key: "sk", header: "Skipped", num: true, render: (s) => (Array.isArray(s.skipped) ? s.skipped.length : "—") },
              { key: "t", header: "Started", render: (s) => formatIst(s.startedAt), sort: (s) => s.startedAt },
              { key: "e", header: "Error", render: (s) => s.errorKind ?? "—" },
            ]} />
          </>
        )}</Async>
      </Panel>
    </>
  );
}

function RegimePanel() {
  const q = useMarketRegime();
  return (
    <Panel title="Market regime" meta={<Freshness at={at(q.dataUpdatedAt)} staleAfterSec={180} />} flush>
      <Async q={q} isEmpty={(d) => d.status !== "OK" || d.instruments.length === 0} empty={<EmptyState title="No regime to show">{q.data ? REGIME_TEXT[q.data.status] ?? "The snapshot has no series." : null}</EmptyState>}>{(d) => (
        <>
          <p className="ds-muted ds-small intelligence-pad">From {d.source} · snapshot {d.asOf ? formatIst(d.asOf) : "time unknown"} · rule {d.version} (the same rule that labels every backtest). A label describes the latest bar only; it is not a forecast.</p>
          <DataTable caption="Market regime by instrument" rows={d.instruments} rowKey={(r) => r.instrument} columns={[
            { key: "i", header: "Instrument", render: (r) => <span className="ds-strong">{r.instrument}</span>, sort: (r) => r.instrument },
            { key: "r", header: "Regime", render: (r) => <span data-code={r.regime}><Badge tone="info">{label(r.regime)}</Badge></span>, sort: (r) => r.regime },
            { key: "e", header: "Evidence (in ATR)", render: (r) => <span className="ds-small">{r.evidence.trendAtr === null ? "not enough history" : `close vs 50-bar mean ${r.evidence.trendAtr}, 20 vs 50 ${r.evidence.slopeAtr}, volatility rank ${r.evidence.volPercentile}`}</span> },
            { key: "b", header: "Bars", render: (r) => `${r.bars} × ${r.intervalSeconds >= 86_400 ? "day" : `${r.intervalSeconds / 60} min`}` },
            { key: "p", header: "Last price", num: true, render: (r) => (r.lastPrice ? <>{r.lastPrice.price} <span className="ds-muted ds-xsmall">({ageText(r.lastPrice.ageSeconds)})</span></> : <span className="ds-muted ds-small">none in the snapshot</span>) },
          ]} />
        </>
      )}</Async>
    </Panel>
  );
}

type ChainRow = OptionChainT["rows"][number];
const n = (v: number | null | undefined): string => (v === null || v === undefined ? "—" : String(v));
const big = (v: number | null | undefined): string => (v === null || v === undefined ? "—" : v.toLocaleString("en-IN"));
/** The strike's share of its side's open interest, as the server computed it, drawn by a CSS bucket (the share floored to 5 % steps, presentation only) so no inline style is needed. */
const Share = ({ p }: { p: number | null | undefined }) => (p === null || p === undefined ? null : <span className="intelligence-bar" data-w={p <= 0 ? "0" : p >= 100 ? "100" : (p - (p % 5)).toFixed(0)} aria-hidden />);
function OptionChain() {
  const [key, setKey] = useState<string | null>(null), q = useOptionChain(key), d = q.data, a = d?.analytics ?? null;
  const mark = (r: ChainRow): string[] => [a?.atmStrike === r.strike ? "ATM" : "", a?.callWall?.strike === r.strike ? "call wall" : "", a?.putWall?.strike === r.strike ? "put wall" : "", a?.maxPain?.strike === r.strike ? "max pain" : ""].filter(Boolean);
  const hint = d?.status === "NO_SNAPSHOT" ? "No option-chain snapshot from the market feed yet. Refresh the option data in the Integration Hub: nothing is estimated." : d?.status === "UNREADABLE" ? "The option-chain snapshot failed the strict checks, so nothing is shown." : d?.status === "NOT_FOUND" ? "That expiry is not in the snapshot." : "The snapshot has no rows for this expiry.";
  return (
    <Panel title="Option chain" meta={<Freshness at={at(q.dataUpdatedAt)} staleAfterSec={180} />}
      actions={d && d.available.length > 0 ? <SelectField id="intelligence-oc-key" label="Underlying and expiry" value={key ?? d.key ?? ""} onChange={(e) => setKey(e.target.value)} options={d.available.map((k) => ({ value: k, label: k.replaceAll(":", " · ") }))} /> : null}>
      <Async q={q} isEmpty={(x) => x.status !== "OK" || x.rows.length === 0} empty={<EmptyState title="No option chain to show">{hint}</EmptyState>}>{(x) => (
        <>
          <p className="ds-muted ds-small" data-testid="chain-source">From {x.source} · snapshot {x.asOf ? formatIst(x.asOf) : "time unknown"}{x.ageSeconds !== null && x.ageSeconds > 3600 ? <strong className="ds-down" data-testid="chain-stale"> · stale: {x.ageSeconds > 86_400 ? "over a day old" : "over an hour old"}</strong> : null}{a ? ` · ${a.coverage.strikes} strikes, ${a.coverage.withIv} of ${a.coverage.rows} rows carry implied volatility` : ""}</p>
          <Metrics label="Chain analytics">
            <Metric label="Underlying" source="Option-chain snapshot (provider)" value={x.underlyingPrice === null ? null : String(x.underlyingPrice)} missingReason="Not in the snapshot" />
            <Metric label="Put-call ratio (OI)" source="Chain analytics (server)" value={a?.putCallRatioOpenInterest === null || a?.putCallRatioOpenInterest === undefined ? null : String(a.putCallRatioOpenInterest)} sub="puts ÷ calls, open interest" missingReason="Not computable from the snapshot" />
            <Metric label="Max pain" source="Chain analytics (server)" value={a?.maxPain ? String(a.maxPain.strike) : null} sub={a?.maxPain && a.maxPain.distancePct !== null ? `${a.maxPain.distancePct}% from the underlying` : undefined} missingReason="Not computable from the snapshot" />
            <Metric label="Call wall / put wall" source="Chain analytics (server)" value={`${a?.callWall ? a.callWall.strike : "—"} / ${a?.putWall ? a.putWall.strike : "—"}`} sub="most open interest above / below" />
            <Metric label="At-the-money IV" source="Provider implied volatility" value={a?.atmIv !== null && a?.atmIv !== undefined ? `${a.atmIv}%` : null} sub={`strike ${n(a?.atmStrike)}`} missingReason="Not reported by the provider" />
            <Metric label="Expected move" source="Chain analytics (server)" value={a?.expectedMovePct !== null && a?.expectedMovePct !== undefined ? `±${a.expectedMovePct}%` : null} sub="one standard deviation" missingReason="Needs implied volatility" />
          </Metrics>
          <div className="ds-table-wrap ds-mt-2" role="region" tabIndex={0} aria-label="Option chain by strike (scrollable)">
            <table className="ds-table intelligence-chain" aria-label={`Option chain ${x.key?.replaceAll(":", " ") ?? ""}`}>
              <caption className="ds-sr">Calls on the left, puts on the right; bars show each strike&apos;s share of its side&apos;s open interest</caption>
              <thead><tr><th scope="col" data-num="">Call OI</th><th scope="col" data-num="">Call volume</th><th scope="col" data-num="">Call IV</th><th scope="col">Strike</th><th scope="col" data-num="">Put IV</th><th scope="col" data-num="">Put volume</th><th scope="col" data-num="">Put OI</th></tr></thead>
              <tbody>{x.rows.map((r) => { const m = mark(r); return (
                <tr key={r.strike} data-testid="chain-row" data-atm={m.includes("ATM") ? "" : undefined}>
                  <td data-num=""><Share p={r.ce?.oiSharePct} /><span className="ds-num">{big(r.ce?.openInterest)}</span></td>
                  <td data-num="">{big(r.ce?.volume)}</td><td data-num="">{n(r.ce?.iv)}</td>
                  <th scope="row"><span className="ds-num">{r.strike}</span>{m.map((t) => <span key={t} className="intelligence-tag"><Badge tone="info">{t}</Badge></span>)}</th>
                  <td data-num="">{n(r.pe?.iv)}</td><td data-num="">{big(r.pe?.volume)}</td>
                  <td data-num=""><Share p={r.pe?.oiSharePct} /><span className="ds-num">{big(r.pe?.openInterest)}</span></td>
                </tr>); })}</tbody>
            </table>
          </div>
          {a && a.notes.length > 0 && <p className="ds-muted ds-small">Notes: {a.notes.map((y) => y.toLowerCase().replaceAll("_", " ")).join("; ")}.</p>}
          <p className="ds-muted ds-small">Positioning, not a forecast: walls and max pain describe where contracts are outstanding.</p>
        </>
      )}</Async>
    </Panel>
  );
}

function TermStructure() {
  const q = useTermStructure(), d = q.data;
  return (
    <Panel title="Implied volatility by expiry (term structure)" meta={<Freshness at={at(q.dataUpdatedAt)} staleAfterSec={180} />}>
      <Async q={q} isEmpty={(x) => x.status !== "OK" || x.underlyings.length === 0} empty={<EmptyState title="No term structure to show">{d?.status === "NO_SNAPSHOT" ? "No option-chain snapshot from the market feed yet. Refresh the option data in the Integration Hub: nothing is estimated." : d?.status === "UNREADABLE" ? "The option-chain snapshot failed the strict checks, so nothing is shown." : "The snapshot has no chains."}</EmptyState>}>{(x) => (
        <>
          <p className="ds-muted ds-small" data-testid="term-source">From {x.source} · snapshot {x.asOf ? formatIst(x.asOf) : "time unknown"}{x.ageSeconds !== null ? ` (${ageText(x.ageSeconds)})` : ""} · days to expiry are counted from the snapshot, not from now. Implied volatility is the provider&rsquo;s; TWINS computes none of its own until a risk-free rate is set (decision D9).</p>
          {x.underlyings.map((u) => (
            <div key={u.underlying} className="intelligence-block" data-testid="term-underlying">
              <p className="ds-small"><strong>{u.underlying}</strong> · {u.shape ? <span data-testid="term-shape">{SHAPE[u.shape]}{u.frontMinusBackPoints !== null ? ` (front minus back ${u.frontMinusBackPoints} points)` : ""}</span> : <span className="ds-muted" data-testid="term-shape">no curve: fewer than two expiries carry a usable volatility</span>}</p>
              <DataTable caption={`${u.underlying} implied volatility by expiry`} rows={u.expiries} rowKey={(e) => e.expiry} columns={[
                { key: "e", header: "Expiry", render: (e) => e.expiry, sort: (e) => e.expiry },
                { key: "d", header: "Days (at snapshot)", num: true, render: (e) => (e.days === null ? "—" : String(e.days)) },
                { key: "v", header: "At-the-money IV", num: true, render: (e) => (e.atmIv !== null ? `${e.atmIv}%` : <span className="ds-muted ds-small" data-testid="term-missing">{WHY_NO_IV[e.reason ?? ""] ?? "unavailable"}</span>) },
                { key: "c", header: "Rows with IV", num: true, render: (e) => `${e.rowsWithIv} of ${e.rows}` },
              ]} />
            </div>
          ))}
        </>
      )}</Async>
    </Panel>
  );
}

function OptionsAnalytics() {
  const q = useOptionsAnalytics();
  const pv = (v: { value: number | null; reason: string | null }, suffix = "%") => (v.value !== null ? `${v.value.toFixed(2)}${suffix}` : <span className="ds-muted ds-small">{v.reason ?? "not available"}</span>);
  return (
    <Panel title="Options and volatility analytics (calculated)" meta={<Freshness at={at(q.dataUpdatedAt)} staleAfterSec={180} />}>
      <Async q={q} isEmpty={(d) => d.status === "NO_FEED"} empty={<EmptyState title="No market feed files to calculate from" />}>{(d) => d.status !== "OK" ? <EmptyState title="Analytics not available" /> : (
        <div data-testid="options-analytics" className="intelligence-stack">
          <p className="ds-small">Calculated by TWINS from the market feed ({d.version}); these are not provider figures.{" "}
            {d.freshness.quotes && <>Quotes <span data-freshness={d.freshness.quotes.state}><Badge tone={FRESH_TONE[d.freshness.quotes.state] ?? "off"}>{d.freshness.quotes.state}</Badge></span> <span className="ds-muted">{d.freshness.quotes.reason}</span>.</>}{" "}
            {d.freshness.bars && <>Price bars <span data-freshness={d.freshness.bars.state}><Badge tone={FRESH_TONE[d.freshness.bars.state] ?? "off"}>{d.freshness.bars.state}</Badge></span>.</>}
          </p>
          <DataTable caption="Historical volatility by underlying (annualised, calculated)" rows={d.underlyings} rowKey={(u) => u.underlying} columns={[
            { key: "u", header: "Underlying", render: (u) => <span className="ds-strong">{u.underlying}</span>, sort: (u) => u.underlying },
            { key: "c", header: "Historical volatility (close-to-close)", num: true, render: (u) => pv(u.hvCloseToClose) },
            { key: "p", header: "Historical volatility (Parkinson)", num: true, render: (u) => pv(u.hvParkinson) },
            { key: "r", header: "Short ÷ long volatility", num: true, render: (u) => pv(u.volatilityRatio, "") },
            { key: "b", header: "Bars", num: true, render: (u) => u.bars },
          ]} />
          <DataTable caption="Option chains: liquidity, OI buildup, IV rank and Greeks" rows={d.chains} rowKey={(c) => c.key} columns={[
            { key: "k", header: "Chain", render: (c) => <span className="ds-strong">{c.key}</span> },
            { key: "s", header: "Median spread", num: true, render: (c) => (c.liquidity.value ? `${c.liquidity.value.medianSpreadPct.toFixed(2)}%` : <span className="ds-muted ds-small">{c.liquidity.reason}</span>) },
            { key: "g", header: "Grades A / B / C / D", render: (c) => { const v = c.liquidity.value; return v ? [v.byGrade.A, v.byGrade.B, v.byGrade.C, v.byGrade.D].join(" / ") : "—"; } },
            { key: "o", header: "OI buildup", render: (c) => (c.oiBuildup.classified > 0 ? `${c.oiBuildup.classified} contracts` : <span className="ds-muted ds-small">{c.oiBuildup.reason}</span>) },
            { key: "i", header: "IV rank", render: (c) => (c.ivRank.value ? String(c.ivRank.value.rank) : <span className="ds-muted ds-small">{c.ivRank.reason}</span>) },
            { key: "x", header: "Greeks", render: (c) => (c.greeks.availability === "AVAILABLE" ? <Badge tone="ok">From provider</Badge> : <Badge tone="off">Not available</Badge>) },
          ]} />
          {d.chains[0] && d.chains[0].greeks.availability === "UNAVAILABLE" && <p className="ds-small" data-testid="greeks-reason">Greeks: {d.chains[0].greeks.reason}.</p>}
          <p className="ds-small" data-testid="snapshot-history">{!d.history || d.history.snapshots === 0 ? "Snapshot history: none stored yet. OI buildup and IV rank need earlier snapshots, which the worker keeps once its snapshot cycle is switched on." : `Snapshot history: ${d.history.snapshots} stored, ${d.history.first ? formatIst(d.history.first) : "?"} to ${d.history.last ? formatIst(d.history.last) : "?"}; OI buildup compares with ${d.history.previousAt ? formatIst(d.history.previousAt) : "no earlier snapshot"}.`}</p>
          <details className="intelligence-details" data-testid="analytics-method"><summary>How these are calculated, and from which files</summary>
            <ul className="intelligence-plain ds-small">{d.methods.map((m) => <li key={m}>{m}</li>)}<li>Risk-free rate: {d.riskFreeRateReason}.</li></ul>
            <ul className="intelligence-plain ds-small">{d.lineage.filter((l) => l.present).map((l) => <li key={l.file}><strong>{l.file}</strong>: {l.provider ?? "provider unknown"}, data time {l.asOf ? formatIst(l.asOf) : "unknown"}, SHA-256 <code className="ds-mono ds-xsmall">{l.sha256?.slice(0, 16)}…</code></li>)}</ul>
          </details>
        </div>
      )}</Async>
    </Panel>
  );
}
