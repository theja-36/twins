import { describe, expect, it } from "vitest";
import { heartbeatVerdict, queueVerdict, worstState, type HeartbeatRow, type QueueProgress } from "../../../packages/shared/src/ops/health";
import { evaluateOpsAlerts, OPS_ALERT_RULES } from "../../../packages/shared/src/ops/alertRules";
import { isExchangeTradingDay, loadExchangeCalendar } from "../../../packages/shared/src/ops/calendar";
import { loadMarketHours, marketState } from "../../../packages/kite/src/marketHours";

const NOW = Date.parse("2026-11-16T05:00:00Z");
const hb = (over: Partial<HeartbeatRow> = {}, details: Partial<HeartbeatRow["details"]> = {}): HeartbeatRow => ({ component: "worker", instanceId: "w1", dbRole: "twins_system", pid: 10, version: null, startedAt: "2026-11-16T04:00:00Z", lastBeatAt: "2026-11-16T04:59:55Z", beats: 240, state: "RUNNING", details: { intervalMs: 15_000, ...details }, ...over });
const qp = (over: Partial<QueueProgress> = {}): QueueProgress => ({ name: "signal_queue", concurrency: 2, active: 0, completed: 10, failed: 0, retried: 0, stalled: 0, lastStartedAt: null, lastCompletedAt: "2026-11-16T04:58:00Z", lastFailedAt: null, lastFailureCode: null, maxDurationMs: 100, lockDurationMs: 60000, ...over });

describe("R3 health: progress, not liveness", () => {
  it("heartbeat age decides HEALTHY / STALE / FAILED; none is UNKNOWN; STOPPED is FAILED", () => {
    expect(heartbeatVerdict(hb(), NOW).state).toBe("HEALTHY");
    expect(heartbeatVerdict(hb({ lastBeatAt: "2026-11-16T04:59:00Z" }), NOW).state).toBe("STALE");
    expect(heartbeatVerdict(hb({ lastBeatAt: "2026-11-16T04:57:00Z" }), NOW)).toEqual({ state: "FAILED", reasons: ["HEARTBEAT_MISSING"] });
    expect(heartbeatVerdict(null, NOW).state).toBe("UNKNOWN");
    expect(heartbeatVerdict(hb({ state: "STOPPED" }), NOW).state).toBe("FAILED");
  });
  it("a fresh heartbeat with a stalled loop, stalled jobs or newer failures than successes is DEGRADED", () => {
    expect(heartbeatVerdict(hb({}, { loops: [{ name: "management", intervalMs: 15_000, ticks: 3, failures: 0, lastTickAt: "2026-11-16T04:50:00Z", lastOkAt: "2026-11-16T04:50:00Z", lastFailureCode: null, running: false }] }), NOW).reasons).toEqual(["LOOP_STALLED:management"]);
    expect(heartbeatVerdict(hb({}, { queues: [qp({ stalled: 1 })] }), NOW).reasons).toEqual(["JOBS_STALLED:signal_queue"]);
    expect(heartbeatVerdict(hb({}, { queues: [qp({ lastFailedAt: "2026-11-16T04:59:00Z", failed: 3 })] }), NOW)).toEqual({ state: "DEGRADED", reasons: ["JOBS_FAILING:signal_queue"] });
  });
  it("a queue with old waiting work and no consumer progress is NOT_PROGRESSING even when a worker is 'connected'", () => {
    const live = { name: "signal_queue", available: true, waiting: 5, active: 0, workers: 1, oldestWaitingAt: "2026-11-16T04:30:00Z" };
    expect(queueVerdict(live, [qp({ lastCompletedAt: "2026-11-16T04:20:00Z" })], NOW).reasons).toContain("NOT_PROGRESSING");
    expect(queueVerdict(live, [qp()], NOW).state).toBe("HEALTHY"); // a completion 2 minutes ago: it moves
    expect(queueVerdict({ ...live, workers: 0 }, [], NOW)).toEqual({ state: "FAILED", reasons: ["NO_CONSUMER"] });
    expect(queueVerdict({ name: "q", available: false }, [], NOW).state).toBe("UNAVAILABLE");
    expect(worstState(["HEALTHY", "STALE", "DEGRADED"])).toBe("DEGRADED");
  });
});

describe("R3 alert rules", () => {
  const base = { now: NOW, components: [], queues: [], schedules: [], budgets: [], backup: { exported: true, lastOkAt: "2026-11-16T01:00:00Z", lastAttemptOk: true }, redisOk: true };
  it("every rule has a severity, trigger, threshold, cooldown and resolution", () => {
    for (const r of OPS_ALERT_RULES) { expect(r.trigger.length).toBeGreaterThan(10); expect(r.threshold.length).toBeGreaterThan(2); expect(r.cooldownMs).toBeGreaterThan(0); expect(r.resolution.length).toBeGreaterThan(3); }
  });
  it("healthy facts raise nothing", () => { expect(evaluateOpsAlerts(base)).toEqual([]); });
  it("missing heartbeat, uncertain budget (aged), stale backup, unexported backup and Redis down each raise their rule", () => {
    const out = evaluateOpsAlerts({ ...base, components: [{ component: "scheduler", instanceId: null, verdict: { state: "UNKNOWN", reasons: ["NO_HEARTBEAT_RECORDED"] } }],
      budgets: [{ kind: "NEWS", category: "NEWS_START_UNCERTAIN", n: 2, totalUsd: 1.5, oldestAt: "2026-11-14T00:00:00Z" }, { kind: "AI", category: "AI_RECONCILED", n: 4, totalUsd: 0.2, oldestAt: null }],
      backup: { exported: true, lastOkAt: "2026-11-14T00:00:00Z", lastAttemptOk: true }, redisOk: false });
    expect(out.map((a) => a.ruleId).sort()).toEqual(["ops.backup.stale", "ops.budget.uncertain_aged", "ops.component.heartbeat_missing", "ops.redis.unreachable"]);
    expect(out.find((a) => a.ruleId === "ops.budget.uncertain_aged")!.subject).toBe("NEWS/NEWS_START_UNCERTAIN");
    expect(evaluateOpsAlerts({ ...base, backup: { exported: false, lastOkAt: null, lastAttemptOk: null } }).map((a) => a.ruleId)).toEqual(["ops.backup.status_unavailable"]);
  });
  it("alert details carry identifiers and numbers only (no free text from the inputs)", () => {
    const out = evaluateOpsAlerts({ ...base, components: [{ component: "worker", instanceId: "w 1<script>", verdict: { state: "DEGRADED", reasons: ["LOOP_STALLED:management"] } }] });
    expect(out[0]!.subject).toMatch(/^[A-Za-z0-9_.:/-]+$/);
  });
});

describe("R3 exchange calendar: the same configuration and rules as the Kite market-hours module", () => {
  it("weekend and configured-holiday classification matches marketState for every day of a year", () => {
    const env = { TWINS_KITE_HOLIDAYS: "2026-01-26,2026-03-03,2026-10-02,2026-11-24" };
    const cal = loadExchangeCalendar(env), kite = loadMarketHours(env);
    for (let d = 0; d < 365; d++) {
      const at = new Date(Date.parse("2026-01-01T06:00:00Z") + d * 86_400_000);
      const k = marketState(at, kite);
      expect(isExchangeTradingDay(at, cal), at.toISOString()).toBe(k !== "weekend" && k !== "holiday");
    }
    expect(() => loadExchangeCalendar({ TWINS_KITE_HOLIDAYS: "2026-13-40" })).toThrow();
    expect(loadExchangeCalendar({}).configured).toBe(false);
  });
});
