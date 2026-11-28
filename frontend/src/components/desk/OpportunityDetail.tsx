"use client";
import { feedDeniedNote } from "@/lib/marketFeed";
import Link from "next/link";
import type { Role } from "@twins/api-contracts";
import { useCandidate, useDecisions, useResearchPackage } from "@/api/hooks";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { DecisionStatusBadge } from "@/ui/badges";
import { PageHead } from "@/ui/primitives";
import { Chip, Figures, KV2, MasterDetail, Note, RecordCard, ReviewPanel, RSection, StatusPill } from "@/ui/reference";
import { TradeLevels } from "@/ui/trading";
import { DataRegion, PlannedPanel } from "@/ui/state";
import { DataTable } from "@/ui/table";
import { CandidateStateBadge, DataSourceBadge, EvidenceList, LoadedAt, SourceBadge, entryText, instrumentLabel, kindOf, label, num, targetsText } from "./parts";
import { Explain } from "@/ui/primitives";
import { EvidenceBalancePanel } from "./EvidenceBalancePanel";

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
  const tone = c.state === "READY_FOR_DECISION" ? "ok" : c.state === "IN_RESEARCH" || c.state === "NEW" ? "pending" : "neutral";
  return (
    <div className="grid">
      <Note tone="info" icon="info">Proposal only. A candidate is a proposal for research. This screen creates no order, approval or size, and shows no figure the backend did not record.</Note>
      {c.dataSource === "FIXTURE" && <Note tone="pending">FIXTURE: this candidate was built on synthetic fixture data, not a market. Treat every price here as illustrative.</Note>}
      <MasterDetail even listLabel="The trade plan and its evidence" detailId="opp-review" list={<>
        <RecordCard kind="Opportunity" label={`The trade plan: ${instrumentLabel(c)}`} testId="opportunity-hero" status={<StatusPill tone={tone}>{label(c.state)}</StatusPill>}
          title={<>{c.underlying} –</>} tag={`${c.side}${c.optionType ? ` ${c.optionType}` : ""}`} tagTone={c.side === "BUY" ? "ok" : "bad"}
          chips={<><Chip icon="bars" tone="info">{c.exchange}</Chip><Chip icon="info">{c.optionType ? "Options" : "Cash"}</Chip>{c.strike !== null ? <Chip icon="target">Strike {c.strike}</Chip> : null}{c.expiry ? <Chip icon="calendar">Expiry: {c.expiry}</Chip> : null}<SourceBadge source={c.source} /><DataSourceBadge dataSource={c.dataSource} /></>}
          visual={<TradeLevels side={c.side} entryLow={c.entryLow} entryHigh={c.entryHigh} stopLoss={c.stopLoss} targets={c.targets} caption="Entry, stop and targets as the scan recorded them" />}
          figures={<Figures label="The plan at a glance" items={[{ label: "Setup", value: <span className="small">{c.setup ? label(c.setup) : "not provided"}</span>, tone: "muted" }, { label: "Rank (backend)", value: <span className="num">{num(c.rankScore)}</span> }, { label: "Found", value: <span className="small">{formatIst(c.createdAt)}</span>, tone: "muted" }, { label: "Expires", value: <span className="small">{formatIst(c.expiresAt)}</span>, tone: "muted" }]} />}
          actions={<div className="ractrow"><Link className="btn rinfo" href={`/research/${c.id}`}>Research workspace</Link>{role === "TRADER" ? <Link className="btn primary" href="/approvals">Approval Center</Link> : null}</div>} />
        <RSection n={6} icon="doc" title="Recorded evidence" id="ev-h" className="page-block" aside={<span className="xs muted">as recorded by the scan, not interpreted</span>}>
          <EvidenceBalancePanel items={d.evidence} />
          {other.length ? <EvidenceList items={other} /> : <PlannedPanel title="Recorded evidence" kind="UNAVAILABLE">No evidence was recorded on this candidate.</PlannedPanel>}
        </RSection>
        <RSection n={7} icon="candles" title="Options and liquidity evidence" id="liq-h" className="page-block">
          {liquidity.length ? <EvidenceList items={liquidity} /> : <PlannedPanel title="Options chain and liquidity" kind="UNAVAILABLE">No options-chain, liquidity or spread evidence was recorded for this candidate. Greeks are not provided, and implied volatility only when the market feed sends it.</PlannedPanel>}
        </RSection>
        <RSection n={8} icon="history" title="Lifecycle" id="life-h" className="page-block">
          {d.lifecycle.length === 0 ? <p className="muted m-0">No lifecycle events recorded.</p> : (
            <DataTable caption="Candidate lifecycle" rows={d.lifecycle} rowKey={(e) => `${e.at}-${e.to}`} columns={[
              { key: "at", header: "When", render: (e) => formatIst(e.at) }, { key: "from", header: "From", render: (e) => (e.from ? label(e.from) : "—") }, { key: "to", header: "To", render: (e) => label(e.to) },
              { key: "why", header: "Reason", hideOnMobile: true, render: (e) => e.reason ?? <span className="muted">not provided</span> },
            ]} />
          )}
        </RSection>
        {role === "TRADER" ? <Decisions candidateId={c.id} /> : (
          <RSection n={9} icon="decide" title="Decisions and risk" id="dec-h" className="page-block"><PlannedPanel title="Decisions are private to traders" kind="UNAVAILABLE">Decisions, risk checks and approvals belong to individual traders and are not available to administrators.</PlannedPanel></RSection>
        )}
      </>} detail={
        <ReviewPanel kind="Opportunity Review" label={`Opportunity review: ${instrumentLabel(c)}`} status={<StatusPill tone={tone}>{label(c.state)}</StatusPill>} title={instrumentLabel(c)} meta={<><span>found {formatIst(c.createdAt)}</span><LoadedAt updatedAt={updatedAt} /></>}>
          <RSection n={1} icon="bars" title="Candidate overview" id="ov-h" as="h3">
            <KV2 label="Candidate overview" cols={1} items={[["Candidate id", <span key="i" className="mono wrap-any">{c.id}</span>], ["Lifecycle state", `${label(c.state)}${c.stateReason ? ` — ${c.stateReason}` : ""}`], ...(c.supersededBy ? [["Superseded by", <Link key="s" href={`/opportunities/${c.supersededBy}`}>open the newer candidate</Link>] as const] : []),
              ["Found", formatIst(c.createdAt)], ["Last validated", c.lastValidatedAt ? formatIst(c.lastValidatedAt) : "not provided"], ["Expires", formatIst(c.expiresAt)], ["Research attempts", String(c.researchAttempts)]]} />
          </RSection>
          <RSection n={2} icon="target" title="Instrument and strategy" id="ins-h" as="h3">
            <KV2 label="Trade plan as recorded" items={[["Instrument", instrumentLabel(c)], ["Exchange", c.exchange], ["Setup", c.setup ? label(c.setup) : "not provided"], ["Side", c.side], ["Entry", entryText(c)], ["Stop-loss", num(c.stopLoss)], ["Targets", targetsText(c.targets)], ["Rank score", num(c.rankScore)]]} />
            <Note tone="neutral">Prices are the scan’s numbers, shown as supplied. No reward-to-risk, size or loss is calculated here.</Note>
          </RSection>
          <RSection n={3} icon="brain" title="Research" id="res-h" as="h3" aside={<span className="xs muted">shared research evidence</span>}>
            <KV2 label="Research" cols={1} items={[["Research status", d.research.status ? label(d.research.status) : "not provided"], ["Package assessment", d.research.assessment ? label(d.research.assessment) : "no package yet"], ["Package version", d.research.packageVersion === null || d.research.packageVersion === undefined ? "—" : String(d.research.packageVersion)],
              ...(pkg.data && "version" in pkg.data && pkg.data.haltReason ? [["Halt reason", pkg.data.haltReason] as const] : []), ...(pkg.data && "createdAt" in pkg.data ? [["Package stored", formatIst(pkg.data.createdAt)] as const] : [])]} />
            {pkg.data && "note" in pkg.data && <p className="small muted m-0">{pkg.data.note}</p>}
            <Note tone="info"><Link href={`/research/${c.id}`}>Open the research workspace</Link> for the agent reports, contradictions, missing evidence and provenance. Research is evidence and never an approval.</Note>
          </RSection>
          <RSection n={4} icon="link" title="Source provenance" id="prov-h" as="h3">
            <KV2 label="Source provenance" cols={1} items={[["Origin", <SourceBadge key="o" source={c.source} />], ["Scan data", <DataSourceBadge key="d" dataSource={c.dataSource} />], [c.source === "TELEGRAM" ? "Telegram channel" : c.source === "ADMIN_IDEA" ? "Author" : "Detector run", "not provided by this view"]]} />
            <p className="small muted m-0">{c.source === "TELEGRAM" ? "Parsed from a channel claim. Channel reliability is NOT AVAILABLE: it needs resolved real outcomes." : c.source === "ADMIN_IDEA" ? "An administrator's own idea. It passed the same level rules as a scanner candidate and is researched and risk-checked the same way; it is not ranked." : "Found by the independent opportunity engine; no channel is involved."}</p>
          </RSection>
          <RSection n={5} icon="trend" title="Market context" id="ctx-h" as="h3">
            <p className="small muted m-0" data-testid="regime-pointer">{role === "TRADER"
              ? "Market regime and quotes are an administrator's intelligence (D25) and are not shown on this page. Technical readings for this candidate appear only in the recorded evidence; nothing streams."
              : <>The current regime of each instrument in the market feed&apos;s snapshot, with its last price and age, is on <Link href="/market">Market intelligence</Link>. Technical readings for this candidate appear only in the recorded evidence; nothing streams.</>}</p>
          </RSection>
        </ReviewPanel>
      } />
    </div>
  );
}

/** The trader's own decisions for this candidate. The API has no candidate filter, so the trader’s most recent decisions are loaded and matched here on candidateId; older ones may not appear. */
function Decisions({ candidateId }: { candidateId: string }) {
  const q = useDecisions(200), rows = (q.data?.decisions ?? []).filter((x) => x.candidateId === candidateId);
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: rows.length === 0, privateRoute: true });
  return (
    <RSection n={9} icon="decide" title="Decisions and risk" id="dec-h" className="page-block" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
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
    </RSection>
  );
}
