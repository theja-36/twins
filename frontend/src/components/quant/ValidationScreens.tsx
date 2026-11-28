"use client";
import { FilterTabs, RSection, RefSplit, RefToolbar, SearchBox, revealDetail } from "@/ui/reference";
/**
 * R5 STRATEGY VALIDATION and OPPORTUNITY VALIDATION STATUS.
 * Strategy validation: each strategy's verdict criterion by criterion, the gates in force and how the verdict moves when a gate is changed, and rollback to an earlier definition.
 * Opportunity validation: what the gate found for each independent opportunity candidate (the exact strategy version and report that made it eligible, or why it stayed research-only).
 * The gates are research gates on past data. They are not guarantees, and passing them approves nothing: the risk engine and a person's approval still decide every paper trade.
 */
import { useState } from "react";
import { useQuantStrategies, useQuantStrategy } from "@/api/quantHooks";
import { useOpportunityLinks, useRollbackStrategy, useRunSensitivity } from "@/api/quantIntelHooks";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Button, Field, PageHead } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";

import { LoadedAt, label } from "@/components/desk/parts";
import { ErrorNote, StateBadge } from "./parts";
import { Code, Hash, QuantNav, ResearchOnly } from "./QuantNav";
import { regimeReadingText, regimeRuleText, type RegimeReadingView } from "@/lib/regimeRule";

const isReading = (x: unknown): x is RegimeReadingView => !!x && typeof x === "object" && typeof (x as Record<string, unknown>)["status"] === "string" && typeof (x as Record<string, unknown>)["timeframeSeconds"] === "number";
import { Explain } from "@/ui/primitives";

const GATE_TEXT: Record<string, string> = { minOutOfSampleTrades: "least out-of-sample trades", minProfitFactor: "least profit factor", maxDrawdownPct: "largest drawdown (%)", minOosToIsExpectancy: "least out-of-sample to in-sample mean R", minFolds: "least walk-forward folds", minProfitableFoldShare: "least share of profitable folds", maxAmbiguousShare: "largest share of ambiguous trades", maxSingleRegimeProfitShare: "largest share of profit from one regime", alpha: "significance level", minVerifiableShare: "least share of signals that could be scored (replays)" };
const LIMITS = ["A pass says the strategy cleared fixed bars on past data. It can still lose money.", "The past sample may not resemble the future: regimes change, and a rule can stop working.", "Fills are simulated from bars: market impact, order-book depth and the order of touches inside one bar are not modelled.", "Trying many variants inflates the best one. The significance gate allows for the parameter sets a run tried, not for runs you did not keep.", "A validation expires: after the validity period the evidence must be refreshed before the strategy can feed paper opportunities again."];

function StrategyValidation({ id, maxAgeDays }: { id: string; maxAgeDays: number | undefined }) {
  const d = useQuantStrategy(id), rollback = useRollbackStrategy(), [toVersion, setToVersion] = useState(""), [reason, setReason] = useState(""), [msg, setMsg] = useState<string | null>(null);
  const s = d.data?.strategy, reports = d.data?.reports ?? [], latest = reports[0], sens = useRunSensitivity(latest ? latest.runId : null), versions = d.data?.versions ?? [], earlier = versions.filter((v) => s && v.version !== s.currentVersion);
  return (
    <div className="grid" data-testid="validation-detail">
      <DataRegion state={deriveState({ loading: d.isLoading, error: d.error, hasData: !!d.data, empty: false, privateRoute: true })} what="the strategy" onRetry={() => void d.refetch()}>
        {s && <>
          <h3 className="small">{s.name} <StateBadge value={s.state} /> <span className="xs muted">current version v{s.currentVersion}</span></h3>
          {!latest ? <p className="small muted" data-testid="no-report">No validation report yet. One is written when a backtest of a version completes; until then nothing is claimed about this strategy.</p> : <>
            <p className="small">Latest report: <Code value={latest.verdict} /> for version {latest.strategyVersion ?? "?"}, {formatIst(latest.createdAt)}, policy {latest.policyVersion}.{latest.strategyVersion !== s.currentVersion ? " It belongs to an earlier version: the current version has no report of its own." : ""}</p>
            <DataTable wide caption="Validation criteria" rows={latest.criteria} rowKey={(c) => c.id} columns={[{ key: "t", header: "Criterion", wrap: true, render: (c) => <>{c.title}{c.mandatory ? "" : <span className="xs muted"> (advisory)</span>}</> }, { key: "p", header: "Result", render: (c) => (c.pass === null ? <span className="badge b-na">NOT MEASURABLE</span> : c.pass ? <span className="badge b-ok">PASS</span> : <span className="badge b-warn">{c.mandatory ? "FAIL" : "NOTE"}</span>) },
              { key: "o", header: "Observed", wrap: true, render: (c) => <span className="xs">{c.observed}</span> }, { key: "r", header: "Required", wrap: true, hideOnMobile: true, render: (c) => <span className="xs">{c.required}</span> }]} />
            <h3 className="small">Sensitivity of this verdict to the gates</h3>
            <DataRegion state={deriveState({ loading: sens.isLoading, error: sens.error, hasData: !!sens.data, empty: (sens.data?.rows.length ?? 0) === 0, privateRoute: true })} what="the sensitivity analysis" onRetry={() => void sens.refetch()}>
              {sens.data && <><p className="xs" data-testid="sensitivity-summary">{sens.data.marginal ? "MARGINAL: this verdict changes when one gate is moved. Read the rows marked as changing." : "This verdict does not change when any single gate is made stricter or looser."} {sens.data.note}</p>
                <DataTable wide caption="Gate sensitivity" rows={sens.data.rows} rowKey={(x) => `${x.gate}${x.value}`} columns={[{ key: "g", header: "Gate", wrap: true, render: (x) => GATE_TEXT[x.gate] ?? x.gate }, { key: "f", header: "In force", render: (x) => x.inForce }, { key: "v", header: "Tried", render: (x) => `${x.value} (${x.direction.toLowerCase()})` }, { key: "r", header: "Verdict then", render: (x) => <Code value={x.verdict} /> }, { key: "c", header: "Changes", render: (x) => (x.changes ? <b>yes</b> : "no") }]} /></>}
            </DataRegion>
          </>}
          <h3 className="small">Versions and rollback</h3>
          <DataTable wide caption="Strategy versions" rows={versions} rowKey={(v) => v.id} columns={[{ key: "v", header: "Version", render: (v) => <b>v{v.version}{v.version === s.currentVersion ? " (current)" : ""}</b> }, { key: "f", header: "Rule family", render: (v) => label(v.family) }, { key: "p", header: "Parameters", wrap: true, render: (v) => <span className="xs">{Object.entries(v.definition.parameters).map(([k, x]) => `${k} ${x}`).join(" · ")}</span> },
            { key: "r", header: "Regime rule", wrap: true, render: (v) => (v.definition.regimeRule ? <span className="xs" data-testid="version-regime-rule">{regimeRuleText(v.definition.regimeRule)}</span> : <span className="xs muted">none</span>) },
            { key: "e", header: "Evidence", render: (v) => { const r = reports.filter((x) => x.strategyVersionId === v.id); return r.length ? <Code value={r[0]?.verdict ?? "FAIL"} /> : <span className="muted">no report</span>; } }, { key: "h", header: "Definition", hideOnMobile: true, render: (v) => <Hash value={v.definitionSha256} /> }]} />
          {s.state !== "RETIRED" && earlier.length > 0 && <form className="grid" onSubmit={(e) => { e.preventDefault(); if (toVersion === "" || reason.trim().length < 5) return; setMsg(null); rollback.mutate({ id, toVersion: Number(toVersion), reason: reason.trim() }, { onSuccess: (r) => { setMsg(`Version ${r.newVersion} now restores that definition. The strategy is ${label(r.state).toLowerCase()}${r.carriedReportId ? ": its passing validation applies to the identical definition. Approval for paper is a separate decision." : ": it has no current passing validation and must be validated again."}`); setToVersion(""); setReason(""); } }); }}>
            <Explain className="xs muted">A rollback never rewrites history: it adds a new version with exactly the earlier definition. Evidence follows the definition, so a passing report still within {maxAgeDays ?? "the"} days makes the strategy validated again, never approved. Approval for paper is always your separate decision.</Explain>
            <div className="field"><label htmlFor="rb-version">Roll back to the definition of</label><select id="rb-version" className="input" value={toVersion} onChange={(e) => setToVersion(e.target.value)}><option value="">Choose…</option>{earlier.map((v) => <option key={v.id} value={v.version}>version {v.version}</option>)}</select></div>
            <Field id="rb-reason" label="Reason (required, recorded in the history)" value={reason} maxLength={400} onChange={(e) => setReason(e.target.value)} />
            <div><Button type="submit" disabled={rollback.isPending || toVersion === "" || reason.trim().length < 5}>Roll back</Button></div>
          </form>}
          {msg && <p role="status" className="small" data-testid="rollback-done"><b>{msg}</b></p>}
          {rollback.isError && <ErrorNote e={rollback.error} />}
        </>}
      </DataRegion>
    </div>
  );
}

export function StrategyValidationScreen() {
  const st = useQuantStrategies(), links = useOpportunityLinks(), [sel, setSel] = useState<string | null>(null), list = st.data?.strategies ?? [], v = links.data?.validation, facts = links.data?.strategies ?? [];
  const [state, setState] = useState("all"), [text, setText] = useState(""), needle = text.trim().toLowerCase(), shown = list.filter((x) => (state === "all" || x.state === state) && (!needle || x.name.toLowerCase().includes(needle)));
  return (
    <>
      <PageHead eyebrow="Research workspace" title="Strategy validation" art="model-calibration" subtitle="Whether each research strategy cleared the published gates, criterion by criterion." status={<span className="badge b-neutral">Research only</span>}><p>Whether each research strategy has cleared the published gates, criterion by criterion, and how firmly. Only a passing report on real data marks a strategy validated; only you can approve it for paper.</p></PageHead>
      <QuantNav current="/quant/validation" />
      <div className="grid">
        <ResearchOnly>Validation gates are research gates on past data, not guarantees of profit. A validated strategy can lose money, and every paper trade it proposes still passes the risk engine and your approval.</ResearchOnly>
        <RefToolbar label="Strategy filters" tabs={<FilterTabs label="Strategies by state" value={state} onChange={(v) => { setState(v); setSel(null); }} items={[{ id: "all", label: "All strategies", count: st.data ? list.length : null }, ...[...new Set(list.map((x) => x.state))].map((k) => ({ id: k, label: label(k).toLowerCase().replace(/^./, (c) => c.toUpperCase()), count: list.filter((x) => x.state === k).length, tone: (k === "VALIDATED" || k === "APPROVED_FOR_PAPER" ? "ok" : k === "REJECTED" ? "bad" : k === "VALIDATION_PENDING" ? "pending" : "neutral") as "ok" | "bad" | "pending" | "neutral" }))]} />}>
          <SearchBox id="sv-q" label="Search strategies" placeholder="Search strategies…" value={text} onChange={setText} />
        </RefToolbar>
        <RefSplit sideId="sv-side" sideLabel="Validation review" sideKind={sel ? "Strategy Validation Review" : "Validation gates"} side={<>
          {sel && <StrategyValidation key={sel} id={sel} maxAgeDays={links.data?.gate.maxValidationAgeDays} />}
          <RSection n={2} icon="shield" className="page-block" folded={!!sel} id="sv-g" title="The gates in force" aside={<LoadedAt updatedAt={links.dataUpdatedAt} />}>
          <DataRegion state={deriveState({ loading: links.isLoading, error: links.error, hasData: !!v, empty: false, privateRoute: true })} what="the validation policy" deniedNote="Strategy validation is private to a trading account." onRetry={() => void links.refetch()}>
            {v && <><p className="small" data-testid="policy-version">Policy <b>{v.policyVersion}</b> ({v.isDefault ? "the default gates" : "gates changed by the operator: the version records exactly which"}). Every stored report names the policy that produced its verdict.</p>
              <DataTable caption="Validation gates" rows={Object.entries(v.thresholds)} rowKey={([k]) => k} columns={[{ key: "g", header: "Gate", wrap: true, render: ([k]) => GATE_TEXT[k] ?? k }, { key: "v", header: "Value", render: ([, x]) => x }]} />
              <h3 className="small">What a pass does not mean</h3><ul className="small">{LIMITS.map((x) => <li key={x}>{x}</li>)}</ul></>}
          </DataRegion>
        </RSection>
        </>}>
        <RSection n={1} icon="list" className="page-block" id="sv-s" title="Strategies" aside={<LoadedAt updatedAt={st.dataUpdatedAt} />}>
          <DataRegion state={deriveState({ loading: st.isLoading, error: st.error, hasData: !!st.data, empty: list.length === 0, privateRoute: true })} what="strategies" emptyHint="No research strategy yet. Record one in the Lab; there is nothing to validate until then." onRetry={() => void st.refetch()}>
            {shown.length === 0 && list.length > 0 ? <p className="small muted m-0" role="status">No strategy matches.</p> : null}<DataTable wide caption="Strategy validation status" rows={shown} rowKey={(s) => s.id} selectedKey={sel ?? undefined} columns={[{ key: "n", header: "Strategy", wrap: true, render: (s) => <b>{s.name}</b> }, { key: "s", header: "State", render: (s) => <StateBadge value={s.state} /> }, { key: "v", header: "Version", render: (s) => (s.currentVersion === 0 ? <span className="muted">none</span> : `v${s.currentVersion}`) },
              { key: "e", header: "Passing report for this definition", wrap: true, render: (s) => { const f = facts.find((x) => x.strategyId === s.id); return f?.pass ? <span className="xs">{formatIst(f.pass.createdAt)} · {f.pass.policyVersion}{f.pass.fromVersion !== f.version ? ` · earned by version ${f.pass.fromVersion} (identical definition)` : ""}</span> : <span className="muted">none{f?.latestVerdict ? ` (latest verdict ${label(f.latestVerdict).toLowerCase()})` : ""}</span>; } },
              { key: "o", header: "Open", render: (s) => <Button onClick={() => { setSel(sel === s.id ? null : s.id); revealDetail("sv-side"); }} aria-expanded={sel === s.id} aria-label={`${sel === s.id ? "Close" : "Open"} ${s.name}`}>{sel === s.id ? "Close" : "Open"}</Button> }]} />
          </DataRegion>
        </RSection>
        </RefSplit>
      </div>
    </>
  );
}

const STATUS_TEXT: Record<string, string> = { REGIME_EXCLUDED: "Not taken: the strategy's regime rule excludes the current market regime", REGIME_UNKNOWN: "Not taken: the strategy has a regime rule and the current regime could not be read", ELIGIBLE: "May continue to the decision path", NO_STRATEGY: "Research-only: no strategy for this setup", RESEARCH_ONLY: "Research-only: the strategy is not validated", REJECTED: "Research-only: the strategy was rejected", SUSPENDED: "Research-only: the strategy is suspended", RETIRED: "Research-only: the strategy is retired", VALIDATION_EXPIRED: "Research-only: the validation has expired", NOT_APPLICABLE: "Not gated: a channel signal" };
export function OpportunityValidationScreen() {
  const q = useOpportunityLinks(), d = q.data, links = d?.links ?? [], [finding, setFinding] = useState("all"), [text, setText] = useState(""), needle = text.trim().toLowerCase();
  const shownLinks = links.filter((l) => (finding === "all" || l.status === finding) && (!needle || `${l.candidate?.underlying ?? ""} ${l.strategyName ?? ""}`.toLowerCase().includes(needle)));
  return (
    <>
      <PageHead eyebrow="Research workspace" title="Opportunity validation status" subtitle="Why each independently found opportunity is eligible for paper, or stays research-only." status={<span className="badge b-neutral">Research only</span>}><p>For each opportunity the engine found on its own: which of your strategy versions stands behind its setup, on which validation report, or why it stayed research-only. This is the record the decision itself carries.</p></PageHead>
      <QuantNav current="/quant/opportunities" />
      <div className="grid">
        <RefToolbar label="Finding filters" tabs={<FilterTabs label="Opportunity findings" value={finding} onChange={setFinding} items={[{ id: "all", label: "All examined", count: d ? links.length : null }, ...[...new Set(links.map((l) => l.status))].map((k) => ({ id: k, label: label(k).toLowerCase().replace(/^./, (c) => c.toUpperCase()), count: links.filter((l) => l.status === k).length, tone: (k === "ELIGIBLE" ? "ok" : k === "REJECTED" ? "bad" : "pending") as "ok" | "bad" | "pending" }))]} />}>
          <SearchBox id="ov-q" label="Search opportunities" placeholder="Search opportunities…" value={text} onChange={setText} />
        </RefToolbar>
        <RefSplit sideLabel="The gate" side={<>
          <RSection n={3} icon="shield" className="page-block" id="ov-g" title="The gate" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
          <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: false, privateRoute: true })} what="the gate" deniedNote="Opportunity validation is private to a trading account." onRetry={() => void q.refetch()}>
            {d && <><p className="small" data-testid="gate-mode">Mode <Code value={d.gate.mode} title={d.gate.version} />: {d.gate.mode === "ENFORCE" ? "an independently discovered opportunity can qualify for your approval only when a validated or approved strategy version, with a passing report no older than " + d.gate.maxValidationAgeDays + " days, stands behind its setup. Otherwise it is research-only." : d.gate.mode === "ANNOTATE" ? "the finding is recorded beside each opportunity but does not restrict it." : "the gate is switched off on this deployment: no finding is recorded."}</p>
              <Banner tone="info" label="WHAT ELIGIBLE MEANS">Eligible lets an opportunity continue to the unchanged decision path. The independent research challenger, the capital and risk engine, the mandatory stop-loss rule and your approval all still apply, and each can still refuse it. Channel signals are your own instructions and are not gated here.</Banner></>}
          </DataRegion>
        </RSection>
        </>}>
        <RSection n={1} icon="target" className="page-block" id="ov-l" title="Opportunities and the evidence behind them">
          <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: links.length === 0, privateRoute: true })} what="opportunity findings" emptyHint="No opportunity has been examined for your account yet. Findings appear when the decision cycle runs on an independent candidate." onRetry={() => void q.refetch()}>
            <DataTable wide caption="Opportunity validation" rows={shownLinks} rowKey={(l) => l.id} columns={[{ key: "c", header: "Opportunity", wrap: true, render: (l) => (l.candidate ? <><b>{l.candidate.underlying}</b> {l.candidate.side} <span className="xs muted">{l.candidate.setup ? label(l.candidate.setup).toLowerCase() : ""}</span></> : <span className="muted">candidate not available</span>) }, { key: "f", header: "Setup rule", hideOnMobile: true, render: (l) => label(l.family) },
              { key: "s", header: "Finding", render: (l) => <Code value={l.status} title={STATUS_TEXT[l.status]} /> },               { key: "v", header: "Strategy version", wrap: true, render: (l) => (l.strategyName ? <span className="xs"><b>{l.strategyName}</b> v{l.strategyVersion ?? "?"}{l.strategyVersionId ? <> · <Hash value={l.strategyVersionId} /></> : null}</span> : <span className="muted">none</span>) }, { key: "r", header: "Validation report", hideOnMobile: true, render: (l) => (l.validationReportId ? <Hash value={l.validationReportId} /> : <span className="muted">none</span>) },
              { key: "d", header: "Detail", wrap: true, hideOnMobile: true, render: (l) => <span className="xs">{String(l.detail["detail"] ?? "")}{isReading(l.detail["regime"]) && <><br /><span data-testid="link-regime">{regimeReadingText(l.detail["regime"])}</span></>}</span> }, { key: "w", header: "Recorded", hideOnMobile: true, render: (l) => <span className="xs">{formatIst(l.createdAt)}</span> }]} />
          </DataRegion>
        </RSection>
        <RSection n={2} icon="book" className="page-block" id="ov-s" title="Your strategies, as the gate sees them">
          <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: (d?.strategies.length ?? 0) === 0, privateRoute: true })} what="strategies" emptyHint="No strategy has a version yet, so every independent opportunity is research-only." onRetry={() => void q.refetch()}>
            <DataTable wide caption="Strategies and their standing" rows={d?.strategies ?? []} rowKey={(s) => s.strategyVersionId} columns={[{ key: "n", header: "Strategy", wrap: true, render: (s) => <><b>{s.strategyName}</b> v{s.version}</> }, { key: "f", header: "Setup rule", render: (s) => label(s.family) }, { key: "s", header: "State", render: (s) => <StateBadge value={s.state} /> },
              { key: "p", header: "Passing report", wrap: true, render: (s) => (s.pass ? <span className="xs">{formatIst(s.pass.createdAt)} · {s.pass.policyVersion}</span> : <span className="muted">none{s.latestVerdict ? ` (latest ${label(s.latestVerdict).toLowerCase()})` : ""}</span>) }]} />
          </DataRegion>
        </RSection>
        </RefSplit>
      </div>
    </>
  );
}
