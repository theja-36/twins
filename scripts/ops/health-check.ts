/**
 * TWINS health check for every background job (final audit, deploy-time kit "monitoring"; gaps INF-R6, INF-R10, B-13). READ-ONLY.
 *
 *   node --import tsx scripts/ops/health-check.ts [--json] [--expect owner_feed,news_feed] [--now <ISO>]
 *
 * One line per item, with the SAME identifiers as the admin "What's running" page (frontend/src/screens/admin/systemCatalogue.ts):
 *   loops      outbox_reconciler, telegram_candidates, telegram_follow_ups, pipeline, management, option_snapshots, outcome_learning, counterfactuals, quant_backtests,
 *              quant_learning, web_crawl_loop                                  (the worker heartbeat's details.loops)
 *   schedules  opportunity_cycle_enqueue, risk_decision_expiry, circuit_breaker_evaluation, market_bars_enqueue, ops_alert_evaluation, ops_retention_prune
 *                                                                              (the scheduler heartbeat's details.schedules + ops_schedule_runs)
 *   queues     signal_queue, opportunity_queue, market_queue                   (the worker heartbeat's details.queues: progress only; waiting counts need Redis)
 *   processes  worker, scheduler, api                                          (ops_process_heartbeats)
 *   api        owner_feed_schedule, news_feed_schedule                         (API-side schedules: they have no heartbeat, so the evidence is the newest
 *                                                                              INTEGRATION_FEED_REFRESH audit row, and the newest SCHEDULE news collection run)
 * Verdicts: working | attention | failing | off | unknown (unknown is never shown as healthy).
 * Exit code (Nagios style): 0 everything working or off, 1 some attention or unknown, 2 something failing, 3 the database could not be read.
 * DATABASE_URL: the owner URL in the ops container (row-level security hides other users' collection runs from any other role). The session is read-only
 * (default_transaction_read_only); nothing is written. The connection string is never printed.
 */
import { pathToFileURL } from "node:url";
import pg from "pg";

export type Verdict = "working" | "attention" | "failing" | "off" | "unknown";
export const LOOP_IDS = ["outbox_reconciler", "telegram_candidates", "telegram_follow_ups", "pipeline", "management", "option_snapshots", "outcome_learning", "counterfactuals", "quant_backtests", "quant_learning", "web_crawl_loop"] as const;
export const SCHEDULE_IDS = ["opportunity_cycle_enqueue", "risk_decision_expiry", "circuit_breaker_evaluation", "market_bars_enqueue", "ops_alert_evaluation", "ops_retention_prune"] as const;
export const QUEUE_IDS = ["signal_queue", "opportunity_queue", "market_queue"] as const;
export const PROCESS_IDS = ["worker", "scheduler", "api"] as const;
export const API_SCHEDULE_IDS = ["owner_feed_schedule", "news_feed_schedule"] as const;

export interface LoopFact { name: string; intervalMs: number; ticks: number; failures: number; lastTickAt: string | null; lastOkAt: string | null; lastFailureCode: string | null; running: boolean }
export interface QueueFact { name: string; completed: number; failed: number; stalled: number; lastCompletedAt: string | null; lastFailedAt: string | null }
export interface HeartbeatFact { component: string; instanceId: string; state: string; lastBeatAt: string; startedAt: string; details: { intervalMs?: number; loops?: LoopFact[]; queues?: QueueFact[]; schedules?: Array<{ id: string; cron: string; enabled: boolean }> } }
export interface ScheduleRunFact { scheduleId: string; outcome: string; slot: string; finishedAt: string | null; errorCode: string | null }
export interface Facts {
  heartbeats: HeartbeatFact[];
  /** newest run per schedule, and the newest successful one (RAN / SKIPPED_BY_*) */
  latestRun: Record<string, ScheduleRunFact | undefined>;
  lastSuccessAt: Record<string, string | undefined>;
  ownerFeedRefreshAt: string | null;
  newsRuns: Array<{ status: string; startedAt: string }>;
}
export interface Item { kind: "loop" | "schedule" | "queue" | "process" | "api"; id: string; verdict: Verdict; detail: string }
export interface Options { expect: ReadonlySet<string> }

const MIN = 60_000, HOUR = 3_600_000;
const age = (iso: string | null | undefined, now: number): number | null => { if (!iso) return null; const t = Date.parse(iso); return Number.isNaN(t) ? null : now - t; };
const mins = (ms: number): string => (ms < HOUR ? `${Math.round(ms / MIN)} min` : `${(ms / HOUR).toFixed(1)} h`);

/** The process whose evidence counts: the newest non-STOPPED instance of the component, else the newest one. */
export function currentInstance(hbs: readonly HeartbeatFact[], component: string): HeartbeatFact | null {
  const mine = hbs.filter((h) => h.component === component).sort((a, b) => Date.parse(b.lastBeatAt) - Date.parse(a.lastBeatAt));
  return mine.find((h) => h.state !== "STOPPED") ?? mine[0] ?? null;
}

/** How old the newest successful run of a cron may be: every-few-minutes crons 15 min; a cron limited to some hours or to weekdays 74 h (nights, weekends); else 26 h. */
export function staleAfterMs(cron: string): number {
  const [mi = "", h = "", , , dow = ""] = cron.trim().split(/\s+/);
  const windowed = (h !== "*" && !/^\d+$/.test(h)) || (dow !== "*" && dow !== "");
  if (windowed) return 74 * HOUR;
  if ((mi === "*" || /^\*\/\d+$/.test(mi)) && h === "*") return 15 * MIN;
  return 26 * HOUR;
}

function processItem(id: string, f: Facts, now: number): Item {
  const p = currentInstance(f.heartbeats, id);
  if (!p) return { kind: "process", id, verdict: id === "api" ? "unknown" : "failing", detail: "no heartbeat recorded" };
  if (p.state === "STOPPED") return { kind: "process", id, verdict: "failing", detail: `stopped (instance ${p.instanceId})` };
  const interval = Math.max(1000, p.details.intervalMs ?? 15_000), a = age(p.lastBeatAt, now) ?? Number.POSITIVE_INFINITY;
  if (a > interval * 8) return { kind: "process", id, verdict: "failing", detail: `heartbeat missing for ${mins(a)}` };
  if (a > interval * 3) return { kind: "process", id, verdict: "attention", detail: `heartbeat late (${mins(a)})` };
  return { kind: "process", id, verdict: "working", detail: `heartbeat ${Math.round(a / 1000)} s ago, ${p.state.toLowerCase()}` };
}

function loopItem(id: string, f: Facts, now: number): Item {
  const w = currentInstance(f.heartbeats, "worker");
  if (!w || w.state === "STOPPED") return { kind: "loop", id, verdict: "unknown", detail: "no live worker heartbeat" };
  const l = (w.details.loops ?? []).find((x) => x.name === id);
  if (!l) return { kind: "loop", id, verdict: "off", detail: "not started by the worker (switched off on this server)" };
  const a = age(l.lastTickAt, now), late = a !== null && a > l.intervalMs * 3 + MIN;
  if (l.lastFailureCode) return { kind: "loop", id, verdict: "failing", detail: `last run failed (${l.lastFailureCode}); ${l.failures} of ${l.ticks} failed since start` };
  if (late) return { kind: "loop", id, verdict: "attention", detail: l.running ? `a run started ${mins(a)} ago and has not finished` : `last ran ${mins(a)} ago; interval ${mins(l.intervalMs)}` };
  if (l.ticks === 0) return { kind: "loop", id, verdict: "unknown", detail: "started, not run yet" };
  return { kind: "loop", id, verdict: "working", detail: `last ran ${a === null ? "?" : mins(a)} ago; ${l.ticks} runs, ${l.failures} failed` };
}

function queueItem(id: string, f: Facts, now: number): Item {
  const w = currentInstance(f.heartbeats, "worker");
  if (!w || w.state === "STOPPED") return { kind: "queue", id, verdict: "unknown", detail: "no live worker heartbeat" };
  const q = (w.details.queues ?? []).find((x) => x.name === id);
  if (!q) return { kind: "queue", id, verdict: "unknown", detail: "this queue did not report (no consumer, or switched off)" };
  const failedLast = q.lastFailedAt !== null && (q.lastCompletedAt === null || Date.parse(q.lastFailedAt) > Date.parse(q.lastCompletedAt));
  if (failedLast && (age(q.lastFailedAt, now) ?? Number.POSITIVE_INFINITY) < 30 * MIN) return { kind: "queue", id, verdict: "failing", detail: `newest job failed ${mins(age(q.lastFailedAt, now) ?? 0)} ago; ${q.failed} failed, ${q.completed} completed since start` };
  if (q.stalled > 0) return { kind: "queue", id, verdict: "attention", detail: `${q.stalled} stalled job(s)` };
  return { kind: "queue", id, verdict: "working", detail: `${q.completed} completed, ${q.failed} failed since start (waiting count needs Redis: see the admin page)` };
}

function scheduleItem(id: string, f: Facts, now: number): Item {
  const s = currentInstance(f.heartbeats, "scheduler");
  if (!s) return { kind: "schedule", id, verdict: "unknown", detail: "no scheduler heartbeat" };
  const p = (s.details.schedules ?? []).find((x) => x.id === id);
  const sAge = age(s.lastBeatAt, now) ?? Number.POSITIVE_INFINITY;
  if (s.state === "STOPPED" || sAge > Math.max(1000, s.details.intervalMs ?? 15_000) * 8) return { kind: "schedule", id, verdict: "failing", detail: "the scheduler is not running" };
  if (!p) return { kind: "schedule", id, verdict: "off", detail: "not set up on this server's scheduler" };
  if (!p.enabled) return { kind: "schedule", id, verdict: "off", detail: "switched off on this server" };
  const last = f.latestRun[id], okAge = age(f.lastSuccessAt[id], now), limit = staleAfterMs(p.cron);
  if (last?.outcome === "FAILED") return { kind: "schedule", id, verdict: "failing", detail: `newest run failed (${last.errorCode ?? "no code"}) for slot ${last.slot}` };
  if (last?.outcome === "RUNNING" && (age(last.slot, now) ?? 0) > 30 * MIN) return { kind: "schedule", id, verdict: "failing", detail: `slot ${last.slot} still RUNNING after 30 min` };
  if (okAge === null) return { kind: "schedule", id, verdict: last?.outcome === "MISSED" ? "attention" : "unknown", detail: last ? `no successful run yet (newest ${last.outcome})` : "no run recorded yet" };
  if (okAge > limit) return { kind: "schedule", id, verdict: "attention", detail: `last success ${mins(okAge)} ago (expected within ${mins(limit)}; cron ${p.cron})` };
  if (last?.outcome === "MISSED") return { kind: "schedule", id, verdict: "attention", detail: `newest slot MISSED; last success ${mins(okAge)} ago` };
  return { kind: "schedule", id, verdict: "working", detail: `last success ${mins(okAge)} ago` };
}

/** IST market window on a weekday (exchange holidays are not known here: a holiday reads as "attention", never as healthy). */
export function inMarketWindow(now: number): boolean {
  const ist = new Date(now + 330 * MIN), d = ist.getUTCDay(), m = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return d >= 1 && d <= 5 && m >= 9 * 60 + 25 && m <= 15 * 60 + 35;
}

function apiItems(f: Facts, now: number, o: Options): Item[] {
  const out: Item[] = [];
  if (!o.expect.has("owner_feed")) out.push({ kind: "api", id: "owner_feed_schedule", verdict: "off", detail: "not expected on this server (pass --expect owner_feed when OWNER_FEED_SCHEDULE=on)" });
  else {
    const a = age(f.ownerFeedRefreshAt, now);
    if (!inMarketWindow(now)) out.push({ kind: "api", id: "owner_feed_schedule", verdict: a === null ? "unknown" : "working", detail: `outside market hours; newest refresh ${a === null ? "never" : `${mins(a)} ago`}` });
    else if (a === null || a > 30 * MIN) out.push({ kind: "api", id: "owner_feed_schedule", verdict: "attention", detail: `no Kite refresh for ${a === null ? "ever" : mins(a)} during market hours: is the morning Kite sign-in done?` });
    else out.push({ kind: "api", id: "owner_feed_schedule", verdict: "working", detail: `newest refresh ${mins(a)} ago` });
  }
  if (!o.expect.has("news_feed")) out.push({ kind: "api", id: "news_feed_schedule", verdict: "off", detail: "not expected on this server (pass --expect news_feed when NEWS_FEED_SCHEDULE=on)" });
  else {
    const runs = f.newsRuns, a = age(runs[0]?.startedAt, now);
    if (runs.length === 0) out.push({ kind: "api", id: "news_feed_schedule", verdict: "unknown", detail: "no scheduled collection yet (a source needs an approved licence and to be turned on)" });
    else if (runs.length >= 5 && runs.slice(0, 5).every((r) => r.status === "FAILED")) out.push({ kind: "api", id: "news_feed_schedule", verdict: "failing", detail: "the last 5 scheduled collections failed" });
    else if (a !== null && a > 26 * HOUR) out.push({ kind: "api", id: "news_feed_schedule", verdict: "attention", detail: `newest scheduled collection ${mins(a)} ago` });
    else out.push({ kind: "api", id: "news_feed_schedule", verdict: "working", detail: `newest scheduled collection ${a === null ? "?" : mins(a)} ago (${runs[0]?.status})` });
  }
  return out;
}

/** Pure: every item and its verdict. */
export function evaluateHealth(f: Facts, now: number, o: Options = { expect: new Set() }): Item[] {
  return [
    ...PROCESS_IDS.map((id) => processItem(id, f, now)),
    ...LOOP_IDS.map((id) => loopItem(id, f, now)),
    ...SCHEDULE_IDS.map((id) => scheduleItem(id, f, now)),
    ...QUEUE_IDS.map((id) => queueItem(id, f, now)),
    ...apiItems(f, now, o),
  ];
}
export function exitCode(items: readonly Item[]): 0 | 1 | 2 {
  if (items.some((i) => i.verdict === "failing")) return 2;
  if (items.some((i) => i.verdict === "attention" || i.verdict === "unknown")) return 1;
  return 0;
}

const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());
export async function readFacts(client: Pick<pg.Client, "query">): Promise<Facts> {
  const hb = await client.query("select component, instance_id, state, last_beat_at, started_at, details from ops_process_heartbeats order by last_beat_at desc limit 500");
  const latest = await client.query("select distinct on (schedule_id) schedule_id, outcome, slot, finished_at, error_code from ops_schedule_runs order by schedule_id, slot desc");
  const ok = await client.query("select schedule_id, max(coalesce(finished_at, slot)) as at from ops_schedule_runs where outcome in ('RAN','SKIPPED_BY_SAFETY','SKIPPED_BY_POLICY') group by 1");
  const feed = await client.query("select max(created_at) as at from audit_events where event_type = 'INTEGRATION_FEED_REFRESH' and created_at > now() - interval '7 days'").catch(() => ({ rows: [{ at: null }] }));
  const news = await client.query("select status, started_at from news_collection_runs where trigger = 'SCHEDULE' order by started_at desc limit 5").catch(() => ({ rows: [] as Array<Record<string, unknown>> }));
  return {
    heartbeats: hb.rows.map((r: Record<string, unknown>) => ({ component: String(r["component"]), instanceId: String(r["instance_id"]), state: String(r["state"]), lastBeatAt: iso(r["last_beat_at"]) ?? "", startedAt: iso(r["started_at"]) ?? "", details: (r["details"] ?? {}) as HeartbeatFact["details"] })),
    latestRun: Object.fromEntries(latest.rows.map((r: Record<string, unknown>) => [String(r["schedule_id"]), { scheduleId: String(r["schedule_id"]), outcome: String(r["outcome"]), slot: iso(r["slot"]) ?? "", finishedAt: iso(r["finished_at"]), errorCode: (r["error_code"] as string | null) ?? null }])),
    lastSuccessAt: Object.fromEntries(ok.rows.map((r: Record<string, unknown>) => [String(r["schedule_id"]), iso(r["at"]) ?? undefined])),
    ownerFeedRefreshAt: iso(feed.rows[0]?.["at"]),
    newsRuns: news.rows.map((r: Record<string, unknown>) => ({ status: String(r["status"]), startedAt: iso(r["started_at"]) ?? "" })),
  };
}

export async function main(argv: string[], env: Record<string, string | undefined>, out: (s: string) => void = (s) => console.log(s)): Promise<number> {
  const json = argv.includes("--json");
  const ei = argv.indexOf("--expect"), ni = argv.indexOf("--now");
  const expect = new Set(ei >= 0 ? (argv[ei + 1] ?? "").split(",").map((s) => s.trim()).filter(Boolean) : []);
  for (const e of expect) if (e !== "owner_feed" && e !== "news_feed") { out("usage: --expect owner_feed,news_feed"); return 3; }
  const now = ni >= 0 ? Date.parse(argv[ni + 1] ?? "") : Date.now();
  if (Number.isNaN(now)) { out("usage: --now <ISO time>"); return 3; }
  const url = env["DATABASE_URL"]; if (!url) { out("DATABASE_URL is not set"); return 3; }
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 10_000, statement_timeout: 15_000, options: "-c default_transaction_read_only=on" });
  client.on("error", () => undefined);
  let facts: Facts;
  try { await client.connect(); facts = await readFacts(client); }
  catch (e) { out(json ? JSON.stringify({ ok: false, error: "database_unreadable", code: (e as { code?: string }).code ?? "UNKNOWN" }) : `CRITICAL database unreadable (${(e as { code?: string }).code ?? "UNKNOWN"})`); return 3; }
  finally { await client.end().catch(() => undefined); }
  const items = evaluateHealth(facts, now, { expect }), code = exitCode(items);
  if (json) out(JSON.stringify({ ok: code === 0, exitCode: code, at: new Date(now).toISOString(), items }));
  else {
    const label = code === 0 ? "OK" : code === 1 ? "WARNING" : "CRITICAL";
    out(`${label} twins background jobs: ${items.filter((i) => i.verdict === "failing").length} failing, ${items.filter((i) => i.verdict === "attention" || i.verdict === "unknown").length} need a look, ${items.filter((i) => i.verdict === "working").length} working, ${items.filter((i) => i.verdict === "off").length} off`);
    for (const i of items) out(`${i.verdict.padEnd(9)} ${i.kind.padEnd(8)} ${i.id.padEnd(28)} ${i.detail}`);
  }
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2), process.env).then((c) => process.exit(c), () => process.exit(3));
}
