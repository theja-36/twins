"use client";
/**
 * The trader's own controls, each with exactly the classic request, validation and confirmation:
 *  - TradingModeCard (classic TradingModeCard): Paper active; Live shown LOCKED ("not authorised") with every gate the server reports; its option is disabled and no LIVE request exists.
 *    The only write is { mode: "PAPER", expectedVersion }. The trader's selection never overrides platform authorisation: the effective mode is the server's.
 *  - AutoExecutionCard (classic AutoExecutionCard): PAPER auto-execution rule; turning it ON needs the explicit acknowledgement; the write is { enabled, minStrength, maxTradesPerDay, expectedVersion }.
 *  - TelegramLinkCard (classic TelegramLinkCard): one-time code and unlink; both writes carry an empty body.
 * And their read-only summaries for Settings (no forms there).
 */
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Lock } from "lucide-react";
import { useAutoExecution, useSetAutoExecution } from "@/api/autoRulesHooks";
import { SUGGESTED_MIN_STRENGTH, type AutoExecutionT } from "@/api/autoRulesTypes";
import { useSetTradingMode, useTradingMode } from "@/api/tradingModeHooks";
import type { TradingModeT } from "@/api/tradingModeTypes";
import { useTelegramLink, useTelegramLinkCode, useTelegramUnlink } from "@/api/telegramLinkHooks";
import type { TelegramLinkT } from "@/api/telegramLinkTypes";
import { formatIst } from "@/lib/format";
import { Badge, Button, Callout, KeyValue, Loading, TextField } from "@/ds/components";

const PAPER_ACTIVE = "Paper Trading — active";
const LIVE_LOCKED = "Live Trading — locked: not authorised";
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const Failed = ({ children }: { children: string }) => <Callout tone="bad"><span role="alert">{children}</span></Callout>;

/* ── trading mode ─────────────────────────────────────────────────────────────── */
function ExecutionFacts({ d }: { d: TradingModeT }) {
  const ex = d.execution;
  return <KeyValue rows={[
    ["Your selection", <strong key="s">Paper Trading</strong>],
    ["Effective mode (set by the server)", <span key="e" className="ds-badge" data-tone="info" data-testid="trading-mode-effective">PAPER</span>],
    ["Actual execution", `Paper engine (simulated fills, no broker orders) · ${plural(ex.accounts.length, "paper account")} · automatic paper trading ${ex.autoExecution.enabled ? "on" : "off"}`],
    ["Selection and execution", d.consistent ? <span key="c" className="ds-badge" data-tone="ok" data-testid="trading-mode-consistent">CONSISTENT: both paper</span> : <span key="c" className="ds-badge" data-tone="bad" data-testid="trading-mode-consistent">NOT CONSISTENT: check with the operator</span>],
  ]} />;
}
export function TradingModeCard() {
  const q = useTradingMode(), set = useSetTradingMode(), [saved, setSaved] = useState<string | null>(null);
  if (q.isLoading) return <Loading rows={2} label="Loading your trading mode" />;
  if (!q.data) return <Failed>Your trading mode could not be loaded. Trading stays paper only.</Failed>;
  const d = q.data, seen = d.selection.version;
  const confirm = () => set.mutate({ mode: "PAPER", expectedVersion: seen }, { onSuccess: (r) => setSaved(`Recorded: Paper Trading (version ${r.selection.version}).`) });
  return (
    <div className="ds-grid" data-testid="trading-mode">
      <fieldset className="ds-grid" aria-describedby="tm-live-why">
        <legend className="ds-label">Trading mode</legend>
        <label className="ds-callout" data-tone="info" data-testid="trading-mode-paper">
          <input type="radio" name="trading-mode" value="PAPER" checked readOnly />
          <span><strong>{PAPER_ACTIVE}</strong><span className="ds-small ds-muted"> Orders are simulated with paper fills. No order reaches a broker and no real money is used. Your automatic paper trading rule, limits and the kill switch apply as now.</span></span>
        </label>
        <label className="ds-callout" data-testid="trading-mode-live">
          <input type="radio" name="trading-mode" value="LIVE" checked={false} disabled aria-disabled="true" readOnly />
          <span><Lock size={12} aria-hidden /> <strong>{LIVE_LOCKED}</strong> <Badge tone="warn">LOCKED</Badge> <span className="ds-small ds-muted" id="tm-live-why">{d.live.reason}</span></span>
        </label>
      </fieldset>
      <ExecutionFacts d={d} />
      <div data-testid="trading-mode-gates">
        <p className="ds-small"><strong>Live activation gates</strong> ({d.live.unmet.length} of {d.live.gates.length} not met)</p>
        <ul className="ds-small">{d.live.gates.map((g) => <li key={g.id} data-testid={`gate-${g.id}`}><strong>{g.label}</strong>: <Badge tone={g.status === "MET" ? "ok" : "off"}>{g.status === "MET" ? "MET" : "NOT MET"}</Badge> <span className="ds-muted">{g.detail}</span></li>)}</ul>
      </div>
      {d.notes.length > 0 && <ul className="ds-small ds-muted">{d.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      <div className="ds-toolbar">
        <Button variant="primary" onClick={confirm} disabled={set.isPending}>Confirm Paper Trading</Button>
        <span className="ds-small ds-muted">{seen > 0 && d.selection.selectedAt ? `Your choice is recorded (version ${seen}).` : "Paper is your default; confirming records it as your choice."}</span>
      </div>
      {saved && <p className="ds-small" role="status" data-testid="trading-mode-saved">{saved}</p>}
      {set.error && <p className="ds-error-text" role="alert" data-testid="trading-mode-error">{set.error.status === 409 ? "Not saved: your selection changed since this page loaded. Reload it and decide again." : `Not saved: ${set.error.message}`}</p>}
    </div>
  );
}
export function TradingModeSummary() {
  const q = useTradingMode();
  if (q.isLoading) return <Loading rows={2} label="Loading your trading mode" />;
  if (!q.data) return <Failed>Your trading mode could not be loaded. Trading stays paper only.</Failed>;
  return (
    <div className="ds-grid" data-testid="trading-mode-summary">
      <KeyValue rows={[["Paper", <strong key="p">{PAPER_ACTIVE}</strong>], ["Live", <span key="l">{LIVE_LOCKED} <Badge tone="warn">LOCKED</Badge></span>]]} />
      <p className="ds-small">{q.data.consistent ? "Your selection and the actual execution are both paper." : "Your selection and the actual execution do not agree; trading stays paper only."} <Link href="/capital-risk#cr-m">See the live activation gates on Capital &amp; risk</Link>.</p>
    </div>
  );
}

/* ── automatic paper trading ──────────────────────────────────────────────────── */
const whole = (v: string, lo: number, hi: number): number | null => (/^\d{1,3}$/.test(v) && Number(v) >= lo && Number(v) <= hi ? Number(v) : null);
const autoStatus = (d: AutoExecutionT) => (d.current?.enabled ? <strong>On, strength {d.current.minStrength} and above</strong> : "Off: you approve each signal");
function RuleForm({ d, onSaved }: { d: AutoExecutionT; onSaved: (text: string) => void }) {
  const set = useSetAutoExecution(), seen = d.current?.version ?? 0;
  const [on, setOn] = useState(d.current?.enabled ?? false), [min, setMin] = useState(String(d.current?.minStrength ?? SUGGESTED_MIN_STRENGTH)), [max, setMax] = useState(String(d.current?.maxTradesPerDay ?? 3)), [sure, setSure] = useState(false);
  const m = whole(min, 1, 100), n = whole(max, 1, 20), ok = m !== null && n !== null && (sure || !on) && !set.isPending;
  const submit = (e: FormEvent) => { e.preventDefault(); if (!ok || m === null || n === null) return;
    set.mutate({ enabled: on, minStrength: m, maxTradesPerDay: n, expectedVersion: seen }, { onSuccess: (r) => onSaved(`Saved: ${r.rule.enabled ? `on at ${r.rule.minStrength} and above, at most ${r.rule.maxTradesPerDay} a day` : "off"} (version ${r.rule.version}).`) }); };
  return (
    <form className="ds-grid" onSubmit={submit} aria-label="Change your automatic paper trading rule" data-testid="auto-exec-form">
      <label className="ds-small"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} data-testid="auto-exec-on" /> Approve and paper-trade strong signals for me automatically</label>
      <TextField id="ae-min" label="Minimum strength (1-100)" inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value)} error={m === null ? "a whole number from 1 to 100" : null} />
      <TextField id="ae-max" label="Most automatic trades in a day (1-20)" inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value)} error={n === null ? "a whole number from 1 to 20" : null} />
      {on && <label className="ds-small"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} data-testid="auto-exec-confirm" /> I understand that signals at strength {m ?? "…"} and above will be approved and paper-traded for me without asking, and that a strong signal can still lose.</label>}
      <div><Button type="submit" variant="primary" disabled={!ok}>{on ? "Save and turn on" : "Save (off)"}</Button></div>
      {set.error && <p className="ds-error-text" role="alert" data-testid="auto-exec-error">{set.error.status === 409 ? "Not saved: your rule changed since this page loaded. Reload it and decide again." : `Not saved: ${set.error.message}`}</p>}
    </form>
  );
}
export function AutoExecutionCard() {
  const q = useAutoExecution(), [saved, setSaved] = useState<string | null>(null);
  if (q.isLoading) return <Loading rows={2} label="Loading your automatic trading rule" />;
  if (!q.data) return <Failed>Your automatic trading rule could not be loaded.</Failed>;
  const d = q.data, cur = d.current;
  return (
    <div className="ds-grid" data-testid="auto-exec">
      <KeyValue rows={[["Status", autoStatus(d)], ["Daily limit", cur ? <span key="l" className="ds-num">{cur.maxTradesPerDay} a day</span> : <span key="l" className="ds-muted">not set</span>], ["Used today", <span key="u" className="ds-num">{d.usedToday}</span>], ["Mode", <Badge key="m" tone="info">PAPER</Badge>]]} />
      <p className="ds-small ds-muted">The strength is not a probability of profit and is not calibrated: an automatic paper trade can lose. Each change is a new version, written against the version shown; every risk check, the daily loss limit, the kill switch and the emergency policy still apply.</p>
      {d.notes.length > 0 && <ul className="ds-small ds-muted">{d.notes.map((x) => <li key={x}>{x}</li>)}</ul>}
      {saved && <p className="ds-small" role="status" data-testid="auto-exec-saved">{saved}</p>}
      <RuleForm key={cur?.version ?? 0} d={d} onSaved={setSaved} />
    </div>
  );
}
export function AutoExecutionSummary() {
  const q = useAutoExecution();
  if (q.isLoading) return <Loading rows={2} label="Loading your automatic trading rule" />;
  if (!q.data) return <Failed>Your automatic trading rule could not be loaded.</Failed>;
  const d = q.data;
  return (
    <div className="ds-grid" data-testid="auto-exec-summary">
      <KeyValue rows={[["Status", autoStatus(d)], ["Used today", <span key="u" className="ds-num">{d.usedToday}</span>], ["Mode", <Badge key="m" tone="info">PAPER</Badge>]]} />
      <p className="ds-small">{d.current?.enabled ? "Strong signals are approved and paper-traded for you." : "You approve each signal yourself."} <Link href="/capital-risk#cr-a">Change it on Capital &amp; risk</Link>.</p>
    </div>
  );
}

/* ── Telegram ─────────────────────────────────────────────────────────────────── */
const tgState = (d: TelegramLinkT): string => (!d.bot.enabled ? "Not available yet" : d.link ? `Linked${d.link.username ? ` to @${d.link.username}` : ""}` : "Not linked");
function CodeStep({ d }: { d: TelegramLinkT }) {
  const issue = useTelegramLinkCode(), bot = d.bot.username;
  return (
    <div className="ds-grid" data-testid="tg-code-step">
      <div><Button variant="primary" onClick={() => issue.mutate()} disabled={issue.isPending}>{issue.data ? "Get a new code" : "Link Telegram: get a code"}</Button></div>
      {issue.data && (
        <div className="ds-grid" role="status" data-testid="tg-code">
          <p className="ds-small">Your one-time code: <strong className="ds-mono" data-testid="tg-code-value">{issue.data.code}</strong> (works once, until {formatIst(issue.data.expiresAt)}).</p>
          {bot ? <p className="ds-small">Open <a href={`https://t.me/${bot}?start=${issue.data.code}`} target="_blank" rel="noopener noreferrer" data-testid="tg-open">@{bot} in Telegram</a> and press Start, or send it <code>/start {issue.data.code}</code>. Use a private chat with the bot, from your own Telegram account.</p>
            : <p className="ds-small">Send <code>/start {issue.data.code}</code> to the platform&rsquo;s bot in a private chat, from your own Telegram account.</p>}
          <p className="ds-xsmall ds-muted">Keep the code to yourself: whoever sends it first links their chat to your account. This page shows the link once the bot has it; reload to check.</p>
        </div>
      )}
      {issue.error && <p className="ds-error-text" role="alert" data-testid="tg-code-error">{issue.error.reasons.includes("too_many_codes") ? "You already have 5 unused codes. Use one, or wait 10 minutes for them to expire." : issue.error.reasons.includes("bot_off") ? "The platform's Telegram bot is not switched on." : `No code: ${issue.error.message}`}</p>}
    </div>
  );
}
export function TelegramLinkCard() {
  const q = useTelegramLink(), unlink = useTelegramUnlink();
  if (q.isLoading) return <Loading rows={2} label="Loading your Telegram link" />;
  if (!q.data) return <Failed>Your Telegram link could not be loaded.</Failed>;
  const d = q.data;
  return (
    <div className="ds-grid" data-testid="tg-link">
      <KeyValue rows={[["Status", <strong key="s">{tgState(d)}</strong>], ...(d.link ? [["Since", formatIst(d.link.linkedAt)] as [string, string]] : []), ["Mode", <Badge key="m" tone="info">PAPER</Badge>]]} />
      {d.notes.length > 0 && <ul className="ds-small ds-muted">{d.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      <p className="ds-xsmall ds-muted" data-testid="tg-whatsapp">WhatsApp is not available: it needs a Meta (WhatsApp Business) account and a public web address for this server, which this installation does not have.</p>
      {!d.bot.enabled ? <Callout tone="info"><span>Not available yet: your administrator has not connected the platform&rsquo;s Telegram signals bot. Until then your signals stay in the app, and automatic paper trading still works.</span></Callout>
        : d.link ? <div><Button onClick={() => unlink.mutate()} disabled={unlink.isPending}>Unlink Telegram</Button></div>
        : <CodeStep d={d} />}
      {unlink.data && <p className="ds-small" role="status" data-testid="tg-unlinked">{unlink.data.unlinked ? "Unlinked. Nothing more is sent to that chat." : "There was no link to remove."}</p>}
      {unlink.error && <p className="ds-error-text" role="alert">Not unlinked: {unlink.error.message}</p>}
    </div>
  );
}
export function TelegramLinkSummary() {
  const q = useTelegramLink();
  if (q.isLoading) return <Loading rows={2} label="Loading your Telegram link" />;
  if (!q.data) return <Failed>Your Telegram link could not be loaded.</Failed>;
  return (
    <div className="ds-grid" data-testid="tg-summary">
      <KeyValue rows={[["Status", tgState(q.data)]]} />
      <p className="ds-small">{q.data.link ? "Your signals and paper results also arrive in Telegram." : q.data.bot.enabled ? "Link your Telegram to approve or reject signals from your phone." : "Your administrator has not connected the Telegram signals bot yet; your signals arrive in the app."} <Link href="/capital-risk#cr-t">Change it on Capital &amp; risk</Link>.</p>
    </div>
  );
}
