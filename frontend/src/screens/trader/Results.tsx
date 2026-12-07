"use client";
/**
 * TRADER · Results (paths /performance, /what-if, /insights, /learn), each its own page:
 *  - /performance: the P&L calendar (server daily totals), the headline figures from the analytics overview (all paper outcomes; win rate, net P&L, expectancy, profit factor,
 *    drawdown, each with its sample and reliability), and the closed outcomes as recorded (net P&L, exit, final or partial, test data labelled).
 *  - /what-if: the HYPOTHETICAL results of decisions not taken (GET /counterfactuals), always labelled hypothetical and never added to a real figure.
 *  - /insights: what the recorded evidence supports, with sample sizes and limitations (advisory).
 *  - /learn: plain-language lessons about the parts of a TWINS recommendation (teaching content, not advice).
 * Nothing is summed here: every figure is the server's, with its own "not enough data" state.
 */
import { useState } from "react";
import type { PublicUser } from "@twins/api-contracts";
import { useSelectedAccount } from "@/api/controlHooks";
import { useInsights, useOutcomes, useOverview } from "@/api/analyticsHooks";
import { useCounterfactuals } from "@/api/counterfactualHooks";
import type { Metrics } from "@/api/analyticsTypes";
import { formatIst, formatMoney } from "@/lib/format";
import { Badge, Card, Chips, Empty, Notice, PageHeader, Region, SegPanel, SideTag, Stat, Stats, Table } from "@/design/ui";
import { DecisionArt, ProfitLossArt, TradingChartArt } from "@/design/art";
import { useHeaderArt } from "@/design/pageArt";
import { PnlCalendar } from "../shared/PnlCalendar";
import { Pnl, SectionNav, pnlTone, words } from "../shared/parts";

const pct = (v: number | null | undefined): string | null => (v === null || v === undefined ? null : `${(v * 100).toFixed(1)}%`);
const r2 = (v: number | null | undefined): string | null => (v === null || v === undefined ? null : v.toFixed(2));

export function ResultsScreen({ user, path }: { user: PublicUser; path: string }) {
  const T: Record<string, [string, string]> = { "/performance": ["Results", "What your paper trades achieved, day by day and overall."], "/what-if": ["What if", "Hypothetical: what the plans of the signals you did not take would have done."], "/insights": ["Insights", "What the recorded evidence supports, with its sample size and limits. Advisory only."], "/learn": ["Learn", "The ideas behind every part of a TWINS recommendation, in plain words."] };
  const [title, sub] = T[path] ?? T["/performance"] ?? ["", ""];
  return (
    <div className="page">
      <PageHeader title={title} sub={sub} meta={path === "/what-if" ? <Badge tone="warn">Hypothetical</Badge> : undefined} />
      <SectionNav label="Results sections" role={user.role} current={path} items={[{ path: "/performance", label: "Results" }, { path: "/what-if", label: "What if" }, { path: "/insights", label: "Insights" }, { path: "/learn", label: "Learn" }]} />
      <SegPanel id={path}>{path === "/what-if" ? <WhatIf /> : path === "/insights" ? <Insights /> : path === "/learn" ? <Learn /> : <Overview />}</SegPanel>
    </div>
  );
}

function Overview() {
  const sel = useSelectedAccount(), ov = useOverview(), out = useOutcomes({ limit: 100 }), [set, setSet] = useState<"all" | "validatedOnly" | "fixtureOnly">("all");
  const m: Metrics | undefined = ov.data?.data[set] ?? undefined;
  useHeaderArt({ trend: m ? pnlTone(m.netPnl) ?? "flat" : undefined }); // the header's graph ends the way the "Net profit" figure below reads: up for a profit, down for a loss
  return (
    <>
      <Card title="Profit and loss by day" className="cal-card">{sel.query.data || sel.query.isError ? <PnlCalendar accountId={sel.accountId || undefined} /> : null}</Card>
      <section className="section" aria-label="Overall">
        <div className="section-head"><h2>Overall</h2><div className="aside"><Chips label="Which outcomes" value={set} onChange={setSet} items={[{ id: "all", label: "All" }, { id: "validatedOnly", label: "Real data only" }, { id: "fixtureOnly", label: "Test data only" }]} /></div></div>
        <Region q={ov} what="your results" privateRoute>{() => m ? (<>
          {m.status === "INSUFFICIENT_DATA" && <Notice tone="warn" title="Not enough closed trades yet.">These figures are shown, but they cannot be relied on until more trades close ({m.eligible} so far).</Notice>}
          <Stats label="Overall results">
            <Stat label="Net profit" value={formatMoney(m.netPnl)} tone={pnlTone(m.netPnl)} sub={`${m.eligible} closed trade${m.eligible === 1 ? "" : "s"}`} />
            <Stat label="Win rate" value={pct(m.winRate.value)} sub={`${m.wins} won · ${m.losses} lost`} missing="Not enough trades" />
            <Stat label="Expectancy" value={m.expectancyR.value === null ? null : `${r2(m.expectancyR.value)} R`} sub="Average result per trade, in risk units" missing="Not enough trades" />
            <Stat label="Profit factor" value={r2(m.profitFactor.value)} sub="Gross profit ÷ gross loss" missing="Not enough trades" />
            <Stat label="Largest drawdown" value={m.maxDrawdown.value === null ? null : formatMoney(m.maxDrawdown.value)} tone="down" missing="Not enough trades" />
            <Stat label="Costs" value={formatMoney(m.costs)} sub="Fees and slippage" />
          </Stats>
          <p className="faint small">Reliability: {words(m.reliability)}. Paper only: no real-money result is shown.</p>
        </>) : <Empty title="No closed paper trade yet" icon={<ProfitLossArt />} />}</Region>
      </section>
      <Card title="Closed trades" flush>
        <Region q={out} what="your outcomes" privateRoute isEmpty={(d) => d.data.length === 0} empty={<Empty title="No paper trade has closed yet" icon={<TradingChartArt />}>Each closed trade appears here with its recorded result.</Empty>}>{(d) => (
          <Table caption="Closed paper trades with their recorded result" rows={d.data} rowKey={(r) => r.id} columns={[
            { key: "c", header: "Closed", render: (r) => (r.closedAt ? <span className="num">{formatIst(r.closedAt)}</span> : <span className="faint">Not recorded</span>), sort: (r) => r.closedAt },
            { key: "i", header: "Instrument", render: (r) => <span className="row"><span className="strong">{r.instrument}</span>{(r.side === "BUY" || r.side === "SELL") && <SideTag side={r.side} />}{r.dataSource === "FIXTURE" && <Badge tone="warn">Test</Badge>}</span> },
            { key: "x", header: "Exit", render: (r) => (r.exitReason ? words(r.exitReason) : <span className="faint">Not recorded</span>) },
            { key: "n", header: "Net", num: true, render: (r) => (r.netPnl === null ? <span className="faint">No result</span> : <Pnl v={r.netPnl} />), sort: (r) => (r.netPnl === null ? null : Number(r.netPnl)) },
            { key: "f", header: "Record", render: (r) => <Badge tone={r.finality === "FINAL" ? "ok" : "off"}>{r.finality === "FINAL" ? "Final" : "Not final"}</Badge> },
          ]} />
        )}</Region>
      </Card>
    </>
  );
}

const CF: Record<string, string> = { TARGET_1: "Would have reached target 1", STOPPED: "Would have been stopped", NOT_ENTERED: "Price never reached the entry", OPEN_AT_HORIZON: "Still open at the horizon", AMBIGUOUS: "Ambiguous (stop and target in one bar)", NO_MARKET_DATA: "No market data", NOT_MEASURABLE: "Not measurable" };
function WhatIf() {
  const q = useCounterfactuals();
  return (
    <Region q={q} what="the what-if results" privateRoute isEmpty={(d) => d.counterfactuals.length === 0} empty={<Card><Empty title="Nothing to show yet" icon={<ProfitLossArt />}>When a signal you did not take has enough price history after it, its hypothetical result appears here.</Empty></Card>}>{(d) => (<>
      <Notice tone="warn" title="Hypothetical.">This is not your performance and is never added to it. It replays each plan on the price bars that followed.</Notice>
      <Stats label="What if">
        <Stat label="Evaluated" value={String(d.summary.total)} sub={`${d.summary.concluded} reached a conclusion`} />
        <Stat label="Reached target 1" value={pct(d.summary.targetShare)} missing="Not enough cases" />
        <Stat label="Average result" value={d.summary.meanRGross === null ? null : `${r2(d.summary.meanRGross)} R`} sub="Before costs" missing="Not enough cases" />
      </Stats>
      {!d.summary.enoughToRead && <p className="faint small">Too few cases to read anything into yet.</p>}
      <Card flush><Table caption="Signals you did not take" rows={d.counterfactuals} rowKey={(c) => c.id} columns={[
        { key: "i", header: "Instrument", render: (c) => (c.plan ? <span className="row"><span className="strong">{c.plan.underlying}</span><SideTag side={c.plan.side} /></span> : <span className="faint">No plan</span>) },
        { key: "d", header: "You", render: (c) => (c.decisionState ? words(c.decisionState) : <span className="faint">Not decided</span>) },
        { key: "s", header: "What would have happened", render: (c) => CF[c.status] ?? words(c.status) },
        { key: "r", header: "Result", num: true, render: (c) => (c.rGross === null ? <span className="faint">Not measurable</span> : <span className={c.rGross > 0 ? "up" : c.rGross < 0 ? "down" : undefined}>{r2(c.rGross)} R</span>), sort: (c) => c.rGross },
        { key: "t", header: "Evaluated", render: (c) => formatIst(c.evaluatedAt), sort: (c) => c.evaluatedAt },
      ]} /></Card>
    </>)}</Region>
  );
}

function Insights() {
  const q = useInsights({ limit: 100 });
  return (
    <Region q={q} what="your insights" privateRoute isEmpty={(d) => d.data.length === 0} empty={<Card><Empty title="No insight yet" icon={<DecisionArt />}>Insights appear once enough trades have closed to say something with evidence.</Empty></Card>}>{(d) => (
      <div className="stack">{d.data.map((i) => (
        <Card key={i.id} title={i.subject} aside={<Badge tone={i.severity === "HIGH" ? "bad" : i.severity === "MEDIUM" ? "warn" : "off"}>{words(i.reliability)}</Badge>}>
          <div className="stack"><p>{i.statement}</p><p className="faint small">{i.outcomeCount} outcomes{i.periodStart && i.periodEnd ? ` · ${formatIst(i.periodStart)} to ${formatIst(i.periodEnd)}` : ""}{i.recommendation ? " · worth reviewing" : ""}</p>
            {i.limitations.length > 0 && <ul className="bullets small">{i.limitations.map((l, k) => <li key={k}>{l}</li>)}</ul>}</div>
        </Card>
      ))}</div>
    )}</Region>
  );
}

const LESSONS: Array<[string, string]> = [
  ["Entry", "The price range where the trade may start. TWINS does not chase: outside the range, it waits or the signal expires."],
  ["Stop-loss", "The price at which the trade is closed to limit the loss. It is checked before you see the signal, and it can only ever move closer to the price."],
  ["Targets", "Prices where profit may be taken, often in parts. The TWINS plan says how many lots leave at each target."],
  ["Size and most you can lose", "TWINS sizes every signal from your own capital and your risk per trade. \"Most you can lose\" is the loss if the stop is hit, before costs."],
  ["Expectancy (R)", "The average result per trade in units of the risk taken. +0.5 R means, on average, half of what you risked was gained per trade."],
  ["Win rate is not enough", "A low win rate can still make money when wins are larger than losses, and a high one can lose money. Read win rate with expectancy and profit factor."],
  ["Strength is not a probability", "A signal's strength (0-100) ranks how strongly the evidence lines up. Until it is calibrated on real outcomes it is not the chance of winning."],
  ["Paper trading", "Simulated orders filled at the configured price source, with costs. Nothing reaches a broker. Results are a rehearsal, not a promise."],
];
function Learn() {
  return <div className="grid grid-2" id="lesson-card">{LESSONS.map(([t, x]) => <Card key={t} title={t}><p className="muted">{x}</p></Card>)}</div>;
}
