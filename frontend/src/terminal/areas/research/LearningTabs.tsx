"use client";
/**
 * Learning and Degradation alerts (replace src/components/quant/LearningScreens.tsx), same hooks, same mutation and body.
 * Learning: closed paper trades attributed to the exact strategy version that made their opportunity eligible, judged as a SAMPLE against that version's validation.
 * Alerts: degradation findings and the proposals that follow. A proposal changes nothing until a person accepts it; accepting an improvement proposal creates nothing by itself.
 */
import { useState } from "react";
import { useLearning, useReviewFinding, useStrategyLearning } from "@/api/quantIntelHooks";
import type { FindingT, RollingT } from "@/api/quantIntelTypes";
import { formatDecimal, formatIst } from "@/lib/format";
import { regimeRuleText, type RegimeRuleView } from "@/lib/regimeRule";
import { label } from "@/components/desk/parts";
import { Async, Badge, Button, Callout, ConfirmDialog, DataTable, Drawer, EmptyState, Freshness, Grid, KeyValue, Metric, Metrics, Panel, SearchInput, Tabs, TextField, Toolbar } from "@/ds/components";
import { Code, Done, ErrorNote, Hash, ResearchOnly, StateBadge, SubHead, at, fixed, pct } from "./parts";

const isRule = (x: unknown): x is RegimeRuleView => !!x && typeof x === "object" && Array.isArray((x as Record<string, unknown>)["exclude"]) && typeof (x as Record<string, unknown>)["timeframeSeconds"] === "number";
const SIGNAL_TEXT: Record<string, string> = { WIN_RATE_BELOW_VALIDATED: "The win rate is below what was validated", EXPECTANCY_BELOW_VALIDATED: "The average result per unit of risk is below what was validated", NEGATIVE_EXPECTANCY: "The average result per unit of risk is below zero", LOSING_RUN_IMPLAUSIBLE: "A losing run this long would be very unlikely if the validated win rate still held", DRIFT: "A sustained shift away from the validated result" };
const CAUSE_TEXT: Record<string, string> = { UNCERTAIN: "uncertain: no recorded fact explains it", ENTRY_WORSE_THAN_PLANNED: "entered worse than planned", EXIT_BEYOND_STOP: "exited beyond the stop", REGIME_NEGATIVE_IN_VALIDATION: "a market regime that was already negative in validation", RESULT_NOT_RECORDED: "no result recorded" };
const rollRows = (r: RollingT): Array<[string, string]> => [["Trades", String(r.trades)], ["Wins / losses", `${r.wins} / ${r.losses}`], ["Win rate", `${pct(r.winRate)}${r.winRateCi95 ? ` (95% interval ${pct(r.winRateCi95[0])} to ${pct(r.winRateCi95[1])})` : ""}`], ["Mean R", fixed(r.meanR)], ["Profit factor", fixed(r.profitFactor)], ["Net after costs", formatDecimal(r.netPnl)], ["Largest drawdown", formatDecimal(r.maxDrawdown)], ["Longest losing run", String(r.maxLosingRun)]];

function StrategyLearning({ id, minTrades }: { id: string; minTrades: string }) {
  const q = useStrategyLearning(id);
  return (
    <div className="rs-stack" data-testid="learning-detail">
      <Async q={q}>{(d) => { const r = d.report; return <>
        <div className="rs-row"><StateBadge value={d.state} /><span className="ds-muted ds-xsmall">version v{d.currentVersion} · policy {r.policyVersion}</span></div>
        {r.status === "INSUFFICIENT_DATA" ? <Callout tone="warn"><strong>Not enough trades.</strong> <span data-testid="learning-insufficient">{r.notes[0] ?? "Too few attributed outcomes for any conclusion."}</span></Callout>
          : <p className="ds-small">Assessment: <Code value={r.severity} /> on {r.verifiable} attributed paper trades{r.unverifiable ? ` (${r.unverifiable} more have no recorded result and are excluded, not assumed)` : ""}.</p>}
        {r.notes.slice(r.status === "INSUFFICIENT_DATA" ? 1 : 0).map((n) => <p key={n} className="ds-muted ds-xsmall">{n}</p>)}
        {r.signals.length > 0 && <DataTable caption="Degradation tests that fired" rows={r.signals} rowKey={(s) => s.code} columns={[
          { key: "c", header: "Finding", render: (s) => <span className="rs-wrap">{SIGNAL_TEXT[s.code] ?? s.code}</span> }, { key: "o", header: "Observed", render: (s) => <span className="ds-xsmall rs-wrap">{s.observed}</span> },
          { key: "e", header: "Against", render: (s) => <span className="ds-xsmall rs-wrap">{s.expected}</span> }, { key: "s", header: "Statistic", render: (s) => (s.statistic === null ? "" : s.statistic) },
        ]} />}
        <SubHead>Paper performance: all attributed trades, and the most recent</SubHead>
        <DataTable caption="Paper performance" rows={rollRows(r.overall).map(([k, v], i) => ({ k, all: v, recent: rollRows(r.rolling)[i]?.[1] ?? "" }))} rowKey={(x) => x.k} columns={[
          { key: "k", header: "Measure", render: (x) => x.k }, { key: "a", header: "All attributed", render: (x) => x.all }, { key: "r", header: "Most recent window", render: (x) => x.recent },
        ]} />
        <SubHead>Against the validated baseline</SubHead>
        {r.baseline ? <div data-testid="baseline"><KeyValue rows={[
          ["Validated out of sample", `${r.baseline.trades} trades · win rate ${pct(r.baseline.winRate)} · mean R ${fixed(r.baseline.expectancyR)} · profit factor ${fixed(r.baseline.profitFactor)} · drawdown ${fixed(r.baseline.maxDrawdownPct)}%`],
          ["On paper", `${r.overall.trades} trades · win rate ${pct(r.overall.winRate)} · mean R ${fixed(r.overall.meanR)} · profit factor ${fixed(r.overall.profitFactor)}`],
          ["Report", <Hash key="h" value={r.baseline.reportId} />],
        ]} /></div> : <p className="ds-muted ds-small">No validated baseline is recorded for this version, so paper results can only be tested against zero.</p>}
        {r.effects && r.effects.trades > 0 && <div data-testid="outcome-effects"><KeyValue rows={[
          ["Where the paper result came from", <>over {r.effects.trades} trade(s), in units of the planned risk: net {fixed(r.effects.meanNetR)} R = the plan {fixed(r.effects.meanPlanR)} R + the entry fills {fixed(r.effects.meanEntryR)} R{(r.effects.meanExitR ?? null) !== null && <> + the exit fills {fixed(r.effects.meanExitR ?? null)} R</>} − costs {fixed(r.effects.meanCostsR)} R</>],
          ["Exit fills", <span key="x" data-testid="outcome-exit-effect">{(r.effects.exitMeasured ?? 0) === 0 ? "not measurable: these exits were raised before the level each exit was meant for was recorded, so they stay inside the plan's figure" : (r.effects.exitMeasured ?? 0) < r.effects.trades ? `measured on ${r.effects.exitMeasured} of ${r.effects.trades} trades against the stop or target each exit was meant for; for the others the exit stays inside the plan's figure` : "measured on every trade, against the stop or target each exit was meant for (a time, expiry or manual exit: against the price it was raised on)"}</span>],
          ...(r.effects.selectionVsValidatedR !== null ? [["Selection", `the plans of the chosen trades earned ${fixed(r.effects.selectionVsValidatedR)} R per trade against what validation showed; a sample of ${r.effects.trades}, not a verdict on its own`] as [string, string]] : []),
        ]} /></div>}
        <SubHead>By market regime at entry</SubHead>
        <DataTable caption="Performance by regime" rows={Object.entries(r.byRegime)} rowKey={([k]) => k} columns={[
          { key: "g", header: "Regime", render: ([k]) => (k === "NOT_AVAILABLE" ? "not available (the validation dataset does not cover these dates)" : label(k).toLowerCase()) }, { key: "t", header: "Trades", num: true, render: ([, x]) => x.trades },
          { key: "w", header: "Win rate", num: true, render: ([, x]) => pct(x.winRate) }, { key: "r", header: "Mean R", num: true, render: ([, x]) => fixed(x.meanR) }, { key: "n", header: "Net", num: true, render: ([, x]) => formatDecimal(x.netPnl) },
          { key: "v", header: "Validated mean R there", render: ([k]) => { const b = r.baseline?.regimeExpectancyR[k]; return b ? `${fixed(b.expectancyR)} (${b.trades} trades)` : "not measured"; } },
        ]} />
        <SubHead>Each closed trade: what the records support</SubHead>
        <DataTable caption="Trade analysis" rows={r.trades} rowKey={(t) => t.id} empty={<p className="ds-muted ds-small">No closed trade is attributed yet.</p>} columns={[
          { key: "r", header: "Result", render: (t) => <Code value={t.result} /> }, { key: "m", header: "R", num: true, render: (t) => fixed(t.rMultiple) },
          { key: "e", header: "Entry", render: (t) => <span className="ds-xsmall">{label(t.entryQuality.status).toLowerCase()}{t.entryQuality.slipOfRisk !== null ? ` (${fixed(t.entryQuality.slipOfRisk)} of risk)` : ""}</span> },
          { key: "x", header: "Exit", render: (t) => <span className="ds-xsmall">{label(t.exitQuality.status).toLowerCase()}{t.exitQuality.gapOfRisk !== null ? ` (${fixed(t.exitQuality.gapOfRisk)} of risk)` : ""}</span> },
          { key: "g", header: "Regime", render: (t) => label(t.regime).toLowerCase() },
          { key: "c", header: "Supported cause", render: (t) => <span className="ds-xsmall rs-wrap">{t.causes.map((c) => CAUSE_TEXT[c] ?? label(c).toLowerCase()).join("; ")}</span> },
        ]} />
        <SubHead>Versions side by side</SubHead>
        <p className="ds-muted ds-xsmall">Figures are shown with their sample sizes and no winner is declared: fewer than {minTrades} paper trades is not evidence.</p>
        <DataTable caption="Version comparison" rows={d.versions} rowKey={(v) => v.versionId} columns={[
          { key: "v", header: "Version", render: (v) => <span className="ds-strong">v{v.version}{v.version === d.currentVersion ? " (current)" : ""}</span> },
          { key: "b", header: "Validated", render: (v) => (v.validated ? <span className="ds-xsmall">{v.validated.trades} trades · win {pct(v.validated.winRate)} · R {fixed(v.validated.expectancyR)} · PF {fixed(v.validated.profitFactor)}</span> : <span className="ds-muted">no passing report</span>) },
          { key: "p", header: "On paper", render: (v) => (v.attributed === 0 ? <span className="ds-muted">no attributed trade</span> : <span className="ds-xsmall">{v.live.trades} trades · win {pct(v.live.winRate)} · R {fixed(v.live.meanR)} · net {formatDecimal(v.live.netPnl)}</span>) },
        ]} />
      </>; }}</Async>
    </div>
  );
}

type View = "all" | "found" | "clear";
export function LearningTab({ onAlerts }: { onAlerts: (() => void) | null }) {
  const q = useLearning(), [sel, setSel] = useState<string | null>(null), list = q.data?.strategies ?? [], p = q.data?.policy;
  const [view, setView] = useState<View>("all"), [text, setText] = useState(""), needle = text.trim().toLowerCase();
  const shown = list.filter((x) => (view === "all" || (view === "found" ? x.signals.length > 0 : x.signals.length === 0)) && (!needle || x.name.toLowerCase().includes(needle)));
  const found = list.filter((x) => x.signals.length > 0).length, minTrades = p?.["minTrades"], cur = list.find((x) => x.strategyId === sel);
  return (
    <div className="rs-stack">
      <ResearchOnly>Individual wins and losses change nothing. A conclusion needs at least {String(minTrades ?? "a minimum number of")} attributed paper trades, and a cause is named only when a recorded fact supports it.</ResearchOnly>
      <Metrics label="Learning at a glance">
        <Metric label="Strategies with paper outcomes" source="Learning report (server)" value={q.data ? String(list.length) : null} missingReason={q.isLoading ? "Loading" : "Learning not loaded"} />
        <Metric label="With a finding" source="Learning report (server)" value={q.data ? String(found) : null} missingReason={q.isLoading ? "Loading" : "Learning not loaded"} />
        <Metric label="Trades needed for a conclusion" source="Learning policy (server)" value={minTrades === undefined ? null : String(minTrades)} missingReason={q.isLoading ? "Loading" : "Policy not loaded"} />
      </Metrics>
      <Grid main>
        <Panel title="Strategies with paper outcomes" meta={<Freshness at={at(q.dataUpdatedAt)} staleAfterSec={600} />} actions={<Tabs<View> label="Strategies" value={view} onChange={(v) => { setView(v); setSel(null); }} tabs={[{ id: "all", label: "With paper outcomes", count: q.data ? list.length : null }, { id: "found", label: "With a finding", count: q.data ? found : null }, { id: "clear", label: "No finding", count: q.data ? list.length - found : null }]} />}>
          <Toolbar><SearchInput label="Search strategies" value={text} onChange={(e) => setText(e.target.value)} /></Toolbar>
          <Async q={q} isEmpty={(d) => d.strategies.length === 0} empty={<EmptyState title="No attributed paper outcome yet">No paper outcome is attributed to a strategy version yet. That needs a validated strategy, an opportunity it made eligible, your approval, and a closed paper trade. Nothing is estimated in the meantime.</EmptyState>}>{() => (
            <DataTable caption="Strategy learning" rows={shown} rowKey={(s) => s.strategyId} onOpen={(s) => setSel(s.strategyId)} selected={sel} empty={<EmptyState title="No strategy matches" />} columns={[
              { key: "n", header: "Strategy", render: (s) => <><span className="ds-strong">{s.name}</span> v{s.currentVersion}</>, sort: (s) => s.name },
              { key: "s", header: "State", render: (s) => <StateBadge value={s.state} /> },
              { key: "a", header: "Assessment", render: (s) => (s.status === "INSUFFICIENT_DATA" ? <Code value="INSUFFICIENT_DATA" /> : <Code value={s.severity} />) },
              { key: "t", header: "Attributed trades", render: (s) => `${s.verifiable}${s.unverifiable ? ` (+${s.unverifiable} without a result)` : ""}`, sort: (s) => s.verifiable },
              { key: "w", header: "Recent win rate", num: true, render: (s) => pct(s.rolling.winRate) },
              { key: "r", header: "Recent mean R", num: true, render: (s) => fixed(s.rolling.meanR) },
              { key: "f", header: "Findings", render: (s) => <span className="ds-xsmall rs-wrap">{s.signals.length ? s.signals.map((x) => label(x).toLowerCase()).join("; ") : "none"}</span> },
              { key: "o", header: "Open", render: (s) => <Button size="sm" onClick={(e) => { e.stopPropagation(); setSel(s.strategyId); }} aria-label={`Open ${s.name}`}>Open</Button> },
            ]} />)}</Async>
        </Panel>
        <Panel title="Learning policy">
          {p ? <KeyValue rows={Object.entries(p).slice(0, 12).map(([k, v]) => [label(k.replace(/([a-z])([A-Z])/g, "$1_$2")).toLowerCase(), <span key={k} className="ds-num">{typeof v === "object" ? JSON.stringify(v) : String(v)}</span>])} /> : <p className="ds-muted ds-small">Not loaded.</p>}
          <p className="ds-muted ds-xsmall ds-mt-2">As the server reports it. A finding proposes; it changes nothing until you decide on {onAlerts ? <Button variant="ghost" size="sm" onClick={onAlerts}>Degradation alerts</Button> : "Degradation alerts"}.</p>
        </Panel>
      </Grid>
      <Drawer open={!!sel} title={cur ? `${cur.name} · learning` : "Strategy learning"} onClose={() => setSel(null)}>
        {sel && <StrategyLearning key={sel} id={sel} minTrades={String(minTrades ?? "the minimum number of")} />}
      </Drawer>
    </div>
  );
}

function Review({ f }: { f: FindingT }) {
  const review = useReviewFinding(), [reason, setReason] = useState(""), [done, setDone] = useState<string | null>(null), [confirm, setConfirm] = useState<"ACCEPTED" | null>(null);
  const ok = reason.trim().length >= 5, suspend = f.kind === "SUSPENSION_PROPOSAL";
  const act = (decision: "ACCEPTED" | "DISMISSED") => { if (!ok) return; review.mutate({ id: f.id, decision, reason: reason.trim() }, { onSuccess: (r) => setDone(decision === "DISMISSED" ? "Dismissed. Nothing was changed." : r.applied ? `Accepted. The strategy is now ${label(r.applied.to).toLowerCase()}: it can no longer make an opportunity eligible.` : r.notApplied ? `Accepted and recorded, but the strategy was not moved: ${r.notApplied.toLowerCase()}.` : "Accepted and recorded. Writing and validating a new version is your next step: nothing was created."), onSettled: () => setConfirm(null) }); };
  // once decided, the record is shown; the outcome of a decision made here stays beside it (it must not vanish when the list refreshes)
  if (f.review) return <div className="rs-stack">{done && <Done testId="review-done">{done}</Done>}<p className="ds-xsmall" data-testid="review-recorded"><Code value={f.review.decision} /> {formatIst(f.review.at)} by {f.review.actor}: {f.review.reason}</p></div>;
  return (
    <div className="rs-form">
      <TextField id={`rv-${f.id}`} label="Your reason (required, recorded with the decision)" value={reason} maxLength={400} onChange={(e) => setReason(e.target.value)} />
      <div className="rs-row"><Button variant={suspend ? "danger" : "primary"} disabled={review.isPending || !ok} onClick={() => (suspend ? setConfirm("ACCEPTED") : act("ACCEPTED"))}>{suspend ? "Accept: suspend the strategy" : "Accept the proposal"}</Button><Button disabled={review.isPending || !ok} onClick={() => act("DISMISSED")}>Dismiss</Button></div>
      <ConfirmDialog open={confirm !== null} tone="danger" title={`Suspend ${f.strategyName ?? "this strategy"}?`} confirmLabel="Accept: suspend the strategy" busy={review.isPending} onConfirm={() => act("ACCEPTED")} onClose={() => setConfirm(null)}
        body="Accepting suspends the strategy: it can no longer make an opportunity eligible. Your reason is recorded with the decision." />
      {done && <Done testId="review-done">{done}</Done>}
      {review.isError && <ErrorNote e={review.error} />}
    </div>
  );
}

type PV = "all" | "waiting" | "decided";
const signalsOf = (f: FindingT): Array<{ code: string; observed: string; expected: string }> => (Array.isArray(f.evidence["signals"]) ? (f.evidence["signals"] as Array<{ code: string; observed: string; expected: string }>) : []);
export function DegradationAlertsTab() {
  const q = useLearning(), all = q.data?.findings ?? [], proposals = all.filter((f) => f.kind === "SUSPENSION_PROPOSAL" || f.kind === "IMPROVEMENT_PROPOSAL"), findings = all.filter((f) => f.kind === "DEGRADATION"), waiting = proposals.filter((f) => !f.review);
  const [pv, setPv] = useState<PV>("all"), shown = proposals.filter((f) => pv === "all" || (pv === "waiting" ? !f.review : !!f.review));
  return (
    <div className="rs-stack">
      <Callout>When a strategy&apos;s paper results fall measurably short of what its validation showed, it is reported here with the statistics, and a suspension or a research change may be proposed. You decide. Nothing on this tab acts by itself.</Callout>
      <Metrics label="Degradation at a glance">
        <Metric label="Waiting for your decision" source="Learning findings (server)" value={q.data ? String(waiting.length) : null} missingReason={q.isLoading ? "Loading" : "Findings not loaded"} />
        <Metric label="Proposals decided" source="Learning findings (server)" value={q.data ? String(proposals.length - waiting.length) : null} missingReason={q.isLoading ? "Loading" : "Findings not loaded"} />
        <Metric label="Degradation findings" source="Learning findings (server)" value={q.data ? String(findings.length) : null} missingReason={q.isLoading ? "Loading" : "Findings not loaded"} />
      </Metrics>
      <Panel title={`Proposals waiting for your decision (${waiting.length})`} meta={<Freshness at={at(q.dataUpdatedAt)} staleAfterSec={600} />} actions={<Tabs<PV> label="Proposals" value={pv} onChange={setPv} tabs={[{ id: "all", label: "All proposals", count: q.data ? proposals.length : null }, { id: "waiting", label: "Waiting for you", count: q.data ? waiting.length : null }, { id: "decided", label: "Decided", count: q.data ? proposals.length - waiting.length : null }]} />} flush>
        <Async q={q} isEmpty={() => proposals.length === 0} empty={<EmptyState title="No proposal">One appears only when a strategy with at least twenty attributed paper trades fails a degradation test.</EmptyState>}>{() => shown.length === 0 ? <EmptyState title="No proposal in this view" /> : (
          <ul aria-label="Proposals">{shown.map((f) => (
            <li key={f.id} className="rs-card" data-testid="proposal" data-kind={f.kind} aria-label={`${label(f.kind)} for ${f.strategyName ?? "a strategy"}`}>
              <div className="rs-row"><Badge tone="info">{f.kind === "SUSPENSION_PROPOSAL" ? "Suspension proposal" : "Improvement proposal"}</Badge><Code value={f.severity} /><Badge tone={f.review ? "off" : "warn"}>{f.review ? "Decided" : "Waiting"}</Badge></div>
              <div className="rs-card-title">{f.kind === "SUSPENSION_PROPOSAL" ? "Proposal to suspend" : "Proposal to research a change"}: {f.strategyName} v{f.strategyVersion ?? "?"}</div>
              <p className="ds-muted ds-xsmall">Raised {formatIst(f.createdAt)} · Policy {f.policyVersion}</p>
              <p className="ds-small">{f.summary}</p>
              {isRule(f.evidence["suggestedRegimeRule"]) && <p className="ds-xsmall" data-testid="suggested-regime-rule"><strong>Suggested rule for a new version.</strong> {regimeRuleText(f.evidence["suggestedRegimeRule"])} Accepting records your decision; the new version is yours to write, backtest and validate.</p>}
              {signalsOf(f).length > 0 && <ul className="rs-bullets">{signalsOf(f).map((s) => <li key={s.code}><strong>{SIGNAL_TEXT[s.code] ?? s.code}.</strong> {s.observed}; against {s.expected}.</li>)}</ul>}
              <Review f={f} />
            </li>))}</ul>)}</Async>
      </Panel>
      <Panel title="Degradation findings">
        <Async q={q} isEmpty={() => findings.length === 0} empty={<EmptyState title="No degradation finding has been recorded" />}>{() => (
          <DataTable caption="Degradation findings" rows={findings} rowKey={(f) => f.id} columns={[
            { key: "w", header: "Recorded", render: (f) => <span className="ds-num">{formatIst(f.createdAt)}</span>, sort: (f) => f.createdAt },
            { key: "s", header: "Severity", render: (f) => <Code value={f.severity} /> },
            { key: "n", header: "Strategy", render: (f) => <><span className="ds-strong">{f.strategyName}</span> v{f.strategyVersion ?? "?"}</> },
            { key: "t", header: "What was found", render: (f) => <span className="ds-xsmall rs-wrap">{signalsOf(f).map((s) => `${SIGNAL_TEXT[s.code] ?? s.code}: ${s.observed}`).join("; ") || f.summary}</span> },
          ]} />)}</Async>
      </Panel>
    </div>
  );
}
