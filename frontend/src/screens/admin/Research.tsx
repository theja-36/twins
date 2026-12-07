"use client";
/**
 * ADMIN · Research (paths /research, /quant, /quant/validation, /quant/opportunities, /quant/learning, /quant/alerts, /insights), each its own page:
 *  - /research: research packages, one per candidate (server filters by state and origin, paging); each row opens /research/[id]. The research agent registry, read-only.
 *  - /quant: the quant lab at a glance (usage and limits, engine versions, setup evidence, recent backtests, datasets with their provenance).
 *  - /quant/validation: each research strategy's verdict criterion by criterion, gate sensitivity, versions, and rollback to an earlier definition.
 *  - /quant/opportunities: for each independently found opportunity, the strategy version and report behind it, or why it stayed research-only.
 *  - /quant/learning: closed paper trades attributed to the exact strategy version, judged as a sample against its validation.
 *  - /quant/alerts: degradation findings and the proposals that follow; a proposal changes nothing until accepted.
 *  - /insights: what the recorded evidence supports, with samples and limits (advisory).
 * Writes: rollback (useRollbackStrategy) and accept / dismiss a proposal (useReviewFinding), each behind a Dialog with a reason. Research only: nothing here trades, sizes or approves.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";

import { CANDIDATE_LIFECYCLE_STATES, CANDIDATE_PAGE_SIZE, CANDIDATE_SOURCES, type CandidateView, type PublicUser } from "@twins/api-contracts";
import { useCandidates } from "@/api/hooks";
import { useAgentRegistry } from "@/api/researchHooks";
import { quantError, useQuantDatasets, useQuantOverview, useQuantRuns, useQuantStrategies, useQuantStrategy } from "@/api/quantHooks";
import { useLearning, useOpportunityLinks, useReviewFinding, useRollbackStrategy, useRunSensitivity, useStrategyLearning } from "@/api/quantIntelHooks";
import type { FindingT, RollingT } from "@/api/quantIntelTypes";
import { useInsights } from "@/api/analyticsHooks";
import { feedDeniedNote } from "@/lib/marketFeed";
import { regimeReadingText, regimeRuleText, type RegimeReadingView, type RegimeRuleView } from "@/lib/regimeRule";
import { formatIst, formatMoney } from "@/lib/format";
import { Badge, Button, Card, Chips, Dialog, Empty, Freshness, KeyValue, Notice, Region, SearchBox, SelectField, Sheet, Table, TextArea, type Tone } from "@/design/ui";
import { AreaTabs, ConsolePage, Fig, FilterBar, Summary } from "./console";
import { SOURCE, mayOpenDetail, words } from "../shared/parts";

const SECTIONS = [
  { path: "/research", label: "Packages" }, { path: "/quant", label: "Quant lab" }, { path: "/quant/validation", label: "Validation" }, { path: "/quant/opportunities", label: "Opportunities" },
  { path: "/quant/learning", label: "Learning" }, { path: "/quant/alerts", label: "Alerts" }, { path: "/insights", label: "Insights" },
];
const TITLE: Record<string, [string, string]> = {
  "/research": ["Research", "One research package per candidate: what each research agent found, as stored. Evidence only: it approves nothing."],
  "/quant": ["Quant lab", "Datasets, strategies and backtests at a glance. Research only: nothing here trades."],
  "/quant/validation": ["Strategy validation", "Each strategy's verdict, criterion by criterion, and its versions."],
  "/quant/opportunities": ["Opportunity validation", "Which strategy version stands behind each opportunity the scanner found, or why it stayed research-only."],
  "/quant/learning": ["Learning", "Closed paper trades judged against what each strategy version's validation showed."],
  "/quant/alerts": ["Degradation alerts", "Findings and proposals. A proposal changes nothing until you decide."],
  "/insights": ["Insights", "What the recorded evidence supports, with its sample and limits. Advisory only."],
};

export function ResearchScreen({ user, path }: { user: PublicUser; path: string }) {
  const [title, sub] = TITLE[path] ?? ["Research", "Evidence only."];
  return (
    <ConsolePage path={path} title={title} purpose={sub} meta={<Badge tone="info">Research only</Badge>}
      tabs={<AreaTabs label="Research sections" role={user.role} current={path} items={SECTIONS.map((x) => ({ href: x.path, label: x.label }))} />}>
      <SectionKpis path={path} />
      {body(path, user)}
    </ConsolePage>
  );
}
function body(path: string, user: PublicUser) {
  switch (path) {
    case "/quant": return <QuantLab />;
    case "/quant/validation": return <Validation />;
    case "/quant/opportunities": return <Opportunities />;
    case "/quant/learning": return <Learning />;
    case "/quant/alerts": return <Alerts />;
    case "/insights": return <Insights />;
    default: return <Packages user={user} />;
  }
}

/* ── key figures under the header: counts of what the server listed, never a computed figure ─────────── */
const why = (q: { isLoading: boolean }) => (q.isLoading ? "Loading" : "Could not be read");
const countOf = <T,>(xs: readonly T[] | undefined, f: (x: T) => boolean): string | null => (xs ? String(xs.filter(f).length) : null);
const warnIf = (v: string | null, tone: Tone = "warn"): Tone => (v === null ? "off" : v !== "0" ? tone : "ok");
function SectionKpis({ path }: { path: string }) {
  switch (path) {
    case "/quant": return <QuantKpis />;
    case "/quant/validation": return <ValidationKpis />;
    case "/quant/opportunities": return <OpportunityKpis />;
    case "/quant/learning": return <LearningKpis />;
    case "/quant/alerts": return <AlertKpis />;
    case "/insights": return <InsightKpis />;
    default: return <PackageKpis />;
  }
}
function PackageKpis() {
  /* the same request as the unfiltered first page below, so it is read once */
  const q = useCandidates({ limit: CANDIDATE_PAGE_SIZE, offset: 0 }), reg = useAgentRegistry(), c = q.data?.candidates, agents = reg.data?.agents;
  return (
    <Summary label="Research key figures">
      <Fig label="Candidates" value={c ? String(c.length) : null} missing={why(q)} sub={c && c.length >= CANDIDATE_PAGE_SIZE ? `first page of ${CANDIDATE_PAGE_SIZE}; more on later pages` : "every candidate on record"} tone="info" testId="kpi-rs-candidates" />
      <Fig href="/opportunities#review" label="Ready for a decision" value={countOf(c, (x) => x.state === "READY_FOR_DECISION")} missing={why(q)} sub="research done; a person decides" tone="ok" testId="kpi-rs-ready" />
      <Fig label="In research" value={countOf(c, (x) => x.state === "IN_RESEARCH")} missing={why(q)} sub="agents still working on it" tone={warnIf(countOf(c, (x) => x.state === "IN_RESEARCH"), "info")} />
      <Fig label="On test data" value={countOf(c, (x) => x.dataSource === "FIXTURE")} missing={why(q)} sub="not market data" tone={warnIf(countOf(c, (x) => x.dataSource === "FIXTURE"))} />
      <Fig label="Research agents" value={agents ? String(agents.length) : null} missing={why(reg)} sub={agents ? `${agents.filter((a) => a.required).length} required · read-only` : undefined} tone="info" />
    </Summary>
  );
}
function QuantKpis() {
  const ov = useQuantOverview(), st = useQuantStrategies(), runs = useQuantRuns(), o = ov.data, ss = st.data?.strategies, rs = runs.data?.runs, failed = countOf(rs, (r) => r.status === "FAILED");
  return (
    <Summary label="Quant lab key figures">
      <Fig label="Datasets" value={o ? String(o.usage.datasets) : null} missing={why(ov)} sub={o ? `${o.usage.bars} bars stored` : undefined} tone="info" />
      <Fig href="/quant/validation" label="Strategies" value={o ? String(o.usage.strategies) : null} missing={why(ov)} sub={ss ? `${countOf(ss, (x) => x.state === "VALIDATED")} validated · ${countOf(ss, (x) => x.state === "APPROVED_FOR_PAPER")} approved for paper` : undefined} tone="info" testId="kpi-quant-strategies" />
      <Fig label="Backtests waiting or running" value={o ? String(o.usage.openRuns) : null} missing={why(ov)} sub={o ? (o.limits["maxOpenRuns"] !== undefined ? `limit ${o.limits["maxOpenRuns"]}` : "no limit stated") : undefined} tone={o && o.usage.openRuns > 0 ? "warn" : "off"} testId="kpi-quant-open" />
      <Fig label="Backtests finished" value={countOf(rs, (r) => r.status === "COMPLETED")} missing={why(runs)} sub={rs ? `${failed} failed · of ${rs.length} listed` : undefined} tone={warnIf(failed, "bad") === "bad" ? "bad" : "ok"} testId="kpi-quant-finished" />
      <Fig label="Mode" value="Paper research" sub="nothing here trades" tone="info" />
    </Summary>
  );
}
function ValidationKpis() {
  const st = useQuantStrategies(), links = useOpportunityLinks(), ss = st.data?.strategies, passing = links.data ? String(new Set(links.data.strategies.filter((x) => x.pass).map((x) => x.strategyId)).size) : null;
  return (
    <Summary label="Validation key figures">
      <Fig label="Strategies" value={ss ? String(ss.length) : null} missing={why(st)} sub="recorded for research" tone="info" />
      <Fig label="Validated" value={countOf(ss, (x) => x.state === "VALIDATED")} missing={why(st)} sub="cleared the gates on past data" tone="ok" testId="kpi-val-validated" />
      <Fig label="Approved for paper" value={countOf(ss, (x) => x.state === "APPROVED_FOR_PAPER")} missing={why(st)} sub="may make an opportunity eligible" tone="ok" />
      <Fig label="With a passing report" value={passing} missing={why(links)} sub={links.data ? `reports valid ${links.data.gate.maxValidationAgeDays} days` : undefined} tone="info" />
      <Fig label="Suspended or rejected" value={countOf(ss, (x) => x.state === "SUSPENDED" || x.state === "REJECTED")} missing={why(st)} sub="cannot back an opportunity" tone={warnIf(countOf(ss, (x) => x.state === "SUSPENDED" || x.state === "REJECTED"))} />
    </Summary>
  );
}
const GATE_MODE: Record<string, [string, Tone]> = { ENFORCE: ["Enforced", "ok"], ANNOTATE: ["Recorded only", "warn"], OFF: ["Off", "off"] };
function OpportunityKpis() {
  const q = useOpportunityLinks(), d = q.data, ls = d?.links, [mode, tone] = d ? (GATE_MODE[d.gate.mode] ?? [words(d.gate.mode), "info" as Tone]) : [null, "off" as Tone];
  const stopped = countOf(ls, (l) => l.status !== "ELIGIBLE" && l.status !== "NOT_APPLICABLE");
  return (
    <Summary label="Opportunity validation key figures">
      <Fig label="The gate" value={mode} missing={why(q)} sub={d ? `version ${d.gate.version}` : undefined} tone={tone} testId="kpi-opp-gate" />
      <Fig label="Opportunities examined" value={ls ? String(ls.length) : null} missing={why(q)} sub="found by the scanner" tone="info" />
      <Fig label="Eligible" value={countOf(ls, (l) => l.status === "ELIGIBLE")} missing={why(q)} sub="may continue to a decision" tone="ok" />
      <Fig label="Stopped: research only" value={stopped} missing={why(q)} sub="no current validated strategy, or regime excluded" tone={warnIf(stopped, "info")} />
      <Fig href="/quant/validation" label="Strategy versions" value={d ? String(d.strategies.length) : null} missing={why(q)} sub="the gate can look at" tone="info" />
    </Summary>
  );
}
const proposalsOf = (fs: readonly FindingT[]) => fs.filter((f) => f.kind === "SUSPENSION_PROPOSAL" || f.kind === "IMPROVEMENT_PROPOSAL");
function LearningKpis() {
  const q = useLearning(), d = q.data, mt = d?.policy["minTrades"], waiting = d ? String(proposalsOf(d.findings).filter((f) => !f.review).length) : null;
  return (
    <Summary label="Learning key figures">
      <Fig label="Strategies with paper outcomes" value={d ? String(d.strategies.length) : null} missing={why(q)} sub="closed paper trades attributed" tone="info" />
      <Fig label="With a finding" value={countOf(d?.strategies, (s) => s.signals.length > 0)} missing={why(q)} sub="paper results fall short" tone={warnIf(countOf(d?.strategies, (s) => s.signals.length > 0))} testId="kpi-learn-found" />
      <Fig label="Trades needed for a conclusion" value={d ? (mt !== undefined ? String(mt) : null) : null} missing={d ? "Not stated" : why(q)} sub="per strategy version" tone="info" />
      <Fig href="/quant/alerts" label="Proposals waiting" value={waiting} missing={why(q)} sub="need your decision under Alerts" tone={warnIf(waiting)} />
    </Summary>
  );
}
function AlertKpis() {
  const q = useLearning(), d = q.data, ps = d ? proposalsOf(d.findings) : undefined, fs = d?.findings.filter((f) => f.kind === "DEGRADATION"), waiting = countOf(ps, (f) => !f.review);
  return (
    <Summary label="Degradation key figures">
      <Fig label="Waiting for a decision" value={waiting} missing={why(q)} sub="proposals; nothing changes until you decide" tone={warnIf(waiting)} testId="kpi-alerts-waiting" />
      <Fig label="Proposals decided" value={countOf(ps, (f) => !!f.review)} missing={why(q)} sub="accepted or dismissed" tone="info" />
      <Fig label="Degradation findings" value={fs ? String(fs.length) : null} missing={why(q)} sub="recorded so far" tone="info" />
      <Fig label="At alert level" value={countOf(fs, (f) => f.severity === "ALERT")} missing={why(q)} sub="the most serious findings" tone={warnIf(countOf(fs, (f) => f.severity === "ALERT"), "bad")} />
    </Summary>
  );
}
function InsightKpis() {
  const q = useInsights({ limit: 100 }), d = q.data;
  return (
    <Summary label="Insight key figures">
      <Fig label="Insights" value={d ? String(d.data.length) : null} missing={why(q)} sub="advisory, from paper outcomes" tone="info" />
      <Fig label="High severity" value={countOf(d?.data, (i) => i.severity === "HIGH")} missing={why(q)} sub="worth reading first" tone={warnIf(countOf(d?.data, (i) => i.severity === "HIGH"))} />
      <Fig label="Worth reviewing" value={countOf(d?.data, (i) => !!i.recommendation)} missing={why(q)} sub="carry a recommendation" tone="info" />
      <Fig label="Snapshot" value={d ? (d.freshness === "STALE" ? "Stale" : "Current") : null} missing={why(q)} sub={d?.generatedAt ? `made ${formatIst(d.generatedAt)}` : "not generated yet"} tone={d ? (d.freshness === "STALE" ? "warn" : "ok") : "off"} />
    </Summary>
  );
}

/* ── shared bits ─────────────────────────────────────────────────────────── */
const pct = (v: number | null | undefined): string => (v === null || v === undefined ? "Not measurable" : `${(v * 100).toFixed(1)}%`);
const fixed = (v: number | null | undefined): string => (v === null || v === undefined ? "Not measurable" : v.toFixed(2));
const CODE_TONE: Record<string, Tone> = { ENFORCE: "ok", ANNOTATE: "warn", OFF: "off", RESEARCH: "info", CANDIDATE: "info", VALIDATION_PENDING: "warn", NO_STRATEGY: "off", RESEARCH_ONLY: "off", NOT_TESTED: "off", IN_RESEARCH: "warn", PASS: "ok", ELIGIBLE: "ok", ACCEPTED: "ok", WIN: "ok", VALIDATED: "ok", APPROVED_FOR_PAPER: "ok", INFO: "info", WATCH: "warn", ALERT: "bad", FAIL: "warn", LOSS: "warn", SUSPENDED: "warn", REJECTED: "warn", VALIDATION_EXPIRED: "warn", REGIME_EXCLUDED: "warn", INSUFFICIENT_EVIDENCE: "off", INSUFFICIENT_DATA: "off", RETIRED: "off", DISMISSED: "off", NOT_APPLICABLE: "off", REGIME_UNKNOWN: "off" };
/** Plain labels for the server's codes; an unknown code falls back to its words. */
const CODE_TEXT: Record<string, string> = {
  PASS: "Passed", FAIL: "Failed", INSUFFICIENT_EVIDENCE: "Not enough evidence", INSUFFICIENT_DATA: "Not enough trades yet", ELIGIBLE: "Eligible", ACCEPTED: "Accepted", DISMISSED: "Dismissed", WIN: "Win", LOSS: "Loss",
  RESEARCH: "In research", CANDIDATE: "Candidate", VALIDATION_PENDING: "Waiting for validation", VALIDATED: "Validated", REJECTED: "Rejected", APPROVED_FOR_PAPER: "Approved for paper", SUSPENDED: "Suspended", RETIRED: "Retired",
  INFO: "No concern", WATCH: "Watch", ALERT: "Alert", REGIME_EXCLUDED: "Regime excluded", REGIME_UNKNOWN: "Regime unknown", NO_STRATEGY: "No strategy", RESEARCH_ONLY: "Not validated", VALIDATION_EXPIRED: "Validation expired", NOT_APPLICABLE: "Not gated",
  NOT_TESTED: "Not tested", IN_RESEARCH: "In research", ENFORCE: "Enforced", ANNOTATE: "Recorded only", OFF: "Off",
};
const Code = ({ v, title }: { v: string; title?: string }) => <Badge tone={CODE_TONE[v] ?? "info"} title={title}>{CODE_TEXT[v] ?? words(v)}</Badge>;
const RUN: Record<string, [string, Tone]> = { QUEUED: ["Waiting to run", "warn"], RUNNING: ["Running", "warn"], COMPLETED: ["Finished", "ok"], FAILED: ["Failed", "bad"], CANCELLED: ["Cancelled", "off"] };
const Hash = ({ v }: { v: string }) => <code title={v}>{v.slice(0, 12)}</code>;
const Provenance = ({ v }: { v: string }) => v === "REAL" ? <Badge tone="ok">Real data</Badge> : v === "DELAYED" ? <Badge tone="warn">Real, delayed</Badge> : <Badge tone="warn">{v === "FIXTURE" ? "Test data" : words(v)}: not market data</Badge>;
function Refused({ e }: { e: unknown }) { const x = quantError(e); return <Notice tone="bad" title={`${x.title}.`}><span role="alert">{x.detail}</span></Notice>; }
const ResearchOnly = ({ children }: { children?: ReactNode }) => <Notice tone="warn" title="Research only.">{children ?? "Figures describe the past on the data supplied. They are not predictions and not advice."}</Notice>;
const isRule = (x: unknown): x is RegimeRuleView => !!x && typeof x === "object" && Array.isArray((x as Record<string, unknown>)["exclude"]) && typeof (x as Record<string, unknown>)["timeframeSeconds"] === "number";
const isReading = (x: unknown): x is RegimeReadingView => !!x && typeof x === "object" && typeof (x as Record<string, unknown>)["status"] === "string" && typeof (x as Record<string, unknown>)["timeframeSeconds"] === "number";

/* ── /research: packages ─────────────────────────────────────────────────── */
const instrument = (c: CandidateView): string => `${c.underlying}${c.strike !== null ? ` ${c.strike}${c.optionType ? ` ${c.optionType}` : ""}` : ""}`;
const STATE_TONE: Record<string, Tone> = { READY_FOR_DECISION: "ok", IN_RESEARCH: "warn", NEW: "info", EXPIRED: "off", WITHDRAWN: "off", INVALIDATED: "bad", SUPERSEDED: "off" };
const STATE_TEXT: Record<string, string> = { READY_FOR_DECISION: "Ready for a decision", IN_RESEARCH: "In research", NEW: "New: not researched yet", EXPIRED: "Expired", WITHDRAWN: "Withdrawn", INVALIDATED: "Invalidated", SUPERSEDED: "Replaced by a newer one" };
function Packages({ user }: { user: PublicUser }) {
  const [state, setState] = useState<string>("all"), [source, setSource] = useState<string>(""), [page, setPage] = useState(1), [text, setText] = useState("");
  const q = useCandidates({ ...(state !== "all" ? { state } : {}), ...(source ? { source } : {}), limit: CANDIDATE_PAGE_SIZE, offset: (page - 1) * CANDIDATE_PAGE_SIZE });
  const all = useMemo(() => q.data?.candidates ?? [], [q.data]), needle = text.trim().toLowerCase();
  const rows = needle ? all.filter((c) => `${c.underlying} ${c.setup ?? ""}`.toLowerCase().includes(needle)) : all;
  const router = useRouter(), canOpen = mayOpenDetail(user.role, "/research"), denied = feedDeniedNote(q.error);
  const go = (fn: () => void) => { fn(); setPage(1); };
  return (<>
    <Card title="Candidates" aside={<Freshness at={q.dataUpdatedAt || null} staleAfterSec={300} />} flush>
      <div className="card-body stack">
        <p className="muted small">Every trade idea the platform found. Open one to read what each research agent concluded about it.</p>
        <Chips label="Lifecycle state" value={state} onChange={(v) => go(() => setState(v))} items={[{ id: "all", label: "All" }, { id: "READY_FOR_DECISION", label: "Ready for a decision" }, { id: "IN_RESEARCH", label: "In research" }, { id: "EXPIRED", label: "Expired" }, ...CANDIDATE_LIFECYCLE_STATES.filter((s) => !["READY_FOR_DECISION", "IN_RESEARCH", "EXPIRED"].includes(s)).map((s) => ({ id: s, label: STATE_TEXT[s] ?? words(s) }))]} />
        <FilterBar label="Filter the research packages">
          <SelectField id="rs-source" label="Origin" value={source} onChange={(e) => go(() => setSource(e.target.value))} options={[{ value: "", label: "Every origin" }, ...CANDIDATE_SOURCES.map((s) => ({ value: s, label: SOURCE[s] ?? words(s) }))]} />
          <SearchBox label="Instrument or setup on this page" value={text} maxLength={40} onChange={(e) => setText(e.target.value)} />
        </FilterBar>
        <p className="faint xsmall">The list carries no research result: each package is read when you open it. The search narrows the rows on this page only.</p>
      </div>
      {denied && q.error ? <div className="card-body"><Notice tone="warn">{denied}</Notice></div> : (
        <Region q={q} what="the candidates" isEmpty={(d) => d.candidates.length === 0} empty={<Empty title={state !== "all" || source ? "No candidate matches these filters" : "No candidate yet"}>{state !== "all" || source ? "Clear a filter to see more." : "Nothing has been found yet, so there is nothing to research. Candidates come from Telegram signals, the opportunity scanner and administrators' ideas."}</Empty>}>{() => (
          <Table caption="Research candidates (a row opens its research)" rows={rows} rowKey={(c) => c.id} preview={null} onOpen={canOpen ? (c) => router.push(`/research/${c.id}`) : undefined}
            empty={<Empty title="No row on this page matches">Clear the search, or move to another page.</Empty>} columns={[
              { key: "c", header: "Candidate", render: (c) => canOpen ? <Link href={`/research/${c.id}`} className="strong" onClick={(e) => e.stopPropagation()}>{instrument(c)}</Link> : <span className="strong">{instrument(c)}</span>, sort: (c) => c.underlying },
              { key: "o", header: "Origin", render: (c) => SOURCE[c.source] ?? words(c.source) },
              { key: "s", header: "State", render: (c) => <Badge tone={STATE_TONE[c.state] ?? "info"}>{STATE_TEXT[c.state] ?? words(c.state)}</Badge>, sort: (c) => c.state },
              { key: "a", header: "Research attempts", num: true, render: (c) => c.researchAttempts, sort: (c) => c.researchAttempts },
              { key: "d", header: "Data", render: (c) => (c.dataSource === "FIXTURE" ? <Badge tone="warn">Test data</Badge> : words(c.dataSource)) },
              { key: "t", header: "Found", render: (c) => formatIst(c.createdAt), sort: (c) => c.createdAt },
            ]} />
        )}</Region>
      )}
      <nav className="card-foot row" aria-label="Candidate pages">
        <Button size="sm" disabled={page <= 1} onClick={() => setPage((p) => (p > 1 ? p - 1 : 1))}>Previous</Button>
        <span className="small" aria-live="polite">Page {page}</span>
        <Button size="sm" disabled={all.length < CANDIDATE_PAGE_SIZE} onClick={() => setPage((p) => p + 1)}>Next</Button>
      </nav>
    </Card>
    <AgentRegistry />
  </>);
}

const list = (v: readonly string[]): string => (v.length ? v.join(", ") : "None");
function AgentRegistry() {
  const q = useAgentRegistry();
  return (
    <Card title="Research agents" fold flush>
      <Region q={q} what="the agent registry" isEmpty={(d) => d.agents.length === 0} empty={<Empty title="The registry lists no agents">With no agent registered, no research package can be built. Agents are registered by the research service, not on this page.</Empty>}>{(d) => (<>
        <div className="card-body"><p className="muted small">The checks that make up a research package, and how they depend on each other. {d.note} Read-only: nothing here changes an agent, a weight or a dependency. &quot;Required&quot; means a missing result halts the package.</p></div>
        <Table caption="Research agents" rows={d.agents} rowKey={(a) => a.agentId} columns={[
          { key: "a", header: "Agent", render: (a) => <span><span className="strong">{a.name}</span><br /><span className="faint xsmall">{a.agentId} · v{a.version}</span></span>, sort: (a) => a.name },
          { key: "r", header: "Role", render: (a) => (a.role ? words(a.role) : "—") },
          { key: "q", header: "Required", render: (a) => (a.required ? <Badge tone="warn">Required: halts if missing</Badge> : <Badge tone="off">Optional</Badge>) },
          { key: "b", header: "Can block", render: (a) => (a.canBlock ? "Yes" : "No") },
          { key: "v", header: "Advisory only", render: (a) => (a.advisoryOnly ? "Yes" : "No") },
          { key: "d", header: "Depends on", render: (a) => <span className="small">{list([...a.dependsOn, ...a.softDependsOn.map((s) => `${s} (soft)`)])}</span> },
        ]} />
      </>)}</Region>
    </Card>
  );
}

/* ── /quant: the lab at a glance ─────────────────────────────────────────── */
function QuantLab() {
  const ov = useQuantOverview(), runs = useQuantRuns(), ds = useQuantDatasets();
  return (<>
    <ResearchOnly />
    <Region q={ov} what="the quant lab">{(o) => (<>
      <div className="grid grid-2">
        <Card title="Engine and limits">
          <p className="muted small">The engine versions every backtest records with its result, and how much price history may be stored.</p>
          <KeyValue rows={[["Bars stored", `${o.usage.bars} of ${o.limits["maxBarsPerUser"] ?? "no limit stated"}`], ...Object.entries(o.versions).map(([k, v]): [string, string] => [words(k), v])]} />
        </Card>
        <Card title="Validation gates (default)">
          <p className="muted small">The bars a backtest must clear before its strategy counts as validated. <Link href="/quant/validation">See each strategy&apos;s verdict</Link>.</p>
          <KeyValue rows={Object.entries(o.validationThresholds).map(([k, v]): [string, string] => [GATE_TEXT[k] ?? k, String(v)])} />
        </Card>
      </div>
      {o.setupEvidence.length > 0 && <Card title="Opportunity engine setups: historical evidence" flush>
        <div className="card-body"><p className="muted small">For each setup the opportunity scanner looks for: whether a tested strategy stands behind it.</p></div>
        <Table caption="Evidence behind each scanner setup" rows={o.setupEvidence} rowKey={(e) => e.family} preview={null} columns={[
          { key: "s", header: "Setup", render: (e) => <span className="strong">{words(e.setup)}</span> }, { key: "f", header: "Rule family", render: (e) => words(e.family) },
          { key: "st", header: "Status", render: (e) => <Code v={e.status} /> },
          { key: "x", header: "Strategies", render: (e) => <span className="small">{e.strategies.length ? e.strategies.map((s) => `${s.name} v${s.version} (${words(s.state).toLowerCase()}${s.latestVerdict ? `, ${words(s.latestVerdict).toLowerCase()}` : ""})`).join("; ") : "None"}</span> },
        ]} />
      </Card>}
    </>)}</Region>
    <Card title="Recent backtests" flush>
      <div className="card-body"><p className="muted small">Each backtest replays one strategy version on one dataset. While one is waiting or running this list refreshes every 2 seconds.</p></div>
      <Region q={runs} what="the backtests" isEmpty={(d) => d.runs.length === 0} empty={<Empty title="No backtest yet">A backtest appears once a strategy version is queued against a dataset. Queuing is not offered on this page.</Empty>}>{(d) => (
        <Table caption="Backtest runs" rows={d.runs} rowKey={(r) => r.id} columns={[
          { key: "n", header: "Run", render: (r) => <span className="strong">{r.configName}</span>, sort: (r) => r.configName },
          { key: "s", header: "Status", render: (r) => { const [t, tone] = RUN[r.status] ?? [words(r.status), "off" as Tone]; return <Badge tone={tone}>{t}{r.status === "RUNNING" ? ` ${r.progress}%` : ""}</Badge>; }, sort: (r) => r.status },
          { key: "q", header: "Queued", render: (r) => formatIst(r.queuedAt), sort: (r) => r.queuedAt },
          { key: "c", header: "Finished", render: (r) => formatIst(r.completedAt) },
          { key: "e", header: "Problem", render: (r) => (r.errorCode ? <span className="small">{words(r.errorCode)}</span> : "—") },
        ]} />
      )}</Region>
    </Card>
    <Card title="Datasets" flush>
      <div className="card-body"><p className="muted small">The price history backtests run on, and where each one came from. Only real data says anything about a market.</p></div>
      <Region q={ds} what="the datasets" isEmpty={(d) => d.datasets.length === 0} empty={<Empty title="No dataset yet">A dataset appears once price history is imported. Importing is not offered on this page.</Empty>}>{(d) => (
        <Table caption="Historical datasets with their provenance" rows={d.datasets} rowKey={(x) => x.id} columns={[
          { key: "k", header: "Dataset", render: (x) => <span><span className="strong">{x.datasetKey}</span> <span className="faint xsmall">v{x.version}</span></span>, sort: (x) => x.datasetKey },
          { key: "p", header: "Provenance", render: (x) => <Provenance v={x.provenance} /> },
          { key: "o", header: "Owner", render: (x) => (x.visibility === "PLATFORM" ? "Platform" : x.mine ? "Yours" : "Private") },
          { key: "b", header: "Bars", num: true, render: (x) => x.barCount, sort: (x) => x.barCount },
          { key: "q", header: "Quality", render: (x) => <Badge tone={x.quality === "OK" ? "ok" : "warn"}>{x.quality === "OK" ? "Checked" : "With warnings"}</Badge> },
          { key: "t", header: "Imported", render: (x) => formatIst(x.createdAt), sort: (x) => x.createdAt },
        ]} />
      )}</Region>
    </Card>
    <p className="faint small">Recording strategies, adding versions, importing datasets and queuing backtests are not offered on this page.</p>
  </>);
}

/* ── /quant/validation ───────────────────────────────────────────────────── */
const GATE_TEXT: Record<string, string> = { minOutOfSampleTrades: "Least out-of-sample trades", minProfitFactor: "Least profit factor", maxDrawdownPct: "Largest drawdown (%)", minOosToIsExpectancy: "Least out-of-sample to in-sample mean R", minFolds: "Least walk-forward folds", minProfitableFoldShare: "Least share of profitable folds", maxAmbiguousShare: "Largest share of ambiguous trades", maxSingleRegimeProfitShare: "Largest share of profit from one regime", alpha: "Significance level", minVerifiableShare: "Least share of signals that could be scored" };
const LIMITS = ["A pass says the strategy cleared fixed bars on past data. It can still lose money.", "The past may not resemble the future: regimes change, and a rule can stop working.", "Fills are simulated from bars: market impact and the order of touches inside one bar are not modelled.", "A validation expires: after its validity period the evidence must be refreshed."];
function Validation() {
  const st = useQuantStrategies(), links = useOpportunityLinks(), [sel, setSel] = useState<string | null>(null), [state, setState] = useState("all"), [text, setText] = useState("");
  const all = st.data?.strategies ?? [], states = [...new Set(all.map((s) => s.state))], needle = text.trim().toLowerCase(), facts = links.data?.strategies ?? [];
  const rows = all.filter((s) => (state === "all" || s.state === state) && (!needle || s.name.toLowerCase().includes(needle))), cur = all.find((s) => s.id === sel);
  return (<>
    <ResearchOnly>Validation gates are research gates on past data, not guarantees. A validated strategy can lose money, and every paper trade it proposes still passes the risk engine and a person&apos;s approval.</ResearchOnly>
    <div className="grid grid-main">
      <Card title="Strategies" aside={<Freshness at={st.dataUpdatedAt || null} staleAfterSec={600} />} flush>
        <div className="card-body"><p className="muted small">Every recorded research strategy and where it stands. Open one to see each criterion, how sensitive its verdict is, and to roll back a version.</p></div>
        <div className="card-body"><FilterBar label="Filter the strategies">
          <SelectField id="val-state" label="State" value={state} onChange={(e) => setState(e.target.value)} options={[{ value: "all", label: `All${st.data ? ` (${all.length})` : ""}` }, ...states.map((s) => ({ value: s, label: `${CODE_TEXT[s] ?? words(s)} (${all.filter((x) => x.state === s).length})` }))]} />
          <SearchBox label="Search strategies" value={text} onChange={(e) => setText(e.target.value)} />
        </FilterBar></div>
        <Region q={st} what="the strategies" isEmpty={(d) => d.strategies.length === 0} empty={<Empty title="No research strategy yet">There is nothing to validate until one is recorded. A strategy is validated when a backtest of one of its versions completes.</Empty>}>{() => (
          <Table caption="Strategies and their validation (a row opens it)" rows={rows} rowKey={(s) => s.id} onOpen={(s) => setSel(s.id)} selected={sel} empty={<Empty title="No strategy matches" />} columns={[
            { key: "n", header: "Strategy", render: (s) => <span className="strong">{s.name}</span>, sort: (s) => s.name },
            { key: "s", header: "State", render: (s) => <Code v={s.state} />, sort: (s) => s.state },
            { key: "v", header: "Version", render: (s) => (s.currentVersion === 0 ? "None" : `v${s.currentVersion}`) },
            { key: "p", header: "Passing report", render: (s) => { const f = facts.find((x) => x.strategyId === s.id); return f?.pass ? <span className="small">{formatIst(f.pass.createdAt)}</span> : <span className="faint small">None{f?.latestVerdict ? ` (latest ${(CODE_TEXT[f.latestVerdict] ?? words(f.latestVerdict)).toLowerCase()})` : ""}</span>; } },
            { key: "u", header: "Last changed", render: (s) => <span className="small">{formatIst(s.updatedAt)}</span>, sort: (s) => s.updatedAt },
          ]} />
        )}</Region>
      </Card>
      <Card title="The gates in force">
        <Region q={links} what="the validation policy">{(d) => (
          <div className="stack">
            <p className="small">Policy <b>{d.validation.policyVersion}</b> ({d.validation.isDefault ? "the default gates" : "gates changed by the operator"}).</p>
            <KeyValue rows={Object.entries(d.validation.thresholds).map(([k, x]): [string, string] => [GATE_TEXT[k] ?? k, String(x)])} />
            <h3 className="label">What a pass does not mean</h3>
            <ul className="bullets small">{LIMITS.map((x) => <li key={x}>{x}</li>)}</ul>
          </div>
        )}</Region>
      </Card>
    </div>
    <Sheet open={!!sel} title={cur ? `${cur.name}: validation` : "Strategy validation"} onClose={() => setSel(null)}>
      {sel && <StrategyValidation key={sel} id={sel} maxAgeDays={links.data?.gate.maxValidationAgeDays} />}
    </Sheet>
  </>);
}

function StrategyValidation({ id, maxAgeDays }: { id: string; maxAgeDays: number | undefined }) {
  const q = useQuantStrategy(id), s = q.data?.strategy, reports = q.data?.reports ?? [], latest = reports[0], sens = useRunSensitivity(latest ? latest.runId : null), versions = q.data?.versions ?? [];
  return (
    <Region q={q} what="this strategy">{() => s ? (
      <div className="stack">
        <div className="row"><Code v={s.state} /><span className="faint small">current version v{s.currentVersion}</span></div>
        {!latest ? <p className="muted small">No validation report yet. One is written when a backtest of a version completes; until then nothing is claimed.</p> : (<>
          <p className="small">Latest report: <Code v={latest.verdict} /> for version {latest.strategyVersion ?? "unknown"}, {formatIst(latest.createdAt)}, policy {latest.policyVersion}.{latest.strategyVersion !== s.currentVersion ? " It belongs to an earlier version: the current version has no report of its own." : ""}</p>
          <Table caption="Validation criteria" rows={latest.criteria} rowKey={(c) => c.id} preview={null} columns={[
            { key: "t", header: "Criterion", render: (c) => <span>{c.title}{c.mandatory ? "" : <span className="faint xsmall"> (advisory)</span>}</span> },
            { key: "p", header: "Result", render: (c) => (c.pass === null ? <Badge tone="off">Not measurable</Badge> : c.pass ? <Badge tone="ok">Pass</Badge> : <Badge tone="warn">{c.mandatory ? "Fail" : "Note"}</Badge>) },
            { key: "o", header: "Observed", render: (c) => <span className="small">{c.observed}</span> },
            { key: "r", header: "Required", render: (c) => <span className="small">{c.required}</span> },
          ]} />
          <h3 className="label">Sensitivity to the gates</h3>
          <Region q={sens} what="the gate sensitivity" isEmpty={(x) => x.rows.length === 0} empty={<p className="faint small">No sensitivity rows.</p>}>{(x) => (<>
            <p className="small">{x.marginal ? "Marginal: this verdict changes when one gate is moved." : "This verdict does not change when any single gate is moved."} {x.note}</p>
            <Table caption="Gate sensitivity" rows={x.rows} rowKey={(r) => `${r.gate}${r.value}`} columns={[
              { key: "g", header: "Gate", render: (r) => GATE_TEXT[r.gate] ?? r.gate }, { key: "f", header: "In force", render: (r) => r.inForce },
              { key: "v", header: "Tried", render: (r) => `${r.value} (${r.direction.toLowerCase()})` }, { key: "r", header: "Verdict then", render: (r) => <Code v={r.verdict} /> },
              { key: "c", header: "Changes", render: (r) => (r.changes ? <Badge tone="warn">Yes</Badge> : "No") },
            ]} />
          </>)}</Region>
        </>)}
        <h3 className="label">Versions</h3>
        <Table caption="Strategy versions" rows={versions} rowKey={(v) => v.id} preview={null} empty={<p className="faint small">No version yet.</p>} columns={[
          { key: "v", header: "Version", render: (v) => <span className="strong">v{v.version}{v.version === s.currentVersion ? " (current)" : ""}</span> },
          { key: "f", header: "Rule family", render: (v) => words(v.family) },
          { key: "p", header: "Parameters", render: (v) => <span className="small">{Object.entries(v.definition.parameters).map(([k, x]) => `${k} ${String(x)}`).join(" · ") || "—"}</span> },
          { key: "r", header: "Regime rule", render: (v) => (isRule(v.definition.regimeRule) ? <span className="small">{regimeRuleText(v.definition.regimeRule)}</span> : <span className="faint small">None</span>) },
          { key: "e", header: "Evidence", render: (v) => { const r = reports.find((x) => x.strategyVersionId === v.id); return r ? <Code v={r.verdict} /> : <span className="faint">No report</span>; } },
          { key: "h", header: "Definition", render: (v) => <Hash v={v.definitionSha256} /> },
        ]} />
        {s.state !== "RETIRED" && versions.some((v) => v.version !== s.currentVersion) && <Rollback id={id} name={s.name} earlier={versions.filter((v) => v.version !== s.currentVersion).map((v) => v.version)} maxAgeDays={maxAgeDays} />}
      </div>
    ) : <Empty title="This strategy was not found" />}</Region>
  );
}

function Rollback({ id, name, earlier, maxAgeDays }: { id: string; name: string; earlier: number[]; maxAgeDays: number | undefined }) {
  const m = useRollbackStrategy(), [to, setTo] = useState(""), [reason, setReason] = useState(""), [open, setOpen] = useState(false), [done, setDone] = useState<string | null>(null);
  const ok = to !== "" && reason.trim().length >= 5;
  const send = () => m.mutate({ id, toVersion: Number(to), reason: reason.trim() }, {
    onSuccess: (r) => { setDone(`Version ${r.newVersion} now restores that definition. The strategy is ${words(r.state).toLowerCase()}${r.carriedReportId ? ": its passing validation applies to the identical definition. Approval for paper is a separate decision." : ": it has no current passing validation and must be validated again."}`); setTo(""); setReason(""); setOpen(false); },
  });
  return (
    <div className="stack">
      <h3 className="label">Roll back</h3>
      <p className="faint small">A rollback adds a new version with exactly the earlier definition; history is not rewritten. A passing report still within {maxAgeDays ?? "the validity"} days makes it validated again, never approved.</p>
      <SelectField id="rb-to" label="Roll back to the definition of" value={to} onChange={(e) => setTo(e.target.value)} options={[{ value: "", label: "Choose a version" }, ...earlier.map((v) => ({ value: String(v), label: `Version ${v}` }))]} />
      <TextArea id="rb-reason" label="Reason (at least 5 characters, recorded in the history)" value={reason} maxLength={400} rows={2} onChange={(e) => setReason(e.target.value)} />
      <div><Button disabled={!ok || m.isPending} onClick={() => { setDone(null); m.reset(); setOpen(true); }}>Roll back</Button></div>
      {done && <p role="status" className="small up">{done}</p>}
      <Dialog open={open} title={`Roll back ${name} to version ${to}?`} onClose={() => !m.isPending && setOpen(false)} actions={<><Button onClick={() => setOpen(false)} disabled={m.isPending}>Cancel</Button><Button variant="primary" disabled={m.isPending} onClick={send}>{m.isPending ? "Rolling back…" : "Roll back"}</Button></>}>
        <p className="small">A new version is added with exactly that earlier definition. The strategy is validated again only if a passing report for the identical definition is still current, and it is never approved by this.</p>
        <p className="small muted">Reason: {reason.trim()}</p>
        {m.isError && <Refused e={m.error} />}
      </Dialog>
    </div>
  );
}

/* ── /quant/opportunities ─────────────────────────────────────────────────── */
const STATUS_TEXT: Record<string, string> = { REGIME_EXCLUDED: "Not taken: the strategy's regime rule excludes the current regime", REGIME_UNKNOWN: "Not taken: the current regime could not be read", ELIGIBLE: "May continue to the decision path", NO_STRATEGY: "Research-only: no strategy for this setup", RESEARCH_ONLY: "Research-only: the strategy is not validated", REJECTED: "Research-only: the strategy was rejected", SUSPENDED: "Research-only: the strategy is suspended", RETIRED: "Research-only: the strategy is retired", VALIDATION_EXPIRED: "Research-only: the validation has expired", NOT_APPLICABLE: "Not gated: a channel signal" };
function Opportunities() {
  const q = useOpportunityLinks(), [finding, setFinding] = useState("all");
  return (
    <Region q={q} what="the opportunity findings">{(d) => { const kinds = [...new Set(d.links.map((l) => l.status))], rows = d.links.filter((l) => finding === "all" || l.status === finding); return (<>
      <Card title="The gate" aside={<Freshness at={q.dataUpdatedAt || null} staleAfterSec={600} />}>
        <div className="stack">
          <p className="small">Mode <Code v={d.gate.mode} title={d.gate.version} />: {d.gate.mode === "ENFORCE" ? `an opportunity the scanner found can reach a person's approval only when a validated or approved strategy version, with a passing report no older than ${d.gate.maxValidationAgeDays} days, stands behind its setup. Otherwise it is research-only.` : d.gate.mode === "ANNOTATE" ? "the finding is recorded beside each opportunity but does not restrict it." : "the gate is switched off on this deployment: no finding is recorded."}</p>
          <p className="faint small">Eligible only lets an opportunity continue. The research challenger, the risk engine, the stop-loss rule and a person&apos;s approval still apply. Channel signals are not gated here.</p>
        </div>
      </Card>
      <Card title="Opportunities and the evidence behind them" flush>
        <div className="card-body stack"><p className="muted small">Each opportunity the scanner found: the strategy version that let it continue, or why it stopped at research only.</p>
        {kinds.length > 1 && <Chips label="Finding" value={finding} onChange={setFinding} items={[{ id: "all", label: "All", count: d.links.length }, ...kinds.map((k) => ({ id: k, label: CODE_TEXT[k] ?? words(k), count: d.links.filter((l) => l.status === k).length }))]} />}</div>
        <Table caption="Opportunity validation findings" rows={rows} rowKey={(l) => l.id} empty={<Empty title="No opportunity examined yet">Findings appear when the decision cycle runs on a candidate the scanner found.</Empty>} columns={[
          { key: "c", header: "Opportunity", render: (l) => (l.candidate ? <span><span className="strong">{l.candidate.underlying}</span> {l.candidate.side}{l.candidate.setup ? <span className="faint small"> · {words(l.candidate.setup).toLowerCase()}</span> : null}</span> : <span className="faint">Candidate not available</span>) },
          { key: "f", header: "Setup rule", render: (l) => words(l.family) },
          { key: "s", header: "Finding", render: (l) => <span><Code v={l.status} /><br /><span className="faint xsmall">{STATUS_TEXT[l.status] ?? ""}</span></span>, sort: (l) => l.status },
          { key: "v", header: "Strategy version", render: (l) => (l.strategyName ? <span className="small">{l.strategyName} v{l.strategyVersion ?? "?"}</span> : <span className="faint">None</span>) },
          { key: "r", header: "Report", render: (l) => (l.validationReportId ? <Hash v={l.validationReportId} /> : <span className="faint">None</span>) },
          { key: "d", header: "Detail", render: (l) => <span className="small">{String(l.detail["detail"] ?? "")}{isReading(l.detail["regime"]) ? <><br />{regimeReadingText(l.detail["regime"])}</> : null}</span> },
          { key: "w", header: "Recorded", render: (l) => formatIst(l.createdAt), sort: (l) => l.createdAt },
        ]} />
      </Card>
      <Card title="Strategies, as the gate sees them" fold flush>
        <div className="card-body"><p className="muted small">Each strategy version and whether it has a passing report the gate can rely on.</p></div>
        <Table caption="Strategies and their standing" rows={d.strategies} rowKey={(s) => s.strategyVersionId} empty={<Empty title="No strategy has a version yet">So every opportunity the scanner finds is research-only.</Empty>} columns={[
          { key: "n", header: "Strategy", render: (s) => <span><span className="strong">{s.strategyName}</span> v{s.version}</span> }, { key: "f", header: "Setup rule", render: (s) => words(s.family) },
          { key: "s", header: "State", render: (s) => <Code v={s.state} /> },
          { key: "p", header: "Passing report", render: (s) => (s.pass ? <span className="small">{formatIst(s.pass.createdAt)} · {s.pass.policyVersion}</span> : <span className="faint small">None{s.latestVerdict ? ` (latest ${(CODE_TEXT[s.latestVerdict] ?? words(s.latestVerdict)).toLowerCase()})` : ""}</span>) },
        ]} />
      </Card>
    </>); }}</Region>
  );
}

/* ── /quant/learning ──────────────────────────────────────────────────────── */
const SIGNAL_TEXT: Record<string, string> = { WIN_RATE_BELOW_VALIDATED: "The win rate is below what was validated", EXPECTANCY_BELOW_VALIDATED: "The average result per unit of risk is below what was validated", NEGATIVE_EXPECTANCY: "The average result per unit of risk is below zero", LOSING_RUN_IMPLAUSIBLE: "A losing run this long would be very unlikely if the validated win rate still held", DRIFT: "A sustained shift away from the validated result" };
const CAUSE_TEXT: Record<string, string> = { UNCERTAIN: "Uncertain: no recorded fact explains it", ENTRY_WORSE_THAN_PLANNED: "Entered worse than planned", EXIT_BEYOND_STOP: "Exited beyond the stop", REGIME_NEGATIVE_IN_VALIDATION: "A regime already negative in validation", RESULT_NOT_RECORDED: "No result recorded" };
const rollRows = (r: RollingT): Array<[string, string]> => [["Trades", String(r.trades)], ["Wins / losses", `${r.wins} / ${r.losses}`], ["Win rate", `${pct(r.winRate)}${r.winRateCi95 ? ` (95% interval ${pct(r.winRateCi95[0])} to ${pct(r.winRateCi95[1])})` : ""}`], ["Mean R", fixed(r.meanR)], ["Profit factor", fixed(r.profitFactor)], ["Net after costs", formatMoney(r.netPnl)], ["Largest drawdown", formatMoney(r.maxDrawdown)], ["Longest losing run", String(r.maxLosingRun)]];
function Learning() {
  const q = useLearning(), [sel, setSel] = useState<string | null>(null), [view, setView] = useState<"all" | "found" | "clear">("all");
  const all = q.data?.strategies ?? [], found = all.filter((s) => s.signals.length > 0).length, minTrades = q.data?.policy["minTrades"], cur = all.find((s) => s.strategyId === sel);
  const rows = all.filter((s) => view === "all" || (view === "found" ? s.signals.length > 0 : s.signals.length === 0));
  return (<>
    <ResearchOnly>Single wins and losses change nothing. A conclusion needs at least {minTrades !== undefined ? String(minTrades) : "a minimum number of"} attributed paper trades, and a cause is named only when a recorded fact supports it.</ResearchOnly>
    <Region q={q} what="the learning report" isEmpty={(d) => d.strategies.length === 0} empty={<Card><Empty title="No attributed paper outcome yet">That needs a validated strategy, an opportunity it made eligible, an approval, and a closed paper trade. Nothing is estimated meanwhile.</Empty></Card>}>{(d) => (<>
      <Card title="Strategies with paper outcomes" flush>
        <div className="card-body stack"><p className="muted small">Strategies whose opportunities became closed paper trades, judged against what their validation showed. Open one to see each trade and its recorded cause.</p><Chips label="Which strategies" value={view} onChange={setView} items={[{ id: "all", label: "All", count: all.length }, { id: "found", label: "With a finding", count: found }, { id: "clear", label: "No finding", count: all.length - found }]} /></div>
        <Table caption="Strategy learning (a row opens it)" rows={rows} rowKey={(s) => s.strategyId} onOpen={(s) => setSel(s.strategyId)} selected={sel} empty={<Empty title="No strategy in this view" />} columns={[
          { key: "n", header: "Strategy", render: (s) => <span><span className="strong">{s.name}</span> v{s.currentVersion}</span>, sort: (s) => s.name },
          { key: "s", header: "State", render: (s) => <Code v={s.state} /> },
          { key: "a", header: "Assessment", render: (s) => <Code v={s.status === "INSUFFICIENT_DATA" ? "INSUFFICIENT_DATA" : s.severity} /> },
          { key: "t", header: "Attributed trades", num: true, render: (s) => `${s.verifiable}${s.unverifiable ? ` (+${s.unverifiable} without a result)` : ""}`, sort: (s) => s.verifiable },
          { key: "w", header: "Recent win rate", num: true, render: (s) => pct(s.rolling.winRate) },
          { key: "r", header: "Recent mean R", num: true, render: (s) => fixed(s.rolling.meanR) },
        ]} />
      </Card>
      <Card title="Learning policy" fold>
        <p className="muted small">The thresholds that decide when paper results count as falling short.</p>
        <KeyValue rows={Object.entries(d.policy).map(([k, v]): [string, string] => [words(k.replace(/([a-z])([A-Z])/g, "$1_$2")), String(v)])} />
        <p className="faint small">A finding proposes; it changes nothing until someone decides on it under Alerts.</p>
      </Card>
    </>)}</Region>
    <Sheet open={!!sel} title={cur ? `${cur.name}: learning` : "Strategy learning"} onClose={() => setSel(null)}>
      {sel && <StrategyLearning key={sel} id={sel} minTrades={minTrades !== undefined ? String(minTrades) : "the minimum number of"} />}
    </Sheet>
  </>);
}

function StrategyLearning({ id, minTrades }: { id: string; minTrades: string }) {
  const q = useStrategyLearning(id);
  return (
    <Region q={q} what="this strategy's learning">{(d) => { const r = d.report; const recent = rollRows(r.rolling); return (
      <div className="stack">
        <div className="row"><Code v={d.state} /><span className="faint small">version v{d.currentVersion} · policy {r.policyVersion}</span></div>
        {r.status === "INSUFFICIENT_DATA" ? <Notice tone="warn" title="Not enough trades.">{r.notes[0] ?? "Too few attributed outcomes for any conclusion."}</Notice>
          : <p className="small">Assessment: <Code v={r.severity} /> on {r.verifiable} attributed paper trades{r.unverifiable ? ` (${r.unverifiable} more have no recorded result and are left out, not assumed)` : ""}.</p>}
        {r.notes.slice(r.status === "INSUFFICIENT_DATA" ? 1 : 0).map((n) => <p key={n} className="faint small">{n}</p>)}
        {r.signals.length > 0 && <Table caption="Degradation tests that fired" rows={r.signals} rowKey={(s) => s.code} preview={null} columns={[
          { key: "c", header: "Finding", render: (s) => SIGNAL_TEXT[s.code] ?? words(s.code) }, { key: "o", header: "Observed", render: (s) => <span className="small">{s.observed}</span> }, { key: "e", header: "Against", render: (s) => <span className="small">{s.expected}</span> },
        ]} />}
        <h3 className="label">Paper performance</h3>
        <Table caption="Paper performance: all attributed trades and the most recent window" rows={rollRows(r.overall).map(([k, v], i) => ({ k, all: v, recent: recent[i]?.[1] ?? "" }))} rowKey={(x) => x.k} preview={null} columns={[
          { key: "k", header: "Measure", render: (x) => x.k }, { key: "a", header: "All attributed", render: (x) => x.all }, { key: "r", header: "Most recent", render: (x) => x.recent },
        ]} />
        <h3 className="label">Against the validated baseline</h3>
        {r.baseline ? <KeyValue rows={[
          ["Validated out of sample", `${r.baseline.trades} trades · win rate ${pct(r.baseline.winRate)} · mean R ${fixed(r.baseline.expectancyR)} · profit factor ${fixed(r.baseline.profitFactor)}`],
          ["On paper", `${r.overall.trades} trades · win rate ${pct(r.overall.winRate)} · mean R ${fixed(r.overall.meanR)} · profit factor ${fixed(r.overall.profitFactor)}`],
          ["Report", <Hash key="h" v={r.baseline.reportId} />],
        ]} /> : <p className="faint small">No validated baseline is recorded for this version, so paper results can only be tested against zero.</p>}
        <h3 className="label">Each closed trade</h3>
        <Table caption="What the records support for each closed trade" rows={r.trades} rowKey={(t) => t.id} empty={<p className="faint small">No closed trade is attributed yet.</p>} columns={[
          { key: "r", header: "Result", render: (t) => <Code v={t.result} /> }, { key: "m", header: "R", num: true, render: (t) => fixed(t.rMultiple) },
          { key: "g", header: "Regime", render: (t) => words(t.regime) },
          { key: "c", header: "Supported cause", render: (t) => <span className="small">{t.causes.map((c) => CAUSE_TEXT[c] ?? words(c)).join("; ")}</span> },
        ]} />
        <h3 className="label">Versions side by side</h3>
        <p className="faint small">Shown with their sample sizes; no winner is declared. Fewer than {minTrades} paper trades is not evidence.</p>
        <Table caption="Version comparison" rows={d.versions} rowKey={(v) => v.versionId} preview={null} columns={[
          { key: "v", header: "Version", render: (v) => <span className="strong">v{v.version}{v.version === d.currentVersion ? " (current)" : ""}</span> },
          { key: "b", header: "Validated", render: (v) => (v.validated ? <span className="small">{v.validated.trades} trades · win {pct(v.validated.winRate)} · R {fixed(v.validated.expectancyR)}</span> : <span className="faint">No passing report</span>) },
          { key: "p", header: "On paper", render: (v) => (v.attributed === 0 ? <span className="faint">No attributed trade</span> : <span className="small">{v.live.trades} trades · win {pct(v.live.winRate)} · R {fixed(v.live.meanR)} · net {formatMoney(v.live.netPnl)}</span>) },
        ]} />
      </div>
    ); }}</Region>
  );
}

/* ── /quant/alerts ────────────────────────────────────────────────────────── */
const signalsOf = (f: FindingT): Array<{ code: string; observed: string; expected: string }> => (Array.isArray(f.evidence["signals"]) ? (f.evidence["signals"] as Array<{ code: string; observed: string; expected: string }>) : []);
function Alerts() {
  const q = useLearning(), [pv, setPv] = useState<"waiting" | "decided" | "all">("waiting");
  return (
    <Region q={q} what="the degradation findings">{(d) => {
      const proposals = d.findings.filter((f) => f.kind === "SUSPENSION_PROPOSAL" || f.kind === "IMPROVEMENT_PROPOSAL"), waiting = proposals.filter((f) => !f.review), findings = d.findings.filter((f) => f.kind === "DEGRADATION");
      const shown = proposals.filter((f) => pv === "all" || (pv === "waiting" ? !f.review : !!f.review));
      return (<>
        <Notice>When a strategy&apos;s paper results fall measurably short of its validation, it is reported here and a suspension or a research change may be proposed. Nothing on this page acts by itself.</Notice>
        <section className="section" aria-label="Proposals">
          <div className="section-head"><h2>Proposals</h2><div className="aside"><Chips label="Which proposals" value={pv} onChange={setPv} items={[{ id: "waiting", label: "Waiting", count: waiting.length }, { id: "decided", label: "Decided", count: proposals.length - waiting.length }, { id: "all", label: "All", count: proposals.length }]} /></div></div>
          <p className="muted small">A suspension or a research change for a strategy whose paper results fell short. Give a reason, then accept or dismiss.</p>
          {proposals.length === 0 ? <Card><Empty title="No proposal">One appears only when a strategy with enough attributed paper trades fails a degradation test.</Empty></Card>
            : shown.length === 0 ? <Card><Empty title="No proposal in this view" /></Card>
            : <div className="stack">{shown.map((f) => <Proposal key={f.id} f={f} />)}</div>}
        </section>
        <Card title="Degradation findings" flush>
          <div className="card-body"><p className="muted small">Every time a strategy&apos;s paper results were measured as falling short of its validation.</p></div>
          <Table caption="Degradation findings" rows={findings} rowKey={(f) => f.id} empty={<Empty title="No degradation finding has been recorded">A finding is recorded when a strategy with enough attributed paper trades fails a degradation test.</Empty>} columns={[
            { key: "w", header: "Recorded", render: (f) => formatIst(f.createdAt), sort: (f) => f.createdAt },
            { key: "s", header: "Severity", render: (f) => <Code v={f.severity} /> },
            { key: "n", header: "Strategy", render: (f) => <span><span className="strong">{f.strategyName ?? "Unnamed"}</span> v{f.strategyVersion ?? "?"}</span> },
            { key: "t", header: "What was found", render: (f) => <span className="small">{signalsOf(f).map((s) => `${SIGNAL_TEXT[s.code] ?? words(s.code)}: ${s.observed}`).join("; ") || f.summary}</span> },
          ]} />
        </Card>
      </>);
    }}</Region>
  );
}

function Proposal({ f }: { f: FindingT }) {
  const m = useReviewFinding(), [reason, setReason] = useState(""), [ask, setAsk] = useState<"ACCEPTED" | "DISMISSED" | null>(null), [done, setDone] = useState<string | null>(null);
  const suspend = f.kind === "SUSPENSION_PROPOSAL", ok = reason.trim().length >= 5, name = f.strategyName ?? "this strategy";
  const send = (decision: "ACCEPTED" | "DISMISSED") => m.mutate({ id: f.id, decision, reason: reason.trim() }, {
    onSuccess: (r) => { setDone(decision === "DISMISSED" ? "Dismissed. Nothing was changed." : r.applied ? `Accepted. The strategy is now ${words(r.applied.to).toLowerCase()}: it can no longer make an opportunity eligible.` : r.notApplied ? `Accepted and recorded, but the strategy was not moved: ${r.notApplied.toLowerCase()}.` : "Accepted and recorded. Writing and validating a new version is the next step; nothing was created."); setAsk(null); },
  });
  return (
    <Card title={`${suspend ? "Suspend" : "Research a change to"} ${name} v${f.strategyVersion ?? "?"}`} aside={<span className="row"><Code v={f.severity} /><Badge tone={f.review ? "off" : "warn"}>{f.review ? "Decided" : "Waiting for you"}</Badge></span>}>
      <div className="stack">
        <p className="faint xsmall">Raised {formatIst(f.createdAt)} · policy {f.policyVersion}</p>
        <p>{f.summary}</p>
        {isRule(f.evidence["suggestedRegimeRule"]) && <p className="small"><b>Suggested rule for a new version.</b> {regimeRuleText(f.evidence["suggestedRegimeRule"])} Accepting records the decision; the new version is still to be written, backtested and validated.</p>}
        {signalsOf(f).length > 0 && <ul className="bullets small">{signalsOf(f).map((s) => <li key={s.code}><b>{SIGNAL_TEXT[s.code] ?? words(s.code)}.</b> {s.observed}; against {s.expected}.</li>)}</ul>}
        {done && <p role="status" className="small up">{done}</p>}
        {f.review ? <p className="small"><Code v={f.review.decision} /> {formatIst(f.review.at)} by {f.review.actor}: {f.review.reason}</p> : (<>
          <TextArea id={`rv-${f.id}`} label="Your reason (at least 5 characters, recorded with the decision)" value={reason} maxLength={400} rows={2} onChange={(e) => setReason(e.target.value)} />
          <div className="row">
            <Button variant={suspend ? "danger" : "primary"} disabled={!ok || m.isPending} onClick={() => { m.reset(); setAsk("ACCEPTED"); }}>{suspend ? "Accept: suspend" : "Accept"}</Button>
            <Button disabled={!ok || m.isPending} onClick={() => { m.reset(); setAsk("DISMISSED"); }}>Dismiss</Button>
          </div>
        </>)}
        <Dialog open={ask !== null} title={ask === "DISMISSED" ? `Dismiss this proposal for ${name}?` : suspend ? `Suspend ${name}?` : `Accept this proposal for ${name}?`} onClose={() => !m.isPending && setAsk(null)}
          actions={<><Button onClick={() => setAsk(null)} disabled={m.isPending}>Cancel</Button><Button variant={ask === "ACCEPTED" && suspend ? "danger" : "primary"} disabled={m.isPending} onClick={() => ask && send(ask)}>{m.isPending ? "Recording…" : ask === "DISMISSED" ? "Dismiss" : suspend ? "Accept: suspend" : "Accept"}</Button></>}>
          <p className="small">{ask === "DISMISSED" ? "The proposal is closed and nothing changes." : suspend ? "Accepting suspends the strategy: it can no longer make an opportunity eligible." : "Accepting records the decision. It creates nothing by itself."} Your reason is recorded with the decision.</p>
          <p className="small muted">Reason: {reason.trim()}</p>
          {m.isError && <Refused e={m.error} />}
        </Dialog>
      </div>
    </Card>
  );
}

/* ── /insights ────────────────────────────────────────────────────────────── */
function Insights() {
  const q = useInsights({ limit: 100 });
  return (
    <Region q={q} what="the insights" isEmpty={(d) => d.data.length === 0} empty={<Card><Empty title="No insight yet">Insights appear once enough trades have closed to say something with evidence.</Empty></Card>}>{(d) => (<>
      <Notice tone="warn" title="Advisory.">{d.notice} Paper outcomes only; live analytics are not available.</Notice>
      <div className="row"><Freshness at={d.generatedAt} staleAfterSec={3600} />{d.freshness === "STALE" && <Badge tone="warn">Stale snapshot</Badge>}{d.state === "PARTIAL" && <Badge tone="warn">Partial</Badge>}</div>
      <div className="stack">{d.data.map((i) => (
        <Card key={i.id} title={i.subject} aside={<span className="row"><Badge tone={i.severity === "HIGH" ? "bad" : i.severity === "MEDIUM" ? "warn" : "off"}>{words(i.severity)} severity</Badge><Badge tone="info">{words(i.reliability)} reliability</Badge></span>}>
          <div className="stack">
            <p>{i.statement}</p>
            <p className="faint small">{words(i.kind)} · sample of {i.outcomeCount} outcome{i.outcomeCount === 1 ? "" : "s"}{i.periodStart && i.periodEnd ? ` · ${formatIst(i.periodStart)} to ${formatIst(i.periodEnd)}` : ""}{i.recommendation ? " · worth reviewing" : ""}</p>
            {i.limitations.length > 0 && <><h3 className="label">Limits</h3><ul className="bullets small">{i.limitations.map((l, k) => <li key={k}>{l}</li>)}</ul></>}
            <p className="faint xsmall">Method: {i.method} ({i.algorithmVersion})</p>
          </div>
        </Card>
      ))}</div>
    </>)}</Region>
  );
}
