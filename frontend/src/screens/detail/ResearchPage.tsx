"use client";
/**
 * One research package, its own page at /research/[id] (the id is the candidate's). From the top: the trade under research and the package's state; what the research found (supporting,
 * against, missing evidence, contradictions); then the full record (every agent report, coverage, provenance) folded. The package is shown exactly as stored: it is evidence, it grants no
 * approval, and nothing is recomputed here. Read-only: the candidate's own actions (review, choosing a contract) live on its candidate page, linked when the role may open it.
 */
import Link from "next/link";
import type { CandidateView, PublicUser } from "@twins/api-contracts";
import { useCandidate } from "@/api/hooks";
import { useResearchWorkspace } from "@/api/researchHooks";
import type { AgentReport, ResearchPresent } from "@/api/researchTypes";
import { ApiError } from "@/state/dataState";
import { feedDeniedNote } from "@/lib/marketFeed";
import { whyAgentDidNotRun } from "@/lib/agentErrorCodes";
import { formatDecimal, formatIst, formatPrice } from "@/lib/format";
import { Badge, Button, Card, Empty, KeyValue, Loading, Notice, SideTag, Table, type Tone } from "@/design/ui";
import { BackLink, ConsoleRoot, Fig, ReportHead, Summary } from "../admin/console";
import { SOURCE, mayOpenDetail, words } from "../shared/parts";

const INACTIVE = ["EXPIRED", "SUPERSEDED", "WITHDRAWN", "INVALIDATED"];
const AGAINST = ["CAUTION", "ADVERSE", "BLOCKING"];
const VERDICT: Record<string, { text: string; tone: Tone }> = {
  RESEARCH_SUPPORTIVE: { text: "Research supports it", tone: "ok" }, RESEARCH_NEUTRAL: { text: "Research is neutral", tone: "off" }, RESEARCH_CAUTION: { text: "Research advises caution", tone: "warn" },
  RESEARCH_ADVERSE: { text: "Research argues against it", tone: "bad" }, RESEARCH_BLOCKED: { text: "Research blocks it", tone: "bad" }, RESEARCH_INCOMPLETE: { text: "Research is incomplete", tone: "warn" },
};
const AGENT_VERDICT: Record<string, Tone> = { SUPPORTIVE: "ok", NEUTRAL: "off", CAUTION: "warn", ADVERSE: "bad", BLOCKING: "bad", INCOMPLETE: "off" };
const AGENT_VERDICT_TEXT: Record<string, string> = { SUPPORTIVE: "Supports it", NEUTRAL: "Neutral", CAUTION: "Advises caution", ADVERSE: "Argues against it", BLOCKING: "Blocks it", INCOMPLETE: "No conclusion" };
const RAN: Record<string, [string, Tone]> = { COMPLETED: ["Ran", "ok"], FAILED: ["Failed", "bad"], TIMED_OUT: ["Timed out", "bad"], SKIPPED: ["Skipped", "off"], NOT_RUN: ["Did not run", "off"] };
const STATE_TEXT: Record<string, string> = { READY_FOR_DECISION: "Ready for a decision", IN_RESEARCH: "In research", NEW: "New: not researched yet", EXPIRED: "Expired", WITHDRAWN: "Withdrawn", INVALIDATED: "Invalidated", SUPERSEDED: "Replaced by a newer one" };
const list = (v: readonly string[]): string => (v.length ? v.join(", ") : "None");
const level = (v: number | null): string => (v === null ? "—" : formatPrice(v));
const entryOf = (c: CandidateView): string => (c.entryLow !== null && c.entryHigh !== null && c.entryLow !== c.entryHigh ? `${level(c.entryLow)} – ${level(c.entryHigh)}` : level(c.entryLow ?? c.entryHigh));
const titleOf = (c: CandidateView): string => `${c.underlying}${c.strike !== null ? ` ${c.strike}${c.optionType ? ` ${c.optionType}` : ""}` : ""}`;

export function ResearchPage({ id, user }: { id: string; user: PublicUser }) {
  const cand = useCandidate(id), pk = useResearchWorkspace(id), c = cand.data?.candidate ?? null, d = pk.data;
  const present = d && d.package !== null ? (d as ResearchPresent) : null, err = pk.error, status = err instanceof ApiError ? err.status : null;
  const candidateLink = mayOpenDetail(user.role, "/opportunities");
  return (
    <ConsoleRoot path="/research/[id]">
      <BackLink href="/research" label="Research" />
      <div className="cs-top">
        <ReportHead eyebrow={c ? `${c.exchange} · ${c.optionType ? "Options" : "Cash"}${c.expiry ? ` · expiry ${c.expiry}` : ""} · ${SOURCE[c.source] ?? words(c.source)}` : "Research package"}
          title={<>{c ? titleOf(c) : "Research package"}{c && <SideTag side={c.side} />}</>}
          purpose={present ? <>Package v{present.version}, stored {formatIst(present.createdAt)}. Evidence only: it approves nothing and places nothing.</> : "Evidence only: research approves nothing and places nothing."}
          meta={<div className="row">
            {c && <Badge tone={INACTIVE.includes(c.state) ? "off" : "info"}>{STATE_TEXT[c.state] ?? words(c.state)}</Badge>}
            {(c?.dataSource === "FIXTURE" || present?.package.dataSource === "FIXTURE") && <Badge tone="warn">Test data</Badge>}
            {candidateLink && <Link className="btn" href={`/opportunities/${id}`}>Open the candidate</Link>}
          </div>} />
      </div>
      {c && INACTIVE.includes(c.state) && <Notice tone="warn" title={`${STATE_TEXT[c.state] ?? words(c.state)}.`}>This candidate is no longer active, so the research below describes a trade that can no longer be taken.</Notice>}
      {cand.isError && <Notice tone="warn">The candidate record could not be read, so the trade itself is not shown. The research package is below.</Notice>}
      {pk.isLoading ? <Loading label="Loading the research package" />
        : status === 404 ? <Card><Empty title="No research for this candidate">No candidate has this id, or it has no research record.</Empty></Card>
        : status === 403 ? <Card><Empty title="Not available to you">{feedDeniedNote(err, "This research is not available to your account.")}</Empty></Card>
        : err && !d ? <Card><div className="state" data-tone="bad"><h3>Could not load the research package</h3><p role="alert">{(err as { message?: string }).message ?? "The service did not answer."}</p><Button size="sm" onClick={() => void pk.refetch()}>Try again</Button></div></Card>
        : !d ? <Loading label="Loading the research package" />
        : (<>
          {err && <Notice tone="warn" title="Showing the last loaded package.">The latest refresh failed. <Button size="sm" onClick={() => void pk.refetch()}>Try again</Button></Notice>}
          {present ? <Body p={present} c={c} /> : (
            <Card title="No research package yet">
              <div className="stack">
                <p className="small">A package is written when the research agents finish their checks on this candidate. It appears here by itself; nothing needs starting on this page.</p>
                <p className="muted">{(d as { note: string }).note}</p>
                <KeyValue rows={[["Research status", d.status ? words(d.status) : "Not recorded"], ["Research attempts", d.researchAttempts === null ? "Not recorded" : String(d.researchAttempts)]]} />
              </div>
            </Card>
          )}
        </>)}
    </ConsoleRoot>
  );
}

function Body({ p, c }: { p: ResearchPresent; c: CandidateView | null }) {
  const b = p.package, v = VERDICT[p.assessment] ?? { text: words(p.assessment), tone: "off" as Tone };
  const done = b.reports.filter((r) => r.executionStatus === "COMPLETED"), missing = b.reports.filter((r) => r.executionStatus !== "COMPLETED"), required = new Set(b.missingRequired);
  const supporting = done.filter((r) => r.verdict === "SUPPORTIVE"), against = done.filter((r) => AGAINST.includes(r.verdict));
  return (<>
    <Summary label="Research key figures">
      <Fig label="Assessment" value={v.text} sub={b.halt ? "Stopped: see below" : "Evidence, not a decision"} tone={v.tone} testId="kpi-pkg-assessment" />
      <Fig label="Checks completed" value={`${done.length} of ${b.reports.length}`} sub={missing.length ? `${missing.length} gave no evidence` : "Every check ran"} tone={missing.length ? "warn" : "ok"} />
      <Fig label="Supporting" value={String(supporting.length)} sub="checks in favour" tone={supporting.length ? "ok" : "off"} />
      <Fig label="Against" value={String(against.length)} sub="caution, adverse or blocking" tone={against.length ? "bad" : "off"} />
      <Fig label="Required missing" value={String(b.missingRequired.length)} sub={b.missingRequired.length ? "Halts the package" : "none: nothing halts it"} tone={b.missingRequired.length ? "warn" : "ok"} />
      <Fig label="Contradictions" value={String(b.contradictions.length)} sub="checks that disagree" tone={b.contradictions.length ? "warn" : "off"} />
    </Summary>
    <div className="grid grid-main">
      <div className="stack">
        <Card title="What the research found" aside={<Badge tone={v.tone}>{v.text}</Badge>}>
          <div className="stack">
            <p className="muted small">Each research agent&apos;s conclusion in one line: for, against, and what could not be checked.</p>
            {b.halt && <Notice tone="warn" title="Stopped.">{b.missingRequired.length ? "A required check has no result." : "A check blocks it."}{p.haltReason ? ` ${words(p.haltReason)}.` : ""}</Notice>}
            <div><h3 className="label">Supporting ({supporting.length})</h3>{supporting.length ? <ul className="bullets up-list">{supporting.map((r) => <li key={r.agentId}><b>{r.agentId}:</b> {r.reasoningSummary}</li>)}</ul> : <p className="faint small">No check supports it.</p>}</div>
            <div><h3 className="label">Against ({against.length})</h3>{against.length ? <ul className="bullets down-list">{against.map((r) => <li key={r.agentId}><b>{r.agentId}</b> ({(AGENT_VERDICT_TEXT[r.verdict] ?? words(r.verdict)).toLowerCase()}): {r.reasoningSummary}</li>)}</ul> : <p className="faint small">No check argues against it.</p>}</div>
            {missing.length > 0 && <div><h3 className="label">Missing evidence ({missing.length}{required.size ? `, ${required.size} required` : ""})</h3>
              <ul className="bullets">{missing.map((r) => <li key={r.agentId}><b>{r.agentId}</b>{required.has(r.agentId) ? <> <Badge tone="warn">Required</Badge></> : null}: {whyAgentDidNotRun(r.errorCode) ?? r.reasoningSummary}</li>)}</ul></div>}
            {b.contradictions.length > 0 && <div><h3 className="label">Contradictions</h3><ul className="bullets">{b.contradictions.map((x) => <li key={x.opposingVerdict}>Supportive: {list(x.supportive)}. Opposing ({words(x.opposingVerdict).toLowerCase()}): {list(x.opposing)}.</li>)}</ul></div>}
          </div>
        </Card>
      </div>
      <div className="stack">
        <Card title="The trade under research">
          {c ? <KeyValue rows={[["Side", c.side], ["Entry", entryOf(c)], ["Stop-loss", level(c.stopLoss)], ["Targets", c.targets.length ? c.targets.map((t) => formatPrice(t)).join(" · ") : "—"], ["Setup", c.setup ? words(c.setup) : "Not stated"], ["Found", formatIst(c.createdAt)], ["Valid until", formatIst(c.expiresAt)]]} />
            : <p className="faint small">The candidate record is not available.</p>}
          <p className="faint xsmall">Levels as recorded on the candidate. Reward to risk and size are worked out by the risk engine when the trade is sized.</p>
        </Card>
        <Card title="Status">
          <p className="muted small">Where the research on this candidate stands, and when its data was read.</p>
          <KeyValue rows={[["Research status", p.status ? words(p.status) : "Not recorded"], ["Attempts", p.researchAttempts === null ? "Not recorded" : String(p.researchAttempts)], ["Data", b.dataSource === "FIXTURE" ? <Badge key="d" tone="warn">Test data</Badge> : words(b.dataSource)], ["As of", b.asOf ? formatIst(b.asOf) : "Not recorded"], ["Grants approval", "No"]]} />
        </Card>
        <Card title="Limitations" fold>
          <ul className="bullets small">
            <li>An agent that could not run is &quot;no evidence&quot;, never a pass.</li>
            <li>The synthesis score is the engine&apos;s own number. It is not a probability and not an approval.</li>
            <li>The research record does not say how fresh its data was; only the candidate&apos;s own state is shown.</li>
            <li>Options-risk context is not shown: its structure is not verified.</li>
            <li>Only the latest package for a candidate is served.</li>
          </ul>
        </Card>
      </div>
    </div>
    <Card title={`Every agent report (${b.reports.length})`} fold flush>
      <div className="card-body"><p className="muted small">The full record of each check, in the order stored: whether it ran, its verdict, confidence and risk flags.</p></div>
      <Table<AgentReport> caption="Agent reports, in the order stored" rows={b.reports} rowKey={(r) => r.agentId} preview={null} empty={<Empty title="No agent report was stored">The package was written without any check result, so it says nothing either way.</Empty>} columns={[
        { key: "a", header: "Agent", render: (r) => <span><span className="strong">{r.agentId}</span> <span className="faint xsmall">v{r.agentVersion}</span></span>, sort: (r) => r.agentId },
        { key: "ro", header: "Role", render: (r) => (r.role ? words(r.role) : "—") },
        { key: "v", header: "Verdict", render: (r) => <Badge tone={AGENT_VERDICT[r.verdict] ?? "off"} title="A research verdict, not an approval">{AGENT_VERDICT_TEXT[r.verdict] ?? words(r.verdict)}</Badge>, sort: (r) => r.verdict },
        { key: "e", header: "Ran", render: (r) => { const [t, tone] = RAN[r.executionStatus] ?? [words(r.executionStatus), "off" as Tone]; return <span className="small"><Badge tone={tone}>{t}</Badge>{r.errorCode ? <><br /><span className="faint xsmall">{whyAgentDidNotRun(r.errorCode) ?? r.errorCode}</span></> : null}</span>; } },
        { key: "c", header: "Confidence", num: true, render: (r) => (r.confidence === null ? "—" : formatDecimal(r.confidence)) },
        { key: "s", header: "Summary", render: (r) => <span className="small">{r.reasoningSummary}</span> },
        { key: "f", header: "Risk flags", render: (r) => <span className="small">{list(r.riskFlags)}</span> },
      ]} />
    </Card>
    <Card title="Coverage and provenance" fold>
      <p className="muted small">Which research roles had an agent, and the fingerprints that prove this package was not changed after it was stored.</p>
      <KeyValue rows={[
        ["Roles with agents", list(b.roleCoverage.coveredRoles.map(words))], ["Roles without agents", list(b.roleCoverage.missingRoles.map(words))], ["Agents mapped to no role", list(b.roleCoverage.unmappedAgents)],
        ["Synthesis score", b.score === null ? "Not computed" : formatDecimal(b.score)], ["Package format", `${b.packageVersion} · synthesis ${b.synthesisAlgorithmVersion}`],
        ["Evidence references", String(b.evidenceIndex.length)], ["Package hash", <code key="h">{b.packageSha256}</code>], ["Synthesis input hash", <code key="s">{b.synthesisInputSha256}</code>],
      ]} />
    </Card>
  </>);
}
