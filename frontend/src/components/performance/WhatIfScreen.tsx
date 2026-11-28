"use client";
import Link from "next/link";
import { useCounterfactuals } from "@/api/counterfactualHooks";
import type { CounterfactualItemT } from "@/api/counterfactualTypes";
import { formatIst, formatPrice } from "@/lib/format";
import { deriveState } from "@/state/dataState";
import { Banner, PageHead } from "@/ui/primitives";
import { DataRegion } from "@/ui/state";
import { DataTable } from "@/ui/table";
import { Card, WorkArea } from "@/ui/trading";

/** What each status means, in the trader's words. Nothing is inferred beyond the recorded status. */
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

/**
 * Phase 9 step 30 (OL-02): what the plans of the trader's own decisions NOT taken would have done. HYPOTHETICAL from top to bottom: its own route (/counterfactuals), its own query, its own
 * screen. Nothing here is added to, averaged with or shown beside an actual result; the actual results are one link away on Performance, and the two are never on the same screen.
 */
export function WhatIfScreen() {
  const q = useCounterfactuals(), d = q.data, rows = d?.counterfactuals ?? [], s = d?.summary;
  return (
    <>
      <PageHead eyebrow="Trade" title="What if: decisions not taken" art="performance-improvement" subtitle="What the plans you did not take would have done on the bars that followed. Hypothetical: this is not your performance."
        status={<span className="badge b-warn" data-testid="hypothetical-badge">HYPOTHETICAL · NOT YOUR PERFORMANCE</span>} />
      <WorkArea railLabel="How to read this" rail={<>
        <Card title="How to read this" testId="whatif-about">
          <ul className="checklist small">
            {[["Hypothetical", "no order was placed and no money or paper position was involved"], ["Gross R", "in units of the plan's risk from the would-be fill to its stop, before costs, slippage and sizing"], ["First target closes it", "partial bookings and stop moves are not modelled"], ["Never added to your results", "your actual results are on Performance, and nothing here changes them"]].map(([t, x]) => <li key={t}><b>{t}</b>: {x}</li>)}
          </ul>
          <Banner label="Hypothetical">These are what-if figures for recommendations you did not take. They are not trades, they are not your performance, and they are never added to it.</Banner>
        </Card>
        <Card title="Your actual results">
          <ul className="alist small"><li><span><Link className="a-t" href="/performance">Outcomes &amp; performance</Link><span className="a-s block">what your paper trades actually did</span></span></li></ul>
        </Card>
      </>} main={
        <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: !!d && rows.length === 0, privateRoute: true })} what="the what-if results" emptyHint="No recommendation you did not take has been checked yet. A check runs only after a decision's entry window has closed and the bars that followed are stored." onRetry={() => void q.refetch()}>
          {s && <Card title="Summary of the plans not taken" testId="whatif-summary">
            <dl className="kv stack">
              <dt>Checked</dt><dd>{s.total} plan(s): {s.concluded} reached an outcome, {s.notEntered} would not have filled, {s.notMeasurable} could not be measured</dd>
              <dt>Average, if taken</dt><dd data-testid="whatif-mean">{r2(s.meanRGross)} gross per plan{s.concluded ? `, over ${s.concluded}` : ""}</dd>
              <dt>Reached the first target</dt><dd data-testid="whatif-targets">{s.concluded ? `${s.byStatus.TARGET_1 ?? 0} of ${s.concluded}` : "—"}</dd>
            </dl>
            {!s.enoughToRead && <p className="small muted" data-testid="whatif-sample">{s.concluded} outcome(s) is too few to read anything into: at least 20 are needed before these figures say anything about the plans you skip.</p>}
          </Card>}
          <DataTable<CounterfactualItemT> caption="Plans you did not take, and what they would have done" rows={rows} rowKey={(r) => r.id} wide columns={[
            { key: "i", header: "Instrument", render: (r) => (r.plan ? <><b>{r.plan.underlying}</b> <span className="xs muted">{r.plan.side === "BUY" ? "Buy" : "Sell"}{r.plan.setup ? ` · ${r.plan.setup}` : ""}</span></> : <span className="muted">not available</span>) },
            { key: "w", header: "Recommended", hideOnMobile: true, render: (r) => formatIst(r.plan?.decidedAt ?? null) },
            { key: "y", header: "What happened", render: (r) => (r.decisionState ? DECISION[r.decisionState] ?? r.decisionState : "—") },
            { key: "s", header: "If you had taken it", wrap: true, render: (r) => <>{WHAT_IF_STATUS[r.status]}{r.reason && REASON[r.reason] ? <span className="xs muted block">{REASON[r.reason]}</span> : null}</> },
            { key: "e", header: "Would-be entry", hideOnMobile: true, align: "right", render: (r) => (r.entry ? <span className="num">{formatPrice(r.entry.price)}</span> : "—") },
            { key: "x", header: "Would-be exit", hideOnMobile: true, align: "right", render: (r) => (r.exit ? <span className="num">{formatPrice(r.exit.price)}</span> : "—") },
            { key: "r", header: "Gross R (hypothetical)", align: "right", sortValue: (r) => r.rGross, render: (r) => <span className="num">{r2(r.rGross)}</span> },
            { key: "c", header: "Checked", hideOnMobile: true, render: (r) => formatIst(r.evaluatedAt) },
          ]} />
        </DataRegion>
      } />
    </>
  );
}
