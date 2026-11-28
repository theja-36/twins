"use client";
import Link from "next/link";
import { useCandidates, useChannels, useScans } from "@/api/hooks";
import { useMarketRegime, useTermStructure } from "@/api/providerHooks";
import { OptionsAnalyticsPanel } from "./OptionsAnalyticsPanel";
import { OptionChainPanel } from "./OptionChainPanel";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { AvailabilityBadge } from "@/ui/badges";
import { PageHead } from "@/ui/primitives";
import { Figures, KV2, Note, RSection } from "@/ui/reference";
import { DataRegion } from "@/ui/state";
import { DataTable } from "@/ui/table";
import { SplitBar } from "@/ui/viz";
import { DataSourceBadge, LoadedAt, SOURCE_LABEL, label } from "./parts";

/** What the platform genuinely cannot show today, each with its reason. Nothing here is a placeholder for data that exists elsewhere. */
const NOT_AVAILABLE: ReadonlyArray<[string, string]> = [
  ["Streaming quotes", "Only the feed's last snapshot price is shown, with its age; nothing here streams or refreshes faster than the feed's own refresh."],
  ["News feed", "The platform stores no news items a trader can read; Telegram claims are parsed signals, not news."],
  ["Technical indicators", "Not served as a standalone feed. Any technical reading appears only inside a candidate’s recorded evidence."],
  ["Option Greeks", "The provider sends none, and TWINS computes none of its own until a risk-free rate is set (decision D9). The option chain and implied volatility by expiry are shown above, with any missing value said."],
  ["Economic events calendar", "No events source is connected."],
  ["Instrument reference data", "No instrument master route exists; instruments appear only as named on a candidate."],
];
const FRESH_BAD = new Set(["STALE", "SILENT", "NO_DATA"]);

const REGIME_TEXT: Record<string, string> = { NO_SNAPSHOT: "No OHLC snapshot from the market feed yet. Refresh the feed in the Integration Hub: nothing is estimated.", UNREADABLE: "The feed's OHLC snapshot failed the strict checks, so no regime is shown." };
const ageText = (s: number): string => (s < 120 ? `${s} s old` : s < 7200 ? `${(s / 60).toFixed(0)} min old` : `${(s / 3600).toFixed(0)} h old`);
/** G-16: the regime of each instrument in the feed's own snapshot, as the server classified it (quant-regime-v1, causal). */
function RegimePanel() {
  const q = useMarketRegime(), d = q.data, rows = d?.instruments ?? [];
  return (
    <RSection n={1} icon="trend" id="mk-regime" title="Market regime" className="page-block span2" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
      <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: !!d && (d.status !== "OK" || rows.length === 0) })} what="the market regime" emptyHint={d ? REGIME_TEXT[d.status] ?? "The snapshot has no series." : undefined} onRetry={() => void q.refetch()}>
        {d && d.status === "OK" && <>
          <p className="xs muted m-0 mb-2">From {d.source} · snapshot {d.asOf ? formatIst(d.asOf) : "time unknown"} · rule {d.version} (the same rule that labels every backtest). A label describes the latest bar only; it is not a forecast.</p>
          <DataTable wide caption="Market regime by instrument" rows={rows} rowKey={(r) => r.instrument} columns={[{ key: "i", header: "Instrument", render: (r) => r.instrument }, { key: "r", header: "Regime", render: (r) => <span className="badge b-neutral" data-code={r.regime}>{label(r.regime)}</span> },
            { key: "e", header: "Evidence (in ATR)", hideOnMobile: true, render: (r) => <span className="xs">{r.evidence.trendAtr === null ? "not enough history" : `close vs 50-bar mean ${r.evidence.trendAtr}, 20 vs 50 ${r.evidence.slopeAtr}, volatility rank ${r.evidence.volPercentile}`}</span> },
            { key: "b", header: "Bars", hideOnMobile: true, render: (r) => `${r.bars} × ${r.intervalSeconds >= 86_400 ? "day" : `${r.intervalSeconds / 60} min`}` },
            { key: "p", header: "Last price", render: (r) => (r.lastPrice ? <span className="xs">{r.lastPrice.price} <span className="muted">({ageText(r.lastPrice.ageSeconds)})</span></span> : <span className="muted xs">none in the snapshot</span>) }]} />
        </>}
      </DataRegion>
    </RSection>
  );
}

const SHAPE: Record<string, string> = { CONTANGO: "Contango: later expiries priced at higher volatility (the usual calm-market shape)", BACKWARDATION: "Backwardation: the nearest expiry priced dearest (stress, or an event before it)", FLAT: "Flat: volatility about the same across expiries", HUMPED: "Humped: rises then falls across expiries" };
const WHY_NO_IV: Record<string, string> = { NO_IMPLIED_VOLATILITY: "no implied volatility in the provider's rows", NO_ATM_IV: "no at-the-money volatility", EXPIRED_AT_SNAPSHOT: "already expired when the snapshot was taken" };
/** Phase 2: implied-volatility TERM STRUCTURE by underlying and expiry, from the feed's own option-chain snapshot. Missing data is said, never filled in. */
function TermStructurePanel() {
  const q = useTermStructure(), d = q.data, list = d?.underlyings ?? [];
  return (
    <RSection n={3} icon="gauge" id="mk-term" title="Implied volatility by expiry (term structure)" className="page-block span2" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
      <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: !!d && (d.status !== "OK" || list.length === 0) })} what="the term structure" emptyHint={d?.status === "NO_SNAPSHOT" ? "No option-chain snapshot from the market feed yet. Refresh the option data in the Integration Hub: nothing is estimated." : d?.status === "UNREADABLE" ? "The option-chain snapshot failed the strict checks, so nothing is shown." : "The snapshot has no chains."} onRetry={() => void q.refetch()}>
        {d && d.status === "OK" && <>
          <p className="xs muted m-0 mb-2" data-testid="term-source">From {d.source} · snapshot {d.asOf ? formatIst(d.asOf) : "time unknown"}{d.ageSeconds !== null ? ` (${ageText(d.ageSeconds)})` : ""} · days to expiry are counted from the snapshot, not from now. Implied volatility is the provider&rsquo;s; TWINS computes none of its own until a risk-free rate is set (decision D9).</p>
          {list.map((u) => (
            <div key={u.underlying} className="stack mb-3" data-testid="term-underlying">
              <p className="small m-0"><b>{u.underlying}</b> · {u.shape ? <span data-testid="term-shape">{SHAPE[u.shape]}{u.frontMinusBackPoints !== null ? ` (front minus back ${u.frontMinusBackPoints} points)` : ""}</span> : <span className="muted" data-testid="term-shape">no curve: fewer than two expiries carry a usable volatility</span>}</p>
              <DataTable caption={`${u.underlying} implied volatility by expiry`} rows={u.expiries} rowKey={(e) => e.expiry} columns={[
                { key: "e", header: "Expiry", render: (e) => e.expiry }, { key: "d", header: "Days (at snapshot)", render: (e) => (e.days === null ? "—" : String(e.days)) },
                { key: "v", header: "At-the-money IV", render: (e) => (e.atmIv !== null ? <span className="num">{e.atmIv}%</span> : <span className="muted small" data-testid="term-missing">{WHY_NO_IV[e.reason ?? ""] ?? "unavailable"}</span>) },
                { key: "c", header: "Rows with IV", hideOnMobile: true, render: (e) => <span className="num">{e.rowsWithIv} of {e.rows}</span> },
              ]} />
            </div>
          ))}
        </>}
      </DataRegion>
    </RSection>
  );
}

/** Market Intelligence: only what verified, session-authorised shared routes provide (Telegram channel health, scans, candidate counts). */
export function MarketScreen() {
  const ch = useChannels(), scans = useScans(5), cands = useCandidates({ limit: 50, offset: 0 });
  const channels = ch.data?.channels ?? [], bad = channels.filter((c) => FRESH_BAD.has(c.health.status)).length;
  const chState = deriveState({ loading: ch.isLoading, error: ch.error, hasData: !!ch.data, empty: channels.length === 0, stale: channels.length > 0 && bad === channels.length, partial: bad > 0 && bad < channels.length });
  const scanRows = scans.data?.scans ?? [], scState = deriveState({ loading: scans.isLoading, error: scans.error, hasData: !!scans.data, empty: scanRows.length === 0, stale: scanRows[0]?.status !== undefined && scanRows[0].status !== "COMPLETED" ? true : undefined });
  const list = cands.data?.candidates ?? [], by = (s: string): number => list.filter((c) => c.source === s).length;
  const cState = deriveState({ loading: cands.isLoading, error: cands.error, hasData: !!cands.data, empty: list.length === 0 });
  return (
    <>
      <PageHead eyebrow="Research workspace" title="Market intelligence" art="trading-bull-bear" subtitle="Channel, claim and playbook intelligence from the archive." status={<span className="badge b-neutral">Read-only</span>} actions={<Link className="btn" href="/opportunities">Opportunities</Link>}><p>The evidence the platform has captured: Telegram channel activity, opportunity scans and the candidates they produced. There is no live market feed.</p></PageHead>
      <div className="grid">
        <Figures label="Intelligence at a glance" items={[
          { label: "Telegram channels", value: ch.data ? <span className="num">{channels.length}</span> : "—" },
          { label: "Stale, silent or no data", value: ch.data ? <span className="num">{bad}</span> : "—", tone: ch.data && bad > 0 ? "warn" : "default" },
          { label: "Latest scan", value: scanRows[0] ? <span className="small">{label(scanRows[0].status)}</span> : "—", tone: "muted" },
          { label: "Candidates loaded", value: cands.data ? <span className="num">{list.length}</span> : "—" },
          { label: "Channel reliability", value: <AvailabilityBadge kind="UNAVAILABLE" />, tone: "muted" },
        ]} />
        <Note tone="pending">No live market data: nothing here streams. Prices and regimes come from the market feed's last snapshot, each with its time. Channel reliability is NOT AVAILABLE: it needs resolved real outcomes.</Note>
        <div className="rgrid">
          <RegimePanel />
          <div className="span2"><OptionChainPanel /></div>
          <TermStructurePanel />
          <OptionsAnalyticsPanel />
          <RSection n={4} icon="target" id="ev-h" title="Candidates found" className="page-block" aside={<LoadedAt updatedAt={cands.dataUpdatedAt} />}>
            <DataRegion state={cState} what="candidates" emptyHint="No candidates yet." onRetry={() => void cands.refetch()}>
              <SplitBar label="Candidates by origin" parts={[{ name: SOURCE_LABEL["TELEGRAM"] ?? "Telegram", count: by("TELEGRAM"), tone: "a" }, { name: SOURCE_LABEL["INDEPENDENT"] ?? "Independent", count: by("INDEPENDENT"), tone: "b" }, { name: SOURCE_LABEL["ADMIN_IDEA"] ?? "Administrator's idea", count: by("ADMIN_IDEA"), tone: "c" }]} />
              <KV2 label="Candidates by origin" cols={1} items={[[SOURCE_LABEL["TELEGRAM"] ?? "Telegram", String(by("TELEGRAM"))], [SOURCE_LABEL["INDEPENDENT"] ?? "Independent", String(by("INDEPENDENT"))], [SOURCE_LABEL["ADMIN_IDEA"] ?? "Administrator's idea", String(by("ADMIN_IDEA"))]]} />
              <p className="small muted m-0">Counts are of the {list.length} most recent candidates loaded, not an all-time total. <Link href="/opportunities">Browse the opportunities</Link> to see each one with its evidence.</p>
            </DataRegion>
          </RSection>
          <RSection n={7} icon="lock" id="na-h" title="Not available" className="page-block">
            <ul className="plain rows-gap">
              {NOT_AVAILABLE.map(([t, why]) => <li key={t}><AvailabilityBadge kind="UNAVAILABLE" /> <b>{t}</b><div className="small muted">{why}</div></li>)}
            </ul>
          </RSection>
          <RSection n={5} icon="send" id="ch-h" title="Channel health" className="page-block span2" aside={<LoadedAt updatedAt={ch.dataUpdatedAt} />}>
          <DataRegion state={chState} what="channels" emptyHint="No Telegram channel is connected yet, so no channel evidence exists." staleNote="Every channel is stale or silent; the latest messages may be old." partialNote={`${bad} of ${channels.length} channels are stale, silent or have no data; the others are active.`} onRetry={() => void ch.refetch()}>
            <ul className="board" aria-label="Channel health board">
              {channels.map((c) => (
                <li key={c.id} className={FRESH_BAD.has(c.health.status) ? "attn" : undefined}>
                  <div className="bd-head"><b>{c.name ?? "Unnamed"}</b><span className="badge b-neutral">{label(c.health.status)}</span></div>
                  <div className="bd-facts"><span>Last message {c.lastMessageAt ? formatIst(c.lastMessageAt) : "none"}</span><span><b className="num">{c.messages24h}</b> messages in 24 h</span><span>Capture {label(c.health.capture).toLowerCase()}</span></div>
                  <SplitBar label={`${c.name ?? c.channel} claims`} parts={[{ name: "Parsed", count: c.claims.claim, tone: "a" }, { name: "Ambiguous", count: c.claims.ambiguous, tone: "c" }, { name: "Unsupported", count: c.claims.unsupported, tone: "flat" }]} />
                </li>
              ))}
            </ul>
            <h3 className="small subhead">Channel detail</h3>
            <p className="small m-0"><Link href="/channels">Open Telegram channels</Link> for each channel's claims, what the pipeline did with them and how each claim compares with archived history.</p>
            <DataTable caption="Telegram channels" rows={channels} rowKey={(c) => c.id} columns={[
              { key: "n", header: "Channel", render: (c) => <><b>{c.name ?? "Unnamed"}</b> <span className="xs muted mono">{c.channel}</span></> },
              { key: "st", header: "Activity", render: (c) => <span className="badge b-neutral">{label(c.health.status)}</span> },
              { key: "last", header: "Last message", render: (c) => (c.lastMessageAt ? <>{formatIst(c.lastMessageAt)}</> : <span className="muted">none</span>) },
              { key: "m24", header: "Messages 24 h", align: "right", render: (c) => <span className="num">{c.messages24h}</span> },
              { key: "cap", header: "Capture", hideOnMobile: true, render: (c) => label(c.health.capture) },
              { key: "cl", header: "Claims (parsed / ambiguous / unsupported)", hideOnMobile: true, render: (c) => <span className="num">{c.claims.claim} / {c.claims.ambiguous} / {c.claims.unsupported}</span> },
              { key: "rel", header: "Reliability", hideOnMobile: true, render: () => <AvailabilityBadge kind="UNAVAILABLE" /> },
            ]} />
            {ch.data && <p className="small muted">{ch.data.reliabilityNote}</p>}
          </DataRegion>
          </RSection>
          <RSection n={6} icon="search" id="sc-h" title="Opportunity scans" className="page-block span2" aside={<LoadedAt updatedAt={scans.dataUpdatedAt} />}>
          <DataRegion state={scState} what="scans" emptyHint="No scan has run yet." staleNote="The most recent scan did not complete." onRetry={() => void scans.refetch()}>
            <DataTable caption="Latest opportunity scans" rows={scanRows} rowKey={(s) => s.id} columns={[
              { key: "k", header: "Scan", render: (s) => label(s.kind) }, { key: "st", header: "Status", render: (s) => <span className="badge b-neutral">{label(s.status)}</span> },
              { key: "d", header: "Data", render: (s) => <DataSourceBadge dataSource={s.dataSource} /> },
              { key: "u", header: "Universe", align: "right", hideOnMobile: true, render: (s) => <span className="num">{s.universeSize}</span> },
              { key: "c", header: "Candidates", align: "right", render: (s) => <span className="num">{s.candidates}</span> },
              { key: "sk", header: "Skipped", align: "right", hideOnMobile: true, render: (s) => <span className="num">{Array.isArray(s.skipped) ? s.skipped.length : "—"}</span> },
              { key: "t", header: "Started", render: (s) => formatIst(s.startedAt) },
              { key: "e", header: "Error", hideOnMobile: true, render: (s) => s.errorKind ?? "—" },
            ]} />
          </DataRegion>
          </RSection>
        </div>
      </div>
    </>
  );
}
