import { describe, expect, it } from "vitest";
import { heartbeatVerdict, replacedInstances, worstState, type HeartbeatRow } from "../../../packages/shared/src/ops/health";
import { installGracefulShutdown } from "../../../apps/api/src/shutdown";
import { EventEmitter } from "node:events";

/**
 * D-1 (27 Nov 2026 acceptance audit). On :3180 the Operations Centre read the worker, and so the whole platform, as FAILED, although the worker actually running was HEALTHY.
 * The cause was a worker killed by the 22 Nov reboot whose row was never marked STOPPED. There were also 45 API rows left at RUNNING, because the API ended on `pkill` without its final beat.
 * The fixture below is the live shape of 27 Nov 06:37 UTC, with pids and times kept and ids shortened.
 */
const NOW = Date.parse("2026-11-27T06:37:30Z");
const hb = (o: Partial<HeartbeatRow>): HeartbeatRow => ({ component: "worker", instanceId: "w", dbRole: "twins_system", pid: 1, version: null, startedAt: "2026-11-26T15:49:30Z", lastBeatAt: "2026-11-27T06:37:20Z", beats: 1, state: "RUNNING", details: { intervalMs: 15_000 }, ...o });
const live = [
  hb({ instanceId: "worker:98766", startedAt: "2026-11-26T15:49:30Z", lastBeatAt: "2026-11-27T06:37:20Z" }),                                  // the running worker
  hb({ instanceId: "worker:17480", startedAt: "2026-11-21T22:48:17Z", lastBeatAt: "2026-11-22T21:19:54Z" }),                                  // killed by the reboot, still RUNNING
  hb({ instanceId: "worker:59802", startedAt: "2026-11-26T00:38:53Z", lastBeatAt: "2026-11-26T15:49:27Z", state: "STOPPED" }),                 // a clean restart
  hb({ component: "api", dbRole: "twins_app", instanceId: "api:98738", startedAt: "2026-11-26T15:49:29Z", lastBeatAt: "2026-11-27T06:37:25Z" }), // the running API
  hb({ component: "api", dbRole: "twins_app", instanceId: "api:5723", startedAt: "2026-11-26T08:50:02Z", lastBeatAt: "2026-11-26T15:49:19Z" }),  // ended by pkill: no final beat
  hb({ component: "api", dbRole: "twins_app", instanceId: "api:59771", startedAt: "2026-11-26T00:38:51Z", lastBeatAt: "2026-11-26T08:49:48Z" }),
];

describe("D-1: an instance a later start replaced is history, not health", () => {
  it("reproduces the live defect: judged naively, the worker state is FAILED although the running worker is HEALTHY", () => {
    const naive = live.filter((r) => r.component === "worker" && r.state !== "STOPPED").map((r) => heartbeatVerdict(r, NOW).state);
    expect(naive).toEqual(["HEALTHY", "FAILED"]); expect(worstState(naive)).toBe("FAILED");
  });
  it("the dead and stopped rows that a later start replaced are recognised; the running instances are not", () => {
    expect([...replacedInstances(live, NOW)].sort()).toEqual(["api:5723", "api:59771", "worker:17480", "worker:59802"]);
    const current = live.filter((r) => !replacedInstances(live, NOW).has(r.instanceId) && r.component === "worker").map((r) => heartbeatVerdict(r, NOW).state);
    expect(worstState(current)).toBe("HEALTHY");
  });
  it("a component that is really down stays FAILED: its newest instance is never replaced", () => {
    const down = [hb({ instanceId: "w-old", startedAt: "2026-11-20T00:00:00Z", lastBeatAt: "2026-11-21T00:00:00Z", state: "STOPPED" }), hb({ instanceId: "w-new", startedAt: "2026-11-26T00:00:00Z", lastBeatAt: "2026-11-26T12:00:00Z" })];
    const r = replacedInstances(down, NOW); expect([...r]).toEqual(["w-old"]);
    expect(heartbeatVerdict(down[1]!, NOW).state).toBe("FAILED");
    const stopped = [hb({ instanceId: "w-only", lastBeatAt: "2026-11-27T06:00:00Z", state: "STOPPED" })];
    expect(replacedInstances(stopped, NOW).size).toBe(0); // stopped with nothing started since: the worker is down, and the reader still sees it
  });
  it("two instances beating side by side are never replaced, and neither is one still inside its stale window", () => {
    const pair = [hb({ instanceId: "a", startedAt: "2026-11-27T06:00:00Z" }), hb({ instanceId: "b", startedAt: "2026-11-27T06:30:00Z" })];
    expect(replacedInstances(pair, NOW).size).toBe(0);
    const overlap = [hb({ instanceId: "old", startedAt: "2026-11-27T05:00:00Z", lastBeatAt: "2026-11-27T06:37:00Z" }), hb({ instanceId: "new", startedAt: "2026-11-27T06:37:10Z", lastBeatAt: "2026-11-27T06:37:25Z" })];
    expect(replacedInstances(overlap, NOW).size).toBe(0); // 30 s old: not yet past 3 beats, so a restart in progress is not called replaced
  });
  it("components never replace each other", () => {
    const mixed = [hb({ instanceId: "w-dead", startedAt: "2026-11-20T00:00:00Z", lastBeatAt: "2026-11-21T00:00:00Z" }), hb({ component: "api", instanceId: "api-new", startedAt: "2026-11-26T00:00:00Z" })];
    expect(replacedInstances(mixed, NOW).size).toBe(0);
  });
});

describe("D-1: the API ends on SIGTERM/SIGINT by closing the server (its onClose hooks write the final STOPPED beat)", () => {
  it("SIGTERM closes once and exits 0; the shutdown is logged", async () => {
    const proc = new EventEmitter(), exits: number[] = [], events: string[] = []; let closes = 0;
    installGracefulShutdown({ close: async () => { closes += 1; }, log: (e) => events.push(e), exit: (c) => exits.push(c), proc });
    proc.emit("SIGTERM"); await new Promise((r) => setTimeout(r, 10));
    expect(closes).toBe(1); expect(exits).toEqual([0]); expect(events).toEqual(["api.shutdown.started", "api.shutdown.done"]);
  });
  it("SIGINT does the same", async () => {
    const proc = new EventEmitter(), exits: number[] = []; let closes = 0;
    installGracefulShutdown({ close: async () => { closes += 1; }, log: () => undefined, exit: (c) => exits.push(c), proc });
    proc.emit("SIGINT"); await new Promise((r) => setTimeout(r, 10)); expect([closes, ...exits]).toEqual([1, 0]);
  });
  it("a close that hangs past the grace period exits 1; a second signal exits at once", async () => {
    const proc = new EventEmitter(), exits: number[] = [], events: string[] = [];
    installGracefulShutdown({ close: () => new Promise(() => undefined), log: (e) => events.push(e), exit: (c) => exits.push(c), graceMs: 100, proc });
    proc.emit("SIGTERM"); proc.emit("SIGTERM"); expect(exits).toEqual([1]); expect(events).toContain("api.shutdown.forced");
    await new Promise((r) => setTimeout(r, 150)); expect(exits).toEqual([1, 1]); expect(events).toContain("api.shutdown.timeout");
  });
  it("a failing close exits 1 and logs only the error's name", async () => {
    const proc = new EventEmitter(), exits: number[] = [], fields: Array<Record<string, unknown>> = [];
    installGracefulShutdown({ close: async () => { throw new TypeError("secret detail"); }, log: (_e, f) => fields.push(f), exit: (c) => exits.push(c), proc });
    proc.emit("SIGTERM"); await new Promise((r) => setTimeout(r, 10));
    expect(exits).toEqual([1]); expect(JSON.stringify(fields)).not.toContain("secret detail"); expect(fields.at(-1)).toMatchObject({ errorName: "TypeError" });
  });
  it("the API entry point installs it", async () => {
    const src = (await import("node:fs")).readFileSync(new URL("../../../apps/api/src/index.ts", import.meta.url), "utf8");
    expect(src).toMatch(/installGracefulShutdown\(\{ close: \(\) => server\.close\(\)/);
  });
});
