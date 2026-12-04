"use client";
/**
 * Strategy validation and Opportunity validation (replace src/components/quant/ValidationScreens.tsx), same hooks, same mutation and body.
 * The gates are research gates on past data. They are not guarantees, and passing them approves nothing: the risk engine and a person's approval still decide every paper trade.
 */
import { useState } from "react";
import { useQuantStrategies, useQuantStrategy } from "@/api/quantHooks";
import { useOpportunityLinks, useRollbackStrategy, useRunSensitivity } from "@/api/quantIntelHooks";
import { formatIst } from "@/lib/format";
import { regimeReadingText, regimeRuleText, type RegimeReadingView } from "@/lib/regimeRule";
import { label } from "@/components/desk/parts";
import { Async, Badge, Button, Callout, ConfirmDialog, DataTable, Drawer, EmptyState, Freshness, Grid, KeyValue, Panel, SearchInput, SelectField, Tabs, TextField, Toolbar } from "@/ds/components";
import { Code, Done, ErrorNote, Hash, ResearchOnly, StateBadge, SubHead, at, sentence } from "./parts";

const isReading = (x: unknown): x is RegimeReadingView => !!x && typeof x === "object" && typeof (x as Record<string, unknown>)["status"] === "string" && typeof (x as Record<string, unknown>)["timeframeSeconds"] === "number";
const GATE_TEXT: Record<string, string> = { minOutOfSampleTrades: "least out-of-sample trades", minProfitFactor: "least profit factor", maxDrawdownPct: "largest drawdown (%)", minOosToIsExpectancy: "least out-of-sample to in-sample mean R", minFolds: "least walk-forward folds", minProfitableFoldShare: "least share of profitable folds", maxAmbiguousShare: "largest share of ambiguous trades", maxSingleRegimeProfitShare: "largest share of profit from one regime", alpha: "significance level", minVerifiableShare: "least share of signals that could be scored (replays)" };
const LIMITS = ["A pass says the strategy cleared fixed bars on past data. It can still lose money.", "The past sample may not resemble the future: regimes change, and a rule can stop working.", "Fills are simulated from bars: market impact, order-book depth and the order of touches inside one bar are not modelled.", "Trying many variants inflates the best one. The significance gate allows for the parameter sets a run tried, not for runs you did not keep.", "A validation expires: after the validity period the evidence must be refreshed before the strategy can feed paper opportunities again."];

function StrategyValidation({ id, maxAgeDays }: { id: string; maxAgeDays: number | undefined }) {
  const d = useQuantStrategy(id), rollback = useRollbackStrategy(), [toVersion, setToVersion] = useState(""), [reason, setReason] = useState(""), [msg, setMsg] = useState<string | null>(null), [confirm, setConfirm] = useState(false);
  const s = d.data?.strategy, reports = d.data?.reports ?? [], latest = reports[0], sens = useRunSensitivity(latest ? latest.runId : null), versions = d.data?.versions ?? [], earlier = versions.filter((v) => s && v.version !== s.currentVersion);
  const ok = toVersion !== "" && reason.trim().length >= 5;
  const doRollback = () => { setMsg(null); rollback.mutate({ id, toVersion: Number(toVersion), reason: reason.trim() }, { onSuccess: (r) => { setMsg(`Version ${r.newVersion} now restores that definition. The strategy is ${label(r.state).toLowerCase()}${r.carriedReportId ? ": its passing validation applies to the identical definition. Approval for paper is a separate decision." : ": it has no current passing validation and must be validated again."}`); setToVersion(""); setReason(""); }, onSettled: () => setConfirm(false) }); };
  return (
    <div className="rs-stack" data-testid="validation-detail">
      <Async q={d}>{() => s ? <>
        <div className="rs-row"><StateBadge value={s.state} /><span className="ds-muted ds-xsmall">current version v{s.currentVersion}</span></div>
        {!latest ? <p className="ds-muted ds-small" data-testid="no-report">No validation report yet. One is written when a backtest of a version completes; until then nothing is claimed about this strategy.</p> : <>
          <p className="ds-small">Latest report: <Code value={latest.verdict} /> for version {latest.strategyVersion ?? "?"}, {formatIst(latest.createdAt)}, policy {latest.policyVersion}.{latest.strategyVersion !== s.currentVersion ? " It belongs to an earlier version: the current version has no report of its own." : ""}</p>
          <DataTable caption="Validation criteria" rows={latest.criteria} rowKey={(c) => c.id} columns={[
            { key: "t", header: "Criterion", render: (c) => <span className="rs-wrap">{c.title}{c.mandatory ? "" : <span className="ds-muted ds-xsmall"> (advisory)</span>}</span> },
            { key: "p", header: "Result", render: (c) => (c.pass === null ? <Badge tone="off">NOT MEASURABLE</Badge> : c.pass ? <Badge tone="ok">PASS</Badge> : <Badge tone="warn">{c.mandatory ? "FAIL" : "NOTE"}</Badge>) },
            { key: "o", header: "Observed", render: (c) => <span className="ds-xsmall rs-wrap">{c.observed}</span> },
            { key: "r", header: "Required", render: (c) => <span className="ds-xsmall rs-wrap">{c.required}</span> },
          ]} />
          <SubHead>Sensitivity of this verdict to the gates</SubHead>
          <Async q={sens} isEmpty={(x) => x.rows.length === 0} empty={<EmptyState title="No sensitivity rows" />}>{(x) => <>
            <p className="ds-xsmall" data-testid="sensitivity-summary">{x.marginal ? "MARGINAL: this verdict changes when one gate is moved. Read the rows marked as changing." : "This verdict does not change when any single gate is made stricter or looser."} {x.note}</p>
            <DataTable caption="Gate sensitivity" rows={x.rows} rowKey={(r) => `${r.gate}${r.value}`} columns={[
              { key: "g", header: "Gate", render: (r) => GATE_TEXT[r.gate] ?? r.gate }, { key: "f", header: "In force", render: (r) => r.inForce },
              { key: "v", header: "Tried", render: (r) => `${r.value} (${r.direction.toLowerCase()})` }, { key: "r", header: "Verdict then", render: (r) => <Code value={r.verdict} /> },
              { key: "c", header: "Changes", render: (r) => (r.changes ? <Badge tone="warn">yes</Badge> : "no") },
            ]} /></>}</Async>
        </>}
        <SubHead>Versions and rollback</SubHead>
        <DataTable caption="Strategy versions" rows={versions} rowKey={(v) => v.id} columns={[
          { key: "v", header: "Version", render: (v) => <span className="ds-strong">v{v.version}{v.version === s.currentVersion ? " (current)" : ""}</span> }, { key: "f", header: "Rule family", render: (v) => label(v.family) },
          { key: "p", header: "Parameters", render: (v) => <span className="ds-xsmall rs-wrap">{Object.entries(v.definition.parameters).map(([k, x]) => `${k} ${x}`).join(" · ")}</span> },
          { key: "r", header: "Regime rule", render: (v) => (v.definition.regimeRule ? <span className="ds-xsmall rs-wrap" data-testid="version-regime-rule">{regimeRuleText(v.definition.regimeRule)}</span> : <span className="ds-muted ds-xsmall">none</span>) },
          { key: "e", header: "Evidence", render: (v) => { const r = reports.filter((x) => x.strategyVersionId === v.id); return r.length ? <Code value={r[0]?.verdict ?? "FAIL"} /> : <span className="ds-muted">no report</span>; } },
          { key: "h", header: "Definition", render: (v) => <Hash value={v.definitionSha256} /> },
        ]} />
        {s.state !== "RETIRED" && earlier.length > 0 && <form className="rs-form" onSubmit={(e) => { e.preventDefault(); if (ok) setConfirm(true); }}>
          <p className="ds-muted ds-xsmall">A rollback never rewrites history: it adds a new version with exactly the earlier definition. Evidence follows the definition, so a passing report still within {maxAgeDays ?? "the"} days makes the strategy validated again, never approved. Approval for paper is always your separate decision.</p>
          <SelectField id="rb-version" label="Roll back to the definition of" value={toVersion} onChange={(e) => setToVersion(e.target.value)} options={[{ value: "", label: "Choose…" }, ...earlier.map((v) => ({ value: String(v.version), label: `version ${v.version}` }))]} />
          <TextField id="rb-reason" label="Reason (required, recorded in the history)" value={reason} maxLength={400} onChange={(e) => setReason(e.target.value)} />
          <div><Button type="submit" disabled={rollback.isPending || !ok}>Roll back</Button></div>
        </form>}
        <ConfirmDialog open={confirm} title={`Roll back ${s.name} to the definition of version ${toVersion}?`} confirmLabel="Roll back" busy={rollback.isPending} onConfirm={doRollback} onClose={() => setConfirm(false)}
          body="A new version is added with exactly that earlier definition; history is not rewritten. The strategy is validated again only if a passing report for the identical definition is still current, and never approved." />
        {msg && <Done testId="rollback-done">{msg}</Done>}
        {rollback.isError && <ErrorNote e={rollback.error} />}
      </> : null}</Async>
    </div>
  );
}

export function StrategyValidationTab() {
  const st = useQuantStrategies(), links = useOpportunityLinks(), [sel, setSel] = useState<string | null>(null), list = st.data?.strategies ?? [], v = links.data?.validation, facts = links.data?.strategies ?? [];
  const [state, setState] = useState("all"), [text, setText] = useState(""), needle = text.trim().toLowerCase(), shown = list.filter((x) => (state === "all" || x.state === state) && (!needle || x.name.toLowerCase().includes(needle)));
  const states = [...new Set(list.map((x) => x.state))], cur = list.find((x) => x.id === sel);
  return (
    <div className="rs-stack">
      <ResearchOnly>Validation gates are research gates on past data, not guarantees of profit. A validated strategy can lose money, and every paper trade it proposes still passes the risk engine and your approval.</ResearchOnly>
      <Grid main>
        <Panel title="Strategies" meta={<Freshness at={at(st.dataUpdatedAt)} staleAfterSec={600} />}>
          <Toolbar>
            <select className="ds-select" aria-label="Strategies by state" value={state} onChange={(e) => { setState(e.target.value); setSel(null); }}>
              <option value="all">All strategies{st.data ? ` (${list.length})` : ""}</option>{states.map((k) => <option key={k} value={k}>{sentence(k)} ({list.filter((x) => x.state === k).length})</option>)}
            </select>
            <SearchInput label="Search strategies" value={text} onChange={(e) => setText(e.target.value)} />
          </Toolbar>
          <Async q={st} isEmpty={(d) => d.strategies.length === 0} empty={<EmptyState title="No research strategy yet">Record one in the Quant lab; there is nothing to validate until then.</EmptyState>}>{() => (
            <DataTable caption="Strategy validation status" rows={shown} rowKey={(s) => s.id} onOpen={(s) => setSel(s.id)} selected={sel} empty={<EmptyState title="No strategy matches" />} columns={[
              { key: "n", header: "Strategy", render: (s) => <span className="ds-strong">{s.name}</span>, sort: (s) => s.name },
              { key: "s", header: "State", render: (s) => <StateBadge value={s.state} />, sort: (s) => s.state },
              { key: "v", header: "Version", render: (s) => (s.currentVersion === 0 ? <span className="ds-muted">none</span> : `v${s.currentVersion}`) },
              { key: "e", header: "Passing report for this definition", render: (s) => { const f = facts.find((x) => x.strategyId === s.id); return f?.pass ? <span className="ds-xsmall rs-wrap">{formatIst(f.pass.createdAt)} · {f.pass.policyVersion}{f.pass.fromVersion !== f.version ? ` · earned by version ${f.pass.fromVersion} (identical definition)` : ""}</span> : <span className="ds-muted">none{f?.latestVerdict ? ` (latest verdict ${label(f.latestVerdict).toLowerCase()})` : ""}</span>; } },
              { key: "o", header: "Open", render: (s) => <Button size="sm" onClick={(e) => { e.stopPropagation(); setSel(s.id); }} aria-label={`Open ${s.name}`}>Open</Button> },
            ]} />)}</Async>
        </Panel>
        <Panel title="The gates in force" meta={<Freshness at={at(links.dataUpdatedAt)} staleAfterSec={600} />}>
          <Async q={links}>{() => v ? <div className="rs-stack">
            <p className="ds-small" data-testid="policy-version">Policy <strong>{v.policyVersion}</strong> ({v.isDefault ? "the default gates" : "gates changed by the operator: the version records exactly which"}). Every stored report names the policy that produced its verdict.</p>
            <KeyValue rows={Object.entries(v.thresholds).map(([k, x]) => [GATE_TEXT[k] ?? k, String(x)])} />
            <SubHead>What a pass does not mean</SubHead><ul className="rs-bullets">{LIMITS.map((x) => <li key={x}>{x}</li>)}</ul>
          </div> : <EmptyState title="No validation policy returned" />}</Async>
        </Panel>
      </Grid>
      <Drawer open={!!sel} title={cur ? `${cur.name} · validation` : "Strategy validation"} onClose={() => setSel(null)}>
        {sel && <StrategyValidation key={sel} id={sel} maxAgeDays={links.data?.gate.maxValidationAgeDays} />}
      </Drawer>
    </div>
  );
}

const STATUS_TEXT: Record<string, string> = { REGIME_EXCLUDED: "Not taken: the strategy's regime rule excludes the current market regime", REGIME_UNKNOWN: "Not taken: the strategy has a regime rule and the current regime could not be read", ELIGIBLE: "May continue to the decision path", NO_STRATEGY: "Research-only: no strategy for this setup", RESEARCH_ONLY: "Research-only: the strategy is not validated", REJECTED: "Research-only: the strategy was rejected", SUSPENDED: "Research-only: the strategy is suspended", RETIRED: "Research-only: the strategy is retired", VALIDATION_EXPIRED: "Research-only: the validation has expired", NOT_APPLICABLE: "Not gated: a channel signal" };
export function OpportunityValidationTab() {
  const q = useOpportunityLinks(), d = q.data, links = d?.links ?? [], [finding, setFinding] = useState("all"), [text, setText] = useState(""), needle = text.trim().toLowerCase();
  const shown = links.filter((l) => (finding === "all" || l.status === finding) && (!needle || `${l.candidate?.underlying ?? ""} ${l.strategyName ?? ""}`.toLowerCase().includes(needle)));
  const kinds = [...new Set(links.map((l) => l.status))];
  return (
    <div className="rs-stack">
      <Callout>For each opportunity the engine found on its own: which of your strategy versions stands behind its setup, on which validation report, or why it stayed research-only. This is the record the decision itself carries.</Callout>
      <Panel title="The gate" meta={<Freshness at={at(q.dataUpdatedAt)} staleAfterSec={600} />}>
        <Async q={q}>{(x) => <div className="rs-stack">
          <p className="ds-small" data-testid="gate-mode">Mode <Code value={x.gate.mode} title={x.gate.version} />: {x.gate.mode === "ENFORCE" ? "an independently discovered opportunity can qualify for your approval only when a validated or approved strategy version, with a passing report no older than " + x.gate.maxValidationAgeDays + " days, stands behind its setup. Otherwise it is research-only." : x.gate.mode === "ANNOTATE" ? "the finding is recorded beside each opportunity but does not restrict it." : "the gate is switched off on this deployment: no finding is recorded."}</p>
          <Callout><strong>What eligible means.</strong> Eligible lets an opportunity continue to the unchanged decision path. The independent research challenger, the capital and risk engine, the mandatory stop-loss rule and your approval all still apply, and each can still refuse it. Channel signals are your own instructions and are not gated here.</Callout>
        </div>}</Async>
      </Panel>
      <Panel title="Opportunities and the evidence behind them" actions={kinds.length > 0 ? <Tabs label="Opportunity findings" value={finding} onChange={setFinding} tabs={[{ id: "all", label: "All examined", count: d ? links.length : null }, ...kinds.map((k) => ({ id: k, label: sentence(k), count: links.filter((l) => l.status === k).length }))]} /> : null}>
        <Toolbar><SearchInput label="Search opportunities" value={text} onChange={(e) => setText(e.target.value)} /></Toolbar>
        <Async q={q} isEmpty={(x) => x.links.length === 0} empty={<EmptyState title="No opportunity examined yet">No opportunity has been examined for your account yet. Findings appear when the decision cycle runs on an independent candidate.</EmptyState>}>{() => (
          <DataTable caption="Opportunity validation" rows={shown} rowKey={(l) => l.id} empty={<EmptyState title="No finding matches" />} columns={[
            { key: "c", header: "Opportunity", render: (l) => (l.candidate ? <span className="rs-wrap"><span className="ds-strong">{l.candidate.underlying}</span> {l.candidate.side} <span className="ds-muted ds-xsmall">{l.candidate.setup ? label(l.candidate.setup).toLowerCase() : ""}</span></span> : <span className="ds-muted">candidate not available</span>) },
            { key: "f", header: "Setup rule", render: (l) => label(l.family) },
            { key: "s", header: "Finding", render: (l) => <Code value={l.status} title={STATUS_TEXT[l.status]} />, sort: (l) => l.status },
            { key: "v", header: "Strategy version", render: (l) => (l.strategyName ? <span className="ds-xsmall rs-wrap"><span className="ds-strong">{l.strategyName}</span> v{l.strategyVersion ?? "?"}{l.strategyVersionId ? <> · <Hash value={l.strategyVersionId} /></> : null}</span> : <span className="ds-muted">none</span>) },
            { key: "r", header: "Validation report", render: (l) => (l.validationReportId ? <Hash value={l.validationReportId} /> : <span className="ds-muted">none</span>) },
            { key: "d", header: "Detail", render: (l) => <span className="ds-xsmall rs-wrap">{String(l.detail["detail"] ?? "")}{isReading(l.detail["regime"]) && <><br /><span data-testid="link-regime">{regimeReadingText(l.detail["regime"])}</span></>}</span> },
            { key: "w", header: "Recorded", render: (l) => <span className="ds-num">{formatIst(l.createdAt)}</span>, sort: (l) => l.createdAt },
          ]} />)}</Async>
      </Panel>
      <Panel title="Your strategies, as the gate sees them">
        <Async q={q} isEmpty={(x) => x.strategies.length === 0} empty={<EmptyState title="No strategy has a version yet">So every independent opportunity is research-only.</EmptyState>}>{(x) => (
          <DataTable caption="Strategies and their standing" rows={x.strategies} rowKey={(s) => s.strategyVersionId} columns={[
            { key: "n", header: "Strategy", render: (s) => <><span className="ds-strong">{s.strategyName}</span> v{s.version}</> }, { key: "f", header: "Setup rule", render: (s) => label(s.family) },
            { key: "s", header: "State", render: (s) => <StateBadge value={s.state} /> },
            { key: "p", header: "Passing report", render: (s) => (s.pass ? <span className="ds-xsmall">{formatIst(s.pass.createdAt)} · {s.pass.policyVersion}</span> : <span className="ds-muted">none{s.latestVerdict ? ` (latest ${label(s.latestVerdict).toLowerCase()})` : ""}</span>) },
          ]} />)}</Async>
      </Panel>
    </div>
  );
}
