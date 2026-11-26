"use client";
/**
 * The trader's view of a research package (trader-first redesign): why the opportunity was found, the contract and levels, what supports it, what argues against it, what is
 * missing, and the market context, in plain words. Everything is read from the stored package and candidate; the per-agent table, hashes and coverage stay under
 * "Technical details" below. Research is evidence: nothing here approves, rejects or orders anything.
 */
import type { AgentReport, ResearchPresent } from "@/api/researchTypes";
import { whyAgentDidNotRun } from "@/lib/agentErrorCodes";
import { Section, SOURCE_LABEL } from "@/components/desk/parts";

export const AGENT_NAME: Record<string, string> = {
  "technical-structure-v1": "Chart structure", "price-action-v1": "Price action", "liquidity-v1": "Liquidity", "options-risk-v1": "Option risk", "instrument-verification-v1": "Instrument check",
  "signal-integrity-v1": "Signal check", "market-calendar-v1": "Market calendar", "macro-global-v1": "Macro", "news-sentiment-v1": "News", "index-constituent-impact-v1": "Index constituents",
  "historical-pattern-v1": "Past patterns", "market-context-v1": "Market regime", "independent-challenger-v1": "Independent challenge",
};
const nameOf = (id: string): string => AGENT_NAME[id] ?? id;
const VERDICT: Record<string, { text: string; tone: string }> = {
  RESEARCH_SUPPORTIVE: { text: "Research supports it", tone: "b-ok" }, RESEARCH_NEUTRAL: { text: "Research is neutral", tone: "b-neutral" }, RESEARCH_CAUTION: { text: "Research advises caution", tone: "b-warn" },
  RESEARCH_ADVERSE: { text: "Research argues against it", tone: "b-bad" }, RESEARCH_BLOCKED: { text: "Research blocks it", tone: "b-bad" }, RESEARCH_INCOMPLETE: { text: "Research is incomplete", tone: "b-warn" },
};
export interface SummaryCandidate { source: string; setup: string | null; side: string; underlying: string; strike: number | null; optionType: string | null; expiry: string | null; entryLow: number | null; entryHigh: number | null; stopLoss: number | null; targets: number[] }

const lines = (rs: AgentReport[]) => rs.map((r) => <li key={r.agentId}><b>{nameOf(r.agentId)}:</b> {r.reasoningSummary}</li>);

export function ResearchSummary({ p, c }: { p: ResearchPresent; c: SummaryCandidate | null }) {
  const b = p.package, v = VERDICT[p.assessment] ?? { text: p.assessment, tone: "b-neutral" };
  const done = b.reports.filter((r) => r.executionStatus === "COMPLETED" && r.agentId !== "market-context-v1");
  const supporting = done.filter((r) => r.verdict === "SUPPORTIVE"), against = done.filter((r) => ["CAUTION", "ADVERSE", "BLOCKING"].includes(r.verdict));
  const missing = b.reports.filter((r) => r.executionStatus !== "COMPLETED"), required = new Set(b.missingRequired);
  const ctx = b.reports.find((r) => r.agentId === "market-context-v1");
  const entry = c ? (c.entryLow !== null && c.entryHigh !== null && c.entryLow !== c.entryHigh ? `${c.entryLow} to ${c.entryHigh}` : String(c.entryLow ?? c.entryHigh ?? "—")) : "—";
  return (
    <Section id="rs-h" title="Summary">
      <p className="row m-0 mb-3"><span className={`badge ${v.tone}`} data-testid="research-verdict">{v.text}</span>{b.halt && <span className="small">Stopped: {b.missingRequired.length ? "a required check has no result" : "a check blocks it"}.</span>}</p>
      <dl className="kv stack small" data-testid="research-why">
        <dt>Why it was found</dt><dd>{c ? <>{SOURCE_LABEL[c.source] ?? c.source}{c.setup ? `: ${c.setup.toLowerCase().replaceAll("_", " ")}` : ""}, {c.side === "BUY" ? "buy" : "sell"}</> : "—"}</dd>
        <dt>Contract</dt><dd>{c ? (c.strike !== null && c.optionType ? `${c.underlying} ${c.strike} ${c.optionType}, expiry ${c.expiry ?? "not stated"}` : `${c.underlying} (no contract chosen)`) : "—"}</dd>
        <dt>Levels</dt><dd>{c ? <>entry {entry} · stop {c.stopLoss ?? "—"} · targets {c.targets.length ? c.targets.join(", ") : "—"}</> : "—"}</dd>
        <dt>Reward to risk</dt><dd><span className="muted">worked out by the risk engine when the trade is sized (shown on the decision)</span></dd>
        <dt>Market context</dt><dd>{ctx?.executionStatus === "COMPLETED" ? ctx.reasoningSummary : <span className="muted">{whyAgentDidNotRun(ctx?.errorCode) ?? "Not available."}</span>}</dd>
      </dl>
      <div className="grid g2 mt-3">
        <div><h3 className="small m-0 mb-1">Supporting ({supporting.length})</h3>{supporting.length ? <ul className="plain small rows-gap" data-testid="research-for">{lines(supporting)}</ul> : <p className="small muted m-0">No check supports it.</p>}</div>
        <div><h3 className="small m-0 mb-1">Against ({against.length})</h3>{against.length ? <ul className="plain small rows-gap" data-testid="research-against">{lines(against)}</ul> : <p className="small muted m-0">No check argues against it.</p>}</div>
      </div>
      {missing.length > 0 && (
        <details className="more mt-3" data-testid="research-missing"><summary>Missing evidence ({missing.length}{required.size ? `, ${required.size} required` : ""})</summary>
          <ul className="plain small rows-gap mt-2">{missing.map((r) => <li key={r.agentId}><b>{nameOf(r.agentId)}</b>{required.has(r.agentId) ? <span className="badge b-warn ml-1">required</span> : null}: {whyAgentDidNotRun(r.errorCode) ?? r.reasoningSummary}</li>)}</ul>
        </details>
      )}
      <p className="xs muted m-0 mt-3">Research is evidence, not approval. Risk, sizing and your approval come next, in the Approval Center.</p>
    </Section>
  );
}
