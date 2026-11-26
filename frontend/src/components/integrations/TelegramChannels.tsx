"use client";
/**
 * Integration Hub → Advanced → Telegram channels (ADR-030). Two separate areas: SIGNAL channels (their messages go to the existing signal parser, claims and candidates) and NEWS channels (their
 * messages become news evidence, never signals). A channel is one or the other for life. Simple by default: one row per channel with one status and its figures; actions one click down.
 * The browser never talks to Telegram and never sees a login: the authorised account signs in once, in the owner's own terminal (`twins-local.sh telegram-capture login`), and the capture
 * client carries out what is asked here (verify, history import). Never folded: the capture client's status, a refused channel and every error.
 */
import { useState } from "react";
import { useTelegramAdd, useTelegramBackfill, useTelegramChannel, useTelegramChannels, useTelegramState, useTelegramVerify, type TelegramChannelT, type TelegramChannelsT } from "@/api/telegramChannelHooks";
import { webError } from "@/api/webHooks";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Button, Explain, Field } from "@/ui/primitives";
import { Dialog } from "@/ui/dialog";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { LoadedAt, Section, label } from "@/components/desk/parts";

const when = (v: string | null | undefined): string => (v ? formatIst(v) : "never");
function ErrorLine({ e }: { e: unknown }) { const x = webError(e); return <Banner tone="info" label={x.title.toUpperCase()}>{x.detail}</Banner>; }
type Purpose = "SIGNAL" | "NEWS";
const CAPTURE_TEXT: Record<TelegramChannelsT["capture"]["status"], string> = {
  NOT_CONNECTED: "The Telegram capture client has never contacted TWINS. Nothing is read from Telegram until the account owner sets it up and signs in (see “How to connect”).",
  WAITING_FOR_LOGIN: "The Telegram account is not signed in, so nothing is read. The account owner signs in in their own terminal (telegram-capture login), then starts the client (telegram-capture start).",
  CONNECTED: "The capture client is signed in and reading the active channels.",
  FLOOD_WAIT: "Telegram asked the capture client to wait (flood wait). It waits the full time and never works around it.",
  LOGGED_OUT: "The Telegram session was signed out. The account owner signs in again in their own terminal.",
  ERROR: "The capture client stopped on an error (code below). It does not retry fatal errors by itself.",
  STALE: "The capture client has not contacted TWINS for more than 3 minutes: it is stopped or cannot reach TWINS.",
};
/** 26 Nov 2026: how to reconnect, said where it is needed. Reconnecting is the account owner's terminal step; the browser never signs in to Telegram and never restarts anything. */
const RECONNECT: Partial<Record<TelegramChannelsT["capture"]["status"], string>> = {
  STALE: "To reconnect: the account owner runs telegram-capture start in their own terminal (status shows whether it is running).",
  ERROR: "To reconnect: the account owner reads the code above, fixes its cause, then runs telegram-capture start in their own terminal.",
  LOGGED_OUT: "To reconnect: the account owner runs telegram-capture login, then telegram-capture start, in their own terminal.",
};
export function channelStatus(c: TelegramChannelT): { text: string; cls: string } {
  if (c.state === "ACTIVE") return { text: c.verifyPending ? "Active (checking again)" : "Active", cls: "b-ok" };
  if (c.state === "PENDING_VERIFICATION") return { text: "Waiting for the capture client to check access", cls: "b-neutral" };
  if (c.state === "ACCESS_DENIED") return { text: `No access: ${label(c.lastErrorCode ?? "VERIFY_ACCESS_DENIED").toLowerCase()}`, cls: "b-warn" };
  if (c.state === "PAUSED") return { text: "Paused", cls: "b-neutral" };
  return { text: label(c.state), cls: "b-neutral" };
}
const name = (c: TelegramChannelT): string => c.title ?? (c.username ? `@${c.username}` : c.chatId ?? "channel");

export function TelegramChannels() {
  const q = useTelegramChannels(), d = q.data;
  const [tab, setTab] = useState<Purpose>("SIGNAL"), [open, setOpen] = useState<string | null>(null), [adding, setAdding] = useState(false);
  const rows = (d?.channels ?? []).filter((c) => c.purpose === tab);
  return (
    <Section id="tg" title="Telegram channels" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
      <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: false, privateRoute: true })} what="Telegram channels" onRetry={() => void q.refetch()}>
        {d && <div className="grid" data-testid="tg-channels">
          <Banner tone={d.capture.status === "CONNECTED" ? "info" : "warn"} label={`CAPTURE CLIENT: ${label(d.capture.status).toUpperCase()}`}>
            <span data-testid="tg-capture">{CAPTURE_TEXT[d.capture.status]} {d.capture.lastSeenAt ? `Last contact ${when(d.capture.lastSeenAt)}; watching ${d.capture.channelsWatched} channel(s).` : ""}{d.capture.floodWaitUntil ? ` Waiting until ${when(d.capture.floodWaitUntil)}.` : ""}{d.capture.lastErrorCode ? ` Last error: ${d.capture.lastErrorCode}.` : ""}</span>
            {RECONNECT[d.capture.status] && <span data-testid="tg-reconnect"> {RECONNECT[d.capture.status]}</span>}
          </Banner>
          <p className="xs muted" data-testid="tg-shared">One Telegram account (the platform&rsquo;s, signed in by its owner) reads every channel below for the whole platform. Traders do not connect Telegram here; what these channels yield reaches them only through TWINS&rsquo;s own distribution.</p>
          <div className="hub-tabs" role="tablist" aria-label="Telegram channel purpose">
            {(["SIGNAL", "NEWS"] as const).map((p) => <button key={p} type="button" role="tab" id={`tg-tab-${p}`} aria-selected={tab === p} aria-controls="tg-panel" onClick={() => { setTab(p); setOpen(null); }}>{p === "SIGNAL" ? "Signal channels" : "News channels"} ({d.channels.filter((c) => c.purpose === p).length})</button>)}
          </div>
          <div role="tabpanel" id="tg-panel" aria-labelledby={`tg-tab-${tab}`} className="grid">
            <Explain className="small m-0">{tab === "SIGNAL"
              ? "Messages from a signal channel go to the signal parser. A parsed signal becomes a candidate that still needs research, the risk checks and your approval: a channel can never approve or place a trade."
              : "Messages from a news channel become news evidence (tagged with companies and events), never signals. A Telegram channel is always UNVERIFIED, whatever its name: it can never add caution or change whether a trade is allowed."}</Explain>
            {rows.length === 0 ? <p className="small" data-testid="tg-empty">No {tab === "SIGNAL" ? "signal" : "news"} channel yet.</p> : (
              <DataTable caption={tab === "SIGNAL" ? "Signal channels" : "News channels"} rows={rows} rowKey={(c) => c.id} selectedKey={open ?? undefined} columns={[
                { key: "n", header: "Channel", render: (c) => <Button variant="ghost" aria-label={`Open ${name(c)}`} onClick={() => setOpen(open === c.id ? null : c.id)}>{name(c)}</Button> },
                { key: "s", header: "Status", wrap: true, render: (c) => { const s = channelStatus(c); return <span className={`badge ${s.cls}`} data-testid={`tg-status-${c.id}`}>{s.text}</span>; } },
                { key: "m", header: "Messages", render: (c) => String(c.stats.messages) },
                ...(tab === "SIGNAL"
                  ? [{ key: "p", header: "Parsed / rejected", render: (c: TelegramChannelT) => `${c.stats.claimsParsed} / ${c.stats.claimsRejected}` }, { key: "k", header: "Candidates", render: (c: TelegramChannelT) => String(c.stats.candidates) }]
                  : [{ key: "e", header: "Evidence (tagged)", render: (c: TelegramChannelT) => `${c.stats.newsEvidence} (${c.stats.newsAnnotated})` }]),
                { key: "l", header: "Last message", hideOnMobile: true, render: (c) => <span className="xs">{when(c.stats.lastMessageAt)}</span> },
              ]} />
            )}
            {open && <ChannelDetail id={open} onClose={() => setOpen(null)} />}
            <div><Button variant="primary" onClick={() => setAdding(true)}>Add a {tab === "SIGNAL" ? "signal" : "news"} channel</Button></div>
          </div>
          <Explain summary="How to connect Telegram">
            <ol className="small">
              <li>The account owner creates their own Telegram API ID and hash at my.telegram.org (never share them; TWINS never asks for them in the browser).</li>
              <li>In their own terminal: <code>bash tools/local-persistent/twins-local.sh telegram-capture setup</code> (stores the ID and hash in the Keychain), then <code>… telegram-capture build</code> and <code>… telegram-capture login</code> (Telegram sends the code to the owner&apos;s Telegram app; it is typed only there).</li>
              <li><code>… telegram-capture start</code>. The status above turns to Connected.</li>
              <li>Add each channel here (its -100… id, @username or t.me link). The capture client checks that the account can read it; only then does the channel become active.</li>
            </ol>
          </Explain>
          <AddDialog open={adding} purpose={tab} onClose={() => setAdding(false)} limit={d.limits} />
        </div>}
      </DataRegion>
    </Section>
  );
}

function AddDialog({ open, purpose, onClose, limit }: { open: boolean; purpose: Purpose; onClose: () => void; limit: { maxChannels: number; live: number } }) {
  const add = useTelegramAdd(), [ref, setRef] = useState(""), [note, setNote] = useState("");
  const valid = /^(-100[0-9]{9,13}|@[A-Za-z][A-Za-z0-9_]{3,31}|(https:\/\/)?t\.me\/[A-Za-z][A-Za-z0-9_]{3,31}\/?)$/.test(ref.trim());
  return (
    <Dialog open={open} onClose={onClose} title={`Add a ${purpose === "SIGNAL" ? "signal" : "news"} channel`} actions={<Button variant="primary" disabled={!valid || add.isPending || limit.live >= limit.maxChannels} onClick={() => add.mutate({ channel: ref.trim(), purpose, ...(note.trim() ? { note: note.trim() } : {}) }, { onSuccess: () => { setRef(""); setNote(""); onClose(); } })}>Add</Button>}>
      <p className="small">{purpose === "SIGNAL" ? "Its messages will go to the signal parser." : "Its messages will become news evidence, never signals."} It stays inactive until the capture client confirms the account can read it. {limit.live}/{limit.maxChannels} channels used.</p>
      <Field id="tg-ref" label="Channel (-100… id, @username or t.me link)" value={ref} maxLength={80} onChange={(e) => setRef(e.target.value)} error={ref && !valid ? "Use the channel's -100… id, @username or t.me link." : null} />
      <Field id="tg-note" label="Note (optional)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      {add.isError && <ErrorLine e={add.error} />}
    </Dialog>
  );
}

function ChannelDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useTelegramChannel(id), verify = useTelegramVerify(), state = useTelegramState(), backfill = useTelegramBackfill(), c = q.data?.channel;
  const [ask, setAsk] = useState<null | "disconnect" | "remove">(null), [why, setWhy] = useState(""), [msgs, setMsgs] = useState("100"), [days, setDays] = useState("7");
  const m = Number(msgs), dd = Number(days), bfValid = Number.isInteger(m) && m >= 1 && m <= 500 && Number.isInteger(dd) && dd >= 1 && dd <= 30;
  return (
    <div className="card grid" data-testid="tg-detail">
      <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!c, empty: false, privateRoute: true })} what="the channel" onRetry={() => void q.refetch()}>
        {c && <>
          <h3 className="m-0">{name(c)} <span className="badge b-neutral">{c.purpose === "SIGNAL" ? "signal channel" : "news channel"}</span> <span className="badge b-neutral">unverified source</span></h3>
          {c.state === "ACCESS_DENIED" && <Banner tone="warn" label="NO ACCESS"><span data-testid="tg-denied">The capture client could not read this channel ({label(c.lastErrorCode ?? "VERIFY_ACCESS_DENIED").toLowerCase()}). Nothing is collected. Join the channel with the authorised account, then check again.</span></Banner>}
          {c.lastErrorCode && c.state !== "ACCESS_DENIED" && <Banner tone="info" label="LAST ERROR">{c.lastErrorCode} at {when(c.lastErrorAt)}</Banner>}
          <dl className="kv stack">
            <dt>Telegram id</dt><dd>{c.chatId ?? "not known yet (resolved when the capture client checks the @username)"}</dd>
            <dt>Last checked</dt><dd>{c.verifiedAt ? when(c.verifiedAt) : "not yet"}{c.verifyPending ? " (a check is waiting)" : ""}</dd>
            <dt>Messages / edits / deletions</dt><dd>{c.stats.messages} / {c.stats.edits} / {c.stats.deletions}</dd>
            {c.purpose === "SIGNAL" ? <><dt>Claims parsed / not usable</dt><dd>{c.stats.claimsParsed} / {c.stats.claimsRejected}</dd><dt>Candidates created</dt><dd>{c.stats.candidates}</dd><dt>Reliability</dt><dd>not available until real outcomes are resolved</dd></>
              : <><dt>News evidence (tagged with entities and an event)</dt><dd>{c.stats.newsEvidence} ({c.stats.newsAnnotated})</dd><dt>Last news</dt><dd>{when(c.stats.lastNewsAt)}</dd></>}
            <dt>History import</dt><dd>{label(c.backfill.state)}{c.backfill.maxMessages ? ` (${c.backfill.maxMessages} messages, ${c.backfill.maxDays} days)` : ""}{typeof c.backfill.result["read"] === "number" ? `: read ${String(c.backfill.result["read"])}, sent ${String(c.backfill.result["sent"] ?? 0)}` : ""}</dd>
          </dl>
          <div className="row">
            <Button disabled={verify.isPending} onClick={() => verify.mutate({ id: c.id })}>Check access again</Button>
            {c.state === "ACTIVE" && <Button disabled={state.isPending} onClick={() => state.mutate({ id: c.id, action: "pause" })}>Pause</Button>}
            {c.state === "PAUSED" && <Button disabled={state.isPending} onClick={() => state.mutate({ id: c.id, action: "resume" })}>Resume</Button>}
            {c.state !== "DISCONNECTED" && <Button onClick={() => { setAsk("disconnect"); setWhy(""); }}>Disconnect</Button>}
            <Button onClick={() => { setAsk("remove"); setWhy(""); }}>Remove</Button>
            <Button variant="ghost" onClick={onClose}>Close</Button>
          </div>
          {(c.state === "ACTIVE" || c.state === "PAUSED") && <div className="row">
            <Field id="tg-bf-m" label="Import at most (messages, 1-500)" inputMode="numeric" value={msgs} onChange={(e) => setMsgs(e.target.value)} />
            <Field id="tg-bf-d" label="From the last (days, 1-30)" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
            <Button disabled={!bfValid || backfill.isPending || c.backfill.state === "REQUESTED" || c.backfill.state === "RUNNING"} onClick={() => backfill.mutate({ id: c.id, maxMessages: m, maxDays: dd })}>Import history</Button>
          </div>}
          {(verify.isError || state.isError || backfill.isError) && <ErrorLine e={verify.error ?? state.error ?? backfill.error} />}
          {q.data && q.data.history.length > 0 && <DataTable caption="Channel history" rows={q.data.history} rowKey={(h) => `${h.at}-${h.event}`} columns={[
            { key: "a", header: "When", render: (h) => <span className="xs">{when(h.at)}</span> }, { key: "e", header: "What", render: (h) => label(h.event.replace(/^TELEGRAM_CHANNEL_/, "")) }, { key: "b", header: "By", render: (h) => h.by },
            { key: "d", header: "Detail", wrap: true, hideOnMobile: true, render: (h) => <span className="xs">{Object.entries(h.detail).map(([k, v]) => `${k}: ${String(v)}`).join(" · ")}</span> },
          ]} />}
          <Dialog open={ask !== null} onClose={() => setAsk(null)} title={ask === "remove" ? `Remove ${name(c)}` : `Disconnect ${name(c)}`} actions={<Button variant="primary" disabled={why.trim().length < 10 || state.isPending} onClick={() => ask && state.mutate({ id: c.id, action: ask, note: why.trim() }, { onSuccess: () => { setAsk(null); if (ask === "remove") onClose(); } })}>{ask === "remove" ? "Remove" : "Disconnect"}</Button>}>
            <p className="small">{ask === "remove" ? "Nothing more is read from it. Everything already collected is kept (evidence is never deleted). To use it again, add it again." : "Nothing more is read from it until you check access again."}</p>
            <Field id="tg-why" label="Why (required, at least 10 characters)" value={why} maxLength={500} onChange={(e) => setWhy(e.target.value)} />
          </Dialog>
        </>}
      </DataRegion>
    </div>
  );
}
