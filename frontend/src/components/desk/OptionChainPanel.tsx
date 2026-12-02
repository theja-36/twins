"use client";
import { useState } from "react";
import { useOptionChain } from "@/api/providerHooks";
import type { OptionChainT } from "@/api/providerTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { DataRegion } from "@/ui/state";
import { MetricStrip } from "@/ui/trading";
import { LoadedAt } from "./parts";
import { RSection } from "@/ui/reference";
import { cssVars } from "@/ui/viz";

/**
 * OPTION CHAIN (Phase 3, administrators: Market Intelligence). One expiry of the market feed's own chain snapshot, strike by strike: calls on the left, puts on the right, the strike in the
 * middle. Each open-interest bar is the strike's share of its side, as the server computed it; the at-the-money strike, the call and put walls and the max-pain strike are marked. Every figure
 * is the server's; a value the provider did not send is shown as a dash and said, never filled in. The chain describes positioning; it is not a signal.
 */
type Row = OptionChainT["rows"][number];
const n = (v: number | null | undefined): string => (v === null || v === undefined ? "—" : String(v));
const big = (v: number | null | undefined): string => (v === null || v === undefined ? "—" : v.toLocaleString("en-IN"));
function Bar({ pct, side }: { pct: number | null; side: "ce" | "pe" }) { return pct === null ? null : <span className={`oc-bar ${side}`} style={cssVars({ "--pct": pct })} /* FE-14: the stylesheet clamps and draws the width (v9.css .oc-bar) */ aria-hidden="true" />; }

export function OptionChainPanel() {
  const [key, setKey] = useState<string | null>(null), q = useOptionChain(key), d = q.data, a = d?.analytics ?? null;
  const st = deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: !!d && (d.status !== "OK" || d.rows.length === 0) });
  const mark = (r: Row): string[] => [a?.atmStrike === r.strike ? "ATM" : "", a?.callWall?.strike === r.strike ? "call wall" : "", a?.putWall?.strike === r.strike ? "put wall" : "", a?.maxPain?.strike === r.strike ? "max pain" : ""].filter(Boolean);
  const hint = d?.status === "NO_SNAPSHOT" ? "No option-chain snapshot from the market feed yet. Refresh the option data in the Integration Hub: nothing is estimated." : d?.status === "UNREADABLE" ? "The option-chain snapshot failed the strict checks, so nothing is shown." : d?.status === "NOT_FOUND" ? "That expiry is not in the snapshot." : "The snapshot has no rows for this expiry.";
  return (
    <RSection n={2} icon="candles" id="mk-chain" title="Option chain" className="page-block" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
      {d && d.available.length > 0 && <div className="field mw-320 mb-3"><label htmlFor="oc-key">Underlying and expiry</label>
        <select id="oc-key" className="input" value={key ?? d.key ?? ""} onChange={(e) => setKey(e.target.value)}>{d.available.map((k) => <option key={k} value={k}>{k.replaceAll(":", " · ")}</option>)}</select></div>}
      <DataRegion state={st} what="the option chain" emptyHint={hint} onRetry={() => void q.refetch()}>
        {d && d.status === "OK" && <>
          <p className="xs muted m-0 mb-2" data-testid="chain-source">From {d.source} · snapshot {d.asOf ? formatIst(d.asOf) : "time unknown"}{d.ageSeconds !== null && d.ageSeconds > 3600 ? <b className="t-alert" data-testid="chain-stale"> · stale: {d.ageSeconds > 86_400 ? "over a day old" : "over an hour old"}</b> : null} · {a ? `${a.coverage.strikes} strikes, ${a.coverage.withIv} of ${a.coverage.rows} rows carry implied volatility` : ""}</p>
          <MetricStrip label="Chain analytics" items={[
            { label: "Underlying", value: n(d.underlyingPrice) },
            { label: "Put-call ratio (OI)", value: n(a?.putCallRatioOpenInterest), sub: "puts ÷ calls, open interest" },
            { label: "Max pain", value: a?.maxPain ? n(a.maxPain.strike) : "—", sub: a?.maxPain?.distancePct !== null && a?.maxPain ? `${a.maxPain.distancePct}% from the underlying` : undefined },
            { label: "Call wall / put wall", value: <span className="num">{a?.callWall ? a.callWall.strike : "—"} / {a?.putWall ? a.putWall.strike : "—"}</span>, sub: "most open interest above / below" },
            { label: "At-the-money IV", value: a?.atmIv !== null && a?.atmIv !== undefined ? `${a.atmIv}%` : "—", sub: a?.atmIv === null ? "not reported by the provider" : `strike ${n(a?.atmStrike)}`, tone: a?.atmIv === null ? "muted" : "default" },
            { label: "Expected move", value: a?.expectedMovePct !== null && a?.expectedMovePct !== undefined ? `±${a.expectedMovePct}%` : "—", sub: a?.expectedMovePct === null ? "needs IV" : "one standard deviation", tone: a?.expectedMovePct === null ? "muted" : "default" },
          ]} />
          <div className="tblwrap mt-3" role="region" tabIndex={0} aria-label="Option chain by strike (scrollable)"><table className="oc" aria-label={`Option chain ${d.key?.replaceAll(":", " ") ?? ""}`}>
            <caption className="sr">Calls on the left, puts on the right; bars show each strike's share of its side's open interest</caption>
            <thead><tr><th scope="col" className="r">Call OI</th><th scope="col" className="r hide-sm">Call volume</th><th scope="col" className="r">Call IV</th><th scope="col" className="c">Strike</th><th scope="col">Put IV</th><th scope="col" className="hide-sm">Put volume</th><th scope="col">Put OI</th></tr></thead>
            <tbody>{d.rows.map((r) => { const m = mark(r); return (
              <tr key={r.strike} className={m.includes("ATM") ? "atm" : undefined} data-testid="chain-row">
                <td className="r oc-oi"><Bar pct={r.ce?.oiSharePct ?? null} side="ce" /><span className="num">{big(r.ce?.openInterest)}</span></td>
                <td className="r num hide-sm">{big(r.ce?.volume)}</td><td className="r num">{n(r.ce?.iv)}</td>
                <th scope="row" className="c oc-strike"><span className="num">{r.strike}</span>{m.length ? <span className="oc-tags">{m.map((t) => <span key={t} className="badge b-neutral">{t}</span>)}</span> : null}</th>
                <td className="num">{n(r.pe?.iv)}</td><td className="num hide-sm">{big(r.pe?.volume)}</td>
                <td className="oc-oi pe"><Bar pct={r.pe?.oiSharePct ?? null} side="pe" /><span className="num">{big(r.pe?.openInterest)}</span></td>
              </tr>); })}</tbody>
          </table></div>
          {a && a.notes.length > 0 && <p className="xs muted m-0 mt-2">Notes: {a.notes.map((x) => x.toLowerCase().replaceAll("_", " ")).join("; ")}.</p>}
          <p className="xs muted m-0 mt-1">Positioning, not a forecast: walls and max pain describe where contracts are outstanding.</p>
        </>}
      </DataRegion>
    </RSection>
  );
}
