"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useInbox, useInboxAct, useInboxMark } from "@/api/inboxHooks";
import type { InboxItemT } from "@/api/inboxTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { ProvenanceBadge } from "@/ui/badges";
import { DataRegion } from "@/ui/state";
import { LoadedAt, Section } from "@/components/desk/parts";

/**
 * APPROVAL INBOX (trader, migration 0086): the approval requests TWINS delivered to this trader, newest first. Each shows the exact card the request was sent with: size, stop, targets, maximum loss,
 * expiry, and how it was delivered (in-app always; an external channel only when one is connected, today none is). Acting names the card's fingerprint: if the recommendation changed since it was
 * sent, the server refuses and nothing is approved. Approving needs a second, explicit confirmation; rejecting needs a reason. Approval records a PAPER decision only; the order is a separate step.
 */
const CHANNEL: Record<string, string> = { IN_APP: "In TWINS", TELEGRAM_BOT: "Telegram", WHATSAPP_BUSINESS: "WhatsApp", EMAIL: "E-mail" };
const DELIVERY: Record<string, { text: string; tone: string }> = { DELIVERED: { text: "delivered", tone: "b-ok" }, SENT: { text: "sent", tone: "b-ok" }, FAILED: { text: "failed", tone: "b-alert" }, SKIPPED_NOT_CONFIGURED: { text: "not connected", tone: "b-neutral" }, DEAD_LETTERED: { text: "gave up", tone: "b-alert" } };
/** Failure reasons in words (the code is kept in the title for support). */
const WHY: Record<string, string> = { CHANNEL_NOT_CONFIGURED: "channel not connected", NOTIFICATION_CLOSED: "request already closed", RETRY_LIMIT_REACHED: "no retries left", PROVIDER_UNAVAILABLE: "provider unavailable", ADAPTER_ERROR: "sending failed" };
const STATUS: Record<string, { text: string; tone: string }> = {
  DELIVERED: { text: "New", tone: "b-warn" }, VIEWED: { text: "Seen", tone: "b-warn" }, ACKNOWLEDGED: { text: "Acknowledged", tone: "b-neutral" }, ACTIONED: { text: "Done", tone: "b-ok" }, EXPIRED: { text: "Expired", tone: "b-neutral" }, CANCELLED: { text: "Closed", tone: "b-neutral" },
};
const OUTCOME: Record<string, string> = { APPROVED: "You approved it", REJECTED: "You rejected it", EXPIRED: "It expired before you acted", VERSION_CHANGED: "The recommendation changed after it was sent", ALREADY_ACTIONED: "It was already decided", NOT_PENDING: "The decision is no longer open", NOT_QUALIFIED: "The decision no longer qualifies" };
const open = (s: string): boolean => s === "DELIVERED" || s === "VIEWED" || s === "ACKNOWLEDGED";

function InboxCard({ it }: { it: InboxItemT }) {
  const mark = useInboxMark(), act = useInboxAct(), seen = useRef(false);
  const [step, setStep] = useState<"idle" | "confirm" | "reject">("idle"), [reason, setReason] = useState("");
  useEffect(() => { if (!seen.current && it.status === "DELIVERED") { seen.current = true; mark.mutate({ id: it.id, to: "viewed" }); } }, [it.id, it.status, mark]);
  const c = it.card, st = STATUS[it.status] ?? { text: it.status, tone: "b-neutral" }, live = open(it.status), err = act.error ?? null;
  const reasonOk = reason.trim().length >= 5 && reason.trim().length <= 300;
  return (
    <li className={`panel sigcard ${live ? "waiting" : ""}`.trim()} data-testid="inbox-item">
      <div className="sig-top">
        <div className="min-w-0 flex-1"><h3 className="sig-title">{c.title}</h3>
          <p className="xs muted m-0">Approval request · received {formatIst(it.createdAt)}{live ? ` · valid until ${formatIst(it.expiresAt)}` : ""}</p></div>
        <span className={`badge ${st.tone}`} data-testid="inbox-status">{st.text}</span>
      </div>
      <dl className="sig-levels small">
        <div><dt>Size</dt><dd className="num">{c.permittedSize ? `${c.permittedSize.lots} lot(s) · ${c.permittedSize.quantity} units` : "—"}</dd></div>
        <div><dt>Stop</dt><dd className="num">{c.stopLoss ?? "—"}</dd></div>
        <div><dt>Targets</dt><dd className="num">{c.targets.length ? c.targets.join(", ") : "—"}</dd></div>
        <div><dt>Loss at stop</dt><dd className="num">{c.permittedSize ? c.permittedSize.maxLossAtStop : "—"}</dd></div>
      </dl>
      {c.lines.length > 0 && <ul className="plain xs muted m-0" aria-label="What the request says">{c.lines.slice(0, 4).map((l, i) => <li key={i}>{l}</li>)}</ul>}
      <p className="cluster xs m-0 mt-2" data-testid="inbox-deliveries" aria-label="How this request reached you">{it.deliveries.map((d) => { const x = DELIVERY[d.outcome] ?? { text: d.outcome, tone: "b-neutral" }; return <span key={`${d.channel}-${d.attempt}`} className={`badge ${x.tone}`} title={d.errorCode ?? undefined}>{CHANNEL[d.channel] ?? d.channel}: {x.text}{(d.outcome === "FAILED" || d.outcome === "DEAD_LETTERED") && d.errorCode ? ` (${WHY[d.errorCode] ?? d.errorCode.toLowerCase().replaceAll("_", " ")}${d.outcome === "FAILED" && d.nextRetryAt ? `, retry ${formatIst(d.nextRetryAt)}` : ""})` : ""}</span>; })}</p>
      {!live && <p className="small m-0 mt-2" data-testid="inbox-outcome">{OUTCOME[it.outcome ?? ""] ?? (it.status === "EXPIRED" ? OUTCOME["EXPIRED"] : "Closed")}{it.closedAt ? ` · ${formatIst(it.closedAt)}` : ""}</p>}
      {err && <p className="small m-0 mt-2 t-alert" role="alert" data-testid="inbox-error">{err.message}</p>}
      {live && step === "idle" && (
        <p className="row m-0 mt-3">
          <button type="button" className="btn primary" onClick={() => setStep("confirm")} disabled={act.isPending}>Approve…</button>
          <button type="button" className="btn" onClick={() => setStep("reject")} disabled={act.isPending}>Reject…</button>
          {it.status !== "ACKNOWLEDGED" && <button type="button" className="btn" onClick={() => mark.mutate({ id: it.id, to: "acknowledged" })} disabled={mark.isPending}>Acknowledge</button>}
          <Link className="btn" href={`/decisions/${it.decisionId}`}>Full decision</Link>
        </p>
      )}
      {live && step === "confirm" && (
        <div className="panel mt-3" role="group" aria-label="Confirm the paper approval" data-testid="inbox-confirm">
          <p className="small m-0">Approve <b>{c.title}</b>{c.permittedSize ? <> for {c.permittedSize.lots} lot(s), with at most <b className="num">{c.permittedSize.maxLossAtStop}</b> lost at the stop</> : null}? Risk checks run again before anything happens, and the paper order is a separate step.</p>
          <p className="row m-0 mt-2"><button type="button" className="btn primary" disabled={act.isPending} onClick={() => act.mutate({ id: it.id, verb: "approve", fingerprint: it.fingerprint }, { onSettled: () => setStep("idle") })}>Confirm approval</button>
            <button type="button" className="btn" onClick={() => setStep("idle")}>Back</button></p>
        </div>
      )}
      {live && step === "reject" && (
        <div className="panel mt-3" role="group" aria-label="Reject with a reason" data-testid="inbox-reject">
          <label className="small" htmlFor={`rej-${it.id}`}>Why are you rejecting it? (5 to 300 characters)</label>
          <textarea id={`rej-${it.id}`} className="input" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          <p className="row m-0 mt-2"><button type="button" className="btn" disabled={!reasonOk || act.isPending} onClick={() => act.mutate({ id: it.id, verb: "reject", fingerprint: it.fingerprint, reason: reason.trim() }, { onSettled: () => setStep("idle") })}>Reject</button>
            <button type="button" className="btn" onClick={() => setStep("idle")}>Back</button></p>
        </div>
      )}
    </li>
  );
}

export function ApprovalInbox() {
  const [showAll, setShowAll] = useState(false), q = useInbox(!showAll), items = q.data?.items ?? [];
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: items.length === 0, privateRoute: true });
  return (
    <Section id="sig-inbox" title="Approval inbox" aside={<span className="cluster"><ProvenanceBadge kind="PAPER" /><LoadedAt updatedAt={q.dataUpdatedAt} /></span>}>
      <div className="chips filterbar" role="group" aria-label="Show requests"><button type="button" className="btn" aria-pressed={!showAll} onClick={() => setShowAll(false)}>Waiting for you</button><button type="button" className="btn" aria-pressed={showAll} onClick={() => setShowAll(true)}>All requests</button></div>
      <DataRegion state={state} what="your approval requests" emptyHint={showAll ? "No approval request has been sent to you yet." : "Nothing is waiting for your approval."} onRetry={() => void q.refetch()}>
        <ul className="plain inbox-list" aria-label="Approval requests">{items.map((it) => <InboxCard key={it.id} it={it} />)}</ul>
      </DataRegion>
      <p className="xs muted m-0 mt-2">Requests reach you here in TWINS. Telegram and WhatsApp delivery are not connected yet, so they show as &ldquo;not connected&rdquo;; nothing is sent outside TWINS.</p>
    </Section>
  );
}
