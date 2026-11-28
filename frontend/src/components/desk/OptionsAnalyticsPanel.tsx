"use client";
/**
 * Phase 6 step 7: OPTIONS AND VOLATILITY ANALYTICS on Market Intelligence (administrators). Everything here is CALCULATED by TWINS (options-analytics-v1) from the market feed's own files, and the panel
 * says so: nothing is shown as provider data. A value that cannot be computed shows its reason instead of a number:
 * - OI buildup needs two observations of a contract (step 17: the previous one comes from the stored snapshot history);
 * - IV rank needs 60 days of implied volatility;
 * - Greeks need a risk-free rate (decision D9).
 */
import { useOptionsAnalytics } from "@/api/providerHooks";
import type { OptionsAnalyticsT } from "@/api/feedAnalyticsTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { LoadedAt } from "@/components/desk/parts";
import { RSection } from "@/ui/reference";

type U = OptionsAnalyticsT["underlyings"][number];
type C = OptionsAnalyticsT["chains"][number];
type D = { availability: string; value: unknown; reason: string | null };
const pct = (d: D & { value: number | null }, suffix = "%") => (d.value !== null ? <span className="num">{d.value.toFixed(2)}{suffix}</span> : <span className="muted small">{d.reason ?? "not available"}</span>);
const FRESH_TONE: Record<string, string> = { FRESH: "b-ok", STALE: "b-warn", UNKNOWN: "b-na", INVALID: "b-bad" };
export function FreshnessBadge({ state }: { state: string }) { return <span className={`badge ${FRESH_TONE[state] ?? "b-na"}`} data-freshness={state}>{state}</span>; }

export function OptionsAnalyticsPanel() {
  const q = useOptionsAnalytics(), d = q.data;
  const ucols = [
    { key: "u", header: "Underlying", render: (u: U) => <b>{u.underlying}</b> },
    { key: "c", header: "Historical volatility (close-to-close)", align: "right" as const, render: (u: U) => pct(u.hvCloseToClose) },
    { key: "p", header: "Historical volatility (Parkinson)", align: "right" as const, hideOnMobile: true, render: (u: U) => pct(u.hvParkinson) },
    { key: "r", header: "Short ÷ long volatility", align: "right" as const, render: (u: U) => pct(u.volatilityRatio, "") },
    { key: "b", header: "Bars", align: "right" as const, hideOnMobile: true, render: (u: U) => <span className="num">{u.bars}</span> },
  ];
  const ccols = [
    { key: "k", header: "Chain", render: (c: C) => <b>{c.key}</b> },
    { key: "s", header: "Median spread", align: "right" as const, render: (c: C) => (c.liquidity.value ? <span className="num">{c.liquidity.value.medianSpreadPct.toFixed(2)}%</span> : <span className="muted small">{c.liquidity.reason}</span>) },
    { key: "g", header: "Grades A / B / C / D", hideOnMobile: true, render: (c: C) => { const v = c.liquidity.value; return v ? <span className="num">{[v.byGrade.A, v.byGrade.B, v.byGrade.C, v.byGrade.D].join(" / ")}</span> : "—"; } },
    { key: "o", header: "OI buildup", render: (c: C) => (c.oiBuildup.classified > 0 ? <span className="num">{c.oiBuildup.classified} contracts</span> : <span className="muted small">{c.oiBuildup.reason}</span>) },
    { key: "i", header: "IV rank", hideOnMobile: true, render: (c: C) => (c.ivRank.value ? <span className="num">{c.ivRank.value.rank}</span> : <span className="muted small">{c.ivRank.reason}</span>) },
    { key: "x", header: "Greeks", render: (c: C) => (c.greeks.availability === "AVAILABLE" ? <span className="badge b-ok">FROM PROVIDER</span> : <span className="badge b-na">NOT AVAILABLE</span>) },
  ];
  return (
    <RSection n={8} icon="gauge" id="mk-analytics" title="Options and volatility analytics (calculated)" className="page-block span2" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
      <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: !!d && d.status === "NO_FEED" })} what="the options analytics" emptyHint="No market feed files to calculate from." onRetry={() => void q.refetch()}>
        {d && d.status === "OK" && (
          <div data-testid="options-analytics">
            <p className="small m-0 mb-2">Calculated by TWINS from the market feed ({d.version}); these are not provider figures.{" "}
              {d.freshness.quotes && <>Quotes <FreshnessBadge state={d.freshness.quotes.state} /> <span className="muted">{d.freshness.quotes.reason}</span>.</>}{" "}
              {d.freshness.bars && <>Price bars <FreshnessBadge state={d.freshness.bars.state} />.</>}
            </p>
            <DataTable caption="Historical volatility by underlying (annualised, calculated)" columns={ucols} rows={d.underlyings} rowKey={(u) => u.underlying} />
            <DataTable caption="Option chains: liquidity, OI buildup, IV rank and Greeks" columns={ccols} rows={d.chains} rowKey={(c) => c.key} />
            {d.chains[0] && d.chains[0].greeks.availability === "UNAVAILABLE" && <p className="small m-0 mt-2" data-testid="greeks-reason">Greeks: {d.chains[0].greeks.reason}.</p>}
            <p className="small m-0 mt-2" data-testid="snapshot-history">{!d.history || d.history.snapshots === 0 ? "Snapshot history: none stored yet. OI buildup and IV rank need earlier snapshots, which the worker keeps once its snapshot cycle is switched on." : `Snapshot history: ${d.history.snapshots} stored, ${d.history.first ? formatIst(d.history.first) : "?"} to ${d.history.last ? formatIst(d.history.last) : "?"}; OI buildup compares with ${d.history.previousAt ? formatIst(d.history.previousAt) : "no earlier snapshot"}.`}</p>
            <details className="explain mt-3" data-testid="analytics-method"><summary>How these are calculated, and from which files</summary>
              <ul className="plain small">{d.methods.map((m) => <li key={m}>{m}</li>)}<li>Risk-free rate: {d.riskFreeRateReason}.</li></ul>
              <ul className="plain small">{d.lineage.filter((l) => l.present).map((l) => <li key={l.file}><b>{l.file}</b>: {l.provider ?? "provider unknown"}, data time {l.asOf ? formatIst(l.asOf) : "unknown"}, SHA-256 <code className="xs">{l.sha256?.slice(0, 16)}…</code></li>)}</ul>
            </details>
          </div>
        )}
      </DataRegion>
    </RSection>
  );
}
