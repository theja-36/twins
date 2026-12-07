"use client";
/**
 * ADMIN · Market intelligence (paths /market, /channels, /quant/signals, /quant/knowledge, /admin/message-labels), each its own page:
 *  - /market: the causal regime of each series in the market feed, the IV term structure and one expiry of the option chain. Every number is the server's; a missing snapshot says so.
 *    These reads answer only the market-feed owner; anyone else sees "Not available to your role".
 *  - /channels: the Telegram channel registry (state, purpose, messages, claims), the capture client's state and each channel's capture health, with verify, pause and resume.
 *  - /quant/signals: imported channel histories (real, test or simulated, always labelled) and the replays scored on them.
 *  - /quant/knowledge: models learned from replayed histories; publishing one (with a reason) is what makes it reach the research agents.
 *  - /admin/message-labels: the blind labelling queue of a reproducible message sample, one message at a time, and how well the typing rules agree with people.
 * Every write is an existing hook, confirmed in a dialog that says what happens. Nothing here can place, size or approve a trade.
 * Each page opens with a row of key figures counted only from reads the page already makes (the market feed's snapshot, the channel registry, the parsing pipeline, the histories,
 * the models, the label samples); a figure that could not be read shows "—" and why. No figure contacts Telegram or a market-data provider.
 */
import { useState, type ReactNode } from "react";

import type { PublicUser } from "@twins/api-contracts";
import { useAdminDataSources } from "@/api/adminHooks";
import { useMarketRegime, useOptionChain, useTermStructure } from "@/api/providerHooks";
import { useTelegramChannels, useTelegramState, useTelegramVerify, type TelegramChannelT } from "@/api/telegramChannelHooks";
import { useChannels } from "@/api/hooks";
import { useTgPipeline } from "@/api/telegramIntelHooks";
import { useBuildKnowledge, useKnowledge, useKnowledgeDecision, useSignalReviews, useSignalSet, useSignalSets } from "@/api/quantIntelHooks";
import type { KnowledgeModelT, SignalSetT } from "@/api/quantIntelTypes";
import { quantError } from "@/api/quantHooks";
import { useLabelEvaluation, useLabelNext, useMessageLabels, useRecordLabel } from "@/api/messageLabelHooks";
import type { LabelNextT } from "@/api/messageLabelTypes";
import { ApiError } from "@/state/dataState";
import { formatIst, formatPrice, formatQty } from "@/lib/format";
import { Badge, Button, Card, Chips, Dialog, Empty, Freshness, KeyValue, Notice, Region, SelectField, Sheet, Table, TextField, type Tone } from "@/design/ui";
import { AreaTabs, ConsolePage, Fig, FilterBar, Summary } from "./console";
import { words } from "../shared/parts";

const SECTIONS = [{ path: "/market", label: "Market" }, { path: "/channels", label: "Channels" }, { path: "/quant/signals", label: "Signal intelligence" }, { path: "/quant/knowledge", label: "Knowledge" }, { path: "/admin/message-labels", label: "Message labels" }];
const TITLE: Record<string, [string, string]> = {
  "/market": ["Market intelligence", "What the market is doing right now (trend and volatility of each series, implied volatility, the option chain), read from the market feed's latest snapshot."],
  "/channels": ["Telegram channels", "The Telegram channels TWINS reads: whether capture is running, which channels deliver messages, and how many of their calls TWINS could read."],
  "/quant/signals": ["Signal intelligence", "Past channel histories, rebuilt into signals and replayed, to see how a channel's calls would have done."],
  "/quant/knowledge": ["Knowledge", "What the replayed histories teach, and which learned model the research agents may use."],
  "/admin/message-labels": ["Message labels", "People label sampled messages by hand, so TWINS can measure how well its rules read Telegram calls."],
};

export function MarketScreen({ user, path }: { user: PublicUser; path: string }) {
  const [title, sub] = TITLE[path] ?? TITLE["/market"] ?? ["Market intelligence", ""];
  return (
    <ConsolePage path={path} title={title} purpose={sub} meta={<Badge tone="info">Read-only</Badge>}
      tabs={<AreaTabs label="Market intelligence sections" role={user.role} current={path} items={SECTIONS.map((x) => ({ href: x.path, label: x.label }))} />}>
      {path === "/channels" ? <ChannelFigures /> : path === "/quant/signals" ? <SignalFigures /> : path === "/quant/knowledge" ? <KnowledgeFigures /> : path === "/admin/message-labels" ? <LabelFigures /> : <MarketFigures />}
      {path === "/channels" ? <Channels /> : path === "/quant/signals" ? <SignalIntel /> : path === "/quant/knowledge" ? <Knowledge /> : path === "/admin/message-labels" ? <Labels /> : <MarketView />}
    </ConsolePage>
  );
}

/* ── shared bits ─────────────────────────────────────────────────────────── */
const n2 = (v: number | null | undefined): string | null => (v === null || v === undefined ? null : v.toFixed(2));
const pct = (v: number | null | undefined): string | null => (v === null || v === undefined ? null : `${(v * 100).toFixed(1)}%`);
const count = (v: number | null | undefined): string => (v === null || v === undefined ? "—" : formatQty(v));
const PROV: Record<string, { text: string; tone: Tone }> = { REAL: { text: "Real", tone: "ok" }, FIXTURE: { text: "Test data", tone: "warn" }, SIMULATED: { text: "Simulated", tone: "warn" }, MIXED: { text: "Mixed", tone: "warn" } };
const Prov = ({ p }: { p: string }) => { const l = PROV[p] ?? { text: words(p), tone: "off" as Tone }; return <Badge tone={l.tone}>{l.text}</Badge>; };
const Refusal = ({ e, as }: { e: unknown; as: (e: unknown) => { title: string; detail: string } }) => { if (!e) return null; const x = as(e); return <p role="alert" className="error-text"><b>{x.title}.</b> {x.detail}</p>; };
const plain = (e: unknown): { title: string; detail: string } => {
  if (!(e instanceof ApiError)) return { title: "Something went wrong", detail: "The request could not be completed. Reload to see the current state." };
  const why = e.reasons.map(words).join(". ");
  if (e.status === 409) return { title: "Not possible right now", detail: why || "The current state does not allow this." };
  if (e.status === 422) return { title: "Check your input", detail: why || "The request was refused as invalid." };
  if (e.status === 404) return { title: "Not found", detail: "This item no longer exists." };
  if (e.status === 403) return { title: "Not allowed", detail: why || "Your account may not do this." };
  if (e.status === 503) return { title: "Not available right now", detail: why || "Nothing was changed. Try again shortly." };
  return { title: "Request failed", detail: why || e.message || "Nothing was changed." };
};
function Confirm({ title, children, label, variant = "primary", busy, disabled, error, as = plain, onConfirm, onClose }: { title: string; children: ReactNode; label: string; variant?: "primary" | "danger" | "approve"; busy: boolean; disabled?: boolean; error: unknown; as?: (e: unknown) => { title: string; detail: string }; onConfirm: () => void; onClose: () => void }) {
  return (
    <Dialog open title={title} onClose={onClose} actions={<><Button onClick={onClose}>Cancel</Button><Button variant={variant} disabled={busy || disabled} onClick={onConfirm}>{busy ? "Working…" : label}</Button></>}>
      <div className="stack">{children}<Refusal e={error} as={as} /></div>
    </Dialog>
  );
}
const Done = ({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) => <Dialog open title={title} onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}><p>{children}</p></Dialog>;
type Q = { isLoading: boolean; error: unknown };
/** Why a figure has no value: still loading, not for this role, or the read failed. Never a number. */
const why = (q: Q): string => (q.isLoading ? "Loading…" : q.error instanceof ApiError && (q.error.status === 403 || q.error.status === 404) ? "Not available to your role" : "Could not be read");
const Purpose = ({ children }: { children: ReactNode }) => <p className="muted small">{children}</p>;

/* ── market: regime, term structure, option chain ────────────────────────── */
const REGIME: Record<string, { text: string; tone: Tone }> = { STRONG_UPTREND: { text: "Strong uptrend", tone: "ok" }, STRONG_DOWNTREND: { text: "Strong downtrend", tone: "bad" }, SIDEWAYS: { text: "Sideways", tone: "info" }, HIGH_VOLATILITY: { text: "High volatility", tone: "warn" }, LOW_VOLATILITY: { text: "Low volatility", tone: "info" }, UNCERTAIN: { text: "Uncertain", tone: "off" }, INSUFFICIENT_DATA: { text: "Not enough data", tone: "off" } };
const NO_SNAP: Record<string, string> = { NO_SNAPSHOT: "The market feed has no snapshot yet. It appears after the feed owner refreshes market data in Connections.", UNREADABLE: "The market feed's snapshot could not be read.", NOT_FOUND: "That expiry is not in the snapshot." };
const SHAPE: Record<string, { text: string; tone: Tone }> = { CONTANGO: { text: "Rising: later expiries priced higher", tone: "info" }, BACKWARDATION: { text: "Inverted: near expiry priced higher", tone: "warn" }, FLAT: { text: "Flat", tone: "info" }, HUMPED: { text: "Humped: middle expiry highest", tone: "info" } };
const IV_REASON: Record<string, string> = { EXPIRED_AT_SNAPSHOT: "Expired at the snapshot", NO_IMPLIED_VOLATILITY: "No implied volatility reported", NO_ATM_IV: "No at-the-money value" };
const SNAP_TEXT: Record<string, string> = { OK: "Snapshot read", NO_SNAPSHOT: "No snapshot yet", UNREADABLE: "Unreadable", NOT_FOUND: "Expiry not found" };

function MarketFigures() {
  const reg = useMarketRegime(), ts = useTermStructure(), ch = useOptionChain(null), r = reg.data, ok = r?.status === "OK" ? r.instruments : null;
  const trend = ok ? ok.filter((x) => x.regime === "STRONG_UPTREND" || x.regime === "STRONG_DOWNTREND").length : null, vol = ok ? ok.filter((x) => x.regime === "HIGH_VOLATILITY").length : null, thin = ok ? ok.filter((x) => x.regime === "INSUFFICIENT_DATA" || x.regime === "UNCERTAIN").length : null;
  const und = ts.data ? (ts.data.status === "OK" ? ts.data.underlyings : null) : null;
  return (
    <Summary label="Market at a glance">
      <Fig label="Market snapshot" value={r ? SNAP_TEXT[r.status] ?? words(r.status) : null} sub={r?.asOf ? `as of ${formatIst(r.asOf)}` : r ? "the feed owner refreshes it in Connections" : undefined} missing={why(reg)} tone={r ? (r.status === "OK" ? "ok" : "warn") : "off"} href="#regime" testId="kpi-market-snapshot" />
      <Fig label="Series trending" value={trend === null ? null : String(trend)} sub={ok ? `of ${ok.length} series · ${thin ?? 0} without a clear read` : undefined} missing={r && r.status !== "OK" ? NO_SNAP[r.status] ?? "No snapshot" : why(reg)} tone={trend ? "info" : "off"} href="#regime" />
      <Fig label="High volatility" value={vol === null ? null : String(vol)} sub="series in a high-volatility regime" missing={r && r.status !== "OK" ? "No snapshot" : why(reg)} tone={vol ? "warn" : "ok"} />
      <Fig label="Underlyings with IV" value={und ? String(und.length) : null} sub={und ? `${und.filter((u) => u.shape === "BACKWARDATION").length} inverted` : undefined} missing={ts.data && ts.data.status !== "OK" ? NO_SNAP[ts.data.status] ?? "No snapshot" : why(ts)} tone={und && und.length > 0 ? "info" : "off"} href="#term-structure" />
      <Fig label="Option expiries" value={ch.data ? String(ch.data.available.length) : null} sub="in the option-chain snapshot" missing={why(ch)} tone={ch.data && ch.data.available.length > 0 ? "info" : "off"} href="#option-chain" />
    </Summary>
  );
}

function MarketView() {
  const reg = useMarketRegime(), ts = useTermStructure();
  return (<>
    <Card title="Regime" id="regime" aside={reg.data?.asOf ? <Freshness at={reg.data.asOf} staleAfterSec={1800} badAfterSec={86_400} /> : undefined} flush>
      <div className="card-body"><Purpose>For each price series: is it trending, sideways or volatile, with the evidence (measured in ATRs, the series&apos; own typical move). Numbers are the server&apos;s.</Purpose></div>
      <Region q={reg} what="the market regime">{(d) => d.status !== "OK" ? <Empty title="No regime yet">{NO_SNAP[d.status]}</Empty> : (
        <Table caption="Regime of each series" rows={d.instruments} rowKey={(r) => `${r.instrument}-${r.intervalSeconds}`} preview={null} empty={<Empty title="No series in the snapshot" />} columns={[
          { key: "i", header: "Series", render: (r) => <span><span className="strong">{r.instrument}</span> <span className="faint xsmall">{r.intervalSeconds / 60} min · {r.bars} bars</span></span>, sort: (r) => r.instrument },
          { key: "r", header: "Regime", render: (r) => { const x = REGIME[r.regime] ?? { text: words(r.regime), tone: "off" as Tone }; return <Badge tone={x.tone}>{x.text}</Badge>; }, sort: (r) => r.regime },
          { key: "t", header: "Trend (ATR)", num: true, render: (r) => n2(r.evidence.trendAtr) ?? "—" }, { key: "s", header: "Slope (ATR)", num: true, render: (r) => n2(r.evidence.slopeAtr) ?? "—" },
          { key: "v", header: "Volatility percentile", num: true, render: (r) => n2(r.evidence.volPercentile) ?? "—" },
          { key: "p", header: "Last price", num: true, render: (r) => (r.lastPrice ? <span title={formatIst(r.lastPrice.asOf)}>{formatPrice(r.lastPrice.price)}</span> : "—") },
          { key: "a", header: "Last bar", render: (r) => (r.lastBarAt ? <Freshness at={r.lastBarAt} staleAfterSec={1800} badAfterSec={86_400} /> : "—") },
        ]} />
      )}</Region>
    </Card>
    <Card title="Implied volatility term structure" id="term-structure" aside={ts.data?.asOf ? <Freshness at={ts.data.asOf} staleAfterSec={1800} badAfterSec={86_400} /> : undefined}>
      <Purpose>How option prices expect volatility to change from the nearest expiry to later ones. An inverted shape usually means the market expects a near-term move.</Purpose>
      <Region q={ts} what="the term structure">{(d) => d.status !== "OK" ? <Empty title="No term structure yet">{NO_SNAP[d.status]}</Empty> : d.underlyings.length === 0 ? <Empty title="No underlying in the snapshot">Underlyings appear once the feed owner refreshes option data in Connections.</Empty> : (
        <div className="stack">{d.underlyings.map((u) => (
          <div key={u.underlying} className="stack">
            <div className="row"><span className="strong">{u.underlying}</span>{u.shape ? <Badge tone={SHAPE[u.shape]?.tone ?? "info"}>{SHAPE[u.shape]?.text ?? words(u.shape)}</Badge> : <Badge tone="off">No shape</Badge>}<span className="faint small">Underlying {u.underlyingPrice === null ? "not reported" : formatPrice(u.underlyingPrice)}{u.frontMinusBackPoints !== null ? ` · front minus back ${n2(u.frontMinusBackPoints)} points` : ""}</span></div>
            <Table caption={`${u.underlying} expiries`} rows={u.expiries} rowKey={(e) => e.expiry} preview={null} columns={[
              { key: "e", header: "Expiry", render: (e) => e.expiry }, { key: "d", header: "Days", num: true, render: (e) => n2(e.days) ?? "—" },
              { key: "i", header: "ATM IV", num: true, render: (e) => n2(e.atmIv) ?? <span className="faint">{e.reason ? IV_REASON[e.reason] ?? words(e.reason) : "—"}</span> },
              { key: "r", header: "Rows with IV", num: true, render: (e) => `${e.rowsWithIv} of ${e.rows}` },
            ]} />
            {u.notes.length > 0 && <p className="faint xsmall">{u.notes.map(words).join(" · ")}</p>}
          </div>
        ))}<p className="faint xsmall">Implied volatility as the provider reported it; TWINS does not model it.</p></div>
      )}</Region>
    </Card>
    <OptionChain />
  </>);
}

function OptionChain() {
  const [key, setKey] = useState<string | null>(null), q = useOptionChain(key);
  return (
    <Card title="Option chain" id="option-chain" aside={q.data?.asOf ? <Freshness at={q.data.asOf} staleAfterSec={1800} badAfterSec={86_400} /> : undefined}>
      <Purpose>One expiry at a time: open interest, volume and implied volatility at each strike, and where the largest call and put positions sit.</Purpose>
      <Region q={q} what="the option chain">{(d) => (d.status !== "OK" && d.available.length === 0) ? <Empty title="No option chain yet">{NO_SNAP[d.status]}</Empty> : (
        <div className="stack">
          <SelectField id="chain-key" label="Expiry" value={d.key ?? ""} onChange={(e) => setKey(e.target.value || null)} options={d.available.map((k) => ({ value: k, label: k.replace(/:/g, " · ") }))} />
          {d.status !== "OK" ? <Empty title="This expiry could not be shown">{NO_SNAP[d.status]}</Empty> : (<>
            {d.analytics && <Summary label="Chain analytics">
              <Fig label="Underlying" value={d.underlyingPrice === null ? null : formatPrice(d.underlyingPrice)} missing="Not reported" />
              <Fig label="Put-call ratio (OI)" value={n2(d.analytics.putCallRatioOpenInterest)} missing="Not enough data" />
              <Fig label="Max pain" value={d.analytics.maxPain ? formatPrice(d.analytics.maxPain.strike) : null} sub={d.analytics.maxPain?.distancePct !== null && d.analytics.maxPain ? `${n2(d.analytics.maxPain.distancePct)}% from the underlying` : undefined} missing="Not enough data" />
              <Fig label="ATM IV" value={n2(d.analytics.atmIv)} sub={d.analytics.atmStrike !== null ? `strike ${formatPrice(d.analytics.atmStrike)}` : undefined} missing="Not reported" />
              <Fig label="Expected move" value={d.analytics.expectedMovePct === null ? null : `${n2(d.analytics.expectedMovePct)}%`} missing="Not enough data" />
              <Fig label="Call wall / put wall" value={d.analytics.callWall || d.analytics.putWall ? `${d.analytics.callWall ? formatPrice(d.analytics.callWall.strike) : "—"} / ${d.analytics.putWall ? formatPrice(d.analytics.putWall.strike) : "—"}` : null} missing="Not enough data" />
            </Summary>}
            <Table caption="Option chain by strike" rows={d.rows} rowKey={(r) => String(r.strike)} preview={20} empty={<Empty title="No strike in this expiry" />} columns={[
              { key: "co", header: "Call OI", num: true, render: (r) => count(r.ce?.openInterest) }, { key: "cv", header: "Call volume", num: true, render: (r) => count(r.ce?.volume) }, { key: "ci", header: "Call IV", num: true, render: (r) => n2(r.ce?.iv) ?? "—" },
              { key: "k", header: "Strike", num: true, render: (r) => <span className="strong">{formatPrice(r.strike)}</span>, sort: (r) => r.strike },
              { key: "pi", header: "Put IV", num: true, render: (r) => n2(r.pe?.iv) ?? "—" }, { key: "pv", header: "Put volume", num: true, render: (r) => count(r.pe?.volume) }, { key: "po", header: "Put OI", num: true, render: (r) => count(r.pe?.openInterest) },
            ]} />
            {d.analytics && d.analytics.notes.length > 0 && <p className="faint xsmall">{d.analytics.notes.map(words).join(" · ")}</p>}
            {d.source && <p className="faint xsmall">Source: {d.source}. A dash means the provider did not report that value.</p>}
          </>)}
        </div>
      )}</Region>
    </Card>
  );
}

/* ── Telegram channels ───────────────────────────────────────────────────── */
const TG_STATE: Record<string, { text: string; tone: Tone }> = { PENDING_VERIFICATION: { text: "Waiting for verification", tone: "warn" }, ACTIVE: { text: "Active", tone: "ok" }, PAUSED: { text: "Paused", tone: "off" }, DISCONNECTED: { text: "Disconnected", tone: "off" }, ACCESS_DENIED: { text: "Access denied", tone: "bad" }, REMOVED: { text: "Removed", tone: "off" } };
const CAPTURE: Record<string, { text: string; tone: Tone }> = { CONNECTED: { text: "Capturing", tone: "ok" }, NOT_CONNECTED: { text: "Not connected", tone: "bad" }, WAITING_FOR_LOGIN: { text: "Waiting for sign-in", tone: "warn" }, FLOOD_WAIT: { text: "Rate-limited by Telegram", tone: "warn" }, LOGGED_OUT: { text: "Signed out", tone: "bad" }, ERROR: { text: "Error", tone: "bad" }, STALE: { text: "Stale", tone: "warn" } };
const chName = (c: TelegramChannelT): string => c.title ?? (c.username ? `@${c.username}` : c.chatId ?? "Unnamed channel");
type TgAct = { c: TelegramChannelT; a: "verify" | "pause" | "resume" };
const CH_TROUBLE = new Set(["PENDING_VERIFICATION", "ACCESS_DENIED"]);
/** The next step for a channel, in plain words; the matching button (Verify, Pause, Resume) sits in the same row. */
const CH_NEXT: Record<string, string> = { PENDING_VERIFICATION: "Press Verify so the capture client checks it can read the channel.", ACCESS_DENIED: "TWINS's Telegram account cannot read it: join the channel with that account, then Verify.", ACTIVE: "Nothing to do.", PAUSED: "Paused on purpose. Resume to read new messages.", DISCONNECTED: "Disconnected. Add it again in Connections to read it." };
const TIMELY: Record<string, { text: string; tone: Tone }> = { TIMELY: { text: "On time", tone: "ok" }, DELAYED: { text: "Arriving late", tone: "warn" }, NO_DATA: { text: "No data", tone: "off" } };

function ChannelFigures() {
  const q = useTelegramChannels(), ing = useAdminDataSources(), pipe = useTgPipeline(), d = q.data, tg = ing.data?.telegram, p = pipe.data;
  const cap = d ? CAPTURE[d.capture.status] ?? { text: words(d.capture.status), tone: "off" as Tone } : null, live = d ? d.channels.filter((c) => c.state !== "REMOVED") : null;
  const trouble = live ? live.filter((c) => CH_TROUBLE.has(c.state) || !!c.lastErrorCode).length : null, producing = live ? live.filter((c) => c.purpose === "SIGNAL" && c.stats.claimsParsed > 0).length : null, signal = live ? live.filter((c) => c.purpose === "SIGNAL").length : null;
  return (
    <Summary label="Telegram at a glance">
      <Fig label="Capture client" value={cap ? cap.text : null} sub={d ? (d.capture.lastSeenAt ? `last seen ${formatIst(d.capture.lastSeenAt)}` : "never seen") : undefined} missing={why(q)} tone={cap ? cap.tone : "off"} testId="kpi-tg-capture" />
      <Fig label="Channels followed" value={d ? String(d.limits.live) : null} sub={d ? `at most ${d.limits.maxChannels} · ${d.capture.channelsWatched} watched by the client` : undefined} missing={why(q)} tone={d && d.limits.live > 0 ? "ok" : "off"} href="#registry" />
      <Fig label="Messages, 24 h" value={tg && tg.available ? String(tg.messagesLast24h) : null} sub={tg && tg.available ? (tg.lastMessageAt ? `newest ${formatIst(tg.lastMessageAt)}` : "no message yet") : undefined} missing={tg && !tg.available ? "Could not be read" : why(ing)} tone={tg && tg.available ? (tg.messagesLast24h > 0 ? "ok" : "warn") : "off"} href="#capture-health" />
      <Fig label="Calls read" value={p ? `${p.claimsParsed} of ${p.claimsTotal}` : null} sub={p ? (p.oldestPendingMinutes !== null ? `oldest waiting ${count(p.oldestPendingMinutes)} min` : "none waiting") : undefined} missing={why(pipe)} tone={p ? (p.claimsTotal > 0 && p.claimsParsed === 0 ? "warn" : "info") : "off"} href="#how-read" />
      <Fig label="Channels producing calls" value={producing === null ? null : String(producing)} sub={signal === null ? undefined : `of ${signal} signal channel${signal === 1 ? "" : "s"} with at least one call read`} missing={why(q)} tone={producing ? "ok" : "off"} />
      <Fig label="Need attention" value={trouble === null ? null : String(trouble)} sub="not verified, access denied or reporting an error" missing={why(q)} tone={trouble === null ? "off" : trouble > 0 ? "warn" : "ok"} href="#registry" />
    </Summary>
  );
}

function Channels() {
  const q = useTelegramChannels(), health = useChannels(), pipe = useTgPipeline(), [act, setAct] = useState<TgAct | null>(null);
  return (<>
    <Region q={q} what="the Telegram channels">{(d) => { const cap = CAPTURE[d.capture.status] ?? { text: words(d.capture.status), tone: "off" as Tone }; return (<>
      {d.capture.status !== "CONNECTED" && <Notice tone={cap.tone === "bad" ? "bad" : "warn"} title={`Capture: ${cap.text}.`}>No new message is read until the capture client is signed in and running.{d.capture.lastErrorCode ? ` Last error: ${words(d.capture.lastErrorCode)}.` : ""}</Notice>}
      <Card title="Registry" id="registry" flush><div className="card-body"><Purpose>Every channel TWINS follows: whether it can be read, when it last sent a message, how many of its calls were read, and what to do next.</Purpose></div><Table caption="Telegram channels" rows={d.channels.filter((c) => c.state !== "REMOVED")} rowKey={(c) => c.id} empty={<Empty title="No channel yet">Channels added in Connections (Telegram, signal or news) appear here once the capture client starts reading them.</Empty>} columns={[
        { key: "n", header: "Channel", render: (c) => <span><span className="strong">{chName(c)}</span><br /><span className="faint xsmall">{c.purpose === "SIGNAL" ? "Signals" : "News"}{c.lastErrorCode ? ` · ${words(c.lastErrorCode)}` : ""}</span></span>, sort: (c) => chName(c) },
        { key: "s", header: "State", render: (c) => { const s = TG_STATE[c.state] ?? { text: words(c.state), tone: "off" as Tone }; return <Badge tone={s.tone}>{s.text}</Badge>; }, sort: (c) => c.state },
        { key: "m", header: "Messages", num: true, render: (c) => count(c.stats.messages), sort: (c) => c.stats.messages },
        { key: "l", header: "Last message", render: (c) => (c.stats.lastMessageAt ? <Freshness at={c.stats.lastMessageAt} staleAfterSec={6 * 3600} badAfterSec={3 * 86_400} /> : <span className="faint">None yet</span>), sort: (c) => c.stats.lastMessageAt },
        { key: "c", header: "Claims parsed", num: true, render: (c) => (c.purpose === "SIGNAL" ? `${c.stats.claimsParsed} of ${c.stats.claims}` : `${c.stats.newsEvidence} news items`) },
        { key: "w", header: "Next step", render: (c) => <span className="small muted">{c.lastErrorCode && c.state === "ACTIVE" ? `Reported "${words(c.lastErrorCode)}"${c.lastErrorAt ? ` at ${formatIst(c.lastErrorAt)}` : ""}; watch whether messages keep arriving.` : CH_NEXT[c.state] ?? "—"}</span> },
        { key: "x", header: "", render: (c) => <span className="row">
          {(c.state === "PENDING_VERIFICATION" || c.state === "ACCESS_DENIED") && <Button size="sm" disabled={c.verifyPending} onClick={() => setAct({ c, a: "verify" })}>{c.verifyPending ? "Verifying…" : "Verify"}</Button>}
          {c.state === "ACTIVE" && <Button size="sm" variant="ghost" onClick={() => setAct({ c, a: "pause" })}>Pause</Button>}
          {c.state === "PAUSED" && <Button size="sm" onClick={() => setAct({ c, a: "resume" })}>Resume</Button>}
        </span> },
      ]} /></Card>
    </>); }}</Region>
    <Card title="Capture health" id="capture-health" flush aside={health.data ? <span className="faint small">{health.data.reliabilityNote}</span> : undefined}>
      <div className="card-body"><Purpose>For each channel that has sent anything: are its messages arriving on time, and how many were read as a call, were unclear, or were not a call TWINS supports.</Purpose></div>
      <Region q={health} what="the capture health" isEmpty={(d) => d.channels.length === 0} empty={<Empty title="No channel has sent a message yet">Channels appear here after the capture client stores their first message.</Empty>}>{(d) => (
        <Table caption="Capture health by channel" rows={d.channels} rowKey={(c) => c.id} columns={[
          { key: "n", header: "Channel", render: (c) => <span className="strong">{c.name ?? c.channel}</span>, sort: (c) => c.name ?? c.channel },
          { key: "h", header: "Capture", render: (c) => { const x = TIMELY[c.health.capture] ?? { text: words(c.health.capture), tone: "off" as Tone }; return <Badge tone={x.tone}>{x.text}</Badge>; } },
          { key: "d", header: "Last 24 h", num: true, render: (c) => count(c.messages24h), sort: (c) => c.messages24h }, { key: "m", header: "All messages", num: true, render: (c) => count(c.messages) },
          { key: "c", header: "Calls · unclear · unsupported", render: (c) => `${c.claims.claim} · ${c.claims.ambiguous} · ${c.claims.unsupported}` },
          { key: "r", header: "Why", render: (c) => <span className="faint small">{c.health.reasons.map(words).join(", ") || "—"}</span> },
        ]} />
      )}</Region>
    </Card>
    <Card title="How calls were read" id="how-read" fold flush>
      <div className="card-body"><Purpose>What happened to every Telegram message that looked like a trading call: read into a call, left unclear, or set aside, and how many became opportunities.</Purpose></div>
      <Region q={pipe} what="the parsing pipeline">{(p) => { const out = Object.entries(p.byOutcome), cand = Object.entries(p.candidates); return (<div className="card-body stack">
        <KeyValue rows={[["Calls read", `${p.claimsParsed} of ${p.claimsTotal}`], ["Oldest still waiting", p.oldestPendingMinutes === null ? "Nothing is waiting" : `${count(p.oldestPendingMinutes)} min`], ["Rules version", p.policyVersion]]} />
        {out.length > 0 ? <Table caption="Messages by outcome" rows={out} rowKey={([k]) => k} preview={null} columns={[{ key: "o", header: "Outcome", render: ([k]) => words(k) }, { key: "n", header: "Messages", num: true, render: ([, v]) => count(v), sort: ([, v]) => v }]} /> : <p className="faint small">No message has been read yet.</p>}
        {cand.length > 0 && <Table caption="Opportunities made from calls, by state" rows={cand} rowKey={([k]) => k} preview={null} columns={[{ key: "s", header: "Opportunity state", render: ([k]) => words(k) }, { key: "n", header: "Count", num: true, render: ([, v]) => count(v) }]} />}
        {p.note && <p className="faint xsmall">{p.note}</p>}
      </div>); }}</Region>
    </Card>
    {act && <ChannelAction x={act} onClose={() => setAct(null)} />}
  </>);
}

function ChannelAction({ x, onClose }: { x: TgAct; onClose: () => void }) {
  const verify = useTelegramVerify(), state = useTelegramState(), m = x.a === "verify" ? verify : state, name = chName(x.c);
  if (m.isSuccess) return <Done title="Done" onClose={onClose}>{x.a === "verify" ? `Verification of ${name} was requested. The capture client checks it shortly.` : `${name} is ${x.a === "pause" ? "paused" : "active again"}.`}</Done>;
  const go = () => (x.a === "verify" ? verify.mutate({ id: x.c.id }) : state.mutate({ id: x.c.id, action: x.a }));
  const text = x.a === "verify" ? `The capture client checks that it can read ${name}. Nothing is posted to the channel.` : x.a === "pause" ? `New messages from ${name} are no longer read until you resume it. Stored messages stay.` : `The capture client reads new messages from ${name} again. Messages posted while it was paused are not fetched by this.`;
  return <Confirm title={x.a === "verify" ? `Verify ${name}?` : x.a === "pause" ? `Pause ${name}?` : `Resume ${name}?`} label={x.a === "verify" ? "Verify" : x.a === "pause" ? "Pause" : "Resume"} variant={x.a === "pause" ? "danger" : "primary"} busy={m.isPending} error={m.error} onConfirm={go} onClose={onClose}><p>{text}</p></Confirm>;
}

/* ── signal intelligence ─────────────────────────────────────────────────── */
function SignalFigures() {
  const q = useSignalSets(), d = q.data, real = d ? d.sets.filter((s) => s.provenance === "REAL").length : null;
  return (
    <Summary label="Signal intelligence at a glance">
      <Fig label="Histories" value={d ? String(d.usage.sets) : null} sub="imported channel histories" missing={why(q)} tone={d && d.usage.sets > 0 ? "info" : "off"} href="#histories" />
      <Fig label="From real channels" value={real === null ? null : String(real)} sub={d ? `${d.sets.length - (real ?? 0)} test or simulated, always labelled` : undefined} missing={why(q)} tone={real ? "ok" : "warn"} />
      <Fig label="Messages" value={d ? count(d.usage.messages) : null} sub="across every history" missing={why(q)} tone="info" />
    </Summary>
  );
}

function SignalIntel() {
  const q = useSignalSets(), [open, setOpen] = useState<SignalSetT | null>(null);
  return (
    <Region q={q} what="the signal histories">{(d) => (<>
      <Card title="Imported histories" id="histories" flush><div className="card-body"><Purpose>Each history is a past export of one channel. A row opens the replays scored on it and how many messages still wait for a hand review.</Purpose></div><Table caption="Imported channel histories (a row opens its replays)" rows={d.sets} rowKey={(s) => s.id} onOpen={setOpen} empty={<Empty title="No history imported yet">A history is an export of a channel you are allowed to use. Once imported (with the operator&apos;s tools), it appears here and can be replayed.</Empty>} columns={[
        { key: "n", header: "History", render: (s) => <span><span className="strong">{s.name}</span><br /><span className="faint xsmall">{s.sourceLabel}</span></span>, sort: (s) => s.name },
        { key: "p", header: "Data", render: (s) => <Prov p={s.provenance} />, sort: (s) => s.provenance }, { key: "k", header: "Kind", render: (s) => (s.sourceKind === "TELEGRAM_EXPORT" ? "Telegram export" : "Structured file") },
        { key: "m", header: "Messages", num: true, render: (s) => count(s.messageCount), sort: (s) => s.messageCount }, { key: "c", header: "Imported", render: (s) => formatIst(s.createdAt), sort: (s) => s.createdAt },
      ]} /></Card>
      <p className="faint small">Importing a history takes an export file and is not offered on this page yet.</p>
      {open && <SetSheet s={open} onClose={() => setOpen(null)} />}
    </>)}</Region>
  );
}
const VERDICT: Record<string, { text: string; tone: Tone }> = { PASS: { text: "Passed", tone: "ok" }, FAIL: { text: "Failed", tone: "bad" }, INSUFFICIENT_EVIDENCE: { text: "Not enough evidence", tone: "off" } };
function SetSheet({ s, onClose }: { s: SignalSetT; onClose: () => void }) {
  const q = useSignalSet(s.id), rv = useSignalReviews(s.id);
  return (
    <Sheet open title={s.name} onClose={onClose}>
      <div className="stack">
        <div className="row"><Prov p={s.provenance} /><span className="faint small">{count(s.messageCount)} messages · {s.algorithmVersion}</span></div>
        {s.provenance !== "REAL" && <Notice tone="warn" title="Not real data.">Results on this history say nothing about real channels.</Notice>}
        <p className="small muted">{s.permissionNote}</p>
        <KeyValue rows={[["Waiting for a hand review", rv.data ? `${rv.data.awaiting} message${rv.data.awaiting === 1 ? "" : "s"}` : rv.error ? "Could not be read" : "Loading"], ["Reviewed", rv.data ? String(rv.data.resolved) : "—"]]} />
        <Region q={q} what="the replays" isEmpty={(d) => d.runs.length === 0} empty={<Empty title="No replay yet" />}>{(d) => (
          <Table caption="Replays of this history" rows={d.runs} rowKey={(r) => r.runId} preview={null} columns={[
            { key: "s", header: "Strategy", render: (r) => `${r.strategyName} v${r.strategyVersion}` }, { key: "t", header: "State", render: (r) => <Badge tone={r.status === "COMPLETED" ? "ok" : r.status === "FAILED" ? "bad" : "info"}>{r.status === "COMPLETED" ? "Finished" : r.status === "FAILED" ? "Failed" : r.status === "RUNNING" ? "Running" : r.status === "QUEUED" ? "Waiting to run" : words(r.status)}</Badge> },
            { key: "v", header: "Verdict", render: (r) => (r.verdict ? <Badge tone={VERDICT[r.verdict]?.tone ?? "off"}>{VERDICT[r.verdict]?.text ?? words(r.verdict)}</Badge> : "—") }, { key: "c", header: "Finished", render: (r) => formatIst(r.completedAt) },
          ]} />
        )}</Region>
      </div>
    </Sheet>
  );
}

/* ── knowledge ───────────────────────────────────────────────────────────── */
type KAct = { m: KnowledgeModelT; a: "publish" | "withdraw" };
function KnowledgeFigures() {
  const q = useKnowledge(), d = q.data, pub = d?.published ? d.models.find((m) => m.id === d.published?.modelId) : undefined, real = d ? d.models.filter((m) => m.provenance === "REAL").length : null;
  return (
    <Summary label="Knowledge at a glance">
      <Fig label="Used by the research agents" value={d ? (d.published ? pub?.name ?? "A model" : "None") : null} sub={d?.published ? `since ${formatIst(d.published.createdAt)}` : d ? "agents use no learned history" : undefined} missing={why(q)} tone={d ? (d.published ? "ok" : "off") : "off"} testId="kpi-knowledge-published" />
      <Fig label="Models built" value={d ? String(d.models.length) : null} sub={real === null ? undefined : `${real} from real histories (only these can be published)`} missing={why(q)} tone="info" href="#models" />
      <Fig label="Publication changes" value={d ? String(d.publications.length) : null} sub="publications and withdrawals on record" missing={why(q)} tone="off" href="#publications" />
    </Summary>
  );
}

function Knowledge() {
  const q = useKnowledge(), [act, setAct] = useState<KAct | null>(null), [build, setBuild] = useState(false);
  return (
    <Region q={q} what="the knowledge models">{(d) => { const pub = d.published ? d.models.find((m) => m.id === d.published?.modelId) : undefined; return (<>
      {d.published ? <Notice tone="ok" title="Published to the research agents.">{pub ? pub.name : "A model"} since {formatIst(d.published.createdAt)}: {d.published.reason}</Notice>
        : <Notice title="Nothing is published.">The research agents use no learned history until a model is published.</Notice>}
      <Card title="Models" id="models" flush aside={<Button size="sm" variant="primary" onClick={() => setBuild(true)}>Build a model</Button>}>
        <div className="card-body"><Purpose>A model summarises which patterns in replayed histories had enough evidence. Publishing one lets the research agents cite it; it never approves or sizes a trade.</Purpose></div>
        <Table caption="Knowledge models" rows={d.models} rowKey={(m) => m.id} empty={<Empty title="No model built yet">Build one from replayed histories with &quot;Build a model&quot;; nothing is published until you publish it.</Empty>} columns={[
          { key: "n", header: "Model", render: (m) => <span><span className="strong">{m.name}</span><br /><span className="faint xsmall">{m.algorithmVersion} · {m.sources.length} histor{m.sources.length === 1 ? "y" : "ies"}</span></span>, sort: (m) => m.name },
          { key: "p", header: "Data", render: (m) => <Prov p={m.provenance} /> },
          { key: "s", header: "Patterns with enough evidence", num: true, render: (m) => `${m.summary.patterns.sufficient} of ${m.summary.patterns.total}` },
          { key: "c", header: "Samples", num: true, render: (m) => count(m.summary.coverage.samples), sort: (m) => m.summary.coverage.samples },
          { key: "t", header: "Built", render: (m) => formatIst(m.createdAt), sort: (m) => m.createdAt },
          { key: "x", header: "", render: (m) => (m.published ? <Button size="sm" variant="ghost" onClick={() => setAct({ m, a: "withdraw" })}>Withdraw</Button> : <Button size="sm" disabled={m.provenance !== "REAL"} title={m.provenance !== "REAL" ? "Only a model built from real histories can be published" : undefined} onClick={() => setAct({ m, a: "publish" })}>Publish</Button>) },
        ]} />
      </Card>
      <Card title="History of publications" id="publications" fold flush><Table caption="Publications and withdrawals" rows={d.publications} rowKey={(p) => p.id} empty={<Empty title="Nothing published yet">Every publication and withdrawal is kept here with its reason.</Empty>} columns={[
        { key: "a", header: "Action", render: (p) => <Badge tone={p.action === "PUBLISHED" ? "ok" : "off"}>{p.action === "PUBLISHED" ? "Published" : p.action === "WITHDRAWN" ? "Withdrawn" : words(p.action)}</Badge> }, { key: "m", header: "Model", render: (p) => d.models.find((m) => m.id === p.modelId)?.name ?? "Removed model" },
        { key: "r", header: "Reason", render: (p) => <span className="small">{p.reason}</span> }, { key: "b", header: "By", render: (p) => p.actor }, { key: "t", header: "When", render: (p) => formatIst(p.createdAt), sort: (p) => p.createdAt },
      ]} /></Card>
      {act && <KnowledgeDecision x={act} onClose={() => setAct(null)} />}
      {build && <BuildModel maxSets={d.limits.maxSets} onClose={() => setBuild(false)} />}
    </>); }}</Region>
  );
}

function KnowledgeDecision({ x, onClose }: { x: KAct; onClose: () => void }) {
  const pub = useKnowledgeDecision("publish"), wd = useKnowledgeDecision("withdraw"), m = x.a === "publish" ? pub : wd, [reason, setReason] = useState("");
  if (m.isSuccess) return <Done title="Done" onClose={onClose}>{x.m.name} is {x.a === "publish" ? "published to the research agents" : "withdrawn"}.</Done>;
  return (
    <Confirm title={x.a === "publish" ? `Publish ${x.m.name}?` : `Withdraw ${x.m.name}?`} label={x.a === "publish" ? "Publish" : "Withdraw"} variant={x.a === "publish" ? "primary" : "danger"} busy={m.isPending} disabled={reason.trim().length < 5} error={m.error} as={quantError} onClose={onClose} onConfirm={() => m.mutate({ id: x.m.id, reason: reason.trim() })}>
      <p>{x.a === "publish" ? "The research agents then use this model as historical evidence when they assess new signals. It replaces any published model. It never approves or sizes a trade." : "The research agents stop using this model. It stays on record and can be published again."}</p>
      <TextField id="k-reason" label="Reason" hint="At least 5 characters. Kept with the decision." value={reason} onChange={(e) => setReason(e.target.value)} maxLength={400} />
    </Confirm>
  );
}

function BuildModel({ maxSets, onClose }: { maxSets: number; onClose: () => void }) {
  const sets = useSignalSets(), build = useBuildKnowledge(), [name, setName] = useState(""), [pick, setPick] = useState<string[]>([]);
  if (build.data) return <Done title="Model built" onClose={onClose}>{build.data.model.name} {build.data.created ? "was built" : "already existed for these histories"}. It is not published.</Done>;
  const toggle = (id: string) => setPick((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  return (
    <Confirm title="Build a knowledge model" label="Build" busy={build.isPending} disabled={!name.trim() || pick.length === 0 || pick.length > maxSets} error={build.error} as={quantError} onClose={onClose} onConfirm={() => build.mutate({ name: name.trim(), setIds: pick })}>
      <p>TWINS learns from the replays of the histories you choose and stores the model. Nothing is published and no paid service is called.</p>
      <TextField id="k-name" label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
      <fieldset className="stack"><legend className="small strong">Histories (at most {maxSets})</legend>
        <Region q={sets} what="the histories" isEmpty={(d) => d.sets.length === 0} empty={<p className="faint small">No history imported yet.</p>}>{(d) => <>{d.sets.map((s) => (
          <label key={s.id} className="check"><input type="checkbox" checked={pick.includes(s.id)} onChange={() => toggle(s.id)} />{s.name} <Prov p={s.provenance} /></label>
        ))}</>}</Region>
      </fieldset>
    </Confirm>
  );
}

/* ── message labels ──────────────────────────────────────────────────────── */
function LabelFigures() {
  const q = useMessageLabels(), d = q.data, evals = d ? d.samples.filter((s) => s.kind !== "PILOT").length : null;
  const known = d && d.samples.every((s) => s.labels !== undefined) ? d.samples.reduce((t, s) => t + (s.labels ?? 0), 0) : null, mine = d && d.samples.every((s) => s.labelledByMe !== undefined) ? d.samples.reduce((t, s) => t + (s.labelledByMe ?? 0), 0) : null;
  return (
    <Summary label="Message labels at a glance">
      <Fig label="Samples drawn" value={d ? String(d.samples.length) : null} sub={d ? `${evals ?? 0} evaluation · ${d.samples.length - (evals ?? 0)} pilot` : undefined} missing={why(q)} tone={d && d.samples.length > 0 ? "info" : "off"} />
      <Fig label="Labels recorded" value={known === null ? null : String(known)} sub="by everyone, all samples" missing={d ? "Not reported" : why(q)} tone="info" />
      <Fig label="Labelled by you" value={mine === null ? null : String(mine)} sub="all samples" missing={d ? "Not reported" : why(q)} tone="info" />
      <Fig label="Labels needed" value={d ? String(d.minLabelled) : null} sub={d ? `before results can be read · rules ${d.rulesVersion}` : undefined} missing={why(q)} tone="off" />
    </Summary>
  );
}

function Labels() {
  const q = useMessageLabels(), [sel, setSel] = useState<string | null>(null), [agree, setAgree] = useState<"all" | "agreement">("all"), [results, setResults] = useState(false);
  return (
    <Region q={q} what="the label samples" isEmpty={(d) => d.samples.length === 0} empty={<Card><Empty title="No sample has been drawn">A sample is drawn once, by the owner&apos;s decision, from stored live messages.</Empty></Card>}>{(d) => {
      const id = sel ?? d.samples[0]?.id ?? null, s = d.samples.find((x) => x.id === id);
      return (<>
        {d.notes.length > 0 && <ul className="bullets small faint">{d.notes.map((n, k) => <li key={k}>{n}</li>)}</ul>}
        <FilterBar label="Choose the sample">
          <SelectField id="sample" label="Sample" value={id ?? ""} onChange={(e) => { setSel(e.target.value); setResults(false); }} options={d.samples.map((x) => ({ value: x.id, label: `${x.kind === "PILOT" ? "Pilot" : "Evaluation"} · ${x.size} messages · ${formatIst(x.createdAt)}` }))} />
          {s && s.agreementSet > 0 && <Chips label="Which messages" value={agree} onChange={setAgree} items={[{ id: "all", label: "All" }, { id: "agreement", label: `Agreement set (${s.agreementSet})` }]} />}
        </FilterBar>
        {s && <Summary label="This sample">
          <Fig label="Labelled by you" value={s.labelledByMe === undefined ? null : `${s.labelledByMe} of ${s.size}`} missing="Not reported" />
          <Fig label="Labels from everyone" value={s.labels === undefined ? null : String(s.labels)} sub={s.labellers !== undefined ? `${s.labellers} labeller${s.labellers === 1 ? "" : "s"}` : undefined} missing="Not reported" />
          <Fig missing="Not available" label="Kind" value={s.kind === "PILOT" ? "Pilot" : "Evaluation"} sub={s.kind === "PILOT" ? "Preliminary, never accuracy evidence" : `seed ${s.seed}`} />
        </Summary>}
        {id && <LabelQueue sampleId={id} agreementOnly={agree === "agreement"} />}
        {id && <Card title="How the rules compare" aside={<Button size="sm" onClick={() => setResults((r) => !r)} aria-expanded={results}>{results ? "Hide" : "Show results"}</Button>}>{results ? <Evaluation sampleId={id} /> : <p className="faint small">Results are hidden while you label, so they do not influence you.</p>}</Card>}
        <p className="faint xsmall">Rules version {d.rulesVersion}. At least {d.minLabelled} labels are needed before results can be read.</p>
      </>);
    }}</Region>
  );
}

function LabelQueue({ sampleId, agreementOnly }: { sampleId: string; agreementOnly: boolean }) {
  const q = useLabelNext(sampleId, agreementOnly), rec = useRecordLabel(sampleId), [label, setLabel] = useState<LabelNextT["labels"][number] | null>(null), [note, setNote] = useState(""), [confirm, setConfirm] = useState(false);
  return (
    <Card title="Next message">
      <Purpose>Read the message and choose what it is. Your label is compared with what the rules decided, without showing you their answer.</Purpose>
      <Region q={q} what="the next message">{(d) => !d.next ? <Empty title="Nothing left to label">You have labelled every message{agreementOnly ? " in the agreement set" : ""} of this sample.</Empty> : (
        <div className="stack">
          <p className="faint small">Message {d.next.position} of {d.sample.size} · {d.next.channel ?? "Unknown channel"} · {formatIst(d.next.at)}{d.next.isEdit ? " · edited" : ""}{d.next.isReply ? " · a reply" : ""}{d.next.inAgreementSet ? " · agreement set" : ""}</p>
          <blockquote className="card-body">{d.next.text}</blockquote>
          <div className="chips" role="group" aria-label="Your label">{d.labels.map((l) => <button key={l} type="button" className="chip" aria-pressed={label === l} onClick={() => setLabel(l)}>{words(l)}</button>)}</div>
          <TextField id="label-note" label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          <div className="row"><Button variant="primary" disabled={!label} onClick={() => setConfirm(true)}>Record label</Button>{rec.data && <span role="status" className="small muted">{rec.data.status === "DUPLICATE" ? "That message was already labelled; nothing changed." : "Recorded."}</span>}</div>
          {confirm && label && <Confirm title={`Record "${words(label)}"?`} label="Record" busy={rec.isPending} error={rec.error} onClose={() => setConfirm(false)}
            onConfirm={() => rec.mutate({ messageId: d.next?.messageId ?? "", label, ...(note.trim() ? { note: note.trim() } : {}) }, { onSuccess: () => { setConfirm(false); setLabel(null); setNote(""); } })}>
            <p>Your label for message {d.next.position} is stored with your name and cannot be changed afterwards. The next message then opens.</p>
          </Confirm>}
        </div>
      )}</Region>
    </Card>
  );
}

function Evaluation({ sampleId }: { sampleId: string }) {
  const q = useLabelEvaluation(sampleId, true);
  return (
    <Region q={q} what="the results">{(d) => { const e = d.evaluation; const ci = (c: [number, number] | null) => (c ? `95% range ${pct(c[0])} to ${pct(c[1])}` : undefined); return (<div className="stack">
      {!e.enoughToRead && <Notice tone="warn" title="Too few labels to read.">{e.labelled} of at least {e.minLabelled} labelled.</Notice>}
      {e.preliminary && <Notice tone="warn" title="Preliminary.">A pilot sample: these figures are not accuracy evidence.</Notice>}
      <Summary label="Results">
        <Fig missing="Not available" label="Labelled" value={`${e.labelled} of ${e.sampleSize}`} sub={`${e.unsure} unsure · ${e.disagreed} disagreed`} />
        <Fig label="Rules agree with people" value={pct(e.agreement.rate)} sub={ci(e.agreement.ci95)} missing="Not enough labels" />
        <Fig label="Typed correctly" value={pct(e.typedAccuracy.rate)} sub={ci(e.typedAccuracy.ci95)} missing="Not enough labels" />
        <Fig label="Rules abstained" value={pct(e.abstention.rate)} sub={`${e.abstention.unclassified} of ${e.abstention.n}`} missing="Not enough labels" />
        <Fig label="Labellers agree" value={e.interLabeller.rawAgreement === null ? null : pct(e.interLabeller.rawAgreement)} sub={e.interLabeller.kappa !== null ? `kappa ${n2(e.interLabeller.kappa)} · ${e.interLabeller.both} both labelled` : undefined} missing="Needs two labellers" />
      </Summary>
      <Table caption="By message type" rows={e.perType} rowKey={(r) => r.type} preview={null} columns={[
        { key: "t", header: "Type", render: (r) => words(r.type) }, { key: "s", header: "People said", num: true, render: (r) => r.support }, { key: "p", header: "Rules said", num: true, render: (r) => r.predicted },
        { key: "pr", header: "Precision", num: true, render: (r) => pct(r.precision) ?? "—" }, { key: "re", header: "Recall", num: true, render: (r) => pct(r.recall) ?? "—" },
      ]} />
    </div>); }}</Region>
  );
}
