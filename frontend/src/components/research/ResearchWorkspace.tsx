"use client";
import { feedDeniedNote } from "@/lib/marketFeed";
import { whyAgentDidNotRun } from "@/lib/agentErrorCodes";
import { ChooseContract } from "./ChooseContract";
import { ResearchSummary } from "./ResearchSummary";
import Link from "next/link";
import { useCandidate } from "@/api/hooks";
import { useResearchWorkspace } from "@/api/researchHooks";
import type { AgentReport, ResearchPresent } from "@/api/researchTypes";
import { ApiError, deriveState } from "@/state/dataState";
import { formatDecimal, formatIst } from "@/lib/format";
import { AvailabilityBadge } from "@/ui/badges";
import { Banner, PageHead, Stat } from "@/ui/primitives";
import { KeyFigures, Split } from "@/ui/workstation";
import { Card, MetricStrip, TradeIdentity, TradeLevels, WorkArea } from "@/ui/trading";
import { DataRegion, PlannedPanel } from "@/ui/state";
import { DataTable } from "@/ui/table";
import { CandidateStateBadge, DataSourceBadge, LoadedAt, Section, SourceBadge, instrumentLabel } from "@/components/desk/parts";
import { upperWords, NOT_COMPUTED } from "@/components/insights/shared";
import { Explain } from "@/ui/primitives";

const INACTIVE = ["EXPIRED", "SUPERSEDED", "WITHDRAWN", "INVALIDATED"];
/** A verdict is a research verdict only. It is shown as plain text in a neutral badge: no colour implies approval, and INCOMPLETE is visibly "no verdict". */
function VerdictBadge({ v }: { v: string }) { return v === "INCOMPLETE" ? <span className="badge b-na" title="The agent did not produce a verdict">INCOMPLETE</span> : <span className="badge b-neutral" title="A research verdict. It is not an approval.">{v}</span>; }
function ExecBadge({ s }: { s: string }) { return <span className={`badge ${s === "COMPLETED" ? "b-neutral" : "b-na"}`}>{upperWords(s)}</span>; }
const sentence = (v: string): string => { const t = v.replaceAll("_", " ").toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
const list = (v: readonly string[]): string => (v.length ? v.join(", ") : "none");

/** Research Workspace for one candidate: the stored research package, shown exactly as recorded. Evidence only: it grants nothing and has no control that could. */
export function ResearchWorkspace({ id, canChooseContract = false }: { id: string; canChooseContract?: boolean }) {
  const cand = useCandidate(id), pk = useResearchWorkspace(id), c = cand.data?.candidate, d = pk.data, present = d && d.package !== null ? (d as ResearchPresent) : null;
  const reports = present?.package.reports ?? [];
  const state = deriveState({ loading: pk.isLoading, error: pk.error, hasData: !!d, empty: false }); // an incomplete package is said once, in the summary
  const notFound = pk.error instanceof ApiError && pk.error.status === 404;
  return (
    <>
      <PageHead eyebrow="Research" title={c ? instrumentLabel(c) : "Research workspace"} status={<><span className="badge b-neutral" title="Research is evidence; it grants no approval">EVIDENCE ONLY</span></>} facts={present ? <><span>Package v{present.version}</span><span>Stored {formatIst(present.createdAt)}</span><span>{reports.length} agent reports</span></> : undefined} links={<><Link href="/research">← All research</Link><Link href={`/opportunities/${id}`}>Candidate detail</Link></>} />
      <div className="grid">
        {c && INACTIVE.includes(c.state) && <Banner label={upperWords(c.state)}>This candidate is {upperWords(c.state).toLowerCase()}, so the research below describes a candidate that is no longer active. The research API does not say how fresh a package is; only the candidate’s own state is shown.</Banner>}
        {canChooseContract && c && c.source === "INDEPENDENT" && c.strike === null && !INACTIVE.includes(c.state) && <ChooseContract candidateId={id} />}
        {notFound && <p className="muted" role="status">No candidate with this id, or no research record for it.</p>}
        <DataRegion state={state} what="the research package" deniedNote={feedDeniedNote(pk.error, "Research is not available to you.")} partialNote="This package is incomplete: some agents did not produce a result. What exists is shown below, and unavailable agents are listed rather than hidden." onRetry={() => void pk.refetch()}>
          {d ? (present ? <>
            <ResearchHero p={present} c={c ?? null} />
            <WorkArea railLabel="Research scope" rail={<>
              <Card title="What this research is">
                <ul className="checklist small">{[["Evidence, not a decision", "it approves nothing and places nothing"], ["Every check shown", "an agent that could not run is \u201cno evidence\u201d, never a pass"], ["As stored", "nothing is recomputed on this screen"], ["Next step", "risk, sizing and your approval, in the Approval Center"]].map(([t, why]) => <li key={t}><span className="ck" aria-hidden="true">\u2713</span><span><b>{t}</b><span className="muted">{why}</span></span></li>)}</ul>
              </Card>
              <NotShown />
            </>} main={<>
              <ResearchSummary p={present} c={c ? { source: c.source, setup: c.setup, side: c.side, underlying: c.underlying, strike: c.strike, optionType: c.optionType, expiry: c.expiry, entryLow: c.entryLow, entryHigh: c.entryHigh, stopLoss: c.stopLoss, targets: c.targets } : null} />
            </>} />
            <details className="more" data-testid="research-technical"><summary>Technical details: every check, coverage and provenance</summary>
              <Package p={present} cand={c ? { source: c.source, state: c.state, dataSource: c.dataSource } : null} candFailed={cand.isError} updatedAt={pk.dataUpdatedAt} />
            </details>
          </> : (
            <Section id="rp-none" title="Research package" aside={<LoadedAt updatedAt={pk.dataUpdatedAt} />}>
              <PlannedPanel title="No research package yet" kind="UNAVAILABLE">{(d as { note: string }).note}</PlannedPanel>
              <dl className="kv mt-3"><dt>Research status</dt><dd>{d.status ? upperWords(d.status) : NOT_COMPUTED}</dd><dt>Research attempts</dt><dd className="num">{d.researchAttempts ?? NOT_COMPUTED}</dd></dl>
            </Section>
          )) : null}
        </DataRegion>
        {!present && <NotShown />}
      </div>
    </>
  );
}

function NotShown() {
  return (
    <Section id="nd-h" title="Not shown here" folded>
      <ul className="plain rows-gap">
        {[["Options-risk context", "Its structure is not verified, so it is not displayed."], ["Per-agent findings and inputs", "The research API exposes only each agent’s verdict, risk flags, a short summary and a hash of its input."], ["Package history", "Only the latest package for a candidate is served."], ["Freshness", "The API does not say how fresh a package or its data is."]].map(([t, why]) => <li key={t}><AvailabilityBadge kind="UNAVAILABLE" /> <b>{t}</b><div className="small muted">{why}</div></li>)}
      </ul>
    </Section>
  );
}

type HeroCand = { side: "BUY" | "SELL"; underlying: string; exchange: string; strike: number | null; optionType: string | null; expiry: string | null; entryLow: number | null; entryHigh: number | null; stopLoss: number | null; targets: number[]; state: string; source: string };
/**
 * RESEARCH HERO (Phase 3): the trade under research and the package at a glance, before any detail. Every count is a count of the stored reports (no score is derived); the verdict is the
 * package's own assessment, in words, never a colour that reads as approval.
 */
function ResearchHero({ p, c }: { p: ResearchPresent; c: HeroCand | null }) {
  const b = p.package, done = b.reports.filter((r) => r.executionStatus === "COMPLETED");
  const forN = done.filter((r) => r.verdict === "SUPPORTIVE").length, againstN = done.filter((r) => ["CAUTION", "ADVERSE", "BLOCKING"].includes(r.verdict)).length;
  return (
    <Card title="The trade under research" testId="research-hero" actions={<span className="badge b-neutral" title="Research is evidence; it grants no approval">Evidence only</span>}>
      <div className="hero">
        {c ? <>
          <TradeIdentity side={c.side} instrument={c.underlying} exchange={c.exchange} contract={c.strike !== null && c.optionType ? `${c.strike} ${c.optionType}${c.expiry ? ` · ${c.expiry}` : ""}` : "no contract chosen"} status={<><SourceBadge source={c.source} /><CandidateStateBadge state={c.state} /></>} meta={<>Package v{p.version} · stored {formatIst(p.createdAt)}</>} />
          <TradeLevels side={c.side} entryLow={c.entryLow} entryHigh={c.entryHigh} stopLoss={c.stopLoss} targets={c.targets} caption="Entry, stop and targets the research looked at" />
        </> : <p className="small muted m-0">The candidate record could not be loaded, so the trade itself is not shown; the research package is below.</p>}
        <MetricStrip label="Research at a glance" items={[
          { label: "Assessment", value: <span className="small">{sentence(p.assessment.replace(/^RESEARCH_/, ""))}</span>, sub: b.halt ? "stopped" : "evidence, not a decision", tone: "muted", testId: "rh-assessment" },
          { label: "Checks completed", value: <span className="num">{done.length} of {b.reports.length}</span>, sub: b.reports.length - done.length ? `${b.reports.length - done.length} gave no evidence` : "every check ran", testId: "rh-done" },
          { label: "Supporting", value: <span className="num">{forN}</span>, tone: forN ? "pos" : "default" },
          { label: "Against", value: <span className="num">{againstN}</span>, tone: againstN ? "warn" : "default" },
          { label: "Required missing", value: <span className="num">{b.missingRequired.length}</span>, tone: b.missingRequired.length ? "neg" : "default", sub: b.missingRequired.length ? "halts the package" : undefined },
          { label: "Contradictions", value: <span className="num">{b.contradictions.length}</span> },
        ]} />
      </div>
    </Card>
  );
}

function Package({ p, cand, candFailed, updatedAt }: { p: ResearchPresent; cand: { source: string; state: string; dataSource: string } | null; candFailed: boolean; updatedAt: number }) {
  const b = p.package, tally = Object.entries(b.reports.reduce<Record<string, number>>((m, r) => ({ ...m, [r.executionStatus]: (m[r.executionStatus] ?? 0) + 1 }), {}));
  return (
    <>
      <Split wideSide sideLabel="Package overview and coverage" side={<>
      <Section id="rp-h" title="Package overview" aside={<LoadedAt updatedAt={updatedAt} />}>
        <p className="row m-0 mb-2.5">
          <SourceBadge source={b.candidateSource} /><DataSourceBadge dataSource={b.dataSource} />{cand && <CandidateStateBadge state={cand.state} />}<span className="badge b-neutral" title="grantsApproval is false in every package">GRANTS NO APPROVAL</span>
        </p>
        {candFailed && <p className="small muted">The candidate record could not be loaded, so its lifecycle state is not shown.</p>}
        <dl className="kv stack">
          <dt>Research status</dt><dd>{p.status ? upperWords(p.status) : NOT_COMPUTED}</dd>
          <dt>Research assessment</dt><dd><b>{upperWords(p.assessment)}</b> <span className="xs muted">(evidence, not a decision)</span></dd>
          <dt>Halted</dt><dd>{b.halt ? <>Yes{p.haltReason ? ` — ${upperWords(p.haltReason)}` : ""}</> : "No"}</dd>
          <dt>Synthesis score</dt><dd className="num">{b.score === null ? NOT_COMPUTED : formatDecimal(b.score)}</dd>
          <dt>Package version</dt><dd className="num">{p.version}</dd><dt>Stored</dt><dd>{formatIst(p.createdAt)}</dd>
          <dt>As of</dt><dd>{b.asOf ? formatIst(b.asOf) : <span className="muted">not recorded for this package</span>}</dd>
          <dt>Research attempts</dt><dd className="num">{p.researchAttempts ?? NOT_COMPUTED}</dd>
          <dt>Package format</dt><dd>{b.packageVersion} · synthesis {b.synthesisAlgorithmVersion}</dd>
        </dl>
        <Explain className="xs muted">The synthesis score is the research engine’s own number, shown as recorded. It is not a probability, not a confidence in any outcome and not an approval.</Explain>
        <details><summary className="small">Provenance (hashes and agent versions)</summary>
          <dl className="kv xs mt-2"><dt>Package hash</dt><dd className="mono wrap-any">{b.packageSha256}</dd><dt>Synthesis input hash</dt><dd className="mono wrap-any">{b.synthesisInputSha256}</dd><dt>Candidate</dt><dd className="mono wrap-any">{b.candidateId}</dd>{Object.entries(b.agentVersions).map(([k, v]) => <div key={k} className="contents"><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </details>
      </Section>
      <Section id="rc-h2" title="Role coverage">
        <Explain className="small muted">Coverage says which research roles have a registered agent. It does not say that those agents produced evidence: see the reports above.</Explain>
        <dl className="kv stack"><dt>Roles with agents</dt><dd>{list(b.roleCoverage.coveredRoles.map(upperWords))}</dd><dt>Roles without agents</dt><dd>{list(b.roleCoverage.missingRoles.map(upperWords))}</dd><dt>Agents mapped to no role</dt><dd>{list(b.roleCoverage.unmappedAgents)}</dd></dl>
      </Section>
      </>}>
      <Section id="ar-h" title="Agent reports">
        <KeyFigures label="Agent reports by execution status" className="mb-3">
          <Stat icon="book" tone="grey" label="Reports" value={<span className="num">{b.reports.length}</span>} />
          {tally.map(([k, n]) => <Stat icon="bars" tone="grey" key={k} label={upperWords(k)} value={<span className="num">{n}</span>} />)}
        </KeyFigures>
        <p className="small muted mb-1">{b.reports.length} reports · {tally.map(([k, n]) => `${upperWords(k)} ${n}`).join(" · ") || "none"}. An agent that could not run is “no evidence”, never a pass.</p>
        <Explain className="small muted mb-3">Reports are in the order stored. An agent that could not run reports INCOMPLETE with an error code. Confidence is the agent’s own number, shown as reported; its scale is the agent’s.</Explain>
        <div className="agent-table">
          <DataTable<AgentReport> wide caption="Agent reports" rows={b.reports} rowKey={(r) => r.agentId} columns={[
            { key: "a", header: "Agent", render: (r) => <><b>{r.agentId}</b><span className="xs muted block">v{r.agentVersion}</span></> }, { key: "ro", header: "Role", render: (r) => (r.role ? upperWords(r.role) : "—") },
            { key: "v", header: "Verdict", render: (r) => <VerdictBadge v={r.verdict} /> }, { key: "e", header: "Execution status and error code", render: (r) => <><ExecBadge s={r.executionStatus} />{r.errorCode && <span className="xs mono block mt-1">{r.errorCode}</span>}{whyAgentDidNotRun(r.errorCode) && <span className="xs muted block mt-1">{whyAgentDidNotRun(r.errorCode)}</span>}</> },
            { key: "c", header: "Confidence", align: "right", render: (r) => <span className="num">{r.confidence === null ? NOT_COMPUTED : formatDecimal(r.confidence)}</span> },
            { key: "s", header: "Reasoning summary", wrap: true, render: (r) => r.reasoningSummary },
            { key: "f", header: "Risk flags", wrap: true, render: (r) => list(r.riskFlags) },
            { key: "ev", header: "Evidence references", wrap: true, render: (r) => (r.evidenceRefs.length === 0 ? "none" : <details><summary>{r.evidenceRefs.length} reference{r.evidenceRefs.length === 1 ? "" : "s"}</summary><ul className="bullets mt-1.5">{r.evidenceRefs.map((e) => <li key={e} className="xs mono wrap-any">{e}</li>)}</ul></details>) },
          ]} />
        </div>
        <AgentCards reports={b.reports} />
      </Section>
      <Section id="ct-h" title="Contradictions">
        {b.contradictions.length === 0 ? <p className="muted">No contradictions recorded between completed agents.</p> : <ul className="bullets">{b.contradictions.map((x) => <li key={x.opposingVerdict} className="mb-1.5">Supportive: {list(x.supportive)} — opposing ({x.opposingVerdict}): {list(x.opposing)}</li>)}</ul>}
      </Section>
      <Section id="mr-h" title="Missing required agents">
        {b.missingRequired.length === 0 ? <p className="muted">No required agent is missing.</p> : <><p className="small muted">A required agent without a completed result halts the package. These required agents have none:</p><ul className="bullets">{b.missingRequired.map((m) => <li key={m} className="mono">{m}</li>)}</ul></>}
      </Section>
      <Section id="ei-h" title="Evidence index">
        {b.evidenceIndex.length === 0 ? <p className="muted">No evidence reference was recorded.</p> : <details><summary className="small">{b.evidenceIndex.length} reference{b.evidenceIndex.length === 1 ? "" : "s"} across all agents</summary><div className="tblwrap scrollbox mt-2" role="region" tabIndex={0} aria-label="Evidence index (scrollable)"><ul className="bullets">{b.evidenceIndex.map((e) => <li key={e} className="xs mono wrap-any">{e}</li>)}</ul></div></details>}
      </Section>
      </Split>
    </>
  );
}

/** The same reports as stacked cards for phone widths (CSS shows one of the two). Every field is plain text: nothing here is HTML. */
function AgentCards({ reports }: { reports: AgentReport[] }) {
  return (
    <ul className="agent-cards" aria-label="Agent reports (cards)">
      {reports.map((r) => (
        <li key={r.agentId} className="panel flat min-w-0">
          <p className="m-0 mb-1.5"><b className="wrap-any">{r.agentId}</b> <span className="xs muted">v{r.agentVersion}{r.role ? ` · ${upperWords(r.role)}` : ""}</span></p>
          <p className="row m-0 mb-2"><VerdictBadge v={r.verdict} /><ExecBadge s={r.executionStatus} /></p>
          <dl className="kv stack small">
            <dt>Confidence</dt><dd className="num">{r.confidence === null ? NOT_COMPUTED : formatDecimal(r.confidence)}</dd>
            {r.errorCode && <><dt>Error code</dt><dd><span className="mono wrap-any">{r.errorCode}</span>{whyAgentDidNotRun(r.errorCode) && <span className="xs muted block">{whyAgentDidNotRun(r.errorCode)}</span>}</dd></>}
            <dt>Risk flags</dt><dd>{list(r.riskFlags)}</dd>
            <dt>Reasoning summary</dt><dd>{r.reasoningSummary}</dd>
          </dl>
          {r.evidenceRefs.length > 0 ? <details><summary className="small">{r.evidenceRefs.length} evidence reference{r.evidenceRefs.length === 1 ? "" : "s"}</summary><ul className="bullets mt-1.5">{r.evidenceRefs.map((e) => <li key={e} className="xs mono wrap-any">{e}</li>)}</ul></details> : <p className="xs muted m-0">No evidence references.</p>}
        </li>
      ))}
    </ul>
  );
}
