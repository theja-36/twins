"use client";
/**
 * A signal waiting for the trader's yes or no, built from the trader's APPROVAL INBOX item (GET /inbox): only that carries the permitted size, the money lost at the stop and the card
 * FINGERPRINT the server checks. Approve and Reject are exactly the inbox writes (useInboxAct): approve after a confirmation that repeats the lots and the loss at stop; reject with a
 * 5-300 character reason. If the recommendation changed after it was sent, the server refuses and its message is shown. The buttons are the card's own `actions` (a card the server allows
 * only to reject shows only Reject). Paper only: approving records a decision; the paper order is a separate step on the decision page. The same pair (InboxDecision) is the market
 * watch's row action.
 */
import Link from "next/link";
import { useState } from "react";
import { useInboxAct } from "@/api/inboxHooks";
import type { InboxItemT } from "@/api/inboxTypes";
import { formatIst, formatMoney } from "@/lib/format";
import { Button, Dialog, SideTag, TextArea } from "@/design/ui";

export const sideOf = (title: string): "BUY" | "SELL" | null => (/\bBUY\b/.test(title) ? "BUY" : /\bSELL\b/.test(title) ? "SELL" : null);
export const nameOf = (title: string): string => title.replace(/\b(BUY|SELL)\b/, "").replace(/\(PAPER\)/, "").trim() || title;
export function timeLeft(until: string, now = Date.now()): string {
  const ms = Date.parse(until) - now; if (!(ms > 0)) return "expiring";
  const whole = (n: number) => String(n).split(".")[0], h = ms / 3_600_000;
  return h >= 24 ? `${whole(h / 24)} d left` : h >= 1 ? `${whole(h)} h left` : `${whole(ms / 60_000)} min left`;
}

/**
 * The approve / reject pair for one open approval request, with its two confirmations: approve repeats the lots and the loss at stop; reject asks for a 5-300 character reason.
 * Used by the waiting cards and by the market watch's row actions (`compact`). Only the actions the server allows on this card are offered.
 */
export function InboxDecision({ it, compact = false }: { it: InboxItemT; compact?: boolean }) {
  const act = useInboxAct(), c = it.card, may = new Set(c.actions), name = nameOf(c.title);
  const [step, setStep] = useState<"idle" | "confirm" | "reject">("idle"), [reason, setReason] = useState("");
  const ok = reason.trim().length >= 5 && reason.trim().length <= 300;
  // on a card the refusal shows under the buttons; in the market watch (actions appear on hover) the dialog stays open and shows it, so it is never hidden
  const done = compact ? { onSuccess: () => setStep("idle") } : { onSettled: () => setStep("idle") };
  const err = act.error ? <p className="error-text" role="alert" data-testid="waiting-error">{act.error.message}</p> : null;
  return (
    <>
      {may.has("REJECT") && <Button size="sm" variant="danger" className={compact ? "w-act" : undefined} aria-label={compact ? `Reject ${name}` : undefined} onClick={() => { setReason(""); if (compact) act.reset(); setStep("reject"); }} disabled={act.isPending}>Reject</Button>}
      {may.has("APPROVE") && <Button size="sm" variant="approve" className={compact ? "w-act" : undefined} aria-label={compact ? `Approve ${name}` : undefined} onClick={() => { if (compact) act.reset(); setStep("confirm"); }} disabled={act.isPending}>Approve</Button>}
      {!compact && err}
      <Dialog open={step === "confirm"} title="Approve this signal?" onClose={() => setStep("idle")}
        actions={<><Button onClick={() => setStep("idle")}>Back</Button><Button variant="approve" disabled={act.isPending} onClick={() => act.mutate({ id: it.id, verb: "approve", fingerprint: it.fingerprint }, done)}>Confirm approval</Button></>}>
        <p data-testid="waiting-confirm">Approve <b>{c.title}</b>{c.permittedSize ? <> for {c.permittedSize.lots} lot(s), losing at most <b>{formatMoney(c.permittedSize.maxLossAtStop)}</b> at the stop</> : null}? Your risk checks run again. Paper only: no real order is placed, and the paper order is a separate step.</p>
        {compact && err}
      </Dialog>
      <Dialog open={step === "reject"} title="Reject this signal?" onClose={() => setStep("idle")}
        actions={<><Button onClick={() => setStep("idle")}>Back</Button><Button variant="danger" disabled={!ok || act.isPending} onClick={() => act.mutate({ id: it.id, verb: "reject", fingerprint: it.fingerprint, reason: reason.trim() }, done)}>Reject</Button></>}>
        <TextArea id={`rej-${compact ? "w-" : ""}${it.id}`} label="Why? (5 to 300 characters)" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        {compact && err}
      </Dialog>
    </>
  );
}

export function WaitingCard({ it, detailHref }: { it: InboxItemT; detailHref: string | null }) {
  const c = it.card, side = sideOf(c.title);
  return (
    <article className="card sig" data-side={side ?? undefined} data-testid="waiting-card" aria-label={`Waiting for you: ${c.title}`}>
      <div className="sig-head">
        <div className="sig-name"><b>{nameOf(c.title)}</b>{side && <SideTag side={side} />}</div>
        <span className="sig-time" data-tone="warn">{timeLeft(it.expiresAt)}</span>
      </div>
      <dl className="sig-levels">
        <div><dt>Size</dt><dd>{c.permittedSize ? `${c.permittedSize.lots} lot${c.permittedSize.lots === 1 ? "" : "s"}` : <span className="faint">Not sized</span>}</dd></div>
        <div><dt>Most you can lose</dt><dd>{c.permittedSize ? formatMoney(c.permittedSize.maxLossAtStop) : <span className="faint">Not sized</span>}</dd></div>
        <div><dt>Stop-loss</dt>{c.stopLoss !== null ? <dd className="down">{c.stopLoss}</dd> : <dd className="faint">Not given</dd>}</div>
        <div><dt>Targets</dt>{c.targets.length ? <dd className="up">{c.targets.join(" · ")}</dd> : <dd className="faint">Not given</dd>}</div>
      </dl>
      <div className="sig-foot">
        <span className="faint xsmall">Valid until {formatIst(it.expiresAt)}</span>
        <div className="sig-acts">
          {detailHref && <Link className="btn" data-size="sm" href={detailHref}>Details</Link>}
          <InboxDecision it={it} />
        </div>
      </div>
    </article>
  );
}
