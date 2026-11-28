"use client";
import { Chip, Figures, FilterTabs, RecordCard, RSection, RefSplit, RefToolbar, SearchBox } from "@/ui/reference";
import Link from "next/link";
/**
 * R5 LEARNING AND PERFORMANCE and STRATEGY DEGRADATION ALERTS.
 * Learning: closed paper trades attributed to the exact strategy version that made their opportunity eligible, judged as a SAMPLE against what that version's validation showed.
 * Alerts: degradation findings and the proposals that follow. A proposal changes nothing until a person accepts it, and accepting an improvement proposal creates nothing by itself.
 * No conclusion is drawn from individual wins or losses; a cause is shown only when a recorded fact supports it, otherwise it is "uncertain".
 */
import { useState } from "react";
import { useLearning, useReviewFinding, useStrategyLearning } from "@/api/quantIntelHooks";
import type { FindingT, RollingT } from "@/api/quantIntelTypes";
import { deriveState } from "@/state/dataState";
import { formatDecimal, formatIst } from "@/lib/format";
import { Banner, Button, Field, PageHead } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";

import { LoadedAt, label } from "@/components/desk/parts";
import { ErrorNote, StateBadge } from "./parts";
import { Code, Hash, QuantNav, ResearchOnly, fixed, pct } from "./QuantNav";
import { regimeRuleText, type RegimeRuleView } from "@/lib/regimeRule";

const isRule = (x: unknown): x is RegimeRuleView => !!x && typeof x === "object" && Array.isArray((x as Record<string, unknown>)["exclude"]) && typeof (x as Record<string, unknown>)["timeframeSeconds"] === "number";
import { Explain } from "@/ui/primitives";

const SIGNAL_TEXT: Record<string, string> = { WIN_RATE_BELOW_VALIDATED: "The win rate is below what was validated", EXPECTANCY_BELOW_VALIDATED: "The average result per unit of risk is below what was validated", NEGATIVE_EXPECTANCY: "The average result per unit of risk is below zero", LOSING_RUN_IMPLAUSIBLE: "A losing run this long would be very unlikely if the validated win rate still held", DRIFT: "A sustained shift away from the validated result" };
const CAUSE_TEXT: Record<string, string> = { UNCERTAIN: "uncertain: no recorded fact explains it", ENTRY_WORSE_THAN_PLANNED: "entered worse than planned", EXIT_BEYOND_STOP: "exited beyond the stop", REGIME_NEGATIVE_IN_VALIDATION: "a market regime that was already negative in validation", RESULT_NOT_RECORDED: "no result recorded" };
const rollRows = (r: RollingT): Array<[string, string]> => [["Trades", String(r.trades)], ["Wins / losses", `${r.wins} / ${r.losses}`], ["Win rate", `${pct(r.winRate)}${r.winRateCi95 ? ` (95% interval ${pct(r.winRateCi95[0])} to ${pct(r.winRateCi95[1])})` : ""}`], ["Mean R", fixed(r.meanR)], ["Profit factor", fixed(r.profitFactor)], ["Net after costs", formatDecimal(r.netPnl)], ["Largest drawdown", formatDecimal(r.maxDrawdown)], ["Longest losing run", String(r.maxLosingRun)]];

function StrategyLearning({ id, minTrades }: { id: string; minTrades: string }) {
  const q = useStrategyLearning(id), d = q.data, r = d?.report;
  return (
    <div className="grid" data-testid="learning-detail">
      <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: false, privateRoute: true })} what="the learning report" onRetry={() => void q.refetch()}>
        {d && r && <>
          <h3 className="small">{d.name} <StateBadge value={d.state} /> <span className="xs muted">version v{d.currentVersion} · policy {r.policyVersion}</span></h3>
          {r.status === "INSUFFICIENT_DATA" ? <Banner tone="info" label="NOT ENOUGH TRADES"><span data-testid="learning-insufficient">{r.notes[0] ?? "Too few attributed outcomes for any conclusion."}</span></Banner> : <p className="small">Assessment: <Code value={r.severity} /> on {r.verifiable} attributed paper trades{r.unverifiable ? ` (${r.unverifiable} more have no recorded result and are excluded, not assumed)` : ""}.</p>}
          {r.notes.slice(r.status === "INSUFFICIENT_DATA" ? 1 : 0).map((n) => <p key={n} className="xs muted">{n}</p>)}
          {r.signals.length > 0 && <DataTable wide caption="Degradation tests that fired" rows={r.signals} rowKey={(s) => s.code} columns={[{ key: "c", header: "Finding", wrap: true, render: (s) => SIGNAL_TEXT[s.code] ?? s.code }, { key: "o", header: "Observed", wrap: true, render: (s) => <span className="xs">{s.observed}</span> }, { key: "e", header: "Against", wrap: true, render: (s) => <span className="xs">{s.expected}</span> }, { key: "s", header: "Statistic", hideOnMobile: true, render: (s) => (s.statistic === null ? "" : s.statistic) }]} />}
          <h3 className="small">Paper performance: all attributed trades, and the most recent</h3>
          <DataTable caption="Paper performance" rows={rollRows(r.overall).map(([k, v], i) => ({ k, all: v, recent: rollRows(r.rolling)[i]?.[1] ?? "" }))} rowKey={(x) => x.k} columns={[{ key: "k", header: "Measure", render: (x) => x.k }, { key: "a", header: "All attributed", wrap: true, render: (x) => x.all }, { key: "r", header: "Most recent window", wrap: true, render: (x) => x.recent }]} />
          <h3 className="small">Against the validated baseline</h3>
          {r.baseline ? <dl className="kv stack" data-testid="baseline"><dt>Validated out of sample</dt><dd>{r.baseline.trades} trades · win rate {pct(r.baseline.winRate)} · mean R {fixed(r.baseline.expectancyR)} · profit factor {fixed(r.baseline.profitFactor)} · drawdown {fixed(r.baseline.maxDrawdownPct)}%</dd><dt>On paper</dt><dd>{r.overall.trades} trades · win rate {pct(r.overall.winRate)} · mean R {fixed(r.overall.meanR)} · profit factor {fixed(r.overall.profitFactor)}</dd><dt>Report</dt><dd><Hash value={r.baseline.reportId} /></dd></dl> : <p className="small muted">No validated baseline is recorded for this version, so paper results can only be tested against zero.</p>}
          {r.effects && r.effects.trades > 0 && <dl className="kv stack" data-testid="outcome-effects"><dt>Where the paper result came from</dt><dd>over {r.effects.trades} trade(s), in units of the planned risk: net {fixed(r.effects.meanNetR)} R = the plan {fixed(r.effects.meanPlanR)} R + the entry fills {fixed(r.effects.meanEntryR)} R{(r.effects.meanExitR ?? null) !== null && <> + the exit fills {fixed(r.effects.meanExitR ?? null)} R</>} − costs {fixed(r.effects.meanCostsR)} R</dd><dt>Exit fills</dt><dd data-testid="outcome-exit-effect">{(r.effects.exitMeasured ?? 0) === 0 ? "not measurable: these exits were raised before the level each exit was meant for was recorded, so they stay inside the plan's figure" : (r.effects.exitMeasured ?? 0) < r.effects.trades ? `measured on ${r.effects.exitMeasured} of ${r.effects.trades} trades against the stop or target each exit was meant for; for the others the exit stays inside the plan's figure` : "measured on every trade, against the stop or target each exit was meant for (a time, expiry or manual exit: against the price it was raised on)"}</dd>{r.effects.selectionVsValidatedR !== null && <><dt>Selection</dt><dd>the plans of the chosen trades earned {fixed(r.effects.selectionVsValidatedR)} R per trade against what validation showed; a sample of {r.effects.trades}, not a verdict on its own</dd></>}</dl>}
          <h3 className="small">By market regime at entry</h3>
          <DataTable wide caption="Performance by regime" rows={Object.entries(r.byRegime)} rowKey={([k]) => k} columns={[{ key: "g", header: "Regime", render: ([k]) => (k === "NOT_AVAILABLE" ? "not available (the validation dataset does not cover these dates)" : label(k).toLowerCase()) }, { key: "t", header: "Trades", render: ([, x]) => x.trades }, { key: "w", header: "Win rate", render: ([, x]) => pct(x.winRate) }, { key: "r", header: "Mean R", render: ([, x]) => fixed(x.meanR) }, { key: "n", header: "Net", render: ([, x]) => formatDecimal(x.netPnl) },
            { key: "v", header: "Validated mean R there", hideOnMobile: true, render: ([k]) => { const b = r.baseline?.regimeExpectancyR[k]; return b ? `${fixed(b.expectancyR)} (${b.trades} trades)` : "not measured"; } }]} />
          <h3 className="small">Each closed trade: what the records support</h3>
          <DataTable wide caption="Trade analysis" rows={r.trades} rowKey={(t) => t.id} columns={[{ key: "r", header: "Result", render: (t) => <Code value={t.result} /> }, { key: "m", header: "R", render: (t) => fixed(t.rMultiple) }, { key: "e", header: "Entry", wrap: true, render: (t) => <span className="xs">{label(t.entryQuality.status).toLowerCase()}{t.entryQuality.slipOfRisk !== null ? ` (${fixed(t.entryQuality.slipOfRisk)} of risk)` : ""}</span> },
            { key: "x", header: "Exit", wrap: true, hideOnMobile: true, render: (t) => <span className="xs">{label(t.exitQuality.status).toLowerCase()}{t.exitQuality.gapOfRisk !== null ? ` (${fixed(t.exitQuality.gapOfRisk)} of risk)` : ""}</span> }, { key: "g", header: "Regime", hideOnMobile: true, render: (t) => label(t.regime).toLowerCase() }, { key: "c", header: "Supported cause", wrap: true, render: (t) => <span className="xs">{t.causes.map((c) => CAUSE_TEXT[c] ?? label(c).toLowerCase()).join("; ")}</span> }]} />
          <h3 className="small">Versions side by side</h3>
          <Explain className="xs muted">Figures are shown with their sample sizes and no winner is declared: fewer than {minTrades} paper trades is not evidence.</Explain>
          <DataTable wide caption="Version comparison" rows={d.versions} rowKey={(v) => v.versionId} columns={[{ key: "v", header: "Version", render: (v) => <b>v{v.version}{v.version === d.currentVersion ? " (current)" : ""}</b> }, { key: "b", header: "Validated", wrap: true, render: (v) => (v.validated ? <span className="xs">{v.validated.trades} trades · win {pct(v.validated.winRate)} · R {fixed(v.validated.expectancyR)} · PF {fixed(v.validated.profitFactor)}</span> : <span className="muted">no passing report</span>) },
            { key: "p", header: "On paper", wrap: true, render: (v) => (v.attributed === 0 ? <span className="muted">no attributed trade</span> : <span className="xs">{v.live.trades} trades · win {pct(v.live.winRate)} · R {fixed(v.live.meanR)} · net {formatDecimal(v.live.netPnl)}</span>) }]} />
        </>}
      </DataRegion>
    </div>
  );
}

export function LearningScreen() {
  const q = useLearning(), [sel, setSel] = useState<string | null>(null), list = q.data?.strategies ?? [], p = q.data?.policy;
  const [view, setView] = useState<"all" | "found" | "clear">("all"), [text, setText] = useState(""), needle = text.trim().toLowerCase();
  const shownL = list.filter((x) => (view === "all" || (view === "found" ? x.signals.length > 0 : x.signals.length === 0)) && (!needle || x.name.toLowerCase().includes(needle)));
  return (
    <>
      <PageHead eyebrow="Research workspace" title="Learning and performance" art="strategy-learning" subtitle="Closed paper trades judged against what each strategy version's validation showed." status={<span className="badge b-neutral">Research only</span>}><p>What your validated strategies have actually done on paper, trade by trade and as a sample, against what their validation showed. Nothing here changes a strategy: it reports, and proposes.</p></PageHead>
      <QuantNav current="/quant/learning" />
      <div className="grid">
        <ResearchOnly>Individual wins and losses change nothing. A conclusion needs at least {String(p?.["minTrades"] ?? "a minimum number of")} attributed paper trades, and a cause is named only when a recorded fact supports it.</ResearchOnly>
        <RefToolbar label="Learning filters" tabs={<FilterTabs label="Strategies" value={view} onChange={(v) => { setView(v); setSel(null); }} items={[{ id: "all", label: "With paper outcomes", count: q.data ? list.length : null }, { id: "found", label: "With a finding", count: q.data ? list.filter((x) => x.signals.length > 0).length : null, tone: "pending", icon: "alert" }, { id: "clear", label: "No finding", count: q.data ? list.filter((x) => x.signals.length === 0).length : null, tone: "ok", icon: "okcircle" }]} />}>
          <SearchBox id="ln-q" label="Search strategies" placeholder="Search strategies…" value={text} onChange={setText} />
        </RefToolbar>
        <Figures label="Learning at a glance" items={[{ label: "Strategies with paper outcomes", value: q.data ? <span className="num">{list.length}</span> : "—" }, { label: "With a finding", value: q.data ? <span className="num">{list.filter((x) => x.signals.length > 0).length}</span> : "—", tone: "warn" }, { label: "Trades needed for a conclusion", value: <span className="num">{String(p?.["minTrades"] ?? "—")}</span> }]} />
        <RefSplit sideId="ln-side" sideLabel="Learning review" sideKind={sel ? "Strategy Learning Review" : "Learning policy"} side={<>
          {sel && <StrategyLearning key={sel} id={sel} minTrades={String(p?.["minTrades"] ?? "the minimum number of")} />}
          <RSection n={2} icon="scale" className="page-block" folded={!!sel} id="ln-p" title="Learning policy">
            {p ? <dl className="kv small">{Object.entries(p).slice(0, 12).map(([k, v]) => <div key={k} className="contents"><dt>{label(k.replace(/([a-z])([A-Z])/g, "$1_$2")).toLowerCase()}</dt><dd className="num">{typeof v === "object" ? JSON.stringify(v) : String(v)}</dd></div>)}</dl> : <p className="small muted m-0">Not loaded.</p>}
            <p className="xs muted m-0 mt-2">As the server reports it. A finding proposes; it changes nothing until you decide on <Link href="/quant/alerts">Degradation alerts</Link>.</p>
          </RSection>
        </>}>
        <RSection n={1} icon="trend" className="page-block" id="ln-s" title="Strategies with paper outcomes" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
          <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: list.length === 0, privateRoute: true })} what="learning reports" emptyHint="No paper outcome is attributed to a strategy version yet. That needs a validated strategy, an opportunity it made eligible, your approval, and a closed paper trade. Nothing is estimated in the meantime." deniedNote="Learning is private to a trading account." onRetry={() => void q.refetch()}>
            <DataTable wide caption="Strategy learning" rows={shownL} rowKey={(s) => s.strategyId} selectedKey={sel ?? undefined} columns={[{ key: "n", header: "Strategy", wrap: true, render: (s) => <><b>{s.name}</b> v{s.currentVersion}</> }, { key: "s", header: "State", render: (s) => <StateBadge value={s.state} /> }, { key: "a", header: "Assessment", render: (s) => (s.status === "INSUFFICIENT_DATA" ? <Code value="INSUFFICIENT_DATA" /> : <Code value={s.severity} />) },
              { key: "t", header: "Attributed trades", render: (s) => `${s.verifiable}${s.unverifiable ? ` (+${s.unverifiable} without a result)` : ""}` }, { key: "w", header: "Recent win rate", hideOnMobile: true, render: (s) => pct(s.rolling.winRate) }, { key: "r", header: "Recent mean R", hideOnMobile: true, render: (s) => fixed(s.rolling.meanR) },
              { key: "f", header: "Findings", wrap: true, hideOnMobile: true, render: (s) => <span className="xs">{s.signals.length ? s.signals.map((x) => label(x).toLowerCase()).join("; ") : "none"}</span> }, { key: "o", header: "Open", render: (s) => <Button onClick={() => setSel(sel === s.strategyId ? null : s.strategyId)} aria-expanded={sel === s.strategyId} aria-label={`${sel === s.strategyId ? "Close" : "Open"} ${s.name}`}>{sel === s.strategyId ? "Close" : "Open"}</Button> }]} />
          </DataRegion>
        </RSection>
        </RefSplit>
      </div>
    </>
  );
}

function Review({ f }: { f: FindingT }) {
  const review = useReviewFinding(), [reason, setReason] = useState(""), [done, setDone] = useState<string | null>(null);
  const act = (decision: "ACCEPTED" | "DISMISSED") => { if (reason.trim().length < 5) return; review.mutate({ id: f.id, decision, reason: reason.trim() }, { onSuccess: (r) => setDone(decision === "DISMISSED" ? "Dismissed. Nothing was changed." : r.applied ? `Accepted. The strategy is now ${label(r.applied.to).toLowerCase()}: it can no longer make an opportunity eligible.` : r.notApplied ? `Accepted and recorded, but the strategy was not moved: ${r.notApplied.toLowerCase()}.` : "Accepted and recorded. Writing and validating a new version is your next step: nothing was created.") }); };
  // once decided, the record is shown; the outcome of a decision made on THIS page stays beside it (it must not vanish when the list refreshes: the person has to see what their decision did)
  if (f.review) return <div className="grid">{done && <p role="status" className="small" data-testid="review-done"><b>{done}</b></p>}<p className="xs" data-testid="review-recorded"><Code value={f.review.decision} /> {formatIst(f.review.at)} by {f.review.actor}: {f.review.reason}</p></div>;
  return (
    <div className="grid">
      <Field id={`rv-${f.id}`} label="Your reason (required, recorded with the decision)" value={reason} maxLength={400} onChange={(e) => setReason(e.target.value)} />
      <div className="row"><Button variant="primary" disabled={review.isPending || reason.trim().length < 5} onClick={() => act("ACCEPTED")}>{f.kind === "SUSPENSION_PROPOSAL" ? "Accept: suspend the strategy" : "Accept the proposal"}</Button><Button disabled={review.isPending || reason.trim().length < 5} onClick={() => act("DISMISSED")}>Dismiss</Button></div>
      {done && <p role="status" className="small" data-testid="review-done"><b>{done}</b></p>}
      {review.isError && <ErrorNote e={review.error} />}
    </div>
  );
}
export function DegradationAlertsScreen() {
  const q = useLearning(), all = q.data?.findings ?? [], proposals = all.filter((f) => f.kind === "SUSPENSION_PROPOSAL" || f.kind === "IMPROVEMENT_PROPOSAL"), findings = all.filter((f) => f.kind === "DEGRADATION"), waiting = proposals.filter((f) => !f.review);
  const [pv, setPv] = useState<"all" | "waiting" | "decided">("all");
  const signalsOf = (f: FindingT): Array<{ code: string; observed: string; expected: string }> => (Array.isArray(f.evidence["signals"]) ? (f.evidence["signals"] as Array<{ code: string; observed: string; expected: string }>) : []);
  return (
    <>
      <PageHead eyebrow="Research workspace" title="Strategy degradation alerts" art="drift-monitoring" subtitle="When a strategy's paper results fall measurably short of its validation." status={<span className="badge b-neutral">Research only</span>}><p>When a strategy&apos;s paper results fall measurably short of what its validation showed, it is reported here with the statistics, and a suspension or a research change may be proposed. You decide. Nothing on this screen acts by itself.</p></PageHead>
      <QuantNav current="/quant/alerts" />
      <div className="grid">
        <RefToolbar label="Proposal filters" tabs={<FilterTabs label="Proposals" value={pv} onChange={setPv} items={[{ id: "all", label: "All proposals", count: q.data ? proposals.length : null }, { id: "waiting", label: "Waiting for you", count: q.data ? waiting.length : null, tone: "pending", icon: "clock" }, { id: "decided", label: "Decided", count: q.data ? proposals.length - waiting.length : null, tone: "ok", icon: "okcircle" }]} />} />
        <Figures label="Degradation at a glance" items={[{ label: "Waiting for your decision", value: q.data ? <span className="num">{waiting.length}</span> : "—", tone: waiting.length > 0 ? "warn" : "default" }, { label: "Proposals decided", value: q.data ? <span className="num">{proposals.length - waiting.length}</span> : "—" }, { label: "Degradation findings", value: q.data ? <span className="num">{findings.length}</span> : "—" }]} />
        <RefSplit wide sideLabel="Degradation findings" side={<>
          <RSection n={2} icon="alert" className="page-block" id="da-f" title="Degradation findings">
          <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: findings.length === 0, privateRoute: true })} what="findings" emptyHint="No degradation finding has been recorded." onRetry={() => void q.refetch()}>
            <DataTable wide caption="Degradation findings" rows={findings} rowKey={(f) => f.id} columns={[{ key: "w", header: "Recorded", render: (f) => <span className="xs">{formatIst(f.createdAt)}</span> }, { key: "s", header: "Severity", render: (f) => <Code value={f.severity} /> }, { key: "n", header: "Strategy", wrap: true, render: (f) => <><b>{f.strategyName}</b> v{f.strategyVersion ?? "?"}</> },
              { key: "t", header: "What was found", wrap: true, render: (f) => <span className="xs">{signalsOf(f).map((s) => `${SIGNAL_TEXT[s.code] ?? s.code}: ${s.observed}`).join("; ") || f.summary}</span> }]} />
          </DataRegion>
        </RSection>
        </>}>
        <RSection n={1} icon="inbox" className="page-block" id="da-p" title={`Proposals waiting for your decision (${waiting.length})`} aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
          <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: proposals.length === 0, privateRoute: true })} what="proposals" emptyHint="No proposal. One appears only when a strategy with at least twenty attributed paper trades fails a degradation test." deniedNote="Alerts are private to a trading account." onRetry={() => void q.refetch()}>
            <div className="rstack">{proposals.filter((f) => pv === "all" || (pv === "waiting" ? !f.review : !!f.review)).map((f) => <div key={f.id} data-testid="proposal" data-kind={f.kind}>
              <RecordCard kind={f.kind === "SUSPENSION_PROPOSAL" ? "Suspension proposal" : "Improvement proposal"} label={`${label(f.kind)} for ${f.strategyName ?? "a strategy"}`} status={<Code value={f.severity} />}
                title={<span className="rcard-h3">{f.kind === "SUSPENSION_PROPOSAL" ? "Proposal to suspend" : "Proposal to research a change"}: {f.strategyName} v{f.strategyVersion ?? "?"}</span>} tag={f.review ? "Decided" : "Waiting"} tagTone={f.review ? "neutral" : "info"}
                chips={<><Chip icon="clock">Raised {formatIst(f.createdAt)}</Chip><Chip icon="doc">Policy {f.policyVersion}</Chip></>}
                visual={<div className="grid"><p className="small m-0">{f.summary}</p>{isRule(f.evidence["suggestedRegimeRule"]) && <p className="xs m-0" data-testid="suggested-regime-rule"><b>Suggested rule for a new version.</b> {regimeRuleText(f.evidence["suggestedRegimeRule"])} Accepting records your decision; the new version is yours to write, backtest and validate.</p>}{signalsOf(f).length > 0 && <ul className="xs m-0">{signalsOf(f).map((s2) => <li key={s2.code}><b>{SIGNAL_TEXT[s2.code] ?? s2.code}.</b> {s2.observed}; against {s2.expected}.</li>)}</ul>}</div>}
                actions={<div className="w-full"><Review f={f} /></div>} />
            </div>)}</div>
          </DataRegion>
        </RSection>
        </RefSplit>
      </div>
    </>
  );
}
