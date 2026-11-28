"use client";
/**
 * Phase 10 step 43 (0101): the trader links THEIR OWN Telegram chat. A one-time code (10 minutes, once) is shown here, in the signed-in session, and sent to the platform's bot from a private chat;
 * from then on their approval requests arrive there with Approve and Reject buttons, and their paper results follow. A button press goes through the same checks as the app. Paper only.
 * The form lives on Capital & Risk; Settings shows the summary only. The chat id never reaches the browser.
 */
import Link from "next/link";
import { useTelegramLink, useTelegramLinkCode, useTelegramUnlink } from "@/api/telegramLinkHooks";
import type { TelegramLinkT } from "@/api/telegramLinkTypes";
import { formatIst } from "@/lib/format";
import { Button } from "@/ui/primitives";
import { KV2, Note } from "@/ui/reference";

const state = (d: TelegramLinkT): string => (!d.bot.enabled ? "Not available yet" : d.link ? `Linked${d.link.username ? ` to @${d.link.username}` : ""}` : "Not linked");

function CodeStep({ d }: { d: TelegramLinkT }) {
  const issue = useTelegramLinkCode(), bot = d.bot.username;
  return (
    <div className="stack g14" data-testid="tg-code-step">
      <div><Button variant="primary" onClick={() => issue.mutate()} disabled={issue.isPending}>{issue.data ? "Get a new code" : "Link Telegram: get a code"}</Button></div>
      {issue.data && (
        <div className="stack g8" role="status" data-testid="tg-code">
          <p className="small m-0">Your one-time code: <b className="num" data-testid="tg-code-value">{issue.data.code}</b> (works once, until {formatIst(issue.data.expiresAt)}).</p>
          {bot ? <p className="small m-0">Open <a href={`https://t.me/${bot}?start=${issue.data.code}`} target="_blank" rel="noopener noreferrer" data-testid="tg-open">@{bot} in Telegram</a> and press Start, or send it <code>/start {issue.data.code}</code>. Use a private chat with the bot, from your own Telegram account.</p>
            : <p className="small m-0">Send <code>/start {issue.data.code}</code> to the platform&rsquo;s bot in a private chat, from your own Telegram account.</p>}
          <p className="xs muted m-0">Keep the code to yourself: whoever sends it first links their chat to your account. This page shows the link once the bot has it; reload to check.</p>
        </div>
      )}
      {issue.error && <p className="small m-0" role="alert" data-testid="tg-code-error">{issue.error.reasons.includes("too_many_codes") ? "You already have 5 unused codes. Use one, or wait 10 minutes for them to expire." : issue.error.reasons.includes("bot_off") ? "The platform's Telegram bot is not switched on." : `No code: ${issue.error.message}`}</p>}
    </div>
  );
}

/** The link and its actions (Capital & Risk). */
export function TelegramLinkCard() {
  const q = useTelegramLink(), unlink = useTelegramUnlink();
  if (q.isLoading) return <p className="small muted m-0">Loading…</p>;
  if (!q.data) return <Note tone="bad">Your Telegram link could not be loaded.</Note>;
  const d = q.data;
  return (
    <div className="stack g14" data-testid="tg-link">
      <KV2 label="Telegram signals" cols={1} items={[["Status", <b key="s">{state(d)}</b>], ...(d.link ? [["Since", formatIst(d.link.linkedAt)] as [string, string]] : []), ["Mode", <span key="m" className="badge b-neutral">PAPER</span>]]} />
      <ul className="plain small m-0">{d.notes.map((n) => <li key={n}>{n}</li>)}</ul>
      <p className="xs muted m-0" data-testid="tg-whatsapp">WhatsApp is not available: it needs a Meta (WhatsApp Business) account and a public web address for this server, which this installation does not have.</p>
      {!d.bot.enabled ? <Note tone="neutral">Not available yet: your administrator has not connected the platform&rsquo;s Telegram signals bot (Integration Hub, Notifications). Until then your signals stay in the app, and automatic paper trading still works.</Note>
        : d.link ? <div><Button onClick={() => unlink.mutate()} disabled={unlink.isPending}>Unlink Telegram</Button></div>
        : <CodeStep d={d} />}
      {unlink.data && <p className="small m-0" role="status" data-testid="tg-unlinked">{unlink.data.unlinked ? "Unlinked. Nothing more is sent to that chat." : "There was no link to remove."}</p>}
      {unlink.error && <p className="small m-0" role="alert">Not unlinked: {unlink.error.message}</p>}
    </div>
  );
}

/** Settings: the link's state only, and where to change it. */
export function TelegramLinkSummary() {
  const q = useTelegramLink();
  if (q.isLoading) return <p className="small muted m-0">Loading…</p>;
  if (!q.data) return <Note tone="bad">Your Telegram link could not be loaded.</Note>;
  return (
    <div data-testid="tg-summary">
      <KV2 label="Telegram signals" cols={1} items={[["Status", state(q.data)]]} />
      <Note tone={q.data.link ? "ok" : "neutral"}>{q.data.link ? "Your signals and paper results also arrive in Telegram." : q.data.bot.enabled ? "Link your Telegram to approve or reject signals from your phone." : "Your administrator has not connected the Telegram signals bot yet; your signals arrive in the app."} <Link href="/capital-risk#cr-t">Change it on Capital &amp; Risk</Link>.</Note>
    </div>
  );
}
