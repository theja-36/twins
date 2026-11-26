"use client";
import { Figures, FilterTabs, KV2, MasterDetail, Note, RefToolbar, ReviewPanel, RSection, SearchBox, StatusPill, revealDetail } from "@/ui/reference";
import Link from "next/link";
import { useState } from "react";
import { useAdminDistributions, useAdminTraders } from "@/api/hooks";
import { useReassign, useReassignments, type ReassignmentT } from "@/api/reassignHooks";
import { Dialog } from "@/ui/dialog";
import { Banner } from "@/ui/primitives";
import type { AdminDistributionsT } from "@/api/traderTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Button, PageHead } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";

import { LoadedAt } from "@/components/desk/parts";

/** Distribution (administrators, D27): which opportunity reached which trader, and why another was withheld. Read-only: it is the record the evaluation cycle wrote before sizing anything. */
type Row = AdminDistributionsT["distributions"][number];
export const DISTRIBUTION_REASON: Record<string, string> = {
  policy_allows: "Allowed by the trader's policy", default_all: "Platform default: everyone receives", default_none: "Platform default: nothing without a policy", signals_disabled: "The trader's signals are paused",
  source_not_allowed: "Origin not allowed for this trader", underlying_not_allowed: "Instrument not allowed for this trader", paper_not_allowed: "Paper trading not allowed for this trader",
  risk_policy_above_trader_ceiling: "The trader's own limits are looser than your ceiling", trader_not_active: "The trader is suspended", reassigned: "Reassigned to this trader by an administrator",
};
const REFUSAL: Record<string, string> = {
  CANDIDATE_NOT_ACTIVE: "no longer active", NOT_ASSIGNED_TO_SENDER: "not sent to that trader", ALREADY_REASSIGNED: "already reassigned away", SENDER_ALREADY_APPROVED: "already approved by the sender (never moved)",
  RECEIVER_HAS_NO_POLICY: "receiver has no policy", RECEIVER_NOT_RECEIVING: "receiver's signals or paper trading are off", RECEIVER_POLICY_ORIGIN: "receiver's policy excludes this origin",
  RECEIVER_POLICY_UNDERLYING: "receiver's policy excludes this instrument", RECEIVER_ALREADY_HAS_IT: "receiver already has it", RECEIVER_WITHHELD_EARLIER: "withheld from the receiver by policy earlier",
};

/** Reassign one recommendation from the trader it was sent to, to another of YOUR traders. The receiving trader's own policy must allow it; their own engine sizes it; nothing is approved or ordered. */
function ReassignDialog({ row, traders, onClose }: { row: Row; traders: ReadonlyArray<{ id: string; name: string }>; onClose: () => void }) {
  const m = useReassign(), [to, setTo] = useState(""), [reason, setReason] = useState(""), others = traders.filter((t) => t.id !== row.userId);
  const ok = to !== "" && reason.trim().length >= 5 && reason.trim().length <= 300;
  return (
    <Dialog open onClose={() => { if (!m.isPending) onClose(); }} title="Reassign this recommendation?" actions={<Button variant="primary" disabled={!ok || m.isPending} aria-busy={m.isPending} onClick={() => m.mutate({ candidateId: row.candidateId, fromTraderId: row.userId, toTraderId: to, reason: reason.trim() }, { onSuccess: onClose })}>{m.isPending ? "Working…" : "Reassign"}</Button>}>
      <p className="small">The sender's pending decision and inbox request are cancelled. The receiver gets it only if their own policy allows it; their engine sizes it for their account. A decision the sender already approved is never moved.</p>
      <label className="small" htmlFor="ra-to">Send it to</label>
      <select id="ra-to" className="input" value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose a trader</option>{others.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
      <label className="small" htmlFor="ra-why">Why (5 to 300 characters)</label>
      <textarea id="ra-why" className="input" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      {m.error && <Banner label="REFUSED"><span role="alert" data-testid="reassign-error">{m.error.message}</span></Banner>}
    </Dialog>
  );
}
function ReassignHistory({ who }: { who: Map<string, string> }) {
  const q = useReassignments(), list = q.data?.reassignments ?? [];
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: q.data !== undefined && list.length === 0, privateRoute: false });
  return (
    <RSection n={2} icon="history" className="page-block" id="ds-ra" title="Reassignment history" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
      <DataRegion state={state} what="the reassignment history" emptyHint="No recommendation has been reassigned." onRetry={() => void q.refetch()}>
        <DataTable caption="Reassignments" rows={list} rowKey={(r) => r.id} columns={[
          { key: "t", header: "When", render: (r: ReassignmentT) => <span className="small">{formatIst(r.createdAt)}</span> },
          { key: "f", header: "From", render: (r: ReassignmentT) => <span>{who.get(r.fromUserId) ?? "A trader"}</span> },
          { key: "to", header: "To", render: (r: ReassignmentT) => <span>{who.get(r.toUserId) ?? "A trader"}</span> },
          { key: "o", header: "Result", render: (r: ReassignmentT) => <span className={`badge ${r.outcome === "APPLIED" ? "b-ok" : "b-warn"}`} data-testid="reassign-outcome">{r.outcome === "APPLIED" ? `Moved${r.cancelledDecisions ? ` · ${r.cancelledDecisions} cancelled` : ""}` : `Refused: ${REFUSAL[r.refusalCode ?? ""] ?? r.refusalCode}`}</span> },
          { key: "w", header: "Why", hideOnMobile: true, render: (r: ReassignmentT) => <span className="small">{r.reason}</span> },
        ]} />
      </DataRegion>
    </RSection>
  );
}
export function DistributionScreen() {
  const [outcome, setOutcome] = useState<"DISTRIBUTED" | "WITHHELD" | undefined>(undefined), [moving, setMoving] = useState<Row | null>(null);
  const q = useAdminDistributions({ limit: 200, ...(outcome ? { outcome } : {}) }), tr = useAdminTraders(), list = q.data?.distributions ?? [];
  const who = new Map((tr.data?.traders ?? []).map((t) => [t.id, t.displayName ?? t.email] as const));
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: q.data !== undefined && list.length === 0, privateRoute: false });
  const [text, setText] = useState(""), [pick, setPick] = useState<string | null>(null), needle = text.trim().toLowerCase();
  const shown = list.filter((d) => !needle || (who.get(d.userId) ?? "").toLowerCase().includes(needle)), cur = shown.find((d) => d.id === pick) ?? shown[0] ?? null;
  return (
    <>
      <PageHead eyebrow="Traders" title="Distribution" subtitle="Which opportunity reached which trader, and why another was withheld." facts={<span>Recorded before anything is sized · newest first</span>} />
      <RefToolbar label="Distribution filters" tabs={<FilterTabs label="Show" value={outcome ?? "ALL"} onChange={(v) => { setOutcome(v === "ALL" ? undefined : v); setPick(null); }} items={[
        { id: "ALL" as const, label: "All", count: q.data && !outcome ? list.length : null }, { id: "DISTRIBUTED" as const, label: "Sent", count: q.data && (!outcome || outcome === "DISTRIBUTED") ? list.filter((d) => d.outcome === "DISTRIBUTED").length : null, tone: "ok" as const, icon: "send" },
        { id: "WITHHELD" as const, label: "Withheld", count: q.data && (!outcome || outcome === "WITHHELD") ? list.filter((d) => d.outcome === "WITHHELD").length : null, tone: "pending" as const, icon: "alert" },
      ]} />}>
        <SearchBox id="ds-q" label="Search by trader" placeholder="Search by trader…" value={text} onChange={(v) => { setText(v); setPick(null); }} />
      </RefToolbar>
      <div className="grid">
        <Figures label="Shown below" items={[
          { label: "Sent", value: q.data ? <span className="num">{list.filter((d) => d.outcome === "DISTRIBUTED").length}</span> : "—" }, { label: "Withheld", value: q.data ? <span className="num">{list.filter((d) => d.outcome === "WITHHELD").length}</span> : "—", tone: "warn" },
          { label: "Traders reached", value: q.data ? <span className="num">{new Set(list.filter((d) => d.outcome === "DISTRIBUTED").map((d) => d.userId)).size}</span> : "—" },
        ]} />
        <DataRegion state={state} what="the distribution record" deniedNote="Only an administrator reads the distribution record." emptyHint="Nothing distributed yet. Opportunities are distributed when the evaluation cycle runs." onRetry={() => void q.refetch()}>
          <MasterDetail listLabel="Distribution decisions" detailId="ds-review" list={
            <RSection n={1} icon="send" className="page-block" id="ds-h" title="Decisions" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
              {shown.length === 0 ? <p className="small muted m-0" role="status">No decision matches the search.</p> : <DataTable caption="Distribution decisions" rows={shown} selectedKey={cur?.id} rowKey={(d) => d.id} columns={[
              { key: "t", header: "When", render: (d: Row) => <span className="small">{formatIst(d.createdAt)}</span> },
              { key: "u", header: "Trader", render: (d: Row) => <b>{who.get(d.userId) ?? "A trader"}</b> },
                  { key: "a", header: "Action", render: (d: Row) => <span className="cluster nowrap g6"><button type="button" className="btn sm" aria-pressed={cur?.id === d.id} aria-label={`Details of the decision for ${who.get(d.userId) ?? "this trader"}`} onClick={() => { setPick(d.id); revealDetail("ds-review"); }}>Details</button>{d.outcome === "DISTRIBUTED" ? <Button onClick={() => setMoving(d)} aria-label={`Reassign the recommendation sent to ${who.get(d.userId) ?? "this trader"}`}>Reassign…</Button> : <span className="muted small">—</span>}</span> }, 
              { key: "o", header: "Outcome", render: (d: Row) => <span className={`badge ${d.outcome === "DISTRIBUTED" ? "b-ok" : "b-neutral"}`}>{d.outcome === "DISTRIBUTED" ? "Sent" : "Withheld"}</span> },
              { key: "r", header: "Why", hideOnMobile: true, render: (d: Row) => <span className="small">{DISTRIBUTION_REASON[d.reason] ?? d.reason.replaceAll("_", " ")}{d.policyVersion !== null ? <span className="muted"> · policy v{d.policyVersion}</span> : null}</span> },
              { key: "c", header: "Opportunity", render: (d: Row) => <Link href={`/research/${d.candidateId}`}>Research</Link> },
            ]} />}
            </RSection>
          } detail={cur ? (
            <ReviewPanel kind="Distribution Review" label="Distribution review" status={<StatusPill tone={cur.outcome === "DISTRIBUTED" ? "ok" : "pending"}>{cur.outcome === "DISTRIBUTED" ? "Sent" : "Withheld"}</StatusPill>} title={who.get(cur.userId) ?? "A trader"} meta={<span>{formatIst(cur.createdAt)}</span>}
              footer={<div className="ractrow"><Link className="btn rinfo" href={`/research/${cur.candidateId}`}>Open the research</Link>{cur.outcome === "DISTRIBUTED" ? <Button variant="primary" onClick={() => setMoving(cur)}>Reassign…</Button> : null}</div>}>
              <RSection n={1} icon="send" title="What was decided" as="h3"><KV2 label="What was decided" cols={1} items={[["When", formatIst(cur.createdAt)], ["Trader", who.get(cur.userId) ?? "A trader"], ["Outcome", cur.outcome === "DISTRIBUTED" ? "Sent" : "Withheld"], ["Why", DISTRIBUTION_REASON[cur.reason] ?? cur.reason.replaceAll("_", " ")], ["Policy version", cur.policyVersion === null ? "—" : `v${cur.policyVersion}`]]} /></RSection>
              <RSection n={2} icon="info" title="What it means" as="h3"><Note tone={cur.outcome === "DISTRIBUTED" ? "ok" : "neutral"}>{cur.outcome === "DISTRIBUTED" ? "Sent to this trader before anything was sized: their own capital and limits size it, and they decide it. Reassigning moves it to another eligible trader, with a reason, and is recorded." : "Withheld from this trader by their policy; nothing was sized or sent."}</Note></RSection>
            </ReviewPanel>
          ) : <p className="rempty">Choose Details on a decision to see it here.</p>} />
        </DataRegion>
        <ReassignHistory who={who} />
        {moving && <ReassignDialog row={moving} traders={(tr.data?.traders ?? []).map((t) => ({ id: t.id, name: t.displayName ?? t.email }))} onClose={() => setMoving(null)} />}
      </div>
    </>
  );
}
