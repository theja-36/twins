"use client";
/**
 * Approval inbox (trader, migration 0086), terminal version of the classic src/components/signals/ApprovalInbox.tsx with the SAME reads and writes:
 *  - `useInbox(open)` lists the requests delivered to this trader (waiting only, or all);
 *  - a DELIVERED request shown here is marked viewed once (`useInboxMark` → POST …/viewed, empty body); "Acknowledge" posts …/acknowledged;
 *  - "Approve…" opens a second, explicit confirmation; "Confirm approval" sends `useInboxAct` { verb: "approve", fingerprint } and nothing else;
 *  - "Reject…" needs a reason of 5 to 300 characters; it sends { verb: "reject", fingerprint, reason (trimmed) }.
 * If the recommendation changed after it was sent, the server refuses (the card's fingerprint no longer matches) and its message is shown; nothing claims success.
 * Approval records a PAPER decision only; the order is a separate step. External channels that are not connected read "not connected", never "sent".
 *
 * FE-03 (delivery, from the backend code): the worker's dispatcher (packages/decision/src/notify.ts) has NO live external adapter, so a Telegram, WhatsApp or e-mail attempt it records is
 * SKIPPED_NOT_CONFIGURED. Telegram is delivered separately by the platform's trader bot (apps/api/src/traderBot.ts, migration 0101): while the owner's bot is switched on, each OPEN request
 * created after a trader linked their Telegram is sent once to that chat, recorded as a TELEGRAM_BOT attempt SENT or FAILED. So the Telegram line below is read from this trader's own link
 * state (`useTelegramLink`), never a fixed sentence; WhatsApp and e-mail have no sender at all.
 */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { PublicUser } from "@twins/api-contracts";
import { useInbox, useInboxAct, useInboxMark } from "@/api/inboxHooks";
import { useTelegramLink } from "@/api/telegramLinkHooks";
import type { InboxItemT } from "@/api/inboxTypes";
import { formatIst } from "@/lib/format";
import { canView, findScreen } from "@/nav/registry";
import { Async, Badge, Button, EmptyState, Freshness, Panel, type Tone } from "@/ds/components";
import { mayOpenDetail } from "../approvals/shared";

const CHANNEL: Record<string, string> = { IN_APP: "In TWINS", TELEGRAM_BOT: "Telegram", WHATSAPP_BUSINESS: "WhatsApp", EMAIL: "E-mail" };
const DELIVERY: Record<string, { text: string; tone: Tone }> = { DELIVERED: { text: "delivered", tone: "ok" }, SENT: { text: "sent", tone: "ok" }, FAILED: { text: "failed", tone: "bad" }, SKIPPED_NOT_CONFIGURED: { text: "not connected", tone: "off" }, DEAD_LETTERED: { text: "gave up", tone: "bad" } };
/** The dispatcher's skip of a Telegram attempt says nothing about the bot, which sends on its own; so that one attempt reads "not sent by the dispatcher", never "not connected". */
const deliveryText = (channel: string, outcome: string): { text: string; tone: Tone } =>
  channel === "TELEGRAM_BOT" && outcome === "SKIPPED_NOT_CONFIGURED" ? { text: "not sent by the dispatcher", tone: "off" } : DELIVERY[outcome] ?? { text: outcome, tone: "off" };
const WHY: Record<string, string> = { CHANNEL_NOT_CONFIGURED: "channel not connected", NOTIFICATION_CLOSED: "request already closed", RETRY_LIMIT_REACHED: "no retries left", PROVIDER_UNAVAILABLE: "provider unavailable", ADAPTER_ERROR: "sending failed" };
const STATUS: Record<string, { text: string; tone: Tone }> = {
  DELIVERED: { text: "New", tone: "warn" }, VIEWED: { text: "Seen", tone: "warn" }, ACKNOWLEDGED: { text: "Acknowledged", tone: "off" }, ACTIONED: { text: "Done", tone: "ok" }, EXPIRED: { text: "Expired", tone: "off" }, CANCELLED: { text: "Closed", tone: "off" },
};
const OUTCOME: Record<string, string> = { APPROVED: "You approved it", REJECTED: "You rejected it", EXPIRED: "It expired before you acted", VERSION_CHANGED: "The recommendation changed after it was sent", ALREADY_ACTIONED: "It was already decided", NOT_PENDING: "The decision is no longer open", NOT_QUALIFIED: "The decision no longer qualifies" };
const isOpen = (s: string): boolean => s === "DELIVERED" || s === "VIEWED" || s === "ACKNOWLEDGED";

function InboxCard({ it, detail }: { it: InboxItemT; detail: boolean }) {
  const mark = useInboxMark(), act = useInboxAct(), seen = useRef(false);
  const [step, setStep] = useState<"idle" | "confirm" | "reject">("idle"), [reason, setReason] = useState("");
  useEffect(() => { if (!seen.current && it.status === "DELIVERED") { seen.current = true; mark.mutate({ id: it.id, to: "viewed" }); } }, [it.id, it.status, mark]);
  const c = it.card, st = STATUS[it.status] ?? { text: it.status, tone: "off" as Tone }, live = isOpen(it.status), err = act.error ?? null;
  const reasonOk = reason.trim().length >= 5 && reason.trim().length <= 300;
  return (
    <li data-testid="inbox-item">
      <div className="ds-list-main ds-grid">
        <div>
          <div className="ds-list-title">{c.title}</div>
          <div className="ds-list-sub">Approval request · received {formatIst(it.createdAt)}{live ? ` · valid until ${formatIst(it.expiresAt)}` : ""}</div>
        </div>
        <dl className="ds-kv">
          <div className="ds-kv-row"><dt>Size</dt><dd className="ds-num">{c.permittedSize ? `${c.permittedSize.lots} lot(s) · ${c.permittedSize.quantity} units` : "—"}</dd></div>
          <div className="ds-kv-row"><dt>Stop</dt><dd className="ds-num">{c.stopLoss ?? "—"}</dd></div>
          <div className="ds-kv-row"><dt>Targets</dt><dd className="ds-num">{c.targets.length ? c.targets.join(", ") : "—"}</dd></div>
          <div className="ds-kv-row"><dt>Loss at stop</dt><dd className="ds-num">{c.permittedSize ? c.permittedSize.maxLossAtStop : "—"}</dd></div>
        </dl>
        {c.lines.length > 0 && <ul className="ds-small ds-muted" aria-label="What the request says">{c.lines.slice(0, 4).map((l, i) => <li key={i}>{l}</li>)}</ul>}
        <p className="ds-toolbar" data-testid="inbox-deliveries" aria-label="How this request reached you">{it.deliveries.map((d) => { const x = deliveryText(d.channel, d.outcome); return <span key={`${d.channel}-${d.attempt}`} title={d.errorCode ?? undefined}><Badge tone={x.tone}>{CHANNEL[d.channel] ?? d.channel}: {x.text}{(d.outcome === "FAILED" || d.outcome === "DEAD_LETTERED") && d.errorCode ? ` (${WHY[d.errorCode] ?? d.errorCode.toLowerCase().replaceAll("_", " ")}${d.outcome === "FAILED" && d.nextRetryAt ? `, retry ${formatIst(d.nextRetryAt)}` : ""})` : ""}</Badge></span>; })}</p>
        {!live && <p className="ds-small" data-testid="inbox-outcome">{OUTCOME[it.outcome ?? ""] ?? (it.status === "EXPIRED" ? OUTCOME["EXPIRED"] : "Closed")}{it.closedAt ? ` · ${formatIst(it.closedAt)}` : ""}</p>}
        {err && <p className="ds-error-text" role="alert" data-testid="inbox-error">{err.message}</p>}
        {live && step === "idle" && (
          <div className="ds-toolbar">
            <Button variant="primary" onClick={() => setStep("confirm")} disabled={act.isPending}>Approve…</Button>
            <Button onClick={() => setStep("reject")} disabled={act.isPending}>Reject…</Button>
            {it.status !== "ACKNOWLEDGED" && <Button onClick={() => mark.mutate({ id: it.id, to: "acknowledged" })} disabled={mark.isPending}>Acknowledge</Button>}
            {detail && <Link className="ds-btn" href={`/decisions/${it.decisionId}`}>Full decision</Link>}
          </div>
        )}
        {live && step === "confirm" && (
          <div className="ds-callout" data-tone="info" role="group" aria-label="Confirm the paper approval" data-testid="inbox-confirm">
            <div className="ds-grid">
              <p className="ds-small">Approve <strong>{c.title}</strong>{c.permittedSize ? <> for {c.permittedSize.lots} lot(s), with at most <strong className="ds-num">{c.permittedSize.maxLossAtStop}</strong> lost at the stop</> : null}? Risk checks run again before anything happens, and the paper order is a separate step.</p>
              <div className="ds-toolbar"><Button variant="primary" disabled={act.isPending} onClick={() => act.mutate({ id: it.id, verb: "approve", fingerprint: it.fingerprint }, { onSettled: () => setStep("idle") })}>Confirm approval</Button>
                <Button onClick={() => setStep("idle")}>Back</Button></div>
            </div>
          </div>
        )}
        {live && step === "reject" && (
          <div className="ds-callout" role="group" aria-label="Reject with a reason" data-testid="inbox-reject">
            <div className="ds-field ds-grid">
              <label className="ds-label" htmlFor={`rej-${it.id}`}>Why are you rejecting it? (5 to 300 characters)</label>
              <textarea id={`rej-${it.id}`} className="ds-textarea" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
              <div className="ds-toolbar"><Button variant="danger" disabled={!reasonOk || act.isPending} onClick={() => act.mutate({ id: it.id, verb: "reject", fingerprint: it.fingerprint, reason: reason.trim() }, { onSettled: () => setStep("idle") })}>Reject</Button>
                <Button onClick={() => setStep("idle")}>Back</Button></div>
            </div>
          </div>
        )}
      </div>
      <span className="ds-list-aside"><span data-testid="inbox-status"><Badge tone={st.tone}>{st.text}</Badge></span></span>
    </li>
  );
}

export function ApprovalInboxPanel({ user }: { user: PublicUser }) {
  const [showAll, setShowAll] = useState(false), q = useInbox(!showAll), detail = mayOpenDetail(user.role, "/decisions");
  return (
    <Panel id="approval-inbox" title="Approval inbox" meta={<span className="ds-status"><Badge tone="info">Paper</Badge><Freshness at={q.dataUpdatedAt ? new Date(q.dataUpdatedAt).toISOString() : null} staleAfterSec={120} /></span>}
      actions={<div className="ds-toolbar" role="group" aria-label="Show requests"><Button size="sm" aria-pressed={!showAll} variant={showAll ? "ghost" : "default"} onClick={() => setShowAll(false)}>Waiting for you</Button><Button size="sm" aria-pressed={showAll} variant={showAll ? "default" : "ghost"} onClick={() => setShowAll(true)}>All requests</Button></div>} flush>
      <Async q={q} isEmpty={(d) => d.items.length === 0} empty={<EmptyState title={showAll ? "No approval request has been sent to you yet." : "Nothing is waiting for your approval."} />}>{(d) => (
        <ul className="ds-list" aria-label="Approval requests">{d.items.map((it) => <InboxCard key={it.id} it={it} detail={detail} />)}</ul>
      )}</Async>
      <DeliveryNote role={user.role} />
    </Panel>
  );
}

/** How requests reach this trader outside TWINS, from their own Telegram link (GET /telegram-link). Reads only; linking is on Capital & risk. */
export function DeliveryNote({ role }: { role: PublicUser["role"] }) {
  const q = useTelegramLink(), d = q.data, cr = findScreen("/capital-risk"), canLink = !!cr && canView(role, cr);
  const where = canLink ? <> on <Link href="/capital-risk#cr-t">Capital &amp; risk</Link></> : null;
  const tg = q.isLoading ? "Checking your Telegram link…"
    : !d ? <>Your Telegram link could not be read just now, so this page cannot say whether requests also reach your Telegram.</>
    : !d.bot.enabled ? <>Telegram: the platform&rsquo;s Telegram signals bot is switched off, so nothing is sent to Telegram.</>
    : d.link ? <>Telegram: linked{d.link.username ? <> as @{d.link.username}</> : null} since {formatIst(d.link.linkedAt)}. Each open request created after that is also sent once to that chat{d.bot.username ? <> by @{d.bot.username}</> : null}, with Approve and Reject buttons that run the same checks; its line above shows whether it was sent.</>
    : <>Telegram: the platform&rsquo;s bot is on, but your Telegram is not linked, so nothing is sent there. Link it{where} to also receive new requests in Telegram.</>;
  return (
    <div className="ds-hint ds-panel-body" data-testid="inbox-delivery-note">
      <p>Requests always reach you here in TWINS.</p>
      <p data-testid="inbox-telegram-state">{tg}</p>
      <p>WhatsApp and e-mail: not connected. TWINS has no sender for them, so nothing is sent by WhatsApp or e-mail.</p>
    </div>
  );
}
