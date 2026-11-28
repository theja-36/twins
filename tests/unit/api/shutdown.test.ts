import { EventEmitter } from "node:events";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installGracefulShutdown } from "../../../apps/api/src/shutdown";

/**
 * D-1 (27 Nov 2026 acceptance audit): the API closes cleanly on SIGTERM / SIGINT, so its heartbeat's final STOPPED beat (a Fastify onClose hook) is written before the process exits.
 * Before the fix the process had no handler and died at once, leaving its heartbeat row RUNNING for ever. Nothing here rewrites a stored row: the only write a stop causes is the stopping instance's own final beat.
 */
function harness(close: () => Promise<unknown>, graceMs?: number) {
  const proc = new EventEmitter(), exits: number[] = [], events: Array<[string, Record<string, unknown>]> = [];
  const h = installGracefulShutdown({ close, log: (e, f) => events.push([e, f]), exit: (c) => exits.push(c), proc, ...(graceMs === undefined ? {} : { graceMs }) });
  return { proc, exits, events, h, names: () => events.map(([e]) => e) };
}
afterEach(() => { vi.useRealTimers(); });

describe("graceful API shutdown (D-1)", () => {
  it("SIGTERM closes the server (its onClose hooks run, the final beat among them) and only then exits 0", async () => {
    const order: string[] = [], app = Fastify();
    app.addHook("onClose", async () => { order.push("final heartbeat written"); });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const t = harness(async () => { await app.close(); order.push("server closed"); });
    t.proc.emit("SIGTERM");
    for (let i = 0; i < 200 && t.exits.length === 0; i++) await new Promise((r) => setTimeout(r, 5)); // the close completes asynchronously
    expect(order).toEqual(["final heartbeat written", "server closed"]);
    expect(t.exits).toEqual([0]);
    expect(t.names()).toEqual(["api.shutdown.started", "api.shutdown.done"]);
  });
  it("SIGINT is handled the same way", async () => {
    const t = harness(async () => undefined);
    t.proc.emit("SIGINT"); await new Promise((r) => setImmediate(r));
    expect(t.exits).toEqual([0]); expect(t.events[0]).toEqual(["api.shutdown.started", { signal: "SIGINT", graceMs: 10_000 }]);
  });
  it("a close that fails exits 1 and records only the error's class (a message may carry row values)", async () => {
    const t = harness(async () => { throw new TypeError("secret row value 42"); });
    t.proc.emit("SIGTERM"); await new Promise((r) => setImmediate(r));
    expect(t.exits).toEqual([1]);
    expect(t.events.at(-1)).toEqual(["api.shutdown.failed", { signal: "SIGTERM", errorName: "TypeError" }]);
    expect(JSON.stringify(t.events)).not.toContain("secret row value");
  });
  it("a close that hangs past the grace period exits 1, so a stuck connection cannot hold a restart", async () => {
    vi.useFakeTimers();
    const t = harness(() => new Promise(() => undefined), 500);
    t.proc.emit("SIGTERM");
    vi.advanceTimersByTime(499); expect(t.exits).toEqual([]);
    vi.advanceTimersByTime(1); expect(t.exits).toEqual([1]);
    expect(t.names()).toEqual(["api.shutdown.started", "api.shutdown.timeout"]);
  });
  it("a second signal while closing exits 1 at once", async () => {
    const t = harness(() => new Promise(() => undefined));
    t.proc.emit("SIGTERM"); t.proc.emit("SIGTERM");
    expect(t.exits).toEqual([1]); expect(t.names()).toEqual(["api.shutdown.started", "api.shutdown.forced"]);
  });
  it("the grace period has a floor, so a zero or negative setting cannot skip the close", async () => {
    vi.useFakeTimers();
    const t = harness(() => new Promise(() => undefined), 0);
    t.proc.emit("SIGTERM"); vi.advanceTimersByTime(99); expect(t.exits).toEqual([]); vi.advanceTimersByTime(1); expect(t.exits).toEqual([1]);
  });
});
