"use client";
/**
 * Distribution (classic src/components/admin/DistributionScreen.tsx): which opportunity reached which trader, and why another was withheld. The record is read-only (written by the
 * evaluation cycle before anything is sized). Its one write, reassigning a sent recommendation, uses the same hook (useReassign), the same validation (a receiver other than the
 * sender, a reason of 5 to 300 characters after trimming) and the same body { candidateId, fromTraderId, toTraderId, reason } as the classic dialog.
 */
import Link from "next/link";
import { useState } from "react";
import { useAdminDistributions, useAdminTraders } from "@/api/hooks";
import { useReassign, useReassignments, type ReassignmentT } from "@/api/reassignHooks";
import type { AdminDistributionsT } from "@/api/traderTypes";
import { formatIst } from "@/lib/format";
import { Async, Badge, Button, Callout, DataTable, Drawer, EmptyState, Freshness, KeyValue, Metric, Metrics, Panel, SearchInput, SelectField } from "@/ds/components";
import { FormDialog, at } from "./parts";

type Row = AdminDistributionsT["distributions"][number];
/** The classic screen's reason wording, unchanged. */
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
const why = (r: Row): string => DISTRIBUTION_REASON[r.reason] ?? r.reason.replaceAll("_", " ");

/** Reassign one recommendation from the trader it was sent to, to another of YOUR traders. The receiving trader's own policy must allow it; their own engine sizes it; nothing is approved or ordered. */
function ReassignDialog({ row, traders, onClose }: { row: Row; traders: ReadonlyArray<{ id: string; name: string }>; onClose: () => void }) {
  const m = useReassign(), [to, setTo] = useState(""), [reason, setReason] = useState(""), others = traders.filter((t) => t.id !== row.userId);
  const ok = to !== "" && reason.trim().length >= 5 && reason.trim().length <= 300;
  return (
    <FormDialog title="Reassign this recommendation?" onClose={() => { if (!m.isPending) onClose(); }} actions={
      <Button variant="primary" disabled={!ok || m.isPending} aria-busy={m.isPending} onClick={() => m.mutate({ candidateId: row.candidateId, fromTraderId: row.userId, toTraderId: to, reason: reason.trim() }, { onSuccess: onClose })}>{m.isPending ? "Working…" : "Reassign"}</Button>}>
      <p className="dc-p ds-muted">The sender&apos;s pending decision and inbox request are cancelled. The receiver gets it only if their own policy allows it; their engine sizes it for their account. A decision the sender already approved is never moved.</p>
      <SelectField id="ra-to" label="Send it to" value={to} onChange={(e) => setTo(e.target.value)} options={[{ value: "", label: "Choose a trader" }, ...others.map((t) => ({ value: t.id, label: t.name }))]} />
      <div className="ds-field">
        <label className="ds-label" htmlFor="ra-why">Why (5 to 300 characters)</label>
        <textarea id="ra-why" className="ds-textarea" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
      {m.error && <p className="dc-err"><strong>Refused: </strong><span role="alert" data-testid="reassign-error">{m.error.message}</span></p>}
    </FormDialog>
  );
}

function ReassignHistory({ who }: { who: Map<string, string> }) {
  const q = useReassignments();
  return (
    <Panel title="Reassignment history" meta={<Freshness at={at(q.dataUpdatedAt)} staleAfterSec={300} />} flush>
      <Async q={q} isEmpty={(d) => d.reassignments.length === 0} empty={<EmptyState title="No recommendation has been reassigned." />}>{(d) => (
        <DataTable<ReassignmentT> caption="Reassignments" rows={d.reassignments} rowKey={(r) => r.id} columns={[
          { key: "t", header: "When", render: (r) => <span className="ds-small">{formatIst(r.createdAt)}</span>, sort: (r) => r.createdAt },
          { key: "f", header: "From", render: (r) => who.get(r.fromUserId) ?? "A trader" },
          { key: "to", header: "To", render: (r) => who.get(r.toUserId) ?? "A trader" },
          { key: "o", header: "Result", render: (r) => <span data-testid="reassign-outcome"><Badge tone={r.outcome === "APPLIED" ? "ok" : "warn"}>{r.outcome === "APPLIED" ? `Moved${r.cancelledDecisions ? ` · ${r.cancelledDecisions} cancelled` : ""}` : `Refused: ${REFUSAL[r.refusalCode ?? ""] ?? r.refusalCode}`}</Badge></span> },
          { key: "w", header: "Why", render: (r) => <span className="ds-small">{r.reason}</span> },
        ]} />)}</Async>
    </Panel>
  );
}

export function DistributionTab() {
  const [outcome, setOutcome] = useState<"DISTRIBUTED" | "WITHHELD" | undefined>(undefined), [moving, setMoving] = useState<Row | null>(null);
  const q = useAdminDistributions({ limit: 200, ...(outcome ? { outcome } : {}) }), tr = useAdminTraders(), list = q.data?.distributions ?? [];
  const who = new Map((tr.data?.traders ?? []).map((t) => [t.id, t.displayName ?? t.email] as const));
  const [text, setText] = useState(""), [pick, setPick] = useState<string | null>(null), needle = text.trim().toLowerCase();
  const shown = list.filter((d) => !needle || (who.get(d.userId) ?? "").toLowerCase().includes(needle)), cur = list.find((d) => d.id === pick) ?? null;
  const sent = list.filter((d) => d.outcome === "DISTRIBUTED");
  const name = (id: string) => who.get(id) ?? "A trader";
  return (
    <>
      <Metrics label="Shown below">
        <Metric label="Sent" source="Distribution record (server)" value={q.data ? String(sent.length) : null} missingReason={q.isLoading ? "Loading" : "Record not loaded"} sub="Recorded before anything is sized" />
        <Metric label="Withheld" source="Distribution record (server)" value={q.data ? String(list.filter((d) => d.outcome === "WITHHELD").length) : null} missingReason={q.isLoading ? "Loading" : "Record not loaded"} sub="By the trader's policy" />
        <Metric label="Traders reached" source="Distribution record (server)" value={q.data ? String(new Set(sent.map((d) => d.userId)).size) : null} missingReason={q.isLoading ? "Loading" : "Record not loaded"} sub="Newest 200 decisions" />
      </Metrics>
      <Panel title="Decisions" meta={<Freshness at={at(q.dataUpdatedAt)} staleAfterSec={300} />} flush actions={
        <div className="dc-filters">
          <SelectField id="ds-show" label="Show" value={outcome ?? "ALL"} onChange={(e) => { const v = e.target.value; setOutcome(v === "DISTRIBUTED" || v === "WITHHELD" ? v : undefined); setPick(null); }}
            options={[{ value: "ALL", label: "All" }, { value: "DISTRIBUTED", label: "Sent" }, { value: "WITHHELD", label: "Withheld" }]} />
          <SearchInput label="Search by trader" value={text} onChange={(e) => { setText(e.target.value); setPick(null); }} />
        </div>}>
        <Async q={q} isEmpty={(d) => d.distributions.length === 0} empty={<EmptyState title="Nothing distributed yet">Opportunities are distributed when the evaluation cycle runs.</EmptyState>}>{() => (
          <DataTable<Row> caption="Distribution decisions" rows={shown} rowKey={(d) => d.id} selected={cur?.id ?? null} empty={<EmptyState title="No decision matches the search." />} columns={[
            { key: "t", header: "When", render: (d) => <span className="ds-small">{formatIst(d.createdAt)}</span>, sort: (d) => d.createdAt },
            { key: "u", header: "Trader", render: (d) => <span className="ds-strong">{name(d.userId)}</span>, sort: (d) => name(d.userId) },
            { key: "o", header: "Outcome", render: (d) => <Badge tone={d.outcome === "DISTRIBUTED" ? "ok" : "off"}>{d.outcome === "DISTRIBUTED" ? "Sent" : "Withheld"}</Badge>, sort: (d) => d.outcome },
            { key: "r", header: "Why", render: (d) => <span className="ds-small">{why(d)}{d.policyVersion !== null ? <span className="ds-muted"> · policy v{d.policyVersion}</span> : null}</span> },
            { key: "c", header: "Opportunity", render: (d) => <Link href={`/research/${d.candidateId}`}>Research</Link> },
            { key: "a", header: "Action", render: (d) => <span className="dc-cell">
              <Button size="sm" aria-pressed={cur?.id === d.id} aria-label={`Details of the decision for ${who.get(d.userId) ?? "this trader"}`} onClick={() => setPick(d.id)}>Details</Button>
              {d.outcome === "DISTRIBUTED" ? <Button size="sm" onClick={() => setMoving(d)} aria-label={`Reassign the recommendation sent to ${who.get(d.userId) ?? "this trader"}`}>Reassign…</Button> : <span className="ds-muted ds-small">—</span>}
            </span> },
          ]} />)}</Async>
      </Panel>
      <ReassignHistory who={who} />
      <Drawer open={!!cur} title={cur ? `Distribution review: ${name(cur.userId)}` : ""} onClose={() => setPick(null)} footer={cur ? <>
        <Link className="ds-btn" href={`/research/${cur.candidateId}`}>Open the research</Link>
        {cur.outcome === "DISTRIBUTED" ? <Button variant="primary" onClick={() => { setMoving(cur); setPick(null); }}>Reassign…</Button> : null}
      </> : undefined}>
        {cur && <>
          <Badge tone={cur.outcome === "DISTRIBUTED" ? "ok" : "warn"}>{cur.outcome === "DISTRIBUTED" ? "Sent" : "Withheld"}</Badge>
          <Panel title="What was decided"><KeyValue rows={[["When", formatIst(cur.createdAt)], ["Trader", name(cur.userId)], ["Outcome", cur.outcome === "DISTRIBUTED" ? "Sent" : "Withheld"], ["Why", why(cur)], ["Policy version", cur.policyVersion === null ? "—" : `v${cur.policyVersion}`]]} /></Panel>
          <Callout tone="info"><span>{cur.outcome === "DISTRIBUTED" ? "Sent to this trader before anything was sized: their own capital and limits size it, and they decide it. Reassigning moves it to another eligible trader, with a reason, and is recorded." : "Withheld from this trader by their policy; nothing was sized or sent."}</span></Callout>
        </>}
      </Drawer>
      {moving && <ReassignDialog row={moving} traders={(tr.data?.traders ?? []).map((t) => ({ id: t.id, name: t.displayName ?? t.email }))} onClose={() => setMoving(null)} />}
    </>
  );
}
