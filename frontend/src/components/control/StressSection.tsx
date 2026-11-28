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
type Events = NonNullable<RiskStressResponse["events"]>;
type Group = NonNullable<Events["measurement"]>["groups"][number];
const pct = (v: number | null): string => (v === null ? "—" : `${v > 0 ? "+" : ""}${formatDecimal(v)}%`);
const MISSING_TEXT = (code: Events["missing"][number], e: Events): string => ({
  NO_EVENT_CALENDAR: "no economic calendar history is configured on this system",
  EVENT_CALENDAR_UNREADABLE: "the configured economic calendar file could not be read",
  NO_PRICE_HISTORY: `no platform dataset holds daily bars of ${e.instrument}`,
  NOT_MARKET_HISTORY: `the only daily ${e.instrument} bars are ${e.dataset?.provenance ?? "synthetic"} data, and a shock is never measured on synthetic bars`,
  NO_EVENTS: "the calendar holds no past event",
  INSUFFICIENT_HISTORY: `no kind of event has ${e.measurement?.minOccurrences ?? 10} measured days yet`,
})[code];

/** RA-07 (Phase 9 step 31): event scenarios MEASURED from past events. Shown apart from the standard scenarios; without the inputs it says which are missing and shows no figure. */
function EventStress({ e, cols }: { e: Events; cols: Array<{ key: string; header: string; render: (r: Row) => React.ReactNode }> }) {
  const groupCols = [
    { key: "n", header: "Kind of event", render: (g: Group) => <b>{g.name}</b> },
    { key: "m", header: "Measured days", align: "right" as const, render: (g: Group) => <span className="num">{g.measured} of {g.occurrences}</span> },
    { key: "d", header: "Worst fall", align: "right" as const, render: (g: Group) => <span className="num">{pct(g.worstDownPct)}</span> },
    { key: "u", header: "Largest rise", align: "right" as const, render: (g: Group) => <span className="num">{pct(g.worstUpPct)}</span> },
    { key: "s", header: "Scenario", render: (g: Group) => (g.status === "SCENARIO" ? <span className="badge b-ok">MEASURED</span> : <span className="badge b-na">TOO FEW DAYS</span>) },
  ];
  return (
    <div className="mt-4" data-testid="stress-events">
      <p className="small m-0 mb-2"><b>Event scenarios, measured from past events</b> on {e.instrument}</p>
      {e.state === "OK" && e.measurement && e.stress?.report ? (
        <>
          <p className="small muted m-0 mb-2" data-testid="stress-events-source">Each shock is the worst move {e.instrument} actually made on the reaction day of past events of that kind: {e.calendar?.events ?? 0} past events from {e.calendar?.source}, daily bars from {e.dataset?.datasetKey} ({e.dataset?.provenance}, {e.dataset?.bars} days).</p>
          <DataTable caption="Event stress scenarios for your open paper positions" columns={cols} rows={e.stress.report.results} rowKey={(r) => r.id} />
          <details className="explain mt-3"><summary>Kinds of event measured ({e.measurement.groups.length})</summary><DataTable caption="Kinds of event and their measured moves" columns={groupCols} rows={e.measurement.groups} rowKey={(g) => g.key} /></details>
        </>
      ) : (
        <PlannedPanel title="Event scenarios not available" kind="UNAVAILABLE"><span data-testid="stress-events-missing">No event scenario is shown, because {e.missing.map((m) => MISSING_TEXT(m, e)).join("; and ")}. A shock is only ever a measured move, never an assumed one.</span></PlannedPanel>
      )}
    </div>
  );
}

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
            {d.events && <EventStress e={d.events} cols={cols} />}
            {d.excluded.length > 0 && (
              <div className="mt-3" data-testid="stress-excluded">
                <p className="small m-0"><b>Left out ({d.excluded.length})</b>: not counted in any scenario above.</p>
                <ul className="plain small">{d.excluded.map((e, i) => <li key={`${e.exchange}:${e.instrument}:${i}`}><b>{e.instrument}</b>: {EXCLUDED_TEXT[e.reason]}</li>)}</ul>
              </div>
            )}
            <details className="explain mt-3" data-testid="stress-method"><summary>How this is calculated</summary>
              <ul className="plain small muted">{[...d.assumptions, ...(d.report?.limitations ?? []), ...(d.events?.measurement?.limitations ?? [])].map((a) => <li key={a}>{a}</li>)}</ul>
              <p className="xs muted m-0">Method {d.method} ({d.version}), worked out {formatIst(d.asOf)}. A what-if, not a forecast: it places, closes and approves nothing.</p>
            </details>
          </div>
        )}
      </DataRegion>
    </Section>
  );
}
