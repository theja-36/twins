"use client";
/**
 * B-11 / RA-07: the stress test of the selected account's own open paper positions (classic StressSection). A what-if, never an approval or a forecast; every number is the server's.
 * It also shows which positions were stressed and at which fresh mark, which were left out and why, the event scenarios measured from past events (or which inputs are missing), and
 * every assumption. It writes nothing.
 */
import { useRiskStress } from "@/api/capitalHooks";
import type { RiskStressResponse } from "@/api/capitalTypes";
import { formatDecimal, formatIst, formatMoney } from "@/lib/format";
import { Badge, DataTable, Freshness, Panel, type Column } from "@/ds/components";
import { Region } from "./parts";

type Row = NonNullable<RiskStressResponse["report"]>["results"][number];
type Stressed = RiskStressResponse["stressed"][number];
type Excluded = RiskStressResponse["excluded"][number];
type Events = NonNullable<RiskStressResponse["events"]>;
type Group = NonNullable<Events["measurement"]>["groups"][number];
const EXCLUDED_TEXT: Record<Excluded["reason"], string> = {
  NO_FRESH_MARK: "no fresh price right now",
  OPTION_NEEDS_RATE: "an option: its Greeks need a risk-free rate, which is not configured yet (decision D9)",
  UNKNOWN_INSTRUMENT_KIND: "the position does not record whether it is a share, an index or an option",
  INVALID_POSITION: "its quantity or price could not be read",
};
const money = (n: number): string => formatMoney(n.toFixed(2));
const pct = (v: number | null): string => (v === null ? "—" : `${v > 0 ? "+" : ""}${formatDecimal(v)}%`);
const at = (ms: number) => (ms ? new Date(ms).toISOString() : null);
const MISSING_TEXT = (code: Events["missing"][number], e: Events): string => ({
  NO_EVENT_CALENDAR: "no economic calendar history is configured on this system",
  EVENT_CALENDAR_UNREADABLE: "the configured economic calendar file could not be read",
  NO_PRICE_HISTORY: `no platform dataset holds daily bars of ${e.instrument}`,
  NOT_MARKET_HISTORY: `the only daily ${e.instrument} bars are ${e.dataset?.provenance ?? "synthetic"} data, and a shock is never measured on synthetic bars`,
  NO_EVENTS: "the calendar holds no past event",
  INSUFFICIENT_HISTORY: `no kind of event has ${e.measurement?.minOccurrences ?? 10} measured days yet`,
})[code];
const Signed = ({ n }: { n: number }) => <span className={`ds-num ${n > 0 ? "ds-up" : n < 0 ? "ds-down" : ""}`}>{n > 0 ? "+" : ""}{money(n)}</span>;

const COLS: Array<Column<Row>> = [
  { key: "s", header: "Scenario", render: (r) => <strong>{r.label}</strong> },
  { key: "p", header: "Result", num: true, render: (r) => <Signed n={r.pnl} /> },
  { key: "c", header: "Of capital", num: true, render: (r) => <span className="ds-num">{formatDecimal(r.pnlPctOfCapital)}%</span> },
  { key: "w", header: "Worst position", render: (r) => (r.worstPosition ? <span>{r.worstPosition.symbol} <span className="ds-num">{money(r.worstPosition.pnl)}</span></span> : <span className="ds-muted">none loses</span>) },
  { key: "b", header: "Daily loss limit", render: (r) => (r.breachesLimit ? <Badge tone="bad">BREACHED</Badge> : <Badge tone="ok">WITHIN</Badge>) },
];

function EventStress({ e }: { e: Events }) {
  return (
    <div className="ds-grid" data-testid="stress-events">
      <p className="ds-small"><strong>Event scenarios, measured from past events</strong> on {e.instrument}</p>
      {e.state === "OK" && e.measurement && e.stress?.report ? (
        <>
          <p className="ds-small ds-muted" data-testid="stress-events-source">Each shock is the worst move {e.instrument} actually made on the reaction day of past events of that kind: {e.calendar?.events ?? 0} past events from {e.calendar?.source}, daily bars from {e.dataset?.datasetKey} ({e.dataset?.provenance}, {e.dataset?.bars} days).</p>
          <DataTable caption="Event stress scenarios for your open paper positions" columns={COLS} rows={e.stress.report.results} rowKey={(r) => r.id} />
          <details><summary className="ds-small">Kinds of event measured ({e.measurement.groups.length})</summary>
            <DataTable<Group> caption="Kinds of event and their measured moves" rows={e.measurement.groups} rowKey={(g) => g.key} columns={[
              { key: "n", header: "Kind of event", render: (g) => <strong>{g.name}</strong> },
              { key: "m", header: "Measured days", num: true, render: (g) => <span className="ds-num">{g.measured} of {g.occurrences}</span> },
              { key: "d", header: "Worst fall", num: true, render: (g) => <span className="ds-num">{pct(g.worstDownPct)}</span> },
              { key: "u", header: "Largest rise", num: true, render: (g) => <span className="ds-num">{pct(g.worstUpPct)}</span> },
              { key: "s", header: "Scenario", render: (g) => (g.status === "SCENARIO" ? <Badge tone="ok">MEASURED</Badge> : <Badge>TOO FEW DAYS</Badge>) },
            ]} />
          </details>
        </>
      ) : (
        <p className="ds-small ds-muted"><Badge>Unavailable</Badge> <span data-testid="stress-events-missing">No event scenario is shown, because {e.missing.map((m) => MISSING_TEXT(m, e)).join("; and ")}. A shock is only ever a measured move, never an assumed one.</span></p>
      )}
    </div>
  );
}

export function StressPanel({ accountId }: { accountId: string }) {
  const q = useRiskStress(accountId);
  return (
    <Panel title="Stress test (what-if)" id="cr-s" meta={<Freshness at={at(q.dataUpdatedAt)} staleAfterSec={900} />}>
      <Region q={q} what="stress test results" deniedNote="This account is not available to you.">{(d) => (
        <div className="ds-grid" data-testid="stress-test">
          {d.state === "OK" && d.report ? (
            <>
              <p className="ds-small">
                What your open paper positions would do in each scenario, compared with your daily loss limit of <strong className="ds-num">{formatDecimal(d.maxLossPct)}%</strong> of your available capital (<span className="ds-num">{money(d.report.capital)}</span>).
                {d.report.anyBreach ? <> <strong>At least one scenario breaches it.</strong></> : <> No scenario breaches it.</>}
              </p>
              <DataTable caption="Stress scenarios for your open paper positions" columns={COLS} rows={d.report.results} rowKey={(r) => r.id} />
              <details><summary className="ds-small">Positions stressed ({d.stressed.length})</summary>
                <DataTable<Stressed> caption="Positions included in the stress test" rows={d.stressed} rowKey={(p) => `${p.exchange}:${p.instrument}:${p.side}`} columns={[
                  { key: "i", header: "Position", render: (p) => <strong>{p.instrument}</strong> }, { key: "s", header: "Side", render: (p) => p.side },
                  { key: "q", header: "Quantity", num: true, render: (p) => <span className="ds-num">{formatDecimal(p.quantity)}</span> },
                  { key: "p", header: "Price used", num: true, render: (p) => <span className="ds-num">{formatDecimal(p.price)}</span> },
                  { key: "t", header: "Stop", num: true, render: (p) => (p.stop === null ? <span className="ds-muted">none</span> : <span className="ds-num">{formatDecimal(p.stop)}</span>) },
                  { key: "a", header: "Price as of", render: (p) => <span>{formatIst(p.priceAsOf)} <span className="ds-muted">· {p.priceSource}</span></span> },
                ]} />
              </details>
            </>
          ) : d.state === "NO_OPEN_POSITIONS" ? (
            <p className="ds-small ds-muted">You have no open paper position, so there is nothing to stress.</p>
          ) : (
            <p className="ds-small"><Badge>Unavailable</Badge> <strong>{d.state === "UNAVAILABLE" ? "Stress test not available" : "Nothing could be stressed"}.</strong> {d.reason ?? "No result."}</p>
          )}
          {d.events && <EventStress e={d.events} />}
          {d.excluded.length > 0 && (
            <div data-testid="stress-excluded">
              <p className="ds-small"><strong>Left out ({d.excluded.length})</strong>: not counted in any scenario above.</p>
              <ul className="ds-small">{d.excluded.map((e, i) => <li key={`${e.exchange}:${e.instrument}:${i}`}><strong>{e.instrument}</strong>: {EXCLUDED_TEXT[e.reason]}</li>)}</ul>
            </div>
          )}
          <details data-testid="stress-method"><summary className="ds-small">How this is calculated</summary>
            <ul className="ds-small ds-muted">{[...d.assumptions, ...(d.report?.limitations ?? []), ...(d.events?.measurement?.limitations ?? [])].map((a) => <li key={a}>{a}</li>)}</ul>
            <p className="ds-xsmall ds-muted">Method {d.method} ({d.version}), worked out {formatIst(d.asOf)}. A what-if, not a forecast: it places, closes and approves nothing.</p>
          </details>
        </div>
      )}</Region>
    </Panel>
  );
}
