"use client";
/**
 * One candidate in a drawer, evidence first (replaces the classic OpportunityDetail + EvidenceBalancePanel). Read-only: no order, approval or size control exists here.
 * Same hooks as the classic page (useCandidate, useResearchPackage, and useDecisions for a trader); every figure is the backend's, shown as recorded.
 */
import Link from "next/link";
import type { Role } from "@twins/api-contracts";
import { useCandidate, useDecisions, useResearchPackage } from "@/api/hooks";
import { formatIst } from "@/lib/format";
import { entryText, instrumentLabel, kindOf, label, num, targetsText } from "@/components/desk/parts";
import { Async, Badge, Callout, DataTable, Drawer, EmptyState, ErrorState, Freshness, KeyValue, Loading, Panel, Unavailable } from "@/ds/components";
import { feedDeniedNote } from "@/lib/marketFeed";
import { DataTag, SideTag, SourceTag, StateTag, iso } from "./shared";

const LIQUIDITY = /liquid|chain|option|open_interest|spread|volume/i;
type Detail = NonNullable<ReturnType<typeof useCandidate>["data"]>;

export function CandidateDrawer({ id, role, onClose, onOpen }: { id: string; role: Role; onClose: () => void; onOpen: (id: string) => void }) {
  const q = useCandidate(id), d = q.data;
  const st = (q.error as { status?: number } | null)?.status, denied = feedDeniedNote(q.error, "This opportunity is not available to you.");
  return (
    <Drawer open title={d ? instrumentLabel(d.candidate) : "Opportunity"} onClose={onClose} footer={<>
      <Link className="ds-btn ds-btn-sm" href={`/research/${id}`}>Research workspace</Link>
      <Link className="ds-btn ds-btn-sm ds-btn-ghost" href={`/opportunities/${id}`}>Open full page</Link>
      {role === "TRADER" && <Link className="ds-btn ds-btn-sm ds-btn-primary" href="/approvals">Approval Center</Link>}
    </>}>
      {q.isLoading ? <Loading /> : q.error ? (
        st === 404 ? <EmptyState title="Opportunity not found">No opportunity with this id exists, or you cannot see it.</EmptyState>
          : st === 403 ? <Unavailable title="Not available" reason={denied} />
            : <ErrorState detail={(q.error as { message?: string }).message ?? "The service did not answer."} onRetry={() => void q.refetch()} />
      ) : d ? <Body d={d} role={role} updatedAt={q.dataUpdatedAt} onOpen={onOpen} /> : <Loading />}
    </Drawer>
  );
}

function Body({ d, role, updatedAt, onOpen }: { d: Detail; role: Role; updatedAt: number; onOpen: (id: string) => void }) {
  const c = d.candidate, newer = c.supersededBy, pkg = useResearchPackage(c.id), p = pkg.data;
  const liquidity = d.evidence.filter((e) => LIQUIDITY.test(kindOf(e))), other = d.evidence.filter((e) => !LIQUIDITY.test(kindOf(e)));
  return (
    <div className="opp-stack" data-testid="opportunity-detail">
      <div className="opp-row"><SideTag side={c.side} /><SourceTag source={c.source} /><StateTag state={c.state} /><DataTag dataSource={c.dataSource} /><Freshness at={iso(updatedAt)} staleAfterSec={300} /></div>
      <Callout><strong>Proposal only.</strong> A candidate is a proposal for research. This screen creates no order, approval or size, and shows no figure the backend did not record.</Callout>
      {c.dataSource === "FIXTURE" && <Callout tone="warn">Contains test data: this candidate was built on synthetic fixture data, not a market. Treat every price here as illustrative.</Callout>}
      <Panel title="Trade levels as recorded">
        <KeyValue rows={[["Instrument", instrumentLabel(c)], ["Exchange", c.exchange], ["Instrument type", c.optionType ? "Options" : "Cash"], ["Setup", c.setup ? label(c.setup) : "not provided"], ["Side", c.side],
          ["Entry", <span key="e" className="ds-num">{entryText(c)}</span>], ["Stop-loss", <span key="s" className="ds-num">{num(c.stopLoss)}</span>], ["Targets", <span key="t" className="ds-num">{targetsText(c.targets)}</span>],
          ["Rank (backend)", <span key="r" className="ds-num">{num(c.rankScore)}</span>]]} />
        <p className="ds-muted ds-small">Prices are the scan&rsquo;s numbers, shown as supplied. No reward-to-risk, size or loss is calculated here.</p>
      </Panel>
      <Panel title="Candidate overview">
        <KeyValue rows={[["Candidate id", <span key="i" className="ds-mono">{c.id}</span>], ["Lifecycle state", `${label(c.state)}${c.stateReason ? ` — ${c.stateReason}` : ""}`],
          ...(newer ? [["Superseded by", <button key="s" type="button" className="ds-btn ds-btn-sm ds-btn-ghost" onClick={() => onOpen(newer)}>Open the newer candidate</button>] as [string, React.ReactNode]] : []),
          ["Found", formatIst(c.createdAt)], ["Last validated", c.lastValidatedAt ? formatIst(c.lastValidatedAt) : "not provided"], ["Expires", formatIst(c.expiresAt)], ["Research attempts", String(c.researchAttempts)]]} />
      </Panel>
      <Panel title="Research verdict" meta="shared research evidence">
        <KeyValue rows={[["Research status", d.research.status ? label(d.research.status) : "not provided"], ["Package assessment", d.research.assessment ? <Badge key="a" tone="info">{label(d.research.assessment)}</Badge> : "no package yet"],
          ["Package version", d.research.packageVersion === null || d.research.packageVersion === undefined ? "—" : String(d.research.packageVersion)],
          ...(p && "version" in p && p.haltReason ? [["Halt reason", p.haltReason] as [string, React.ReactNode]] : []), ...(p && "createdAt" in p ? [["Package stored", formatIst(p.createdAt)] as [string, React.ReactNode]] : [])]} />
        {p && "note" in p && <p className="ds-muted ds-small">{p.note}</p>}
        <p className="ds-small"><Link href={`/research/${c.id}`}>Open the research workspace</Link> for the agent reports, contradictions, missing evidence and provenance. Research is evidence and never an approval.</p>
      </Panel>
      <Panel title="Evidence for and against" meta="as recorded by the scan, not interpreted"><EvidenceBalance items={d.evidence} /></Panel>
      <Panel title="Recorded evidence">{other.length ? <EvidenceItems items={other} /> : <EmptyState title="No evidence was recorded on this candidate." />}</Panel>
      <Panel title="Options and liquidity evidence">{liquidity.length ? <EvidenceItems items={liquidity} /> : <EmptyState title="No options-chain, liquidity or spread evidence">Greeks are not provided, and implied volatility only when the market feed sends it.</EmptyState>}</Panel>
      <Panel title="Lifecycle" flush>
        <DataTable caption="Candidate lifecycle" rows={d.lifecycle} rowKey={(e) => `${e.at}-${e.to}`} empty={<EmptyState title="No lifecycle events recorded." />} columns={[
          { key: "at", header: "When", render: (e) => formatIst(e.at), sort: (e) => e.at }, { key: "from", header: "From", render: (e) => (e.from ? label(e.from) : "—") }, { key: "to", header: "To", render: (e) => label(e.to) },
          { key: "why", header: "Reason (skip / state reason)", render: (e) => e.reason ?? <span className="ds-muted">not provided</span> },
        ]} />
      </Panel>
      <Panel title="Source provenance">
        <KeyValue rows={[["Origin", <SourceTag key="o" source={c.source} />], ["Scan data", <DataTag key="d" dataSource={c.dataSource} />], [c.source === "TELEGRAM" ? "Telegram channel" : c.source === "ADMIN_IDEA" ? "Author" : "Detector run", "not provided by this view"]]} />
        <p className="ds-muted ds-small">{c.source === "TELEGRAM" ? "Parsed from a channel claim. Channel reliability is NOT AVAILABLE: it needs resolved real outcomes." : c.source === "ADMIN_IDEA" ? "An administrator's own idea. It passed the same level rules as a scanner candidate and is researched and risk-checked the same way; it is not ranked." : "Found by the independent opportunity engine; no channel is involved."}</p>
      </Panel>
      <Panel title="Market context">
        <p className="ds-muted ds-small" data-testid="regime-pointer">{role === "TRADER"
          ? "Market regime and quotes are an administrator's intelligence (D25) and are not shown on this page. Technical readings for this candidate appear only in the recorded evidence; nothing streams."
          : <>The current regime of each instrument in the market feed&apos;s snapshot, with its last price and age, is on <Link href="/market">Market intelligence</Link>. Technical readings for this candidate appear only in the recorded evidence; nothing streams.</>}</p>
      </Panel>
      {role === "TRADER" ? <TraderDecisions candidateId={c.id} /> : (
        <Panel title="Decisions and risk"><Unavailable title="Decisions are private to traders" reason="Decisions, risk checks and approvals belong to individual traders and are not available to administrators." /></Panel>
      )}
    </div>
  );
}

/** The drawer's content, also rendered by the terminal `/opportunities/[id]` page (src/terminal/areas/detail/OpportunityDetail.tsx). */
export { Body as CandidateBody };

/* ── evidence (replaces EvidenceBalancePanel and parts.EvidenceList) ───────────────────────────────── */
type Item = { code: string; note: string };
type Peer = { underlying: string; correlation: number };
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const items = (v: unknown): Item[] => arr(v).filter((x): x is Item => typeof x === "object" && x !== null && typeof (x as Item).code === "string" && typeof (x as Item).note === "string").slice(0, 30);
const find = (ev: readonly unknown[], kind: string): Record<string, unknown> | null => (ev.find((e) => kindOf(e) === kind) as Record<string, unknown> | undefined) ?? null;
const peers = (cr: Record<string, unknown> | null, k: string): Peer[] => arr(cr?.[k]).filter((x): x is Peer => typeof x === "object" && x !== null && typeof (x as { underlying?: unknown }).underlying === "string");

function ItemList({ title, rows, testId }: { title: string; rows: Item[]; testId: string }) {
  return (
    <div data-testid={testId}>
      <h3 className="opp-h">{title} <span className="ds-muted">({rows.length})</span></h3>
      {rows.length === 0 ? <p className="opp-p ds-muted">none recorded</p> : <ul className="opp-plain">{rows.map((r, i) => <li key={`${r.code}-${i}`}><span className="ds-mono ds-xsmall">{r.code}</span> {r.note}</li>)}</ul>}
    </div>
  );
}
export function EvidenceBalance({ items: ev }: { items: readonly unknown[] }) {
  const b = find(ev, "evidence_balance"), lv = find(ev, "levels"), cr = find(ev, "correlated_candidates");
  if (!b && !lv && !cr) return <p className="opp-p ds-muted">No evidence balance was recorded for this candidate (it predates the evidence-balance engine).</p>;
  const targets = arr(lv?.["targets"]).filter((t): t is { price: number; justified: boolean; reason: string } => typeof t === "object" && t !== null && typeof (t as { price?: unknown }).price === "number").slice(0, 3);
  const limit = lv?.["structuralLimit"] as { level?: number } | null | undefined, missing = arr(b?.["missing"]).filter((x): x is string => typeof x === "string").slice(0, 30);
  return (
    <div className="opp-stack" data-testid="evidence-balance">
      {b && <>
        <p className="opp-p">Evidence for and against, sorted by the engine. It is <strong>not a verdict</strong>, a probability or a recommendation.</p>
        <ItemList title="Supporting" rows={items(b["supporting"])} testId="ev-supporting" />
        <ItemList title="Contradicting" rows={items(b["contradicting"])} testId="ev-contradicting" />
        {items(b["neutral"]).length > 0 && <ItemList title="Neutral" rows={items(b["neutral"])} testId="ev-neutral" />}
        <div data-testid="ev-missing"><h3 className="opp-h">Missing <span className="ds-muted">({missing.length})</span></h3><p className="opp-p">{missing.length === 0 ? <span className="ds-muted">nothing recorded as missing</span> : missing.join(", ")}</p></div>
      </>}
      {lv && Array.isArray(lv["targets"]) && (
        <div data-testid="ev-levels"><h3 className="opp-h">Targets and structure</h3>
          <ul className="opp-plain">{targets.map((t) => <li key={t.price}><span className="ds-num">{t.price}</span>: {t.justified ? "kept" : "not kept"} ({t.reason})</li>)}</ul>
          {limit && typeof limit.level === "number" && <p className="opp-p ds-muted ds-small">The nearest opposing swing level is {limit.level}.</p>}
        </div>
      )}
      {cr && (
        <div data-testid="ev-correlated"><h3 className="opp-h">Correlated instruments</h3>
          <ul className="opp-plain">
            {peers(cr, "held").map((x) => <li key={`h-${x.underlying}`}>Held a weaker proposal on {x.underlying} (correlation {x.correlation})</li>)}
            {peers(cr, "activePeers").map((x) => <li key={`a-${x.underlying}`}>An active candidate on {x.underlying} is on the same side (correlation {x.correlation})</li>)}
            {peers(cr, "oppositeSide").map((x) => <li key={`o-${x.underlying}`}>{x.underlying} moves with it (correlation {x.correlation}) and has a proposal on the other side</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}
/** Each recorded item: its kind and its fields as plain text. Inner shapes are not contract-guaranteed, so nothing is interpreted. */
function EvidenceItems({ items: ev }: { items: readonly unknown[] }) {
  return (
    <ul className="opp-plain">{ev.slice(0, 50).map((e, i) => {
      if (typeof e !== "object" || e === null || Array.isArray(e)) return <li key={i} className="opp-ev"><span className="ds-mono ds-xsmall">{String(JSON.stringify(e)).slice(0, 300)}</span></li>;
      const o = e as Record<string, unknown>, kind = typeof o["kind"] === "string" ? o["kind"] : "evidence", rest = Object.entries(o).filter(([k]) => k !== "kind").slice(0, 30);
      return (
        <li key={i} className="opp-ev"><h3 className="opp-h">{label(kind)}</h3>
          {rest.length === 0 ? <p className="opp-p ds-muted">No fields recorded.</p> : <KeyValue rows={rest.map(([k, v]) => [label(k), typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? <span key={k} className="ds-num">{String(v)}</span> : v === null ? <span key={k} className="ds-muted">not provided</span> : <span key={k} className="ds-mono ds-xsmall">{JSON.stringify(v).slice(0, 300)}</span>])} />}
        </li>
      );
    })}</ul>
  );
}

/** The trader's own decisions for this candidate. The API has no candidate filter, so the trader's most recent decisions are loaded and matched here on candidateId; older ones may not appear. */
function TraderDecisions({ candidateId }: { candidateId: string }) {
  const q = useDecisions(200);
  return (
    <Panel title="Decisions and risk" meta={<Freshness at={iso(q.dataUpdatedAt)} staleAfterSec={300} />} flush>
      <Async q={q} isEmpty={(d) => !d.decisions.some((x) => x.candidateId === candidateId)} empty={<EmptyState title="No decision has been made on this candidate yet">A decision appears here after the platform assesses it.</EmptyState>}>{(d) => <>
        <DataTable caption="Decisions for this candidate" rows={d.decisions.filter((x) => x.candidateId === candidateId)} rowKey={(x) => x.id} columns={[
          { key: "state", header: "Status", render: (x) => <Badge tone="off">{label(x.workflowState).toLowerCase()}</Badge> },
          { key: "out", header: "Assessment outcome", render: (x) => label(x.outcome) },
          { key: "until", header: "Valid until", render: (x) => formatIst(x.validUntil) },
          { key: "inv", header: "Invalidated", render: (x) => (x.invalidated ? `${x.invalidated.reasonCode} · ${formatIst(x.invalidated.at)}` : "—") },
        ]} />
        <p className="ds-muted ds-small">Matched from your {d.decisions.length} most recent decisions. Which risk checks failed is shown by the server only when an approval is attempted, so it is not displayed here.</p>
      </>}</Async>
    </Panel>
  );
}
