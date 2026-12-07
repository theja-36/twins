"use client";
/**
 * ADMIN · Signal history (path /admin/signal-history; Settings › Tools, and the Telegram card on Connections). The owner's request of 5 Dec 2026: import one or two years of a followed
 * Telegram signal channel, decode and score those calls, learn which patterns worked, and let the scanner use the validated ones. One page, top to bottom:
 *  1. Imports: the Telegram sign-in banner (the capture client must be signed in by the owner; TWINS never signs in), Start import (a verified SIGNAL channel, 1 or 2 years) and every
 *     import with its state, progress, oldest message reached, Telegram's flood-wait and errors; Cancel stops one (what was imported stays).
 *  2. Evaluate and performance: decode and score the archived calls; win rate, expectancy, reliability and sample size overall and by a chosen dimension. History, not a forecast.
 *  2b. Channel track records (TR-01): what research reads for a live signal from each channel (its trust tier, point in time, and the calls behind it), rebuilt after every evaluation
 *     or with Rebuild track record; and the channel playbook in use. "Use this channel's measured playbook" is the platform owner's (version seen + idempotency key, confirmed in a dialog
 *     that says it changes the strength of that channel's signals); it is never automatic.
 *  3. Market data: the price series the waiting calls need, Fetch (the feed owner's read-only Kite connection, index bars only) and a twins-historical-bars-v1 file upload.
 *  4. Learned rules: each versioned rule set with its training and holdout figures, its validated and rejected rules and the reasons; Learn makes a new PROPOSED set; Activate (the
 *     platform owner only, with a note) lets the scanner use the validated rules; Retire stops it.
 * Every write is confirmed in a dialog that says what happens; every rule is the server's and a refusal is shown in plain words. Nothing here places, sizes or approves a trade.
 */
import Link from "next/link";
import { useState, type ChangeEvent } from "react";
import {
  useActivateMeasuredPlaybook, useRebuildTrackRecord, useSignalTrackRecords,
  useActivateRuleSet, useCancelSignalImport, useEvaluateSignalHistory, useFetchSignalMarketData, useLearnSignalRules, useRetireRuleSet, useSignalImports, useSignalMarketData, useSignalPerformance,
  useSignalRuleSet, useSignalRuleSets, useStartSignalImport, useUploadSignalBars,
} from "@/api/signalHistoryHooks";
import { newIdempotencyKey } from "@/api/approvalHooks";
import { SIGNAL_PERFORMANCE_DIMENSIONS, type SignalTrackRecordsT, type SignalImportsT, type SignalPerformanceDimension, type SignalPerformanceT, type SignalRuleSetsT, type SignalRuleSetT, type UploadSignalBarsT } from "@/api/signalHistoryTypes";
import { useTelegramChannels } from "@/api/telegramChannelHooks";
import { useAccountProfile } from "@/api/hooks";
import { ApiError } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Badge, Button, Card, Chips, Dialog, Empty, Field, KeyValue, Notice, Region, SelectField, Table, TextArea, type Tone } from "@/design/ui";
import { ConsolePage, Fig, Report, StatusLine, Summary } from "./console";
import { words } from "../shared/parts";

type Job = SignalImportsT["jobs"][number];
type Group = SignalPerformanceT["performance"]["overall"];
type RuleSet = SignalRuleSetsT["ruleSets"][number];
type Rule = SignalRuleSetT["rules"][number];
type Track = SignalTrackRecordsT["channels"][number];

const JOB_STATE: Record<Job["state"], { text: string; tone: Tone }> = {
  REQUESTED: { text: "Waiting to start", tone: "info" }, RUNNING: { text: "Importing", tone: "info" }, WAITING_FLOOD: { text: "Paused by Telegram", tone: "warn" },
  DONE: { text: "Finished", tone: "ok" }, FAILED: { text: "Failed", tone: "bad" }, CANCELLED: { text: "Cancelled", tone: "off" },
};
const ACTIVE_JOB = new Set<Job["state"]>(["REQUESTED", "RUNNING", "WAITING_FLOOD"]);
const RELIABILITY: Record<Group["reliability"], { text: string; tone: Tone }> = { INSUFFICIENT: { text: "Too few trades", tone: "off" }, LOW: { text: "Low", tone: "warn" }, MEDIUM: { text: "Medium", tone: "info" }, HIGH: { text: "High", tone: "ok" } };
const SET_STATE: Record<RuleSet["state"], { text: string; tone: Tone }> = { PROPOSED: { text: "Proposed", tone: "info" }, ACTIVE: { text: "Active: used by the scanner", tone: "ok" }, RETIRED: { text: "Retired", tone: "off" } };
const DIMENSION: Record<SignalPerformanceDimension, string> = {
  channel: "Channel", instrumentType: "Instrument type", setup: "Setup", timeOfDay: "Time of day", rewardRisk: "Reward : risk", holding: "Holding time", direction: "Direction", underlying: "Underlying",
};
const REJECTION: Record<string, string> = {
  TRAIN_EXPECTANCY_BELOW_MINIMUM: "Average result on the training calls is below the minimum.", TRAIN_LOWER_BOUND_NOT_POSITIVE: "Not reliably above zero on the training calls.",
  WALK_FORWARD_INCONSISTENT: "Did not hold up across the training periods.", HOLDOUT_SAMPLE_BELOW_MINIMUM: "Too few held-out calls to confirm it.",
  HOLDOUT_EXPECTANCY_NOT_POSITIVE: "Lost money on the held-out calls.", HOLDOUT_DEGRADED: "Much weaker on the held-out calls than in training.",
};
const REASON: Record<string, string> = {
  telegram_not_signed_in: "The owner's Telegram account is not signed in to the capture client, so the history cannot be read. Nothing was started.",
  capture_offline: "The capture client has not reported in the last 3 minutes, so nothing was started.",
  channel_not_verified: "Verify the channel first: the capture client must have confirmed it can read it.",
  not_a_signal_channel: "Only a signal channel's history is imported for learning.",
  active_job_exists: "An import of this channel is already running. Cancel it first or wait for it.",
  not_active: "This has already finished, so nothing changed.",
  owner_only: "Only the platform owner decides which learned rules the scanner uses.",
  no_validated_rules: "This rule set has no validated rule, so there is nothing for the scanner to use.",
  not_proposed: "Only a proposed rule set can be activated.",
  no_market_data_source: "No market-data source is connected for you on this server. Only the feed owner's read-only Kite connection can fetch index bars.",
  no_licensed_market_feed_for_this_account: "Market data is licensed to another administrator, so only that administrator can fetch it.",
  bad_note: "Say why in 10 to 300 characters.",
  evaluation_sample_too_small: "Too few calls after the profile period to measure the playbook: at least 30 resolved calls are needed.",
  drift_detected: "The channel's recent results drifted away from its earlier ones, so the playbook is not used.",
  not_evaluated: "The playbook has no out-of-sample evaluation yet.",
  evaluation_not_out_of_sample: "The evaluation is not out of sample.",
  stale_version: "The channel's playbook changed since this page was loaded. Nothing was written. Reload and try again.",
  more_than_one_playbook: "This channel has more than one playbook, so which one applies is not known.",
  idempotency_key_reused: "This request was already used for another channel. Close the dialog and try again.",
  no_history: "There is no imported history for this channel.",
};
/** A refusal in plain words: the known reason codes, else the server's own message. */
function refusal(e: unknown): string {
  if (!(e instanceof ApiError)) return "The request could not be completed. Reload to see the current state.";
  const known = e.reasons.map((r) => REASON[r]).filter((x): x is string => !!x);
  if (known.length) return known.join(" ");
  if (e.status === 403) return "You are not permitted to do this.";
  return e.message ? `${e.message.charAt(0).toUpperCase()}${e.message.slice(1)}.` : "The request was refused.";
}
const pct = (v: number | null | undefined): string => (v === null || v === undefined ? "—" : `${(v * 100).toFixed(0)}%`);
const r2 = (v: number | null | undefined): string => (v === null || v === undefined ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}R`);
const when = (v: string | null | undefined): string => (v ? formatIst(v) : "—");
const missing = (q: { isLoading: boolean }): string => (q.isLoading ? "Loading…" : "Could not be read");

export function SignalHistoryScreen() {
  return (
    <ConsolePage path="/admin/signal-history" title="Signal history" back={{ href: "/account", label: "Settings" }}
      purpose="Import a year or two of a signal channel's calls, see how they actually did, and learn which patterns held up on calls the learner never saw. Research only: nothing here places or sends a trade."
      meta={<Badge tone="info">Research only</Badge>}>
      <Imports />
      <Performance />
      <TrackRecords />
      <MarketData />
      <Rules />
    </ConsolePage>
  );
}

/* ── 1. imports ──────────────────────────────────────────────────────────── */

function Imports() {
  const q = useSignalImports(), ch = useTelegramChannels(), cancel = useCancelSignalImport(), [stop, setStop] = useState<Job | null>(null);
  const d = q.data, jobs = d?.jobs ?? null, signedIn = d ? d.capture.authorizationState === "READY" : null;
  const name = (id: string): string => { const c = ch.data?.channels.find((x) => x.id === id); return c ? c.title ?? (c.username ? `@${c.username}` : c.chatId ?? "Channel") : "Channel"; };
  return (<>
    <Summary label="Imports at a glance">
      <Fig label="Telegram account" value={d ? (signedIn ? "Signed in" : "Not signed in") : null} missing={missing(q)} sub={d?.capture.lastSeenAt ? `capture client last seen ${formatIst(d.capture.lastSeenAt)}` : "the capture client has not reported"} tone={signedIn ? "ok" : "warn"} testId="kpi-sh-telegram" />
      <Fig label="Imports running" value={jobs ? String(jobs.filter((j) => ACTIVE_JOB.has(j.state)).length) : null} missing={missing(q)} sub="checked every 15 seconds while one runs" tone="info" />
      <Fig label="Messages imported" value={jobs ? String(jobs.reduce((n, j) => n + j.messagesImported, 0)) : null} missing={missing(q)} sub="across every import listed" tone="off" />
      <Fig label="Longest range" value={d ? `${d.limits.maxDays} days` : null} missing={missing(q)} sub={d ? `up to ${d.limits.maxMessages} messages per import` : undefined} tone="off" />
    </Summary>
    {d && !signedIn && <div data-testid="sh-telegram-banner"><Notice tone="warn" title="Telegram is not signed in.">
      The owner&apos;s Telegram account must be signed in to the capture client before history can be read. The owner does this once, in their own terminal on the server (<code>main.py login</code>); TWINS never signs in by itself. Until then a new import is refused.
    </Notice></div>}
    {d && d.capture.floodWaitUntil && <Notice tone="warn" title="Paused by Telegram.">Telegram asked the client to wait until {formatIst(d.capture.floodWaitUntil)}. Imports resume from where they stopped.</Notice>}
    <StartImport />
    <Report title="Imports" testId="sh-imports" note="Each import reads a channel's history page by page, newest first, and resumes where it stopped. What was imported stays when an import is cancelled.">
      <Region q={q} what="the imports">{(x) => <Table caption="Signal channel imports" rows={x.jobs} rowKey={(j) => j.id} preview={null}
        empty={<Empty title="No import yet">Start one above: choose a verified signal channel and one or two years.</Empty>} columns={[
          { key: "c", header: "Channel", render: (j) => <span className="strong">{name(j.channelId)}</span> },
          { key: "s", header: "State", render: (j) => <Badge tone={JOB_STATE[j.state].tone}>{JOB_STATE[j.state].text}</Badge>, sort: (j) => j.state },
          { key: "p", header: "Progress", num: true, render: (j) => <span data-testid="sh-progress">{pct(j.progress)}</span>, sort: (j) => j.progress },
          { key: "m", header: "Messages", num: true, render: (j) => `${j.messagesImported} of ${j.messagesRead} read`, sort: (j) => j.messagesImported },
          { key: "o", header: "Oldest reached", render: (j) => <span className="num">{when(j.oldestReachedAt)}</span> },
          { key: "f", header: "Telegram wait", render: (j) => (j.floodWaitUntil ? <span className="num">until {formatIst(j.floodWaitUntil)}</span> : "—") },
          { key: "e", header: "Errors", render: (j) => (j.lastErrorCode ? <span className="small">{words(j.lastErrorCode)}{j.errors.length > 1 ? ` (+${j.errors.length - 1})` : ""}</span> : j.errors.length ? String(j.errors.length) : "None") },
          { key: "r", header: "Range", render: (j) => <span className="small muted">{formatIst(j.rangeFrom)} – {formatIst(j.rangeTo)}</span> },
          { key: "x", header: "", render: (j) => (ACTIVE_JOB.has(j.state) ? <Button size="sm" onClick={() => { cancel.reset(); setStop(j); }} aria-label={`Cancel the import of ${name(j.channelId)}`}>Cancel</Button> : null) },
        ]} />}</Region>
    </Report>
    <Dialog open={!!stop} title="Cancel this import?" onClose={() => setStop(null)}
      actions={<><Button onClick={() => setStop(null)}>Back</Button><Button variant="danger" disabled={cancel.isPending} onClick={() => stop && cancel.mutate({ id: stop.id }, { onSuccess: () => setStop(null) })}>{cancel.isPending ? "Cancelling…" : "Cancel import"}</Button></>}>
      <p>The import of <b>{stop ? name(stop.channelId) : ""}</b> stops. The {stop?.messagesImported ?? 0} messages already imported stay.</p>
      {cancel.error && <p className="error-text" role="alert">{refusal(cancel.error)}</p>}
    </Dialog>
  </>);
}

function StartImport() {
  const ch = useTelegramChannels(), start = useStartSignalImport(), [channelId, setChannelId] = useState(""), [days, setDays] = useState("365"), [open, setOpen] = useState(false), [done, setDone] = useState<string | null>(null);
  const usable = (ch.data?.channels ?? []).filter((c) => c.purpose === "SIGNAL" && (c.state === "ACTIVE" || c.state === "PAUSED") && c.chatId);
  const label = (id: string): string => { const c = usable.find((x) => x.id === id); return c ? c.title ?? (c.username ? `@${c.username}` : c.chatId ?? "Channel") : ""; };
  const picked = usable.some((c) => c.id === channelId) ? channelId : "", n = days === "730" ? 730 : 365;
  return (
    <Card title="Start an import">
      <div className="stack">
        <p className="small muted">Only a verified signal channel can be imported. The import runs in the background through the capture client and can be cancelled at any time.</p>
        {done && <p role="status" className="small" data-testid="sh-import-done">{done}</p>}
        {ch.data && usable.length === 0 ? <Notice title="No verified signal channel.">Add a signal channel on <Link href="/integrations">Connections</Link> and wait for it to be verified.</Notice> :
          <div className="grid grid-2">
            <SelectField id="sh-channel" label="Signal channel" value={picked} onChange={(e) => setChannelId(e.target.value)} options={[{ value: "", label: ch.isLoading ? "Loading…" : "Choose a channel" }, ...usable.map((c) => ({ value: c.id, label: label(c.id) }))]} />
            <SelectField id="sh-range" label="How far back" value={days} onChange={(e) => setDays(e.target.value)} options={[{ value: "365", label: "1 year" }, { value: "730", label: "2 years" }]} />
          </div>}
        <div className="row"><Button variant="primary" disabled={!picked || start.isPending} onClick={() => { start.reset(); setOpen(true); }}>Start import</Button></div>
      </div>
      <Dialog open={open} title="Start this import?" onClose={() => setOpen(false)}
        actions={<><Button onClick={() => setOpen(false)}>Back</Button><Button variant="primary" disabled={!picked || start.isPending} onClick={() => start.mutate({ channelId: picked, days: n }, { onSuccess: () => { setOpen(false); setDone(`Import of ${label(picked)} requested. It appears below and updates by itself.`); } })}>{start.isPending ? "Starting…" : "Start import"}</Button></>}>
        <p>TWINS reads the last <b>{n === 730 ? "2 years" : "1 year"}</b> of <b>{label(picked)}</b> into the research archive. Imported messages never become live signals, decisions or trades.</p>
        {start.error && <p className="error-text" role="alert">{refusal(start.error)}</p>}
      </Dialog>
    </Card>
  );
}

/* ── 2. evaluate and performance ─────────────────────────────────────────── */

function Performance() {
  const [dim, setDim] = useState<SignalPerformanceDimension>("channel"), q = useSignalPerformance({ dimension: dim }), ev = useEvaluateSignalHistory(), [open, setOpen] = useState(false), [done, setDone] = useState<string | null>(null);
  const p = q.data?.performance, o = p?.overall;
  return (
    <Report title="How the calls did" testId="sh-performance" note="Each decoded call scored on stored price bars, net of costs. A call without price data waits and names the series it needs; no price is ever estimated. History, not a forecast."
      aside={<Button variant="primary" onClick={() => { ev.reset(); setOpen(true); }} disabled={ev.isPending}>Evaluate</Button>}>
      <div className="cs-pad stack">
        {done && <p role="status" className="small" data-testid="sh-evaluate-done">{done}</p>}
        <Summary label="All calls">
          <Fig label="Calls traded" value={o ? `${o.traded} of ${o.calls}` : null} missing={missing(q)} sub={o ? `${o.notTraded} never reached the entry` : undefined} tone="info" />
          <Fig label="Won" value={o ? pct(o.winRate) : null} missing={missing(q)} sub={o?.winRateInterval ? `95% range ${pct(o.winRateInterval.lower)} – ${pct(o.winRateInterval.upper)}` : "too few trades for a range"} tone="off" />
          <Fig label="Average result" value={o ? r2(o.expectancyR) : null} missing={missing(q)} sub={p ? `per trade, after ${p.costPerTradeR}R costs` : undefined} tone={o && o.expectancyR !== null && o.expectancyR > 0 ? "ok" : "off"} />
          <Fig label="Reliability" value={o ? RELIABILITY[o.reliability].text : null} missing={missing(q)} sub={o ? `sample of ${o.sampleSize}` : undefined} tone={o ? RELIABILITY[o.reliability].tone : "off"} />
        </Summary>
        <Chips label="Break down by" value={dim} onChange={setDim} items={SIGNAL_PERFORMANCE_DIMENSIONS.map((x) => ({ id: x, label: DIMENSION[x] }))} />
        <Region q={q} what="the performance">{(x) => <GroupTable rows={x.performance.dimensions[dim] ?? []} caption={`Performance by ${DIMENSION[dim].toLowerCase()}`} />}</Region>
        {p && p.waitingFor.length > 0 && <p className="small muted">Waiting for price data: {p.waitingFor.slice(0, 5).map((w) => `${w.need} (${w.count})`).join(", ")}{p.waitingFor.length > 5 ? ", …" : ""}. See Market data below.</p>}
        {p && p.notes.length > 0 && <ul className="bullets small muted">{p.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      </div>
      <Dialog open={open} title="Evaluate the imported calls?" onClose={() => setOpen(false)}
        actions={<><Button onClick={() => setOpen(false)}>Back</Button><Button variant="primary" disabled={ev.isPending} onClick={() => ev.mutate({}, { onSuccess: (r) => { setOpen(false); setDone(`Evaluated ${r.report.calls} calls from ${r.report.messages} messages: ${r.report.inserted} new, ${r.report.updated} completed. ${r.note}`); } })}>{ev.isPending ? "Evaluating…" : "Evaluate"}</Button></>}>
        <p>TWINS decodes every imported message into calls and scores each one on the stored price bars. Results already scored never change. Nothing is traded.</p>
        {ev.error && <p className="error-text" role="alert">{refusal(ev.error)}</p>}
      </Dialog>
    </Report>
  );
}

function GroupTable({ rows, caption }: { rows: Group[]; caption: string }) {
  return <Table caption={caption} rows={rows} rowKey={(g) => g.value} empty={<Empty title="Nothing scored yet">Import a channel, then press Evaluate.</Empty>} columns={[
    { key: "v", header: "Group", render: (g) => <span className="strong">{words(g.value)}</span>, sort: (g) => g.value },
    { key: "t", header: "Traded", num: true, render: (g) => `${g.traded} of ${g.calls}`, sort: (g) => g.traded },
    { key: "w", header: "Won", num: true, render: (g) => `${g.wins} (${pct(g.winRate)})`, sort: (g) => g.winRate },
    { key: "e", header: "Average result", num: true, render: (g) => r2(g.expectancyR), sort: (g) => g.expectancyR },
    { key: "pf", header: "Profit factor", num: true, render: (g) => (g.profitFactor === null ? "—" : g.profitFactor.toFixed(2)), sort: (g) => g.profitFactor },
    { key: "n", header: "Sample", num: true, render: (g) => g.sampleSize, sort: (g) => g.sampleSize },
    { key: "r", header: "Reliability", render: (g) => <Badge tone={RELIABILITY[g.reliability].tone}>{RELIABILITY[g.reliability].text}</Badge>, sort: (g) => g.reliability },
  ]} />;
}

/* ── 2b. channel track records and measured playbooks ───────────────────── */

const TIER: Record<Track["trust"]["tier"], { text: string; tone: Tone }> = {
  A: { text: "A · high trust", tone: "ok" }, B: { text: "B · moderate trust", tone: "info" }, C: { text: "C · low trust", tone: "warn" }, D: { text: "D · untrusted", tone: "bad" }, UNKNOWN: { text: "Not enough history", tone: "off" },
};
const channelName = (c: Track): string => c.title ?? c.channel;

function TrackRecords() {
  const q = useSignalTrackRecords(), rebuild = useRebuildTrackRecord(), prof = useAccountProfile(), owner = prof.data?.superAdmin === true;
  const [rb, setRb] = useState<Track | null>(null), [use, setUse] = useState<Track | null>(null), [done, setDone] = useState<string | null>(null);
  return (
    <Report title="Channel track records" testId="sh-track-records" note="What research reads for a live signal from each channel: its trust tier from the evaluated calls (only calls resolved before the signal count), the number of calls behind it, and the channel playbook in use. Rebuilt after every evaluation.">
      <div className="cs-pad stack">
        {done && <p role="status" className="small" data-testid="sh-track-done">{done}</p>}
        <Region q={q} what="the track records">{(d) => (<>
          <Table caption="Channel track records" rows={d.channels} rowKey={(c) => c.channel}
            empty={<Empty title="No imported channel yet">Import a channel and press Evaluate: its track record is built from the evaluated calls.</Empty>} columns={[
              { key: "c", header: "Channel", render: (c) => <span className="strong">{channelName(c)}</span>, sort: (c) => channelName(c) },
              { key: "t", header: "Trust tier", render: (c) => <Badge tone={TIER[c.trust.tier].tone}>{TIER[c.trust.tier].text}</Badge>, sort: (c) => c.trust.tier },
              { key: "n", header: "Calls behind it", num: true, render: (c) => <span data-testid="sh-track-sample">{c.trust.evaluable ?? 0}</span>, sort: (c) => c.trust.evaluable ?? 0 },
              { key: "a", header: "As of", render: (c) => <span className="num">{when(c.trust.asOf)}</span> },
              { key: "p", header: "Playbook in use", render: (c) => (c.playbook.active
                ? <span className="small" data-testid="sh-track-playbook">Measured playbook, version {c.playbook.active.version}: {c.playbook.active.resolved} calls, {r2(c.playbook.active.avgR)} each</span>
                : <span className="small muted" data-testid="sh-track-playbook">None</span>) },
              { key: "x", header: "", render: (c) => (
                <div className="row">
                  <Button size="sm" onClick={() => { rebuild.reset(); setRb(c); }}>Rebuild track record</Button>
                  {owner && <Button size="sm" variant="approve" onClick={() => setUse(c)}>Use this channel&apos;s measured playbook</Button>}
                </div>) },
            ]} />
          <p className="small muted">A tier needs at least {d.minimumSample} evaluated calls; with fewer, research treats the channel with caution and its signals are not released automatically. A measured playbook needs at least {d.minimumPlaybookResolved} resolved calls it was not built from.</p>
          {d.notes.length > 0 && <ul className="bullets small muted">{d.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
          {!owner && <Notice title="Read only.">{prof.isLoading ? "Checking your access…" : "Only the platform owner decides whether a channel's measured playbook is used, because it changes the strength of that channel's signals for every trader."}</Notice>}
        </>)}</Region>
      </div>
      <Dialog open={!!rb} title="Rebuild this track record?" onClose={() => setRb(null)}
        actions={<><Button onClick={() => setRb(null)}>Back</Button><Button variant="primary" disabled={rebuild.isPending} onClick={() => rb && rebuild.mutate({ channel: rb.channel }, { onSuccess: (r) => { setRb(null); const t = r.trackRecords[0]; setDone(t ? `Track record of ${channelName(rb)} rebuilt: ${TIER[t.tier].text}, ${t.evaluable ?? 0} calls behind it.` : `Nothing to rebuild for ${channelName(rb)}.`); } })}>{rebuild.isPending ? "Rebuilding…" : "Rebuild"}</Button></>}>
        <p>TWINS scores <b>{rb ? channelName(rb) : ""}</b>&apos;s evaluated calls on the stored price bars again and rebuilds the trust tier research reads for its live signals. Nothing is traded; results already recorded stay on record.</p>
        {rebuild.error && <p className="error-text" role="alert">{refusal(rebuild.error)}</p>}
      </Dialog>
      {use && <UsePlaybookDialog row={use} onClose={() => setUse(null)} onDone={(m) => { setUse(null); setDone(m); }} />}
    </Report>
  );
}

function UsePlaybookDialog({ row, onClose, onDone }: { row: Track; onClose: () => void; onDone: (m: string) => void }) {
  const act = useActivateMeasuredPlaybook(), [note, setNote] = useState(""), [key] = useState(newIdempotencyKey);
  const okNote = note.trim().length >= 10 && note.trim().length <= 300, m = row.measured, blocked = m.refusals.map((r) => REASON[r] ?? words(r));
  return (
    <Dialog open title="Use this channel's measured playbook?" onClose={onClose}
      actions={<><Button onClick={onClose}>Back</Button><Button variant="approve" disabled={!okNote || blocked.length > 0 || act.isPending} onClick={() => act.mutate({ channel: row.channel, expectedVersion: row.playbook.latestVersion, idempotencyKey: key, note: note.trim() }, { onSuccess: (r) => onDone(`${channelName(row)} now uses its measured playbook, version ${r.playbook.version} (${r.evaluation.resolved} calls, ${r2(r.evaluation.avgR)} each). ${r.note}`) })}>{act.isPending ? "Saving…" : "Use the playbook"}</Button></>}>
      <p>The playbook describes <b>{channelName(row)}</b>&apos;s style from its oldest {m.profileCalls} evaluated calls and is measured on the <b>{m.resolvedOutOfSample}</b> later calls it was not built from: {r2(m.avgR)} per call after costs, {pct(m.winRate)} won.</p>
      <p><b>This changes signal strength.</b> From now on the strength of this channel&apos;s signals includes that measured result, which can lift a signal over the automatic-release threshold of 75 so it reaches traders without an administrator. Research, the stop-loss check, risk, the release gate and each trader&apos;s own rules still apply.{row.playbook.active ? ` Version ${row.playbook.active.version} in use now is retired.` : ""}</p>
      {blocked.length > 0 && <p className="error-text" role="alert">{blocked.join(" ")}</p>}
      <TextArea id="sh-playbook-note" label="Why (10 to 300 characters)" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      {act.error && <p className="error-text" role="alert">{refusal(act.error)}</p>}
    </Dialog>
  );
}

/* ── 3. market data ──────────────────────────────────────────────────────── */

function MarketData() {
  const q = useSignalMarketData(), fetchBars = useFetchSignalMarketData(), upload = useUploadSignalBars(), [open, setOpen] = useState(false), [done, setDone] = useState<string | null>(null);
  const [file, setFile] = useState<{ name: string; dataset: UploadSignalBarsT["dataset"] } | null>(null), [fileError, setFileError] = useState<string | null>(null);
  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    setFile(null); setFileError(null); upload.reset();
    const f = e.target.files?.[0]; if (!f) return;
    if (f.size > 11_500_000) { setFileError("The file is larger than 11.5 MB. Split it into smaller files."); return; }
    try {
      const doc = JSON.parse(await f.text()) as unknown, ds = doc && typeof doc === "object" && "dataset" in doc ? (doc as { dataset: unknown }).dataset : doc;
      if (!ds || typeof ds !== "object" || (ds as { format?: unknown }).format !== "twins-historical-bars-v1") { setFileError("This is not a twins-historical-bars-v1 file."); return; }
      setFile({ name: f.name, dataset: ds as UploadSignalBarsT["dataset"] });
    } catch { setFileError("The file could not be read as JSON."); }
  };
  return (
    <Report title="Market data" testId="sh-market-data" note="The price series the waiting calls need. Index bars come from the feed owner's read-only Kite connection; option premiums of expired contracts come only from a file you upload."
      aside={<Button onClick={() => { fetchBars.reset(); setOpen(true); }} disabled={fetchBars.isPending}>Fetch from Kite</Button>}>
      <div className="cs-pad stack">
        {done && <p role="status" className="small" data-testid="sh-market-done">{done}</p>}
        <Region q={q} what="the market data needs">{(d) => (<>
          <Table caption="Series the waiting calls need" rows={d.needs} rowKey={(n) => `${n.label}-${n.from}`} empty={<Empty title="Nothing is waiting for price data" />} columns={[
            { key: "l", header: "Series", render: (n) => <span className="strong">{n.label}</span> },
            { key: "c", header: "Calls waiting", num: true, render: (n) => n.calls, sort: (n) => n.calls },
            { key: "r", header: "Range", render: (n) => <span className="small muted">{formatIst(n.from)} – {formatIst(n.to)}</span> },
            { key: "s", header: "Where from", render: (n) => (n.source === "KITE_READONLY" ? "Fetch from Kite" : "Upload a file") },
          ]} />
          <Table caption="Stored series" rows={d.series} rowKey={(s) => s.id} empty={<Empty title="No series stored yet" />} columns={[
            { key: "y", header: "Series", render: (s) => <span className="strong">{s.symbol}{s.strike !== null ? ` ${s.strike}${s.optionType ? ` ${s.optionType}` : ""}` : ""}{s.expiry ? ` · ${s.expiry}` : ""}</span> },
            { key: "b", header: "Bars", num: true, render: (s) => s.bars, sort: (s) => s.bars },
            { key: "f", header: "From", render: (s) => <span className="num">{when(s.firstBarAt)}</span> }, { key: "t", header: "To", render: (s) => <span className="num">{when(s.lastBarAt)}</span> },
            { key: "o", header: "Source", render: (s) => (s.source === "KITE_READONLY" ? "Kite (read-only)" : s.source === "FILE_UPLOAD" ? "Uploaded file" : <Badge tone="warn">Test data</Badge>) },
          ]} />
          {d.notes.length > 0 && <ul className="bullets small muted">{d.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
        </>)}</Region>
        <Field id="sh-upload" label="Upload a price file (twins-historical-bars-v1, JSON)" hint="Bars are stored as given and never repaired, interpolated or overwritten. A repeated bar is ignored." error={fileError}>
          <input id="sh-upload" type="file" accept=".json,application/json" onChange={(e) => void pick(e)} />
        </Field>
        {file && <div className="row"><span className="small">{file.name}: {file.dataset.series.length} series</span><Button variant="primary" disabled={upload.isPending} onClick={() => upload.mutate({ dataset: file.dataset }, { onSuccess: (r) => { setFile(null); setDone(`Uploaded: ${r.stored.map((s) => `${s.symbol} ${s.inserted} new, ${s.ignored} repeated${s.rejected ? `, ${s.rejected} refused` : ""}`).join("; ")}. Press Evaluate to score the calls that were waiting.`); } })}>{upload.isPending ? "Uploading…" : "Upload"}</Button></div>}
        {upload.error && <p className="error-text" role="alert">{refusal(upload.error)}</p>}
      </div>
      <Dialog open={open} title="Fetch index bars from Kite?" onClose={() => setOpen(false)}
        actions={<><Button onClick={() => setOpen(false)}>Back</Button><Button variant="primary" disabled={fetchBars.isPending} onClick={() => fetchBars.mutate({}, { onSuccess: (r) => { setOpen(false); setDone(`Fetched: ${r.report.stored} bars stored, ${r.report.ignored} already held${r.report.failed.length ? `, ${r.report.failed.length} series failed` : ""}.`); } })}>{fetchBars.isPending ? "Fetching…" : "Fetch"}</Button></>}>
        <p>Only the feed owner can do this, through their own read-only Kite connection, signed in today. It reads the index bars (NIFTY, BANKNIFTY, SENSEX) the waiting calls need: at most 12 requests. Kite has no history for expired option contracts.</p>
        {fetchBars.error && <p className="error-text" role="alert">{refusal(fetchBars.error)}</p>}
      </Dialog>
    </Report>
  );
}

/* ── 4. learned rules ────────────────────────────────────────────────────── */

function Rules() {
  const q = useSignalRuleSets(), learn = useLearnSignalRules(), prof = useAccountProfile(), owner = prof.data?.superAdmin === true;
  const [open, setOpen] = useState(false), [done, setDone] = useState<string | null>(null), [sel, setSel] = useState<string | null>(null);
  const sets = q.data?.ruleSets ?? [], shown = sel ?? sets[0]?.id ?? null;
  return (
    <Report title="Learned rules" testId="sh-rules" note="A rule is a pattern of the calls (direction, entry style, time of day, reward : risk, underlying) that made money on the oldest 70% of calls AND on the newest 30%, which the learner never saw. A set is used by the scanner only after the platform owner activates it."
      aside={<Button variant="primary" onClick={() => { learn.reset(); setOpen(true); }} disabled={learn.isPending}>Learn</Button>}>
      <div className="cs-pad stack">
        {done && <p role="status" className="small" data-testid="sh-learn-done">{done}</p>}
        <StatusLine tone={q.data?.active ? "ok" : "off"}>{q.data ? (q.data.active ? `The scanner uses rule set version ${q.data.active.version} (${q.data.active.validatedRules} validated rule${q.data.active.validatedRules === 1 ? "" : "s"}).` : "No rule set is active: the scanner ranks setups without learned rules.") : q.isLoading ? "Reading the rule sets…" : "The rule sets could not be read."}</StatusLine>
        <Region q={q} what="the rule sets">{(d) => <Table caption="Rule set versions (a row shows its rules)" rows={d.ruleSets} rowKey={(s) => s.id} selected={shown} onOpen={(s) => setSel(s.id)}
          empty={<Empty title="No rule set yet">Import and evaluate a channel, then press Learn.</Empty>} columns={[
            { key: "v", header: "Version", num: true, render: (s) => s.version, sort: (s) => s.version },
            { key: "s", header: "State", render: (s) => <Badge tone={SET_STATE[s.state].tone}>{SET_STATE[s.state].text}</Badge> },
            { key: "n", header: "Validated rules", num: true, render: (s) => s.validatedRules },
            { key: "c", header: "Calls learned from", num: true, render: (s) => s.samples },
            { key: "t", header: "Training period", render: (s) => <span className="small muted">{when(s.trainFrom)} – {when(s.trainTo)}</span> },
            { key: "h", header: "Holdout period", render: (s) => <span className="small muted">{when(s.holdoutFrom)} – {when(s.holdoutTo)}</span> },
            { key: "a", header: "Made", render: (s) => <span className="num">{formatIst(s.createdAt)}</span> },
          ]} />}</Region>
        {shown && <RuleSetDetail id={shown} owner={owner} ownerKnown={!prof.isLoading} />}
      </div>
      <Dialog open={open} title="Learn a new rule set?" onClose={() => setOpen(false)}
        actions={<><Button onClick={() => setOpen(false)}>Back</Button><Button variant="primary" disabled={learn.isPending} onClick={() => learn.mutate({}, { onSuccess: (r) => { setOpen(false); if (r.ruleSet) setSel(r.ruleSet.id); setDone(r.status === "UNCHANGED" ? `Nothing new to learn: version ${r.ruleSet?.version ?? "—"} already covers these calls.` : `Rule set version ${r.ruleSet?.version ?? "—"} made: ${r.validated ?? 0} validated, ${r.rejected ?? 0} rejected. It is proposed; the scanner does not use it until the platform owner activates it.`); } })}>{learn.isPending ? "Learning…" : "Learn"}</Button></>}>
        <p>TWINS learns from the evaluated calls with the fixed safeguards (at least 30 training trades, a held-out newest 30%, consistency across periods). The new set is only proposed: nothing changes for the scanner until the platform owner activates it.</p>
        {learn.error && <p className="error-text" role="alert">{learn.error instanceof ApiError && learn.error.status === 409 && !learn.error.reasons.length ? "Not enough evaluated calls to learn from yet. Import more history and evaluate it first." : refusal(learn.error)}</p>}
      </Dialog>
    </Report>
  );
}

function RuleSetDetail({ id, owner, ownerKnown }: { id: string; owner: boolean; ownerKnown: boolean }) {
  const q = useSignalRuleSet(id), act = useActivateRuleSet(), ret = useRetireRuleSet(), [dlg, setDlg] = useState<"activate" | "retire" | null>(null), [note, setNote] = useState(""), [done, setDone] = useState<string | null>(null);
  const okNote = note.trim().length >= 10 && note.trim().length <= 300;
  return (
    <Region q={q} what="this rule set">{(d) => {
      const s = d.ruleSet, ok = d.rules.filter((r) => r.status === "VALIDATED"), bad = d.rules.filter((r) => r.status === "REJECTED");
      return (
        <Card title={`Rule set version ${s.version}`} testId="sh-rule-set" aside={<Badge tone={SET_STATE[s.state].tone}>{SET_STATE[s.state].text}</Badge>}>
          <div className="stack">
            {done && <p role="status" className="small">{done}</p>}
            <KeyValue rows={[
              ["Training calls", `${when(s.trainFrom)} – ${when(s.trainTo)}`], ["Held-out calls", `${when(s.holdoutFrom)} – ${when(s.holdoutTo)}`],
              ["Calls learned from", String(s.samples)], ["Rules", `${ok.length} validated, ${bad.length} rejected`], ["Method", s.algorithmVersion],
            ]} />
            <RuleTable rows={ok} caption="Validated rules" empty="No rule passed every safeguard." />
            <RuleTable rows={bad} caption="Rejected rules and why" empty="No rule was rejected." />
            {s.state !== "RETIRED" && (owner ? <div className="row">
              {s.state === "PROPOSED" && <Button variant="approve" disabled={s.validatedRules === 0} onClick={() => { act.reset(); setNote(""); setDlg("activate"); }}>Activate</Button>}
              <Button onClick={() => { ret.reset(); setDlg("retire"); }}>Retire</Button>
              {s.state === "PROPOSED" && s.validatedRules === 0 && <span className="small muted">A set without a validated rule cannot be activated.</span>}
            </div> : <Notice title="Read only.">{ownerKnown ? "Only the platform owner activates or retires a rule set, because the scanner's rules apply to every administrator's traders." : "Checking your access…"}</Notice>)}
          </div>
          <Dialog open={dlg === "activate"} title="Activate this rule set?" onClose={() => setDlg(null)}
            actions={<><Button onClick={() => setDlg(null)}>Back</Button><Button variant="approve" disabled={!okNote || act.isPending} onClick={() => act.mutate({ id: s.id, note: note.trim() }, { onSuccess: (r) => { setDlg(null); setDone(r.note); } })}>{act.isPending ? "Activating…" : "Activate"}</Button></>}>
            <p>From its next scan the opportunity scanner ranks up setups that match the <b>{s.validatedRules}</b> validated rule{s.validatedRules === 1 ? "" : "s"} of version {s.version}, and the previously active set is retired. A matching setup is still researched, risk-checked and released like any other. These rules describe the past; they do not predict.</p>
            <TextArea id="sh-activate-note" label="Why (10 to 300 characters)" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
            {act.error && <p className="error-text" role="alert">{refusal(act.error)}</p>}
          </Dialog>
          <Dialog open={dlg === "retire"} title="Retire this rule set?" onClose={() => setDlg(null)}
            actions={<><Button onClick={() => setDlg(null)}>Back</Button><Button variant="danger" disabled={ret.isPending} onClick={() => ret.mutate({ id: s.id }, { onSuccess: () => { setDlg(null); setDone(`Version ${s.version} is retired.`); } })}>{ret.isPending ? "Retiring…" : "Retire"}</Button></>}>
            <p>{s.state === "ACTIVE" ? "The scanner stops using these rules from its next scan." : "This proposed set will never be used."} The rules stay on record.</p>
            {ret.error && <p className="error-text" role="alert">{refusal(ret.error)}</p>}
          </Dialog>
        </Card>
      );
    }}</Region>
  );
}

function RuleTable({ rows, caption, empty }: { rows: Rule[]; caption: string; empty: string }) {
  const cond = (r: Rule): string => Object.entries(r.conditions).map(([k, v]) => `${words(k.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase())}: ${words(v)}`).join(" · ");
  return <Table caption={caption} rows={rows} rowKey={(r) => r.id} empty={<Empty title={empty} />} columns={[
    { key: "c", header: "When", render: (r) => <span className="strong">{cond(r)}</span> },
    { key: "t", header: "Training", render: (r) => <span className="small">{r.train.trades} trades · {pct(r.train.winRate)} won · {r2(r.train.expectancyR)}</span>, sort: (r) => r.train.expectancyR },
    { key: "h", header: "Held out", render: (r) => <span className="small">{r.holdout.trades} trades · {pct(r.holdout.winRate)} won · {r2(r.holdout.expectancyR)}</span>, sort: (r) => r.holdout.expectancyR },
    { key: "w", header: "Why", render: (r) => (r.status === "VALIDATED" ? <Badge tone="ok">Validated</Badge> : <span className="small muted">{r.reasons.map((x) => REJECTION[x] ?? words(x)).join(" ")}</span>) },
  ]} />;
}
