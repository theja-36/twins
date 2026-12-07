import { describe, expect, it } from "vitest";
import { agoText, catalogue, cronText, everyText, tally, type Evidence } from "./systemCatalogue";
import type { OpsScheduler, OpsWorkers } from "@/api/opsTypes";

const NOW = Date.parse("2026-12-05T10:00:00.000Z");
const iso = (secAgo: number) => new Date(NOW - secAgo * 1000).toISOString();
const verdict = (state: "HEALTHY" | "FAILED") => ({ state, reasons: state === "FAILED" ? ["HEARTBEAT_MISSING"] : [] });
const loop = (name: string, o: Partial<OpsWorkers["processes"][number]["details"]["loops"][number]> = {}) => ({ name, intervalMs: 15_000, ticks: 10, failures: 0, lastTickAt: iso(5), lastOkAt: iso(5), lastFailureCode: null, running: false, ...o });
function workers(loops: ReturnType<typeof loop>[], v: "HEALTHY" | "FAILED" = "HEALTHY"): OpsWorkers {
  return {
    asOf: iso(0), workerState: v, note: "",
    processes: [{ component: "worker", instanceId: "w1", dbRole: "twins_worker", pid: 1, version: null, startedAt: iso(3600), lastBeatAt: iso(5), beatAgeSeconds: 5, beats: 100, state: "RUNNING", verdict: verdict(v), details: { queues: [], loops, eventLoopMaxBlockMs: null, notes: [] } },
      { component: "scheduler", instanceId: "s1", dbRole: "twins_scheduler", pid: 2, version: null, startedAt: iso(3600), lastBeatAt: iso(5), beatAgeSeconds: 5, beats: 100, state: "RUNNING", verdict: verdict("HEALTHY"), details: { queues: [], loops: [], eventLoopMaxBlockMs: null, notes: [] } }],
    queues: [{ name: "signal_queue", available: true, waiting: 2, active: 0, failed: 0, oldestWaitingAgeSeconds: 3, verdict: verdict("HEALTHY") }],
  };
}
const byId = (e: Evidence, id: string) => { const i = catalogue(e, NOW).find((x) => x.id === id); if (!i) throw new Error(id); return i; };

describe("the live-system catalogue", () => {
  it("a loop that ran recently is working; one whose last run failed is not working", () => {
    expect(byId({ workers: workers([loop("management")]) }, "management").run).toBe("working");
    const f = byId({ workers: workers([loop("management", { lastFailureCode: "DB_TIMEOUT", failures: 1 })]) }, "management");
    expect(f.run).toBe("failing"); expect(f.detail).toContain("DB_TIMEOUT");
  });
  it("a loop that stopped ticking is late, not working", () => {
    const i = byId({ workers: workers([loop("management", { lastTickAt: iso(600), lastOkAt: iso(600) })]) }, "management");
    expect(i.run).toBe("attention"); expect(i.label).toBe("Late");
  });
  it("a loop missing from a healthy worker is switched off; without any worker evidence it is not reported (never working)", () => {
    expect(byId({ workers: workers([]) }, "management").run).toBe("off");
    expect(byId({}, "management").run).toBe("unknown");
    expect(byId({ workers: workers([loop("management")], "FAILED") }, "management").run).toBe("failing");
  });
  it("schedules: disabled reads switched off, a missing scheduler reads down", () => {
    const sched = (enabled: boolean): OpsScheduler => ({ asOf: iso(0), note: "", exchangeHolidaysConfigured: true, history: [],
      scheduler: { instanceId: "s1", dbRole: "r", startedAt: iso(3600), lastBeatAt: iso(5), verdict: verdict("HEALTHY"), timezone: "Asia/Kolkata" },
      schedules: [{ id: "market_bars_enqueue", policy: "RUN_ONCE", enabled, detectable: true, detectError: null, cron: "30 16 * * 1-5", timezone: "Asia/Kolkata", lastRun: null, lastSuccessAt: null, nextExpectedAt: null, previousExpectedAt: null, expectedInWindow: 0, unaccountedMissed: [], recordedMissed: 0, openMissed: 0, failedInWindow: 0, runningTooLong: [], state: enabled ? "HEALTHY" : "DISABLED", effect: "x", sessionAware: false, catchUpWindowMs: 0 }] });
    const off = byId({ scheduler: sched(false) }, "s-bars");
    expect(off.run).toBe("off"); expect(off.cadence).toBe("Weekdays at 16:30 IST");
    expect(byId({ scheduler: { ...sched(true), scheduler: null } }, "s-bars").run).toBe("failing");
    expect(byId({ scheduler: sched(true) }, "s-expiry").run).toBe("off");
  });
  it("real-money trading is always off by design; the kill switch on is a failure", () => {
    const system = { status: "ok", service: "api", uptimeSeconds: 1, database: { ok: true }, redis: { ok: true }, runtimeState: { available: true, TRADING_ENABLED: true, INTAKE_ENABLED: true, KILL_SWITCH_ACTIVE: true }, outbox: { available: false }, lastSuccessfulBackupAt: null, lastSuccessfulAuditVerificationAt: null } as unknown as Evidence["system"];
    expect(byId({ system }, "sw-live").label).toBe("Off by design");
    expect(byId({ system }, "sw-kill").run).toBe("failing");
  });
  it("the tally counts every state", () => {
    const t = tally(catalogue({}, NOW));
    expect(t.working).toBe(0); expect(t.unknown + t.off + t.failing + t.attention).toBeGreaterThan(20);
  });
  it("plain time and timetable wording", () => {
    expect(everyText(15_000)).toBe("Every 15 seconds"); expect(everyText(300_000)).toBe("Every 5 minutes"); expect(everyText(3_600_000)).toBe("Every hour");
    expect(cronText("*/5 * * * *", "Asia/Kolkata")).toBe("Every 5 minutes"); expect(cronText("15 9 * * *", "Asia/Kolkata")).toBe("Every day at 09:15 IST"); expect(cronText("0 0 1 * *", "UTC")).toBe("On a timetable");
    expect(agoText(null)).toBe("never"); expect(agoText(30)).toBe("30 s ago"); expect(agoText(7200)).toBe("2 h ago");
  });
});
