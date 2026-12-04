"use client";
/**
 * Research workspace for one candidate, terminal version of the classic `src/components/research/ResearchWorkspace.tsx` (with `ResearchSummary` and `ChooseContract`).
 * The stored research package exactly as recorded: evidence only, it grants nothing. Same hooks (`useCandidate`, `useResearchWorkspace`, `useContractChoices`,
 * `useChooseContract`), same single request per query, same contract-choice request body. Back-links follow the viewer's role (FE-05, see ./links.ts).
 * Financial risk policy impact: NO CHANGE.
 */
import Link from "next/link";
import { useState, type FormEvent } from "react";
import type { CandidateView, Role } from "@twins/api-contracts";
import { useCandidate, useChooseContract, useContractChoices } from "@/api/hooks";
import { useResearchWorkspace } from "@/api/researchHooks";
import type { AgentReport, ResearchPresent } from "@/api/researchTypes";
import { ApiError } from "@/state/dataState";
import { feedDeniedNote } from "@/lib/marketFeed";
import { whyAgentDidNotRun } from "@/lib/agentErrorCodes";
import { formatDecimal, formatIst } from "@/lib/format";
import { SOURCE_LABEL, instrumentLabel, label } from "@/components/desk/parts";
import { NOT_COMPUTED, upperWords } from "@/components/insights/shared";
import { AGENT_NAME } from "@/components/research/ResearchSummary";
import { choiceProblemText } from "@/components/research/ChooseContract";
import { Badge, Button, Callout, DataTable, EmptyState, ErrorState, Freshness, KeyValue, Loading, Metric, Metrics, PageHeader, Panel, TextField, type Tone } from "@/ds/components";
import { mayOpenResearch, researchLinks } from "./links";
import "./detail2.css";

const INACTIVE = ["EXPIRED", "SUPERSEDED", "WITHDRAWN", "INVALIDATED"];
const AGAINST = ["CAUTION", "ADVERSE", "BLOCKING"];
const sentence = (v: string): string => { const t = v.replaceAll("_", " ").toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
const list = (v: readonly string[]): string => (v.length ? v.join(", ") : "none");
const nameOf = (id: string): string => AGENT_NAME[id] ?? id;
const at = (ms: number): string | null => (ms ? new Date(ms).toISOString() : null);
const VERDICT: Record<string, { text: string; tone: Tone }> = {
  RESEARCH_SUPPORTIVE: { text: "Research supports it", tone: "ok" }, RESEARCH_NEUTRAL: { text: "Research is neutral", tone: "off" }, RESEARCH_CAUTION: { text: "Research advises caution", tone: "warn" },
  RESEARCH_ADVERSE: { text: "Research argues against it", tone: "bad" }, RESEARCH_BLOCKED: { text: "Research blocks it", tone: "bad" }, RESEARCH_INCOMPLETE: { text: "Research is incomplete", tone: "warn" },
};

/** A verdict is a research verdict only: a neutral badge, never a colour that reads as approval; INCOMPLETE is visibly "no verdict". */
function VerdictBadge({ v }: { v: string }) { return <span title={v === "INCOMPLETE" ? "The agent did not produce a verdict" : "A research verdict. It is not an approval."}><Badge tone="off">{v}</Badge></span>; }

export function ResearchDetail({ id, role, canChooseContract = false }: { id: string; role: Role; canChooseContract?: boolean }) {
  const cand = useCandidate(id), pk = useResearchWorkspace(id), c = cand.data?.candidate ?? null, d = pk.data;
  const present = d && d.package !== null ? (d as ResearchPresent) : null, reports = present?.package.reports ?? [];
  const err = pk.error, status = err instanceof ApiError ? err.status : (err as { status?: number } | null)?.status;
  const links = researchLinks(role, id);
  return (
    <div className="d2-stack">
      <PageHeader title={c ? instrumentLabel(c) : "Research workspace"}
        subtitle={<span className="d2-row"><span title="Research is evidence; it grants no approval"><Badge tone="info">Evidence only</Badge></span>{present && <span className="d2-facts"><span>Package v{present.version}</span><span>Stored {formatIst(present.createdAt)}</span><span>{reports.length} agent reports</span></span>}</span>}
        actions={links.length ? <nav aria-label="Related pages" className="d2-links">{links.map((l) => <Link key={l.href} className="ds-btn ds-btn-sm" href={l.href}>{l.label}</Link>)}</nav> : undefined} />
      {c && INACTIVE.includes(c.state) && <Callout tone="warn"><span><strong>{upperWords(c.state)}.</strong> This candidate is {upperWords(c.state).toLowerCase()}, so the research below describes a candidate that is no longer active. The research API does not say how fresh a package is; only the candidate’s own state is shown.</span></Callout>}
      {canChooseContract && c && c.source === "INDEPENDENT" && c.strike === null && !INACTIVE.includes(c.state) && <ChooseContractPanel candidateId={id} role={role} />}
      {pk.isLoading ? <Loading label="Loading the research package" />
        : status === 404 ? <Panel title="Research package"><EmptyState title="Not found"><span role="status">No candidate with this id, or no research record for it.</span></EmptyState></Panel>
        : status === 403 ? <Panel title="Research package"><div className="ds-state" data-tone="warn"><span className="ds-state-title">Not available to you</span><span>{feedDeniedNote(err, "Research is not available to you.")}</span></div></Panel>
        : err && !d ? <Panel title="Research package"><ErrorState title="The research package could not be loaded" detail={(err as { message?: string }).message ?? "The service did not answer."} onRetry={() => void pk.refetch()} /></Panel>
        : !d ? <Loading label="Loading the research package" />
        : <>
          {err && <Callout tone="warn"><strong>Showing the last loaded data.</strong> The latest refresh failed. <Button size="sm" onClick={() => void pk.refetch()}>Try again</Button></Callout>}
          {present ? <>
            <Hero p={present} c={c} candFailed={cand.isError} />
            <div className="ds-grid ds-grid-main">
              <Summary p={present} c={c} />
              <div className="d2-stack">
                <Panel title="What this research is">
                  <ul className="d2-plain">{[["Evidence, not a decision", "it approves nothing and places nothing"], ["Every check shown", "an agent that could not run is “no evidence”, never a pass"], ["As stored", "nothing is recomputed on this screen"], ["Next step", "risk, sizing and your approval, in the Approval Center"]].map(([t, why]) => <li key={t}><strong>{t}</strong> <span className="ds-muted">{why}</span></li>)}</ul>
                </Panel>
                <NotShown />
              </div>
            </div>
            <details className="d2-details" data-testid="research-technical"><summary>Technical details: every check, coverage and provenance</summary>
              <Technical p={present} c={c} candFailed={cand.isError} updatedAt={pk.dataUpdatedAt} />
            </details>
          </> : (
            <Panel title="Research package" meta={<Freshness at={at(pk.dataUpdatedAt)} />}>
              <EmptyState title="No research package yet">{(d as { note: string }).note}</EmptyState>
              <KeyValue rows={[["Research status", d.status ? upperWords(d.status) : NOT_COMPUTED], ["Research attempts", d.researchAttempts === null ? NOT_COMPUTED : String(d.researchAttempts)]]} />
            </Panel>
          )}
        </>}
      {!present && <NotShown />}
    </div>
  );
}

function NotShown() {
  return (
    <Panel title="Not shown here">
      <ul className="d2-plain">
        {[["Options-risk context", "Its structure is not verified, so it is not displayed."], ["Per-agent findings and inputs", "The research API exposes only each agent’s verdict, risk flags, a short summary and a hash of its input."], ["Package history", "Only the latest package for a candidate is served."], ["Freshness", "The API does not say how fresh a package or its data is."]].map(([t, why]) => <li key={t}><Badge tone="off">Unavailable</Badge> <strong>{t}</strong><div className="d2-note">{why}</div></li>)}
      </ul>
    </Panel>
  );
}

const entryOf = (c: CandidateView): string => (c.entryLow !== null && c.entryHigh !== null && c.entryLow !== c.entryHigh ? `${c.entryLow} to ${c.entryHigh}` : String(c.entryLow ?? c.entryHigh ?? "—"));
const contractOf = (c: CandidateView): string => (c.strike !== null && c.optionType ? `${c.strike} ${c.optionType}${c.expiry ? ` · ${c.expiry}` : ""}` : "no contract chosen");

/** The trade under research and the package at a glance. Every count is a count of the stored reports (no score is derived). */
function Hero({ p, c, candFailed }: { p: ResearchPresent; c: CandidateView | null; candFailed: boolean }) {
  const b = p.package, done = b.reports.filter((r) => r.executionStatus === "COMPLETED");
  const forN = done.filter((r) => r.verdict === "SUPPORTIVE").length, againstN = done.filter((r) => AGAINST.includes(r.verdict)).length, gap = b.reports.length - done.length;
  const src = "Research package (GET /research/candidates/{id}/package)";
  return (
    <Panel title="The trade under research" actions={<span title="Research is evidence; it grants no approval"><Badge tone="info">Evidence only</Badge></span>}>
      <div className="d2-stack" data-testid="research-hero">
        {c ? <>
          <div className="d2-row"><Badge tone={c.side === "BUY" ? "ok" : "bad"}>{c.side}</Badge><strong>{c.underlying}</strong><span className="ds-muted">{c.exchange}</span><span>{contractOf(c)}</span><Badge tone="off">{SOURCE_LABEL[c.source] ?? `UNKNOWN (${c.source})`}</Badge><Badge tone="off">{label(c.state)}</Badge></div>
          <p className="d2-note">Package v{p.version} · stored {formatIst(p.createdAt)}</p>
          <KeyValue rows={[["Entry", entryOf(c)], ["Stop-loss", c.stopLoss === null ? "—" : String(c.stopLoss)], ["Targets", c.targets.length ? c.targets.join(", ") : "—"]]} />
          <p className="d2-note">Entry, stop and targets the research looked at, as recorded on the candidate.</p>
        </> : <p className="d2-note">{candFailed ? "The candidate record could not be loaded, so the trade itself is not shown; the research package is below." : "The candidate record is loading."}</p>}
        <Metrics label="Research at a glance">
          <Metric label="Assessment" value={sentence(p.assessment.replace(/^RESEARCH_/, ""))} sub={b.halt ? "stopped" : "evidence, not a decision"} source={src} />
          <Metric label="Checks completed" value={`${done.length} of ${b.reports.length}`} sub={gap ? `${gap} gave no evidence` : "every check ran"} source={src} />
          <Metric label="Supporting" value={String(forN)} source={src} />
          <Metric label="Against" value={String(againstN)} source={src} />
          <Metric label="Required missing" value={String(b.missingRequired.length)} sub={b.missingRequired.length ? "halts the package" : undefined} source={src} />
          <Metric label="Contradictions" value={String(b.contradictions.length)} source={src} />
        </Metrics>
      </div>
    </Panel>
  );
}

const lines = (rs: AgentReport[]) => rs.map((r) => <li key={r.agentId}><strong>{nameOf(r.agentId)}:</strong> {r.reasoningSummary}</li>);
/** The trader's reading of the package (classic ResearchSummary): verdict in words, why it was found, levels, support, objections, missing evidence. */
function Summary({ p, c }: { p: ResearchPresent; c: CandidateView | null }) {
  const b = p.package, v = VERDICT[p.assessment] ?? { text: p.assessment, tone: "off" as Tone };
  const done = b.reports.filter((r) => r.executionStatus === "COMPLETED" && r.agentId !== "market-context-v1");
  const supporting = done.filter((r) => r.verdict === "SUPPORTIVE"), against = done.filter((r) => AGAINST.includes(r.verdict));
  const missing = b.reports.filter((r) => r.executionStatus !== "COMPLETED"), required = new Set(b.missingRequired), ctx = b.reports.find((r) => r.agentId === "market-context-v1");
  return (
    <Panel title="Summary">
      <div className="d2-stack">
        <p className="d2-row d2-p"><span data-testid="research-verdict"><Badge tone={v.tone}>{v.text}</Badge></span>{b.halt && <span>Stopped: {b.missingRequired.length ? "a required check has no result" : "a check blocks it"}.</span>}</p>
        <div data-testid="research-why">
          <KeyValue rows={[
            ["Why it was found", c ? <>{SOURCE_LABEL[c.source] ?? c.source}{c.setup ? `: ${c.setup.toLowerCase().replaceAll("_", " ")}` : ""}, {c.side === "BUY" ? "buy" : "sell"}</> : "—"],
            ["Contract", c ? (c.strike !== null && c.optionType ? `${c.underlying} ${c.strike} ${c.optionType}, expiry ${c.expiry ?? "not stated"}` : `${c.underlying} (no contract chosen)`) : "—"],
            ["Levels", c ? `entry ${entryOf(c)} · stop ${c.stopLoss ?? "—"} · targets ${c.targets.length ? c.targets.join(", ") : "—"}` : "—"],
            ["Reward to risk", <span key="rr" className="ds-muted">worked out by the risk engine when the trade is sized (shown on the decision)</span>],
            ["Market context", ctx?.executionStatus === "COMPLETED" ? ctx.reasoningSummary : <span key="mc" className="ds-muted">{whyAgentDidNotRun(ctx?.errorCode) ?? "Not available."}</span>],
          ]} />
        </div>
        <div className="d2-two">
          <div><h3 className="d2-h3">Supporting ({supporting.length})</h3>{supporting.length ? <ul className="d2-plain" data-testid="research-for">{lines(supporting)}</ul> : <p className="d2-note">No check supports it.</p>}</div>
          <div><h3 className="d2-h3">Against ({against.length})</h3>{against.length ? <ul className="d2-plain" data-testid="research-against">{lines(against)}</ul> : <p className="d2-note">No check argues against it.</p>}</div>
        </div>
        {missing.length > 0 && (
          <details className="d2-details" data-testid="research-missing"><summary>Missing evidence ({missing.length}{required.size ? `, ${required.size} required` : ""})</summary>
            <ul className="d2-plain">{missing.map((r) => <li key={r.agentId}><strong>{nameOf(r.agentId)}</strong>{required.has(r.agentId) ? <> <Badge tone="warn">required</Badge></> : null}: {whyAgentDidNotRun(r.errorCode) ?? r.reasoningSummary}</li>)}</ul>
          </details>
        )}
        <p className="d2-note">Research is evidence, not approval. Risk, sizing and your approval come next, in the Approval Center.</p>
      </div>
    </Panel>
  );
}

/** Classic "Technical details": package overview, provenance, role coverage, every agent report, contradictions, missing required agents, evidence index. */
function Technical({ p, c, candFailed, updatedAt }: { p: ResearchPresent; c: CandidateView | null; candFailed: boolean; updatedAt: number }) {
  const b = p.package, tally = Object.entries(b.reports.reduce<Record<string, number>>((m, r) => ({ ...m, [r.executionStatus]: (m[r.executionStatus] ?? 0) + 1 }), {}));
  return (
    <div className="d2-stack">
      <div className="ds-grid ds-grid-2">
        <Panel title="Package overview" meta={<Freshness at={at(updatedAt)} />}>
          <div className="d2-stack">
            <p className="d2-row d2-p"><Badge tone="off">{SOURCE_LABEL[b.candidateSource] ?? b.candidateSource}</Badge>{b.dataSource === "FIXTURE" ? <Badge tone="warn">Contains test data</Badge> : <Badge tone="off">{b.dataSource}</Badge>}{c && <Badge tone="off">{label(c.state)}</Badge>}<span title="grantsApproval is false in every package"><Badge tone="off">GRANTS NO APPROVAL</Badge></span></p>
            {candFailed && <p className="d2-note">The candidate record could not be loaded, so its lifecycle state is not shown.</p>}
            <KeyValue rows={[
              ["Research status", p.status ? upperWords(p.status) : NOT_COMPUTED],
              ["Research assessment", <span key="ra"><strong>{upperWords(p.assessment)}</strong> <span className="ds-muted">(evidence, not a decision)</span></span>],
              ["Halted", b.halt ? `Yes${p.haltReason ? ` — ${upperWords(p.haltReason)}` : ""}` : "No"],
              ["Synthesis score", b.score === null ? NOT_COMPUTED : formatDecimal(b.score)],
              ["Package version", String(p.version)], ["Stored", formatIst(p.createdAt)],
              ["As of", b.asOf ? formatIst(b.asOf) : <span key="ao" className="ds-muted">not recorded for this package</span>],
              ["Research attempts", p.researchAttempts === null ? NOT_COMPUTED : String(p.researchAttempts)],
              ["Package format", `${b.packageVersion} · synthesis ${b.synthesisAlgorithmVersion}`],
            ]} />
            <p className="d2-note">The synthesis score is the research engine’s own number, shown as recorded. It is not a probability, not a confidence in any outcome and not an approval.</p>
            <details className="d2-details"><summary>Provenance (hashes and agent versions)</summary>
              <KeyValue rows={[["Package hash", <span key="h" className="d2-mono">{b.packageSha256}</span>], ["Synthesis input hash", <span key="s" className="d2-mono">{b.synthesisInputSha256}</span>], ["Candidate", <span key="c" className="d2-mono">{b.candidateId}</span>], ...Object.entries(b.agentVersions).map(([k, v]): [string, string] => [k, String(v)])]} />
            </details>
          </div>
        </Panel>
        <Panel title="Role coverage">
          <p className="d2-note">Coverage says which research roles have a registered agent. It does not say that those agents produced evidence: see the reports below.</p>
          <KeyValue rows={[["Roles with agents", list(b.roleCoverage.coveredRoles.map(upperWords))], ["Roles without agents", list(b.roleCoverage.missingRoles.map(upperWords))], ["Agents mapped to no role", list(b.roleCoverage.unmappedAgents)]]} />
        </Panel>
      </div>
      <Panel title="Agent reports" flush>
        <div className="d2-stack">
          <Metrics label="Agent reports by execution status">
            <Metric label="Reports" value={String(b.reports.length)} source="Research package reports" />
            {tally.map(([k, n]) => <Metric key={k} label={upperWords(k)} value={String(n)} source="Research package reports" />)}
          </Metrics>
          <p className="d2-note">{b.reports.length} reports · {tally.map(([k, n]) => `${upperWords(k)} ${n}`).join(" · ") || "none"}. An agent that could not run is “no evidence”, never a pass. Reports are in the order stored; confidence is the agent’s own number, on the agent’s own scale.</p>
          <DataTable<AgentReport> caption="Agent reports" rows={b.reports} rowKey={(r) => r.agentId} empty={<EmptyState title="No agent report was stored." />} columns={[
            { key: "a", header: "Agent", render: (r) => <><strong>{r.agentId}</strong><span className="d2-note"> v{r.agentVersion}</span></> },
            { key: "ro", header: "Role", render: (r) => (r.role ? upperWords(r.role) : "—") },
            { key: "v", header: "Verdict", render: (r) => <VerdictBadge v={r.verdict} /> },
            { key: "e", header: "Execution status and error code", render: (r) => <span className="d2-wrap"><Badge tone="off">{upperWords(r.executionStatus)}</Badge>{r.errorCode && <span className="d2-mono"> {r.errorCode}</span>}{whyAgentDidNotRun(r.errorCode) && <span className="d2-note"> {whyAgentDidNotRun(r.errorCode)}</span>}</span> },
            { key: "c", header: "Confidence", num: true, render: (r) => (r.confidence === null ? NOT_COMPUTED : formatDecimal(r.confidence)) },
            { key: "s", header: "Reasoning summary", render: (r) => <span className="d2-wrap">{r.reasoningSummary}</span> },
            { key: "f", header: "Risk flags", render: (r) => <span className="d2-wrap">{list(r.riskFlags)}</span> },
            { key: "ev", header: "Evidence references", render: (r) => (r.evidenceRefs.length === 0 ? "none" : <details><summary>{r.evidenceRefs.length} reference{r.evidenceRefs.length === 1 ? "" : "s"}</summary><ul className="d2-plain">{r.evidenceRefs.map((e) => <li key={e} className="d2-mono">{e}</li>)}</ul></details>) },
          ]} />
        </div>
      </Panel>
      <div className="ds-grid ds-grid-3">
        <Panel title="Contradictions">{b.contradictions.length === 0 ? <p className="d2-note">No contradictions recorded between completed agents.</p> : <ul className="d2-list">{b.contradictions.map((x) => <li key={x.opposingVerdict}>Supportive: {list(x.supportive)} — opposing ({x.opposingVerdict}): {list(x.opposing)}</li>)}</ul>}</Panel>
        <Panel title="Missing required agents">{b.missingRequired.length === 0 ? <p className="d2-note">No required agent is missing.</p> : <><p className="d2-note">A required agent without a completed result halts the package. These required agents have none:</p><ul className="d2-list">{b.missingRequired.map((m) => <li key={m} className="d2-mono">{m}</li>)}</ul></>}</Panel>
        <Panel title="Evidence index">{b.evidenceIndex.length === 0 ? <p className="d2-note">No evidence reference was recorded.</p> : <details className="d2-details"><summary>{b.evidenceIndex.length} reference{b.evidenceIndex.length === 1 ? "" : "s"} across all agents</summary><div className="d2-scroll" role="region" tabIndex={0} aria-label="Evidence index (scrollable)"><ul className="d2-plain">{b.evidenceIndex.map((e) => <li key={e} className="d2-mono">{e}</li>)}</ul></div></details>}</Panel>
      </div>
    </div>
  );
}

/** Classic number reading of a premium field (same rule as the classic ChooseContract: blank is not a number). */
const num = (s: string): number => (s.trim() === "" ? NaN : Number(s.trim()));

/**
 * D22 "you pick it" (classic ChooseContract): choose ONE quoted option contract for an index setup and type its own premium levels. The server checks everything and creates a NEW
 * candidate; nothing is ordered, sized or approved here. Same queries, same client-side checks, same POST body as the classic panel; like the classic panel it has no extra dialog.
 */
function ChooseContractPanel({ candidateId, role }: { candidateId: string; role: Role }) {
  const [open, setOpen] = useState(false), q = useContractChoices(candidateId, open), choose = useChooseContract(candidateId);
  const [pick, setPick] = useState(""), [f, setF] = useState({ entry: "", stopLoss: "", targets: "" }), [problem, setProblem] = useState<string | null>(null);
  const d = q.data, rows = d?.contracts ?? [], chosen = rows.find((r) => `${r.expiry}|${r.strike}` === pick) ?? null;
  const submit = (e: FormEvent) => {
    e.preventDefault(); setProblem(null);
    if (!chosen) { setProblem("Choose a contract from the list."); return; }
    const targets = f.targets.split(",").map(num), body = { expiry: chosen.expiry, strike: chosen.strike, optionType: chosen.optionType, entry: num(f.entry), stopLoss: num(f.stopLoss), targets };
    if (![body.entry, body.stopLoss, ...targets].every((x) => Number.isFinite(x) && x > 0) || targets.length < 1 || targets.length > 3) { setProblem("Enter the entry, stop-loss and one to three targets as premiums above zero (targets separated by commas)."); return; }
    choose.mutate(body);
  };
  const refused = choose.error instanceof ApiError ? choose.error : null;
  return (
    <Panel title="Choose a contract for this index setup" actions={<Button size="sm" aria-expanded={open} aria-controls="d2-cc" onClick={() => setOpen((o) => !o)}>{open ? "Hide" : "Choose a contract"}</Button>}>
      <div id="d2-cc" data-testid="choose-contract" className="d2-stack">
        {!open ? <p className="d2-note">An index cannot be traded. Open this to choose one option contract from the latest option-data press.</p> : <>
          <p className="d2-p">An index cannot be traded. Choose one option contract from the latest option-data press and type its own levels as premiums. A {d ? (d.optionType === "CE" ? "bullish setup takes a call (CE)" : "bearish setup takes a put (PE)") : "setup takes an option in its direction"}; options are bought, never sold. This creates a new candidate that is researched, sized and decided like any other, and still needs your approval.</p>
          {q.isLoading && <Loading rows={2} label="Loading the quoted contracts" />}
          {q.isError && <p className="d2-err" role="alert">{q.error instanceof ApiError && q.error.reasons[0] ? choiceProblemText(q.error.reasons[0]) : "The contracts could not be loaded."}</p>}
          {d && !d.available && <p className="d2-p" role="status">{choiceProblemText(d.reason ?? "")}</p>}
          {choose.isSuccess ? (
            <p role="status" className="d2-ok" data-testid="contract-chosen"><strong>New candidate created.</strong> {mayOpenResearch(role) ? <Link href={`/research/${choose.data.candidateId}`}>Open its research</Link> : <span className="d2-mono">{choose.data.candidateId}</span>}. This index candidate is now superseded by it.</p>
          ) : d?.available && (
            <form className="d2-form" onSubmit={submit} noValidate>
              <p className="d2-note">Quotes from {d.quotesAsOf ? formatIst(d.quotesAsOf) : "unknown"}. Premiums shown are the provider’s, at that time.</p>
              <fieldset className="d2-radios" aria-label="Quoted contracts"><legend>Contract</legend>
                {rows.length === 0 ? <p className="d2-note">No quoted contract of the right type.</p> : rows.map((r) => {
                  const k = `${r.expiry}|${r.strike}`;
                  return <label key={k}><input type="radio" name="contract" value={k} checked={pick === k} onChange={() => setPick(k)} /> {d.underlying} {r.strike} {r.optionType}, expiry {r.expiry} <span className="ds-muted">· premium {r.premium ?? "none"} · bid {r.bid ?? "none"} · ask {r.ask ?? "none"}</span></label>;
                })}
              </fieldset>
              <TextField id="d2-cc-e" label="Entry premium" inputMode="decimal" autoComplete="off" value={f.entry} onChange={(e) => setF((p) => ({ ...p, entry: e.target.value }))} />
              <TextField id="d2-cc-s" label="Stop-loss premium" inputMode="decimal" autoComplete="off" value={f.stopLoss} onChange={(e) => setF((p) => ({ ...p, stopLoss: e.target.value }))} />
              <TextField id="d2-cc-t" label="Target premiums" inputMode="decimal" autoComplete="off" hint="One to three, separated by commas, each above the one before." value={f.targets} onChange={(e) => setF((p) => ({ ...p, targets: e.target.value }))} />
              <div><Button type="submit" variant="primary" disabled={choose.isPending}>{choose.isPending ? "Working…" : "Create a candidate on this contract"}</Button></div>
              {problem && <p className="d2-err" role="alert">{problem}</p>}
              {refused && <div className="d2-err" role="alert"><strong>Not created.</strong><ul className="d2-plain">{(refused.reasons.length ? refused.reasons : ["the server refused it"]).map((r) => <li key={r}>{choiceProblemText(r)}</li>)}</ul></div>}
            </form>
          )}
        </>}
      </div>
    </Panel>
  );
}
