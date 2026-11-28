"use client";
/**
 * B-11: the stress test of the selected account's own open paper positions (GET /risk/stress, `portfolio-stress-v1` on `scenario-stress-v1`).
 *
 * A what-if, never an approval or a forecast. Every number comes from the server. The screen also shows:
 * - which positions were stressed, and at which fresh mark;
 * - which positions were left out, and why;
 * - every assumption the result rests on.
 */
import { useRiskStress } from "@/api/capitalHooks";
import type { RiskStressResponse } from "@/api/capitalTypes";
import { deriveState } from "@/state/dataState";
import { formatDecimal, formatIst, formatMoney } from "@/lib/format";
import { PnlValue } from "@/ui/badges";
import { DataTable } from "@/ui/table";
import { DataRegion, PlannedPanel } from "@/ui/state";
import { LoadedAt, Section } from "@/components/desk/parts";

type Row = NonNullable<RiskStressResponse["report"]>["results"][number];
type Stressed = RiskStressResponse["stressed"][number];
type Excluded = RiskStressResponse["excluded"][number];
const EXCLUDED_TEXT: Record<Excluded["reason"], string> = {
  NO_FRESH_MARK: "no fresh price right now",
  OPTION_NEEDS_RATE: "an option: its Greeks need a risk-free rate, which is not configured yet (decision D9)",
  UNKNOWN_INSTRUMENT_KIND: "the position does not record whether it is a share, an index or an option",
  INVALID_POSITION: "its quantity or price could not be read",
};
const money = (n: number): string => formatMoney(n.toFixed(2));

export function StressSection({ accountId }: { accountId: string }) {
  const q = useRiskStress(accountId), d = q.data;
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: false, privateRoute: true });
  const cols = [
    { key: "s", header: "Scenario", render: (r: Row) => <b>{r.label}</b> },
    { key: "p", header: "Result", align: "right" as const, render: (r: Row) => <PnlValue value={r.pnl.toFixed(2)} /> },
    { key: "c", header: "Of capital", align: "right" as const, render: (r: Row) => <span className="num">{formatDecimal(r.pnlPctOfCapital)}%</span> },
    { key: "w", header: "Worst position", hideOnMobile: true, render: (r: Row) => (r.worstPosition ? <span>{r.worstPosition.symbol} <span className="num">{money(r.worstPosition.pnl)}</span></span> : <span className="muted">none loses</span>) },
    { key: "b", header: "Daily loss limit", render: (r: Row) => (r.breachesLimit ? <span className="badge b-bad">BREACHED</span> : <span className="badge b-ok">WITHIN</span>) },
  ];
  const posCols = [
    { key: "i", header: "Position", render: (p: Stressed) => <b>{p.instrument}</b> },
    { key: "s", header: "Side", render: (p: Stressed) => p.side },
    { key: "q", header: "Quantity", align: "right" as const, render: (p: Stressed) => <span className="num">{formatDecimal(p.quantity)}</span> },
    { key: "p", header: "Price used", align: "right" as const, render: (p: Stressed) => <span className="num">{formatDecimal(p.price)}</span> },
    { key: "t", header: "Stop", align: "right" as const, render: (p: Stressed) => (p.stop === null ? <span className="muted">none</span> : <span className="num">{formatDecimal(p.stop)}</span>) },
    { key: "a", header: "Price as of", hideOnMobile: true, render: (p: Stressed) => <span>{formatIst(p.priceAsOf)} <span className="muted">· {p.priceSource}</span></span> },
  ];
  return (
    <Section id="cr-s" title="Stress test (what-if)" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
      <DataRegion state={state} what="the stress test" deniedNote="This account is not available to you." onRetry={() => void q.refetch()}>
        {d && (
          <div data-testid="stress-test">
            {d.state === "OK" && d.report ? (
              <>
                <p className="small m-0 mb-2">
                  What your open paper positions would do in each scenario, compared with your daily loss limit of <b className="num">{formatDecimal(d.maxLossPct)}%</b> of your available capital (<span className="num">{money(d.report.capital)}</span>).
                  {d.report.anyBreach ? <> <b>At least one scenario breaches it.</b></> : <> No scenario breaches it.</>}
                </p>
                <DataTable caption="Stress scenarios for your open paper positions" columns={cols} rows={d.report.results} rowKey={(r) => r.id} />
                <details className="explain mt-3"><summary>Positions stressed ({d.stressed.length})</summary><DataTable caption="Positions included in the stress test" columns={posCols} rows={d.stressed} rowKey={(p) => `${p.exchange}:${p.instrument}:${p.side}`} /></details>
              </>
            ) : d.state === "NO_OPEN_POSITIONS" ? (
              <p className="small muted m-0">You have no open paper position, so there is nothing to stress.</p>
            ) : (
              <PlannedPanel title={d.state === "UNAVAILABLE" ? "Stress test not available" : "Nothing could be stressed"} kind="UNAVAILABLE">{d.reason ?? "No result."}</PlannedPanel>
            )}
            {d.excluded.length > 0 && (
              <div className="mt-3" data-testid="stress-excluded">
                <p className="small m-0"><b>Left out ({d.excluded.length})</b>: not counted in any scenario above.</p>
                <ul className="plain small">{d.excluded.map((e, i) => <li key={`${e.exchange}:${e.instrument}:${i}`}><b>{e.instrument}</b>: {EXCLUDED_TEXT[e.reason]}</li>)}</ul>
              </div>
            )}
            <details className="explain mt-3" data-testid="stress-method"><summary>How this is calculated</summary>
              <ul className="plain small muted">{[...d.assumptions, ...(d.report?.limitations ?? [])].map((a) => <li key={a}>{a}</li>)}</ul>
              <p className="xs muted m-0">Method {d.method} ({d.version}), worked out {formatIst(d.asOf)}. A what-if, not a forecast: it places, closes and approves nothing.</p>
            </details>
          </div>
        )}
      </DataRegion>
    </Section>
  );
}
