/**
 * Deploy-time kit "monitoring": scripts/ops/health-check.ts verdicts, on SYNTHETIC facts (no database). The identifiers must stay those of the admin
 * "What's running" page (frontend/src/screens/admin/systemCatalogue.ts), which is checked by reading that file's text.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { API_SCHEDULE_IDS, evaluateHealth, exitCode, inMarketWindow, LOOP_IDS, main, QUEUE_IDS, SCHEDULE_IDS, staleAfterMs, type Facts, type HeartbeatFact, type Item } from "../../../scripts/ops/health-check";

const NOW = Date.parse("2026-12-07T06:00:00Z"); // Monday 11:30 IST: inside market hours
const ago = (ms: number): string => new Date(NOW - ms).toISOString();
const MIN = 60_000, HOUR = 3_600_000;
const loop = (name: string, o: Partial<{ intervalMs: number; ticks: number; failures: number; lastTickAt: string | null; lastOkAt: string | null; lastFailureCode: string | null; running: boolean }> = {}) =>
  ({ name, intervalMs: 30_000, ticks: 10, failures: 0, lastTickAt: ago(10_000), lastOkAt: ago(10_000), lastFailureCode: null, running: false, ...o });
const hb = (component: string, o: Partial<HeartbeatFact> = {}): HeartbeatFact => ({ component, instanceId: `${component}:h:1`, state: "RUNNING", lastBeatAt: ago(5_000), startedAt: ago(HOUR), details: { intervalMs: 15_000 }, ...o });
const healthy = (): Facts => ({
  heartbeats: [
    hb("api"),
    hb("worker", { details: { intervalMs: 15_000, loops: LOOP_IDS.map((n) => loop(n)), queues: QUEUE_IDS.map((n) => ({ name: n, completed: 5, failed: 0, stalled: 0, lastCompletedAt: ago(MIN), lastFailedAt: null })) } }),
    hb("scheduler", { details: { intervalMs: 15_000, schedules: SCHEDULE_IDS.map((id) => ({ id, cron: id === "ops_retention_prune" ? "17 21 * * *" : id === "market_bars_enqueue" ? "0 4 * * 1-5" : "* * * * *", enabled: true })) } }),
  ],
  latestRun: Object.fromEntries(SCHEDULE_IDS.map((id) => [id, { scheduleId: id, outcome: "RAN", slot: ago(MIN), finishedAt: ago(MIN - 1000), errorCode: null }])),
  lastSuccessAt: Object.fromEntries(SCHEDULE_IDS.map((id) => [id, ago(MIN)])),
  ownerFeedRefreshAt: ago(4 * MIN),
  newsRuns: [{ status: "SUCCEEDED", startedAt: ago(HOUR) }],
});
const find = (items: Item[], id: string): Item => { const i = items.find((x) => x.id === id); if (!i) throw new Error(`no item ${id}`); return i; };

describe("health check: identifiers", () => {
  it("uses the same loop, schedule and queue identifiers as the admin catalogue", () => {
    const cat = readFileSync("frontend/src/screens/admin/systemCatalogue.ts", "utf8");
    for (const id of LOOP_IDS) expect(cat).toContain(`loop: "${id}"`);
    for (const id of SCHEDULE_IDS) expect(cat).toContain(`schedule: "${id}"`);
    for (const id of QUEUE_IDS) expect(cat).toContain(`queue: "${id}"`);
    expect(API_SCHEDULE_IDS).toEqual(["owner_feed_schedule", "news_feed_schedule"]);
  });
});

describe("health check: verdicts", () => {
  it("everything fresh and expected: all working, exit 0", () => {
    const items = evaluateHealth(healthy(), NOW, { expect: new Set(["owner_feed", "news_feed"]) });
    expect(items.filter((i) => i.verdict !== "working")).toEqual([]);
    expect(exitCode(items)).toBe(0);
  });
  it("API-side schedules not expected are off, not unknown", () => {
    const items = evaluateHealth(healthy(), NOW);
    expect(find(items, "owner_feed_schedule").verdict).toBe("off");
    expect(exitCode(items)).toBe(0);
  });
  it("a dead worker is failing and its loops are unknown, never healthy", () => {
    const f = healthy(); f.heartbeats = f.heartbeats.map((h) => (h.component === "worker" ? { ...h, lastBeatAt: ago(10 * MIN) } : h));
    const items = evaluateHealth(f, NOW);
    expect(find(items, "worker").verdict).toBe("failing");
    expect(find(items, "pipeline").verdict).toBe("working"); // a late heartbeat alone does not judge loops (the process line carries it)
    f.heartbeats = f.heartbeats.filter((h) => h.component !== "worker");
    const gone = evaluateHealth(f, NOW);
    expect(find(gone, "worker").verdict).toBe("failing");
    expect(find(gone, "pipeline").verdict).toBe("unknown");
    expect(find(gone, "signal_queue").verdict).toBe("unknown");
    expect(exitCode(gone)).toBe(2);
  });
  it("a loop that failed last is failing; a late loop needs attention; an absent loop is off", () => {
    const f = healthy(), w = f.heartbeats.find((h) => h.component === "worker");
    if (!w?.details.loops) throw new Error("fixture");
    w.details.loops = w.details.loops.filter((l) => l.name !== "web_crawl_loop").map((l) => (l.name === "pipeline" ? { ...l, lastFailureCode: "DB_TIMEOUT", failures: 2 } : l.name === "management" ? { ...l, lastTickAt: ago(10 * MIN) } : l));
    const items = evaluateHealth(f, NOW);
    expect(find(items, "pipeline")).toMatchObject({ verdict: "failing" });
    expect(find(items, "pipeline").detail).toContain("DB_TIMEOUT");
    expect(find(items, "management").verdict).toBe("attention");
    expect(find(items, "web_crawl_loop").verdict).toBe("off");
  });
  it("schedules: failed, still running, missed, stale, disabled and not set up", () => {
    const f = healthy(), s = f.heartbeats.find((h) => h.component === "scheduler");
    if (!s?.details.schedules) throw new Error("fixture");
    s.details.schedules = s.details.schedules.filter((x) => x.id !== "opportunity_cycle_enqueue").map((x) => (x.id === "market_bars_enqueue" ? { ...x, enabled: false } : x));
    f.latestRun["risk_decision_expiry"] = { scheduleId: "risk_decision_expiry", outcome: "FAILED", slot: ago(MIN), finishedAt: ago(MIN), errorCode: "SAFETY_UNREADABLE" };
    f.latestRun["circuit_breaker_evaluation"] = { scheduleId: "circuit_breaker_evaluation", outcome: "RUNNING", slot: ago(45 * MIN), finishedAt: null, errorCode: null };
    f.latestRun["ops_alert_evaluation"] = { scheduleId: "ops_alert_evaluation", outcome: "MISSED", slot: ago(MIN), finishedAt: ago(MIN), errorCode: "NOT_RUN" };
    f.lastSuccessAt["ops_retention_prune"] = ago(30 * HOUR);
    const items = evaluateHealth(f, NOW);
    expect(find(items, "risk_decision_expiry").verdict).toBe("failing");
    expect(find(items, "circuit_breaker_evaluation").verdict).toBe("failing");
    expect(find(items, "ops_alert_evaluation").verdict).toBe("attention");
    expect(find(items, "ops_retention_prune").verdict).toBe("attention");
    expect(find(items, "market_bars_enqueue").verdict).toBe("off");
    expect(find(items, "opportunity_cycle_enqueue").verdict).toBe("off");
  });
  it("a stopped scheduler fails every schedule", () => {
    const f = healthy(); f.heartbeats = f.heartbeats.map((h) => (h.component === "scheduler" ? { ...h, state: "STOPPED" } : h));
    const items = evaluateHealth(f, NOW);
    for (const id of SCHEDULE_IDS) expect(find(items, id).verdict).toBe("failing");
  });
  it("queues: a recent failure after the last completion is failing; stalled needs attention", () => {
    const f = healthy(), w = f.heartbeats.find((h) => h.component === "worker");
    if (!w?.details.queues) throw new Error("fixture");
    w.details.queues = w.details.queues.map((q) => (q.name === "signal_queue" ? { ...q, lastFailedAt: ago(30_000), failed: 1 } : q.name === "market_queue" ? { ...q, stalled: 2 } : q));
    const items = evaluateHealth(f, NOW);
    expect(find(items, "signal_queue").verdict).toBe("failing");
    expect(find(items, "market_queue").verdict).toBe("attention");
  });
  it("owner feed: no refresh for 30 min in market hours needs attention; outside hours it is not judged stale", () => {
    const f = healthy(); f.ownerFeedRefreshAt = ago(2 * HOUR);
    expect(find(evaluateHealth(f, NOW, { expect: new Set(["owner_feed"]) }), "owner_feed_schedule").verdict).toBe("attention");
    const evening = Date.parse("2026-12-07T14:00:00Z");
    expect(inMarketWindow(evening)).toBe(false);
    expect(find(evaluateHealth(f, evening, { expect: new Set(["owner_feed"]) }), "owner_feed_schedule").verdict).toBe("working");
  });
  it("news feed: five failed scheduled collections in a row are failing; none yet is unknown", () => {
    const f = healthy(); f.newsRuns = Array.from({ length: 5 }, () => ({ status: "FAILED", startedAt: ago(HOUR) }));
    expect(find(evaluateHealth(f, NOW, { expect: new Set(["news_feed"]) }), "news_feed_schedule").verdict).toBe("failing");
    f.newsRuns = [];
    expect(find(evaluateHealth(f, NOW, { expect: new Set(["news_feed"]) }), "news_feed_schedule").verdict).toBe("unknown");
  });
  it("staleness window follows the cron shape", () => {
    expect(staleAfterMs("* * * * *")).toBe(15 * MIN);
    expect(staleAfterMs("17 21 * * *")).toBe(26 * HOUR);
    expect(staleAfterMs("0 4 * * 1-5")).toBe(74 * HOUR);
    expect(staleAfterMs("*/15 3-10 * * 1-5")).toBe(74 * HOUR);
  });
});

describe("health check: command line", () => {
  it("refuses bad arguments and a missing DATABASE_URL with exit 3, printing no connection string", async () => {
    const out: string[] = [];
    expect(await main(["--expect", "kite"], {}, (s) => out.push(s))).toBe(3);
    expect(await main([], {}, (s) => out.push(s))).toBe(3);
    expect(out.join("\n")).not.toMatch(/postgres(ql)?:\/\//);
  });
});
