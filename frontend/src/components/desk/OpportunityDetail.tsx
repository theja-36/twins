"use client";
import { feedDeniedNote } from "@/lib/marketFeed";
import Link from "next/link";
import type { Role } from "@twins/api-contracts";
import { useCandidate, useDecisions, useResearchPackage } from "@/api/hooks";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { DecisionStatusBadge } from "@/ui/badges";
import { Banner, PageHead } from "@/ui/primitives";
import { Facts, Split } from "@/ui/workstation";
import { Card, TradeIdentity, TradeLevels } from "@/ui/trading";
import { DataRegion, PlannedPanel } from "@/ui/state";
import { DataTable } from "@/ui/table";
import { CandidateStateBadge, DataSourceBadge, EvidenceList, LoadedAt, Section, SourceBadge, entryText, instrumentLabel, kindOf, label, num, targetsText } from "./parts";
import { Explain } from "@/ui/primitives";

const LIQUIDITY = /liquid|chain|option|open_interest|spread|volume/i;

/** Opportunity Detail: one candidate, evidence-first. Read-only: no order, approval or size control exists here. */
export function OpportunityDetail({ id, role }: { id: string; role: Role }) {
  const q = useCandidate(id), d = q.data;
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: false });
  return (
    <>
      <PageHead eyebrow="Trade" title={d ? instrumentLabel(d.candidate) : "Opportunity"} links={<><Link href="/opportunities">← All opportunities</Link></>}
        status={d ? <><SourceBadge source={d.candidate.source} /><CandidateStateBadge state={d.candidate.state} /><DataSourceBadge dataSource={d.candidate.dataSource} /></> : undefined}
        facts={d ? <><span>{d.candidate.exchange} · <b>{d.candidate.side}</b></span><span>Entry <b className="num">{entryText(d.candidate)}</b></span><span>Stop <b className="num">{num(d.candidate.stopLoss)}</b></span><span>Targets <b className="num">{targetsText(d.candidate.targets)}</b></span><span>Expires {formatIst(d.candidate.expiresAt)}</span></> : undefined}
        actions={d ? <Link className="btn" href={`/research/${d.candidate.id}`}>Research workspace</Link> : undefined} />
      <DataRegion state={state} what="this opportunity" deniedNote={feedDeniedNote(q.error, "This opportunity is not available to you.")} onRetry={() => void q.refetch()}>
        {d && <Body d={d} role={role} updatedAt={q.dataUpdatedAt} />}
      </DataRegion>
      {state === "ERROR" && q.error && (q.error as { status?: number }).status === 404 ? <p className="small muted">No opportunity with this id exists, or you cannot see it.</p> : null}
    </>
  );
}

function Body({ d, role, updatedAt }: { d: NonNullable<ReturnType<typeof useCandidate>["data"]>; role: Role; updatedAt: number }) {
  const c = d.candidate, pkg = useResearchPackage(c.id), liquidity = d.evidence.filter((e) => LIQUIDITY.test(kindOf(e))), other = d.evidence.filter((e) => !LIQUIDITY.test(kindOf(e)));
  return (
    <div className="grid">
      <Banner tone="info" label="Proposal only">A candidate is a proposal for research. This screen creates no order, approval or size, and shows no figure the backend did not record.</Banner>
      {c.dataSource === "FIXTURE" && <Banner label="FIXTURE">This candidate was built on synthetic fixture data, not a market. Treat every price here as illustrative.</Banner>}
      <Split wideSide sideLabel="Candidate state and provenance" side={<>
      <Section id="ov-h" title="Candidate overview" aside={<LoadedAt updatedAt={updatedAt} />}>
        <p className="row m-0 mb-3"><SourceBadge source={c.source} /><CandidateStateBadge state={c.state} /><DataSourceBadge dataSource={c.dataSource} /></p>
        <dl className="kv">
          <dt>Candidate id</dt><dd className="mono">{c.id}</dd>
          <dt>Lifecycle state</dt><dd>{label(c.state)}{c.stateReason ? ` — ${c.stateReason}` : ""}</dd>
          {c.supersededBy && <><dt>Superseded by</dt><dd><Link href={`/opportunities/${c.supersededBy}`}>open the newer candidate</Link></dd></>}
          <dt>Found</dt><dd>{formatIst(c.createdAt)}</dd>
          <dt>Last validated</dt><dd>{c.lastValidatedAt ? formatIst(c.lastValidatedAt) : <span className="muted">not provided</span>}</dd>
          <dt>Expires</dt><dd>{formatIst(c.expiresAt)}</dd>
          <dt>Research attempts</dt><dd className="num">{c.researchAttempts}</dd>
        </dl>
      </Section>
      <Section id="prov-h" title="Source provenance">
        <dl className="kv">
          <dt>Origin</dt><dd><SourceBadge source={c.source} /></dd>
          <dt>Scan data</dt><dd><DataSourceBadge dataSource={c.dataSource} /></dd>
          <dt>{c.source === "TELEGRAM" ? "Telegram channel" : "Detector run"}</dt><dd><span className="muted">not provided by this view</span></dd>
        </dl>
        <p className="small muted mb-0">{c.source === "TELEGRAM" ? "Parsed from a channel claim. Channel reliability is NOT AVAILABLE: it needs resolved real outcomes." : "Found by the independent opportunity engine; no channel is involved."}</p>
      </Section>
      </>}>
      <Card title="The trade plan" testId="opportunity-hero">
        <div className="hero">
          <TradeIdentity side={c.side} instrument={c.underlying} exchange={c.exchange} contract={c.strike !== null && c.optionType ? `${c.strike} ${c.optionType}${c.expiry ? ` · ${c.expiry}` : ""}` : null}
            status={<><SourceBadge source={c.source} /><CandidateStateBadge state={c.state} /></>} meta={<>{c.setup ? `${label(c.setup)} · ` : ""}found {formatIst(c.createdAt)} · expires {formatIst(c.expiresAt)}</>} />
          <TradeLevels side={c.side} entryLow={c.entryLow} entryHigh={c.entryHigh} stopLoss={c.stopLoss} targets={c.targets} caption="Entry, stop and targets as the scan recorded them" />
        </div>
      </Card>
      <Section id="ins-h" title="Instrument and strategy">
        <Facts label="Trade plan as recorded" items={[
          ["Instrument", instrumentLabel(c)], ["Exchange", c.exchange], ["Setup", c.setup ? label(c.setup) : <span className="muted">not provided</span>], ["Side", c.side],
          ["Entry (as recorded)", <span className="num">{entryText(c)}</span>], ["Stop-loss", <span className="num">{num(c.stopLoss)}</span>], ["Targets", <span className="num">{targetsText(c.targets)}</span>], ["Rank score (backend)", <span className="num">{num(c.rankScore)}</span>],
        ]} />
        <Explain className="small muted mt-3 mb-0">Prices are the scan’s numbers, shown as supplied. No reward-to-risk, size or loss is calculated here.</Explain>
      </Section>
      <Section id="res-h" title="Research" aside={<span className="xs muted">shared research evidence</span>}>
        <dl className="kv">
          <dt>Research status</dt><dd>{d.research.status ? label(d.research.status) : <span className="muted">not provided</span>}</dd>
          <dt>Package assessment</dt><dd>{d.research.assessment ? label(d.research.assessment) : <span className="muted">no package yet</span>}</dd>
          <dt>Package version</dt><dd className="num">{d.research.packageVersion ?? "—"}</dd>
          {pkg.data && "version" in pkg.data && pkg.data.haltReason && <><dt>Halt reason</dt><dd>{pkg.data.haltReason}</dd></>}
          {pkg.data && "createdAt" in pkg.data && <><dt>Package stored</dt><dd>{formatIst(pkg.data.createdAt)}</dd></>}
        </dl>
        {pkg.data && "note" in pkg.data && <p className="small muted">{pkg.data.note}</p>}
        <p className="small m-0 mt-2.5"><Link href={`/research/${c.id}`}>Open the research workspace</Link> for the agent reports, contradictions, missing evidence and provenance. Research is evidence and never an approval.</p>
      </Section>
      <Section id="ev-h" title="Recorded evidence" aside={<span className="xs muted">as recorded by the scan, not interpreted</span>}>
        {other.length ? <EvidenceList items={other} /> : <PlannedPanel title="Recorded evidence" kind="UNAVAILABLE">No evidence was recorded on this candidate.</PlannedPanel>}
      </Section>
      <Section id="liq-h" title="Options and liquidity evidence">
        {liquidity.length ? <EvidenceList items={liquidity} /> : <PlannedPanel title="Options chain and liquidity" kind="UNAVAILABLE">No options-chain, liquidity or spread evidence was recorded for this candidate, and the backend has no live options feed. Greeks and implied volatility are not provided.</PlannedPanel>}
      </Section>
      <Section id="ctx-h" title="Market context">
        <p className="small muted" data-testid="regime-pointer">{role === "TRADER"
          ? "Market regime and quotes are an administrator's intelligence (D25) and are not shown on this page. Technical readings for this candidate appear only in the recorded evidence above; nothing streams."
          : <>The current regime of each instrument in the market feed&apos;s snapshot, with its last price and age, is on <Link href="/market">Market intelligence</Link>. Technical readings for this candidate appear only in the recorded evidence above; nothing streams.</>}</p>
      </Section>
      <Section id="life-h" title="Lifecycle">
        {d.lifecycle.length === 0 ? <p className="muted">No lifecycle events recorded.</p> : (
          <DataTable caption="Candidate lifecycle" rows={d.lifecycle} rowKey={(e) => `${e.at}-${e.to}`} columns={[
            { key: "at", header: "When", render: (e) => formatIst(e.at) }, { key: "from", header: "From", render: (e) => (e.from ? label(e.from) : "—") }, { key: "to", header: "To", render: (e) => label(e.to) },
            { key: "why", header: "Reason", hideOnMobile: true, render: (e) => e.reason ?? <span className="muted">not provided</span> },
          ]} />
        )}
      </Section>
      {role === "TRADER" ? <Decisions candidateId={c.id} /> : (
        <Section id="dec-h" title="Decisions and risk"><PlannedPanel title="Decisions are private to traders" kind="UNAVAILABLE">Decisions, risk checks and approvals belong to individual traders and are not available to administrators.</PlannedPanel></Section>
      )}
      </Split>
    </div>
  );
}

/** The trader's own decisions for this candidate. The API has no candidate filter, so the trader’s most recent decisions are loaded and matched here on candidateId; older ones may not appear. */
function Decisions({ candidateId }: { candidateId: string }) {
  const q = useDecisions(200), rows = (q.data?.decisions ?? []).filter((x) => x.candidateId === candidateId);
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: rows.length === 0, privateRoute: true });
  return (
    <Section id="dec-h" title="Decisions and risk" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
      <DataRegion state={state} what="decisions for this candidate" emptyHint="No decision has been made on this candidate yet. A decision appears here after the platform assesses it." onRetry={() => void q.refetch()}>
        <DataTable caption="Decisions for this candidate" rows={rows} rowKey={(x) => x.id} columns={[
          { key: "state", header: "Status", render: (x) => <DecisionStatusBadge state={x.workflowState} /> },
          { key: "out", header: "Assessment outcome", render: (x) => label(x.outcome) },
          { key: "until", header: "Valid until", render: (x) => formatIst(x.validUntil) },
          { key: "inv", header: "Invalidated", hideOnMobile: true, render: (x) => (x.invalidated ? `${x.invalidated.reasonCode} · ${formatIst(x.invalidated.at)}` : "—") },
          { key: "go", header: "", render: () => <Link href="/approvals">Approval Center</Link> },
        ]} />
        <Explain className="small muted">Matched from your {q.data?.decisions.length ?? 0} most recent decisions. Which risk checks failed is shown by the server only when an approval is attempted, so it is not displayed here.</Explain>
      </DataRegion>
    </Section>
  );
}
