/**
 * ADMIN · "What's running": the catalogue of EVERYTHING the TWINS back end runs, in plain words, joined with what the processes actually reported.
 *
 * Why a catalogue: the operations routes only list what reported. A job that never started would simply be missing, and the administrator could not tell "off" from "fine".
 * So every known job is listed here with what it does, and its state is worked out from the evidence:
 *   working   — recent evidence that it ran successfully
 *   attention — it runs, but something is late, retried, dead-lettered or degraded
 *   failing   — its last run failed, or the process that runs it is not alive
 *   off       — switched off on this server (a setting, a runtime switch, or by design)
 *   unknown   — nothing was reported, so nothing is claimed (never shown as healthy)
 * Identifiers come from services/scheduler (schedule ids), services/worker (loop names, queue names) and the ops overview tiles. Read-only: nothing here changes anything.
 */
import type { AdminDataSourcesResponse, AdminSystemResponse } from "@/api/adminTypes";
import type { OpsOverview, OpsScheduler, OpsState, OpsWorkers } from "@/api/opsTypes";

export type Run = "working" | "attention" | "failing" | "off" | "unknown";
export const RUN_LABEL: Record<Run, string> = { working: "Working", attention: "Needs a look", failing: "Not working", off: "Switched off", unknown: "Not reported" };
export const RUN_TONE: Record<Run, "ok" | "warn" | "bad" | "off" | "info"> = { working: "ok", attention: "warn", failing: "bad", off: "off", unknown: "off" };
export const RUN_ORDER: Record<Run, number> = { failing: 0, attention: 1, unknown: 2, off: 3, working: 4 };

export type GroupId = "safety" | "intake" | "decide" | "paper" | "market" | "learn" | "platform";
export const GROUPS: Array<{ id: GroupId; title: string; what: string }> = [
  { id: "safety", title: "Safety switches", what: "The switches that decide whether anything can trade at all." },
  { id: "intake", title: "Signal intake", what: "How Telegram trade calls reach TWINS." },
  { id: "decide", title: "Research and decisions", what: "How a candidate is researched, reviewed and sent to traders." },
  { id: "paper", title: "Paper trading", what: "How paper trades are watched, closed and kept within loss limits." },
  { id: "market", title: "Market data", what: "Prices and option chains the analysis uses." },
  { id: "learn", title: "Learning and research", what: "What TWINS learns from closed trades and from history." },
  { id: "platform", title: "Platform", what: "The servers, storage and safety nets underneath." },
];

export interface Item {
  id: string; group: GroupId; name: string; what: string; cadence: string | null;
  run: Run; label: string; detail: string; last: string | null; next: string | null;
  /** technical evidence, shown folded: the identifiers and raw figures behind the verdict */
  tech: Array<[string, string]>; href: string | null;
}
export interface Evidence { workers?: OpsWorkers | undefined; scheduler?: OpsScheduler | undefined; overview?: OpsOverview | undefined; system?: AdminSystemResponse | undefined; sources?: AdminDataSourcesResponse | undefined }

// ── time, without arithmetic helpers (lint: no Math.* in screens) ────────────────────────────────────────────────────────────────────────────────────────────
const whole = (n: number): number => Number(String(n).split(".")[0]);
export function ageSec(iso: string | null | undefined, now: number): number | null { if (!iso) return null; const t = Date.parse(iso); return Number.isNaN(t) ? null : whole((now - t) / 1000); }
export function agoText(sec: number | null): string {
  if (sec === null) return "never";
  if (sec < 0) return "just now"; if (sec < 60) return `${sec} s ago`; if (sec < 3600) return `${whole(sec / 60)} min ago`; if (sec < 86_400) return `${whole(sec / 3600)} h ago`;
  return `${whole(sec / 86_400)} d ago`;
}
export function everyText(ms: number): string {
  const s = whole(ms / 1000);
  if (s < 60) return `Every ${s} seconds`; if (s < 3600) { const m = whole(s / 60); return m === 1 ? "Every minute" : `Every ${m} minutes`; }
  const h = whole(s / 3600); return h === 1 ? "Every hour" : `Every ${h} hours`;
}
const pad = (x: string) => (x.length === 1 ? `0${x}` : x);
/** A plain reading of the common cron shapes the scheduler uses; anything else is "On a timetable" (the exact rule is in the technical details). */
export function cronText(cron: string, tz: string): string {
  const p = cron.trim().split(/\s+/); if (p.length !== 5) return "On a timetable";
  const [mi = "", h = "", dom = "", mon = "", dow = ""] = p, zone = tz === "Asia/Kolkata" ? "IST" : tz;
  const days = dow === "*" ? "Every day" : dow === "1-5" ? "Weekdays" : null;
  if (dom !== "*" || mon !== "*") return "On a timetable";
  if (/^\*\/\d+$/.test(mi) && h === "*" && dow === "*") { const n = mi.slice(2); return n === "1" ? "Every minute" : `Every ${n} minutes`; }
  if (mi === "*" && h === "*" && dow === "*") return "Every minute";
  if (/^\d+$/.test(mi) && h === "*" && dow === "*") return "Every hour";
  if (/^\d+$/.test(mi) && /^\*\/\d+$/.test(h) && dow === "*") return `Every ${h.slice(2)} hours`;
  if (/^\d+$/.test(mi) && /^\d+$/.test(h) && days) return `${days} at ${pad(h)}:${pad(mi)} ${zone}`;
  if (/^\d+$/.test(mi) && /^[\d,]+$/.test(h) && days) return `${days} at ${h.split(",").map((x) => `${pad(x)}:${pad(mi)}`).join(", ")} ${zone}`;
  return "On a timetable";
}
export const fromOps = (s: OpsState | string | undefined): Run => s === "HEALTHY" ? "working" : s === "DEGRADED" || s === "STALE" ? "attention" : s === "FAILED" ? "failing" : s === "DISABLED" ? "off" : "unknown";

// ── the catalogue ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
type Spec = { id: string; group: GroupId; name: string; what: string; href?: string };
const LOOPS: Array<Spec & { loop: string }> = [
  { id: "outbox", loop: "outbox_reconciler", group: "intake", name: "Intake hand-off", what: "Moves every stored Telegram message into processing, and retries any that got stuck on the way." },
  { id: "tg-candidates", loop: "telegram_candidates", group: "intake", name: "Signal reader", what: "Reads the parsed trade calls and turns the complete ones into candidates for research and review.", href: "/channels" },
  { id: "tg-follow", loop: "telegram_follow_ups", group: "intake", name: "Follow-up watcher", what: "Withdraws a candidate when the channel later cancels or revises the same call." },
  { id: "pipeline", loop: "pipeline", group: "decide", name: "Signal pipeline", what: "Moves candidates through research, your review and distribution to traders, and releases very strong ones automatically when that rule is on.", href: "/opportunities" },
  { id: "management", loop: "management", group: "paper", name: "Position watcher", what: "Checks every open paper trade against its stop-loss and targets, fills pending orders, and closes trades when a level is hit." },
  { id: "options", loop: "option_snapshots", group: "market", name: "Option-chain snapshots", what: "Saves option-chain snapshots so the market pages can show open interest and term structure.", href: "/market" },
  { id: "learning", loop: "outcome_learning", group: "learn", name: "Outcome learning", what: "Reads closed paper trades and writes insights about what worked, with sample sizes.", href: "/insights" },
  { id: "counterfactuals", loop: "counterfactuals", group: "learn", name: "What-if replays", what: "Replays the signals traders did not take on the prices that followed, for the What-if page." },
  { id: "backtests", loop: "quant_backtests", group: "learn", name: "Backtests", what: "Runs the strategy backtests requested in the quant lab.", href: "/quant" },
  { id: "quant-learning", loop: "quant_learning", group: "learn", name: "Strategy learning", what: "Looks for patterns in strategy results and proposes changes for your approval.", href: "/quant/learning" },
  { id: "web-crawl", loop: "web_crawl_loop", group: "learn", name: "Approved website reader", what: "Reads only the websites you approved, within their rules, for research evidence.", href: "/admin/data-sources" },
];
const SCHEDULES: Array<Spec & { schedule: string }> = [
  { id: "s-opportunity", schedule: "opportunity_cycle_enqueue", group: "decide", name: "Market scanner timer", what: "Starts the independent opportunity scan on its timetable (TWINS finds setups itself, not only from Telegram).", href: "/opportunities?s=scan" },
  { id: "s-expiry", schedule: "risk_decision_expiry", group: "decide", name: "Expiry sweeper", what: "Expires signals and decisions that passed their time limit, so nothing stale can be traded." },
  { id: "s-breakers", schedule: "circuit_breaker_evaluation", group: "paper", name: "Loss circuit breakers", what: "Stops new paper trades for a trader who reaches a daily or weekly loss limit." },
  { id: "s-bars", schedule: "market_bars_enqueue", group: "market", name: "Daily price download", what: "Asks the market-data provider for the day's price bars. Off where outside provider calls are not approved." },
  { id: "s-alerts", schedule: "ops_alert_evaluation", group: "platform", name: "Alert checker", what: "Checks the platform rules (dead worker, stuck queue, failed backup and more) and raises alerts.", href: "/admin/operations?s=alerts" },
  { id: "s-retention", schedule: "ops_retention_prune", group: "platform", name: "Housekeeping", what: "Deletes old operational records past their retention period, to keep the database small." },
];
const QUEUES: Array<Spec & { queue: string }> = [
  { id: "q-signal", queue: "signal_queue", group: "decide", name: "Research queue", what: "Researches each candidate: stop-loss validation, risk checks and the decision." },
  { id: "q-opportunity", queue: "opportunity_queue", group: "decide", name: "Scanner queue", what: "Runs the scans the scanner timer asks for." },
  { id: "q-market", queue: "market_queue", group: "market", name: "Market data queue", what: "Downloads the price data the daily job asks for." },
];

function loopItem(s: Spec & { loop: string }, e: Evidence, now: number): Item {
  const base = { id: s.id, group: s.group, name: s.name, what: s.what, href: s.href ?? null, next: null };
  const procs = (e.workers?.processes ?? []).filter((p) => p.state !== "STOPPED"), worker = procs.find((p) => p.component === "worker");
  const found = procs.flatMap((p) => p.details.loops.map((l) => ({ p, l }))).find((x) => x.l.name === s.loop);
  if (!e.workers) return { ...base, cadence: null, run: "unknown", label: RUN_LABEL.unknown, detail: "The worker status could not be read.", last: null, tech: [["Loop", s.loop]] };
  if (!found) {
    if (worker && worker.verdict.state === "HEALTHY") return { ...base, cadence: null, run: "off", label: "Not started", detail: "The worker is running but did not start this job, so it is switched off in this server's settings.", last: null, tech: [["Loop", s.loop], ["Worker", worker.instanceId]] };
    return { ...base, cadence: null, run: "unknown", label: RUN_LABEL.unknown, detail: worker ? "The worker is not healthy, so this job cannot be confirmed." : "No worker has reported, so nothing is known about this job.", last: null, tech: [["Loop", s.loop]] };
  }
  const { p, l } = found, age = ageSec(l.lastTickAt, now), late = age !== null && age * 1000 > l.intervalMs * 3 + 60_000;
  const tech: Array<[string, string]> = [["Loop", l.name], ["Runs since start", String(l.ticks)], ["Failures since start", String(l.failures)], ["Last success", l.lastOkAt ?? "never"], ["Last failure code", l.lastFailureCode ?? "none"], ["Worker", `${p.component} · ${p.instanceId}`]];
  const out = { ...base, cadence: everyText(l.intervalMs), last: l.lastTickAt, tech };
  if (p.verdict.state === "FAILED") return { ...out, run: "failing", label: RUN_LABEL.failing, detail: `The worker that runs it is not healthy: ${p.verdict.reasons.join("; ") || "no heartbeat"}.` };
  if (l.lastFailureCode) return { ...out, run: "failing", label: "Last run failed", detail: `The last run failed (${l.lastFailureCode}). ${l.failures} of ${l.ticks} runs failed since the worker started.` };
  if (l.running && late) return { ...out, run: "attention", label: "Running long", detail: `A run started ${agoText(age)} and has not finished.` };
  if (late) return { ...out, run: "attention", label: "Late", detail: `Last ran ${agoText(age)}; it should run ${everyText(l.intervalMs).toLowerCase()}.` };
  if (l.ticks === 0) return { ...out, run: "unknown", label: "Not run yet", detail: "Started, but has not run yet." };
  return { ...out, run: "working", label: RUN_LABEL.working, detail: `Last ran ${agoText(age)}. ${l.ticks} run${l.ticks === 1 ? "" : "s"}${l.failures ? `, ${l.failures} failed earlier` : ", none failed"} since the worker started.` };
}

function scheduleItem(s: Spec & { schedule: string }, e: Evidence, now: number): Item {
  const base = { id: s.id, group: s.group, name: s.name, what: s.what, href: s.href ?? null };
  const d = e.scheduler;
  if (!d || !("schedules" in d)) return { ...base, cadence: null, run: "unknown", label: RUN_LABEL.unknown, detail: "The scheduler status could not be read.", last: null, next: null, tech: [["Schedule", s.schedule]] };
  const x = d.schedules.find((y) => y.id === s.schedule);
  if (!d.scheduler) return { ...base, cadence: x ? cronText(x.cron, x.timezone) : null, run: "failing", label: "Scheduler down", detail: "No scheduler is running, so this timed job cannot run.", last: x?.lastRun?.startedAt ?? null, next: null, tech: [["Schedule", s.schedule]] };
  if (!x) return { ...base, cadence: null, run: "off", label: "Not set up", detail: "This server's scheduler does not have this job.", last: null, next: null, tech: [["Schedule", s.schedule]] };
  const tech: Array<[string, string]> = [["Schedule", x.id], ["Timetable (cron)", `${x.cron} (${x.timezone})`], ["Policy", x.policy], ["Missed, not yet caught up", String(x.openMissed)], ["Failed in window", String(x.failedInWindow)], ["Last outcome", x.lastRun ? `${x.lastRun.outcome}${x.lastRun.errorCode ? ` (${x.lastRun.errorCode})` : ""}` : "none"]];
  const out = { ...base, cadence: cronText(x.cron, x.timezone), last: x.lastRun?.startedAt ?? null, next: x.nextExpectedAt, tech };
  const lastOk = agoText(ageSec(x.lastSuccessAt, now));
  if (d.scheduler.verdict.state === "FAILED") return { ...out, run: "failing", label: "Scheduler down", detail: `The scheduler is not healthy: ${d.scheduler.verdict.reasons.join("; ") || "no heartbeat"}.` };
  if (!x.enabled || x.state === "DISABLED") return { ...out, run: "off", label: RUN_LABEL.off, detail: s.schedule === "market_bars_enqueue" ? "Off on this server: outside market-data provider calls are not approved here." : "Switched off on this server.", next: null };
  if (x.state === "FAILED") return { ...out, run: "failing", label: RUN_LABEL.failing, detail: `${x.failedInWindow} failed and ${x.openMissed} missed run(s). Last success ${lastOk}.` };
  if (x.state === "DEGRADED") return { ...out, run: "attention", label: RUN_LABEL.attention, detail: `${x.openMissed} missed and ${x.failedInWindow} failed run(s) recently. Last success ${lastOk}.` };
  if (x.state === "UNKNOWN") return { ...out, run: "unknown", label: "No run yet", detail: "No run has been recorded yet." };
  return { ...out, run: "working", label: RUN_LABEL.working, detail: `Last success ${lastOk}.` };
}

function queueItem(s: Spec & { queue: string }, e: Evidence): Item {
  const base = { id: s.id, group: s.group, name: s.name, what: s.what, href: s.href ?? null, cadence: "When work arrives", last: null, next: null };
  if (!e.workers) return { ...base, run: "unknown", label: RUN_LABEL.unknown, detail: "The queue status could not be read.", tech: [["Queue", s.queue]] };
  const q = e.workers.queues.find((y) => y.name === s.queue);
  if (!q) return { ...base, run: "unknown", label: RUN_LABEL.unknown, detail: "This queue did not report.", tech: [["Queue", s.queue]] };
  const tech: Array<[string, string]> = [["Queue", q.name], ["Waiting", String(q.waiting ?? "—")], ["Active", String(q.active ?? "—")], ["Delayed", String(q.delayed ?? "—")], ["Failed", String(q.failed ?? "—")], ["Workers attached", String(q.workers ?? "—")], ["Why", q.verdict.reasons.join("; ") || "—"]];
  if (!q.available) return { ...base, run: "unknown", label: "Unreachable", detail: "The queue store (Redis) could not be read for this queue.", tech };
  const run = fromOps(q.verdict.state), waiting = q.waiting ?? 0;
  const detail = run === "working" ? (waiting ? `${waiting} job(s) waiting, moving normally.` : "Empty and ready.") : q.verdict.reasons.join("; ") || `${waiting} waiting, ${q.failed ?? 0} failed.`;
  return { ...base, run, label: RUN_LABEL[run], detail, tech };
}

function processItem(component: "worker" | "scheduler", e: Evidence, now: number): Item {
  const name = component === "worker" ? "Worker process" : "Scheduler process";
  const what = component === "worker" ? "The background program that runs every job above marked \"every …\" and the queues." : "The background program that starts the timed jobs at their set times.";
  const base = { id: `p-${component}`, group: "platform" as GroupId, name, what, href: "/admin/operations?s=workers", cadence: "Always on", next: null };
  if (!e.workers) return { ...base, run: "unknown", label: RUN_LABEL.unknown, detail: "The process list could not be read.", last: null, tech: [] };
  const live = e.workers.processes.filter((p) => p.component === component && p.state !== "STOPPED");
  const p = live.find((x) => x.verdict.state === "HEALTHY") ?? live[0];
  if (!p) return { ...base, run: "failing", label: "Not running", detail: `No ${component} has reported. Everything it runs is stopped.`, last: null, tech: [] };
  const run = fromOps(p.verdict.state), age = p.beatAgeSeconds;
  const tech: Array<[string, string]> = [["Instance", p.instanceId], ["Version", p.version ?? "unknown"], ["Started", p.startedAt], ["Heartbeats", String(p.beats)], ["Database role", p.dbRole], ["Why", p.verdict.reasons.join("; ") || "—"]];
  return { ...base, run, label: run === "working" ? "Running" : RUN_LABEL[run], detail: run === "working" ? `Alive: last heartbeat ${agoText(age ?? ageSec(p.lastBeatAt, now))}. Running since ${p.startedAt.slice(0, 10)}.` : p.verdict.reasons.join("; ") || "Unhealthy.", last: p.lastBeatAt, tech };
}

function tile(id: string, name: string, what: string, state: OpsState | undefined, detail: string, href: string): Item {
  const run = fromOps(state);
  return { id, group: "platform", name, what, cadence: "Always on", run, label: state === undefined ? RUN_LABEL.unknown : RUN_LABEL[run], detail: state === undefined ? "The platform status could not be read." : detail, last: null, next: null, tech: [["Reported state", state ?? "not read"]], href };
}

function safetyItems(e: Evidence): Item[] {
  const r = e.system?.runtimeState, ok = !!r?.available, mk = (id: string, name: string, what: string, run: Run, label: string, detail: string): Item => ({ id, group: "safety", name, what, cadence: null, run, label, detail, last: null, next: null, tech: [], href: null });
  if (!r) return [mk("sw-read", "Safety switches", "Paper trading, Telegram intake and the kill switch.", "unknown", RUN_LABEL.unknown, "The safety state could not be read.")];
  const note = ok ? "" : " (the stored state is unreadable; this is the fail-closed value the processes act on)";
  return [
    mk("sw-live", "Real-money trading", "Placing real orders with a broker.", "off", "Off by design", "TWINS does not place, change or cancel broker orders. Kite is connected read-only."),
    mk("sw-paper", "Paper trading", "Simulated trades for traders, with costs.", r.TRADING_ENABLED ? "working" : "off", r.TRADING_ENABLED ? "On" : "Off", (r.TRADING_ENABLED ? "Approved signals become paper trades." : "No new paper trade can open.") + note),
    mk("sw-intake", "Telegram intake", "Whether Telegram trade calls become candidates.", r.INTAKE_ENABLED ? "working" : "off", r.INTAKE_ENABLED ? "On" : "Off", (r.INTAKE_ENABLED ? "New Telegram calls are read into candidates." : "Telegram calls are stored but not turned into candidates.") + note),
    mk("sw-kill", "Kill switch", "The emergency stop for all new risk.", r.KILL_SWITCH_ACTIVE ? "failing" : "working", r.KILL_SWITCH_ACTIVE ? "ON: blocking" : "Off", (r.KILL_SWITCH_ACTIVE ? "All new risk is blocked. Only the owner's safety tool turns it off." : "Not blocking anything.") + note),
  ];
}

function captureItem(e: Evidence, now: number): Item {
  const base = { id: "capture", group: "intake" as GroupId, name: "Telegram listener", what: "Reads new messages from the Telegram channels you follow and stores them, as soon as they are posted.", cadence: "Live", next: null, href: "/admin/operations?s=capture" };
  const t = e.sources?.telegram, intakeOff = e.system?.runtimeState.INTAKE_ENABLED === false;
  if (!t || !t.available) return { ...base, run: "unknown", label: RUN_LABEL.unknown, detail: "The newest stored message could not be read.", last: null, tech: [] };
  const age = t.lastMessageAgeSeconds ?? ageSec(t.lastMessageAt, now), tech: Array<[string, string]> = [["Messages in 24 h", String(t.messagesLast24h)], ["Newest message", t.lastMessageAt ?? "none"], ["Judged from", "the newest stored message (the listener sends no heartbeat)"]];
  if (!t.lastMessageAt) return { ...base, run: "attention", label: "Nothing stored", detail: "No Telegram message has ever been stored. Link a Telegram account and choose channels in Connections.", last: null, tech, href: "/integrations" };
  if (t.messagesLast24h === 0) return { ...base, run: "attention", label: "Quiet", detail: `No message in the last 24 hours (newest ${agoText(age)}). The listener may be stopped, or the channels are quiet.${intakeOff ? " Intake is also switched off." : ""}`, last: t.lastMessageAt, tech };
  return { ...base, run: "working", label: RUN_LABEL.working, detail: `${t.messagesLast24h} message(s) in 24 h; newest ${agoText(age)}.`, last: t.lastMessageAt, tech };
}

function outboxDetail(item: Item, e: Evidence): Item {
  const o = e.system?.outbox; if (!o || !o.available) return item;
  const tech: Array<[string, string]> = [...item.tech, ["Waiting", String(o.pending)], ["In progress", String(o.processing)], ["Gave up (dead-lettered)", String(o.deadLetter)], ["Done", String(o.completed)]];
  if (o.deadLetter > 0 && item.run === "working") return { ...item, run: "attention", label: "Some gave up", detail: `${o.deadLetter} message(s) could not be handed over after retries. ${item.detail}`, tech };
  return { ...item, detail: `${item.detail} Messages waiting to be handed over: ${o.pending}; in progress: ${o.processing}.`, tech };
}

/** Every catalogued item, in group order. `now` is passed in so the verdicts are testable. */
export function catalogue(e: Evidence, now: number): Item[] {
  const t = e.overview?.tiles, host = t?.host;
  const items: Item[] = [
    ...safetyItems(e),
    captureItem(e, now),
    ...LOOPS.filter((l) => l.group === "intake").map((l) => (l.loop === "outbox_reconciler" ? outboxDetail(loopItem(l, e, now), e) : loopItem(l, e, now))),
    { id: "bot", group: "intake", name: "Telegram trader bot", what: "Sends signals to traders on Telegram and takes their approve or reject.", cadence: "Live", run: "unknown", label: "Not reported", detail: "This service sends no heartbeat, so its state is not shown here. Its connection is in Connections.", last: null, next: null, tech: [], href: "/integrations" },
    ...LOOPS.filter((l) => l.group === "decide").map((l) => loopItem(l, e, now)),
    ...QUEUES.filter((q) => q.group === "decide").map((q) => queueItem(q, e)),
    ...SCHEDULES.filter((s) => s.group === "decide").map((s) => scheduleItem(s, e, now)),
    ...LOOPS.filter((l) => l.group === "paper").map((l) => loopItem(l, e, now)),
    ...SCHEDULES.filter((s) => s.group === "paper").map((s) => scheduleItem(s, e, now)),
    ...SCHEDULES.filter((s) => s.group === "market").map((s) => scheduleItem(s, e, now)),
    ...QUEUES.filter((q) => q.group === "market").map((q) => queueItem(q, e)),
    ...LOOPS.filter((l) => l.group === "market").map((l) => loopItem(l, e, now)),
    ...LOOPS.filter((l) => l.group === "learn").map((l) => loopItem(l, e, now)),
    processItem("worker", e, now), processItem("scheduler", e, now),
    tile("api", "API server", "Answers every screen in this app and every trader's screen.", t?.api.state, t ? `${t.api.requests} requests, ${(t.api.errorRate * 100).toFixed(2)}% server errors${t.api.p95Ms !== null ? `, 95% answered within ${t.api.p95Ms.toFixed(0)} ms` : ""}.` : "", "/admin/operations?s=services"),
    tile("db", "Database", "Stores everything: signals, trades, accounts and the audit trail.", t?.database.state, "Connection pools and query times are within limits when this is green.", "/admin/operations?s=services"),
    tile("redis", "Queue store (Redis)", "Holds the work queues and the rate limiter.", t?.redis.state, "Connected and answering.", "/admin/operations?s=services"),
    ...SCHEDULES.filter((s) => s.group === "platform").map((s) => scheduleItem(s, e, now)),
    tile("backups", "Backups", "Encrypted copies of the database, off-host copies and restore drills.", t?.backups.state, "See the backup page for each copy and its date.", "/admin/operations?s=backups"),
    tile("canary", "End-to-end test", "A synthetic signal run from scanner to outcome on a separate database, to prove the chain works.", t?.canary.state, "See its stages and the last run.", "/admin/operations?s=backups"),
    ...(host ? [tile("disk", "Server disk", "Free space for the data and the backups.", host.state, host.freePercent !== null ? `${host.freePercent}% free.` : "Free space could not be read.", "/admin/operations?s=status")] : []),
  ];
  return items;
}

export function tally(items: Item[]): Record<Run, number> {
  const c: Record<Run, number> = { working: 0, attention: 0, failing: 0, off: 0, unknown: 0 };
  for (const i of items) c[i.run] += 1;
  return c;
}
