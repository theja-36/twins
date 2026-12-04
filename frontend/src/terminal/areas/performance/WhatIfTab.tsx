"use client";
/**
 * Performance · What if (replaces classic WhatIfScreen). HYPOTHETICAL from top to bottom: its own route (/counterfactuals), its own query, its own tab. Nothing here is added to, averaged with
 * or shown beside an actual result; the actual results are on the Results tab. Every figure is the server's; the only formatting is "+2.00 R".
 */
import Link from "next/link";
import { useCounterfactuals } from "@/api/counterfactualHooks";
import type { CounterfactualItemT } from "@/api/counterfactualTypes";
import { formatIst, formatPrice } from "@/lib/format";
import { Badge, Callout, DataTable, EmptyState, Grid, KeyValue, Panel } from "@/ds/components";
import { Region } from "./parts";

export const WHAT_IF_STATUS: Record<CounterfactualItemT["status"], string> = {
  TARGET_1: "Would have reached its first target",
  STOPPED: "Would have been stopped out",
  AMBIGUOUS: "Unclear: one bar touched both the stop and the target, so it is counted at the stop",
  OPEN_AT_HORIZON: "Still open at the end of the horizon, valued at that bar's close",
  NOT_ENTERED: "Would not have filled before the entry window closed",
  NOT_MEASURABLE: "Not measurable",
  NO_MARKET_DATA: "No market data to check it against",
};
const REASON: Record<string, string> = { NO_STOP: "the plan had no stop", NO_TARGET: "the plan had no target", NO_ENTRY_LEVEL: "the plan had no entry level", FILL_BEYOND_STOP: "the would-be fill was already beyond the stop", NO_BARS: "no bars were stored for the instrument", OPTION_PREMIUM_BARS_NOT_STORED: "option premium bars are not stored, and the index is never used in their place", ENTRY_WINDOW_CLOSED: "no bar traded into the entry level in time" };
const DECISION: Record<string, string> = { REJECTED: "You declined it", EXPIRED: "It expired", CANCELLED: "It was cancelled", SUPERSEDED: "A newer recommendation replaced it" };
const r2 = (v: number | null): string => (v === null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)} R`);

export function WhatIfTab() {
  const q = useCounterfactuals();
  return (
    <div className="ds-grid">
      <div><span className="ds-badge" data-tone="warn" data-testid="hypothetical-badge">HYPOTHETICAL · NOT YOUR PERFORMANCE</span></div>
      <Callout tone="warn"><span data-testid="whatif-about"><strong>Hypothetical.</strong> These are what-if figures for recommendations you did not take. No order was placed and no money or paper position was involved. Gross R is in units of the plan&rsquo;s risk from the would-be fill to its stop, before costs, slippage and sizing; the first target closes it (partial bookings and stop moves are not modelled). They are not trades, they are not your performance, and they are never added to it. Your actual results are on <Link href="/performance">Outcomes &amp; performance</Link>.</span></Callout>
      <Region q={q} what="what-if results" isEmpty={(d) => d.counterfactuals.length === 0}
        empty={<EmptyState title="Nothing checked yet">No recommendation you did not take has been checked yet. A check runs only after a decision&rsquo;s entry window has closed and the bars that followed are stored.</EmptyState>}>{(d) => (
        <Grid main>
          <Panel title="Plans you did not take (hypothetical)" flush>
            <DataTable<CounterfactualItemT> caption="Plans you did not take, and what they would have done" rows={d.counterfactuals} rowKey={(r) => r.id} columns={[
              { key: "i", header: "Instrument", render: (r) => (r.plan ? <span><strong>{r.plan.underlying}</strong> <span className="ds-xsmall ds-muted">{r.plan.side === "BUY" ? "Buy" : "Sell"}{r.plan.setup ? ` · ${r.plan.setup}` : ""}</span></span> : <span className="ds-muted">not available</span>) },
              { key: "w", header: "Recommended", render: (r) => formatIst(r.plan?.decidedAt ?? null) },
              { key: "y", header: "What happened", render: (r) => (r.decisionState ? DECISION[r.decisionState] ?? r.decisionState : "—") },
              { key: "s", header: "If you had taken it", render: (r) => <span>{WHAT_IF_STATUS[r.status]}{r.reason && REASON[r.reason] ? <span className="ds-xsmall ds-muted"> · {REASON[r.reason]}</span> : null}</span> },
              { key: "e", header: "Would-be entry", num: true, render: (r) => (r.entry ? <span className="ds-num">{formatPrice(r.entry.price)}</span> : "—") },
              { key: "x", header: "Would-be exit", num: true, render: (r) => (r.exit ? <span className="ds-num">{formatPrice(r.exit.price)}</span> : "—") },
              { key: "r", header: "Gross R (hypothetical)", num: true, sort: (r) => r.rGross, render: (r) => <span className="ds-num">{r2(r.rGross)}</span> },
              { key: "c", header: "Checked", render: (r) => formatIst(r.evaluatedAt) },
            ]} />
          </Panel>
          <Panel title="Summary of the plans not taken" meta={<Badge tone="warn">Hypothetical</Badge>}>
            <div data-testid="whatif-summary">
              <KeyValue rows={[
                ["Checked", `${d.summary.total} plan(s): ${d.summary.concluded} reached an outcome, ${d.summary.notEntered} would not have filled, ${d.summary.notMeasurable} could not be measured`],
                ["Average, if taken", <span key="m" data-testid="whatif-mean">{r2(d.summary.meanRGross)} gross per plan{d.summary.concluded ? `, over ${d.summary.concluded}` : ""}</span>],
                ["Reached the first target", <span key="t" data-testid="whatif-targets">{d.summary.concluded ? `${d.summary.byStatus.TARGET_1 ?? 0} of ${d.summary.concluded}` : "—"}</span>],
              ]} />
              {!d.summary.enoughToRead && <p className="ds-small ds-muted ds-mt-2" data-testid="whatif-sample">{d.summary.concluded} outcome(s) is too few to read anything into: at least 20 are needed before these figures say anything about the plans you skip.</p>}
              {d.notes.length > 0 && <ul className="ds-small ds-muted ds-mt-2">{d.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
            </div>
          </Panel>
        </Grid>
      )}</Region>
    </div>
  );
}
