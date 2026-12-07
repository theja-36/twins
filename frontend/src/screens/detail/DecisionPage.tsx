"use client";
/**
 * One decision (a signal sized for this trader), its own page at /decisions/[id]. From the top: what it is and its state; the trade (levels, size, money at risk); what to do now
 * (approve / reject while waiting; cancel the approval or place the paper order once approved); then why (headline, supporting and missing evidence, contradictions, the stop check,
 * strength with its real calibration status, the TWINS plan) and the timeline.
 * Writes: approve / reject / cancel through the decision route with ONE idempotency key per attempt (reused on retry), a reason of 5-300 characters to reject or cancel; the paper
 * order through the execution route with its own key (market, limit or stop entry). The server re-checks risk, capital and the session on every write. Paper only.
 */
import Link from "next/link";
import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import type { PublicUser } from "@twins/api-contracts";
import { useCandidate } from "@/api/hooks";
import { useDecisionDetail } from "@/api/strategyHooks";
import { refusalCopy, useApprovalAction, type ApprovalVerb } from "@/api/approvalHooks";
import { useExecuteRequest, useExecutionPreview } from "@/api/executionHooks";
import { useDecisionOrders } from "@/api/controlHooks";
import { formatIst, formatMoney, formatPrice, formatQty } from "@/lib/format";
import { Badge, Button, Card, Dialog, Empty, KeyValue, Notice, Region, SelectField, SideTag, Stat, Stats, Table, TextArea, TextField } from "@/design/ui";
import { SOURCE, StateBadge, attemptKey, mayOpenDetail, words } from "../shared/parts";

type Detail = NonNullable<ReturnType<typeof useDecisionDetail>["data"]>;
type Strength = NonNullable<Detail["strength"]>;
/**
 * Owner decision 5 Dec 2026: the one score per candidate is shown by the server's own label ("Strength 82/100 (not a win probability; not yet calibrated on real outcomes)"). A percentage is shown
 * ONLY when the server reports a calibrated win probability; an uncalibrated label that carried one would be replaced by the plain strength. Older services without `successScore` read the score.
 */
export function strengthText(st: Strength): string {
  const ss = st.successScore, whole = (v: number): string => String(v).split(".")[0] ?? String(v);
  if (ss && (ss.winProbability !== null || !ss.label.includes("%"))) return ss.label;
  return `Strength ${whole(ss ? ss.value : st.score)}/100 (not a win probability; ${st.calibrationStatus === "CALIBRATED" ? "calibrated" : "not yet calibrated"})`;
}
export function DecisionPage({ id, user }: { id: string; user: PublicUser }) {
  const q = useDecisionDetail(id);
  return (
    <div className="page">
      <Link className="back" href="/signals"><ArrowLeft aria-hidden />Signals</Link>
      <Region q={q} what="this decision" empty={<Empty title="This decision was not found" />}>{(d) => <Body d={d} user={user} />}</Region>
    </div>
  );
}

function Body({ d, user }: { d: Detail; user: PublicUser }) {
  const x = d.decision, cq = useCandidate(x.candidateId), c = cq.data?.candidate, z = x.permittedSize, e = x.explanation;
  const title = c ? `${c.underlying}${c.strike !== null && c.strike !== undefined ? ` ${c.strike}${c.optionType ? ` ${c.optionType}` : ""}` : ""}` : "Decision";
  const entry = !c ? "Not given" : c.entryLow === null ? "Not given" : c.entryHigh !== null && c.entryHigh !== c.entryLow ? `${formatPrice(String(c.entryLow))} – ${formatPrice(String(c.entryHigh))}` : formatPrice(String(c.entryLow));
  return (
    <>
      <header className="page-head">
        <div>
          <div className="eyebrow">{c ? `${c.exchange} · ${c.optionType ? "Options" : "Cash"}${c.expiry ? ` · expiry ${c.expiry}` : ""} · ${SOURCE[c.source] ?? c.source}` : "Decision"}</div>
          <h1 className="page-title row">{title}{c && <SideTag side={c.side}>{c.side}{c.optionType ? ` ${c.optionType}` : ""}</SideTag>}</h1>
          <p className="page-sub">{e.headline}</p>
        </div>
        <div className="row"><StateBadge state={x.workflowState} /><Badge tone="info">{words(x.outcome)}</Badge>{x.explanation.provenance.dataSource === "FIXTURE" && <Badge tone="warn">Test data</Badge>}</div>
      </header>
      {x.invalidated && <Notice tone="warn" title="Invalidated.">{words(x.invalidated.reasonCode)} · {formatIst(x.invalidated.at)}. It can no longer be approved.</Notice>}
      <Stats label="The trade">
        <Stat label="Entry" value={entry} missing="Not loaded" />
        <Stat label="Stop-loss" value={c?.stopLoss !== null && c?.stopLoss !== undefined ? formatPrice(String(c.stopLoss)) : null} tone="down" missing={c ? "Not set" : "Not loaded"} />
        <Stat label="Targets" value={c?.targets.length ? c.targets.map((t) => formatPrice(String(t))).join(" · ") : null} tone="up" missing={c ? "None" : "Not loaded"} />
        <Stat label="Size" value={z ? `${z.lots} lot${z.lots === 1 ? "" : "s"}` : null} sub={z ? `${formatQty(String(z.quantity))} units` : undefined} missing="No size: not tradable as recorded" />
        <Stat label="Most you can lose" value={z ? formatMoney(z.maxLossAtStop) : null} missing="No size recorded" sub={z ? `Exposure ${formatMoney(z.grossExposure)}` : undefined} />
        <Stat label="Valid until" value={formatIst(x.validUntil)} sub={Date.parse(x.validUntil) < Date.now() ? "Validity passed" : undefined} />
      </Stats>
      <div className="grid grid-main">
        <div className="stack">
          <Card title="Why">
            <div className="stack">
              {e.supporting.length > 0 && <div><h3 className="label">Supporting</h3><ul className="bullets up-list">{e.supporting.map((t, i) => <li key={i}>{t}</li>)}</ul></div>}
              {e.contradictory.length > 0 && <div><h3 className="label">Against</h3><ul className="bullets down-list">{e.contradictory.map((t, i) => <li key={i}>{t}</li>)}</ul></div>}
              {e.missing.length > 0 && <div><h3 className="label">Missing</h3><ul className="bullets">{e.missing.map((t, i) => <li key={i}>{t}</li>)}</ul></div>}
              {e.riskRestrictions.length > 0 && <div><h3 className="label">Risk limits applied</h3><ul className="bullets">{e.riskRestrictions.map((t, i) => <li key={i}>{t}</li>)}</ul></div>}
              {e.sizeRestriction && <p className="small">{e.sizeRestriction}</p>}
              {e.whatWouldChange.length > 0 && <div><h3 className="label">What would change it</h3><ul className="bullets">{e.whatWouldChange.map((t, i) => <li key={i}>{t}</li>)}</ul></div>}
              {mayOpenDetail(user.role, "/research") && <Link href={`/research/${x.candidateId}`}>See the full research</Link>}
            </div>
          </Card>
          {d.twinsPlan && <Plan p={d.twinsPlan} />}
          <Card title="Timeline" flush>
            <ul className="list" aria-label="What happened">{d.events.map((ev, i) => <li key={i}><div className="li-main"><div className="li-title">{ev.fromState ? `${words(ev.fromState)} → ${words(ev.toState)}` : words(ev.toState)}</div><div className="li-sub">{ev.actor}{ev.reason ? ` · ${ev.reason}` : ""}</div></div><div className="li-aside faint xsmall">{formatIst(ev.at)}</div></li>)}</ul>
          </Card>
        </div>
        <div className="stack">
          <Card title="Your decision"><Actions d={d} /></Card>
          {x.workflowState === "APPROVED" && !x.invalidated && <Card title="Paper order"><PaperOrder id={x.id} /></Card>}
          <Card title="Checks">
            <KeyValue rows={[
              ["Stop-loss check", x.stopLossValidation ? <Badge key="s" tone={x.stopLossValidation.result === "VALID" ? "ok" : "warn"}>{words(x.stopLossValidation.result)}</Badge> : "Not run"],
              ["Strength", d.strength ? <span key="st" data-testid="decision-strength">{strengthText(d.strength)}</span> : "Not recorded"],
              ["Size binding", z ? words(z.binding) : "Not sized"], ["Created", formatIst(x.createdAt)],
            ]} />
          </Card>
        </div>
      </div>
    </>
  );
}

function Actions({ d }: { d: Detail }) {
  const x = d.decision, act = useApprovalAction(), [dlg, setDlg] = useState<ApprovalVerb | null>(null), [key, setKey] = useState(""), [reason, setReason] = useState(""), [done, setDone] = useState<string | null>(null);
  const start = (v: ApprovalVerb) => { setDlg(v); setKey(attemptKey()); setReason(""); act.reset(); };
  const needReason = dlg === "reject" || dlg === "cancel", ok = !needReason || (reason.trim().length >= 5 && reason.trim().length <= 300);
  const run = () => { if (!dlg) return; act.mutate({ id: x.id, verb: dlg, idempotencyKey: key, ...(needReason ? { reason: reason.trim() } : {}) }, { onSuccess: (r) => { setDone(dlg === "approve" ? "Approved. The paper order is the next step, below." : dlg === "reject" ? "Rejected." : r.result === "CANCELLED" ? "Approval cancelled." : "Nothing changed."); setDlg(null); } }); };
  const err = act.error ? refusalCopy(act.error) : null, pending = x.workflowState === "PENDING" && !x.invalidated && Date.parse(x.validUntil) > Date.now();
  return (
    <div className="stack">
      {done && <p role="status" className="small" data-testid="action-done">{done}</p>}
      {pending ? <>
        <p className="small muted">{x.outcome === "QUALIFIED" ? "Eligible for your approval. Your risk checks run again the moment you confirm." : "Only a qualified decision can be approved; you can reject it."}</p>
        <div className="row">{x.outcome === "QUALIFIED" && <Button variant="approve" onClick={() => start("approve")}>Approve for paper</Button>}<Button variant="danger" onClick={() => start("reject")}>Reject</Button></div>
      </> : x.workflowState === "APPROVED" ? <><p className="small muted">Approved {d.approval ? formatIst(d.approval.at) : ""}. You can cancel the approval until the paper order is placed.</p><Button onClick={() => start("cancel")}>Cancel approval</Button></>
        : <p className="small muted">Nothing to decide: this decision is {words(x.workflowState).toLowerCase()}.</p>}
      <Dialog open={!!dlg} title={dlg === "approve" ? "Approve this decision?" : dlg === "reject" ? "Reject this decision?" : "Cancel the approval?"} onClose={() => setDlg(null)}
        actions={<><Button onClick={() => setDlg(null)}>Back</Button><Button variant={dlg === "approve" ? "approve" : "danger"} disabled={!ok || act.isPending} onClick={run}>{dlg === "approve" ? "Confirm approval" : dlg === "reject" ? "Reject" : "Cancel approval"}</Button></>}>
        {dlg === "approve" && <p>Paper only: approving records your decision and places no order. {x.permittedSize ? <>Size {x.permittedSize.lots} lot(s), at most {formatMoney(x.permittedSize.maxLossAtStop)} lost at the stop.</> : null}</p>}
        {needReason && <TextArea id="decide-reason" label="Reason (5 to 300 characters)" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}
        {err && <div role="alert" className="error-text"><b>{err.title}.</b> {err.detail}</div>}
      </Dialog>
    </div>
  );
}

function PaperOrder({ id }: { id: string }) {
  const pv = useExecutionPreview(id, true), orders = useDecisionOrders(id, true), ex = useExecuteRequest();
  const [kind, setKind] = useState<"MARKET" | "LIMIT" | "STOP">("MARKET"), [price, setPrice] = useState(""), [key, setKey] = useState(attemptKey()), [open, setOpen] = useState(false);
  const p = pv.data, okPrice = kind === "MARKET" || /^\d+(\.\d{1,8})?$/.test(price.trim()), err = ex.error ? refusalCopy(ex.error) : null;
  return (
    <div className="stack">
      <Region q={pv} what="the paper order preview" privateRoute>{() => p && (p.executionEnabled ? <>
        <KeyValue rows={[["Instrument", `${p.instrument} · ${p.side}`], ["Quantity", p.quantity ? `${formatQty(p.quantity)}${p.lots ? ` (${p.lots} lot${p.lots === 1 ? "" : "s"})` : ""}` : "Not sized"], ["Most you can lose", p.maxLossAtStop ? formatMoney(p.maxLossAtStop) : "Not sized"], ["Price source", p.priceSource ? `${p.priceSource.name}${p.priceSource.dataSource === "FIXTURE" ? " (test data)" : ""}` : "None configured"]]} />
        {p.requestState ? <p className="small" role="status">Order requested: {words(p.requestState)}.</p> : <Button variant="primary" onClick={() => { setKey(attemptKey()); setOpen(true); ex.reset(); }}>Place paper order</Button>}
      </> : <Notice tone="warn" title="Paper execution is off.">No order can be requested right now.</Notice>)}</Region>
      {orders.data && orders.data.orders.length > 0 && <Table caption="Paper orders for this decision" rows={orders.data.orders} rowKey={(o) => o.id} preview={null} columns={[
        { key: "p", header: "Order", render: (o) => `${words(o.purpose)} · ${words(o.orderType)}` }, { key: "q", header: "Filled", num: true, render: (o) => `${formatQty(o.filledQuantity)} / ${formatQty(o.quantity)}` }, { key: "s", header: "Status", render: (o) => <Badge>{words(o.status)}</Badge> },
      ]} />}
      <Dialog open={open} title="Place the paper order?" onClose={() => setOpen(false)}
        actions={<><Button onClick={() => setOpen(false)}>Back</Button><Button variant="primary" disabled={!okPrice || ex.isPending} onClick={() => ex.mutate({ id, idempotencyKey: key, ...(kind === "LIMIT" ? { limitPrice: price.trim() } : kind === "STOP" ? { stopPrice: price.trim() } : {}) }, { onSuccess: () => setOpen(false) })}>Place order</Button></>}>
        <SelectField id="order-kind" label="Order type" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} options={[{ value: "MARKET", label: "Market: fill at the current price" }, { value: "LIMIT", label: "Limit: fill at this price or better" }, { value: "STOP", label: "Stop entry: enter when the price reaches this level" }]} />
        {kind !== "MARKET" && <TextField id="order-price" label={kind === "LIMIT" ? "Limit price" : "Trigger price"} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />}
        <p className="small muted">Simulated fills from the configured price source. The server re-checks risk, capital and the market session first. No broker is involved.</p>
        {err && <div role="alert" className="error-text"><b>{err.title}.</b> {err.detail}</div>}
      </Dialog>
    </div>
  );
}

function Plan({ p }: { p: NonNullable<Detail["twinsPlan"]> }) {
  return (
    <Card title="TWINS plan" fold>
      <div className="stack">
        <KeyValue rows={[
          ["Entry", `${words(p.entry.trigger)}${p.entry.permittedRange ? ` · ${p.entry.permittedRange.low ?? "open"} – ${p.entry.permittedRange.high ?? "open"}` : ""}`],
          ["Initial stop", p.initialStop.level === null ? "Not given" : String(p.initialStop.level)],
          ["Partial exits", p.partialExits.lotFeasible ? p.partialExits.rungs.map((r) => `${r.lots} lot(s) at ${r.target}`).join(" · ") || "None" : p.partialExits.reason],
          ["Stop moves", `Only tighter${p.stopAdjustment.breakevenAfterTarget ? `; breakeven after target ${p.stopAdjustment.breakevenAfterTarget}` : ""}`],
          ["Time exit", [p.timeExit.sessionCloseIst ? `session close ${p.timeExit.sessionCloseIst}` : "", p.timeExit.maxHoldMinutes ? `max ${p.timeExit.maxHoldMinutes} min` : "", p.timeExit.expiryExitIst ? `expiry exit ${p.timeExit.expiryExitIst}` : ""].filter(Boolean).join(" · ") || "None"],
          ["If invalidated", p.invalidation ? `${words(p.invalidation.breachWhen)} ${p.invalidation.level}: ${words(p.invalidation.onBreach)}` : "No invalidation level"],
        ]} />
        {p.absent.length > 0 && <p className="faint small">Not in this plan: {p.absent.join("; ")}</p>}
      </div>
    </Card>
  );
}
