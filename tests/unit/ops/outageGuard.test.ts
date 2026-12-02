/**
 * Step 45: a Redis or PostgreSQL outage must not end a service. The classifier and the two listeners are pure (an injected process, clock and exit), so they are tested exactly as they run.
 * The errors are SYNTHETIC, shaped like the ones ioredis, pg and Node raise.
 */
import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { classifyOutageError, installOutageGuard, throttledErrorLogger } from "../../../packages/shared/src/ops/outageGuard";

const named = (name: string, message: string, extra: Record<string, unknown> = {}): Error => Object.assign(new Error(message), { name }, extra);
const coded = (code: string, message = "connect failed"): Error => Object.assign(new Error(message), { code });

describe("classifyOutageError", () => {
  it("recognises what ioredis raises when Redis is gone (the error that ended the API on 30 Nov and 1 Dec 2026)", () => {
    expect(classifyOutageError(named("MaxRetriesPerRequestError", "Reached the max retries per request limit (which is 3). Refer to \"maxRetriesPerRequest\" option for details."))).toEqual({ kind: "REDIS", code: "MAX_RETRIES_PER_REQUEST" });
    expect(classifyOutageError(new Error("Connection is closed."))).toEqual({ kind: "REDIS", code: "CONNECTION_CLOSED" });
    expect(classifyOutageError(new Error("Stream isn't writeable and enableOfflineQueue options is false"))).toEqual({ kind: "REDIS", code: "STREAM_NOT_WRITEABLE" });
  });
  it("recognises a refused, reset or broken connection by its code, alone, as a cause, or inside Node's per-address AggregateError", () => {
    for (const code of ["ECONNREFUSED", "ECONNRESET", "EPIPE", "ETIMEDOUT", "EHOSTUNREACH"]) expect(classifyOutageError(coded(code))).toEqual({ kind: "NETWORK", code });
    expect(classifyOutageError(new AggregateError([coded("ECONNREFUSED"), coded("ECONNREFUSED")], "all addresses failed"))).toEqual({ kind: "NETWORK", code: "ECONNREFUSED" });
    expect(classifyOutageError(Object.assign(new Error("Failed query: select 1"), { cause: coded("ECONNREFUSED") }))).toEqual({ kind: "NETWORK", code: "ECONNREFUSED" });
    expect(classifyOutageError(Object.assign(new Error("outer"), { cause: Object.assign(new Error("middle"), { cause: named("MaxRetriesPerRequestError", "x") }) }))).toEqual({ kind: "REDIS", code: "MAX_RETRIES_PER_REQUEST" });
  });
  it("recognises PostgreSQL going away: SQLSTATE class 08, the shutdown codes, and pg's own connection messages", () => {
    for (const code of ["08000", "08003", "08006", "08P01", "57P01", "57P02", "57P03"]) expect(classifyOutageError(coded(code, "terminating connection"))).toEqual({ kind: "POSTGRES", code });
    expect(classifyOutageError(new Error("Connection terminated unexpectedly"))).toEqual({ kind: "POSTGRES", code: "CONNECTION_TERMINATED" });
    expect(classifyOutageError(new Error("Connection terminated due to connection timeout"))).toEqual({ kind: "POSTGRES", code: "CONNECTION_TERMINATED" });
    expect(classifyOutageError(new Error("timeout exceeded when trying to connect"))).toEqual({ kind: "POSTGRES", code: "CONNECT_TIMEOUT" });
  });
  it("everything else is NOT an outage: a programming error, a constraint violation, a permission error, a non-error, a self-referencing cause", () => {
    for (const e of [new TypeError("x is not a function"), coded("23505", "duplicate key"), coded("42501", "permission denied"), coded("ENOENT"), coded("ENOSPC"), new Error("Connection is closed by the user"), "ECONNREFUSED", null, undefined, 42, {}])
      expect(classifyOutageError(e), String(e)).toBeNull();
    const loop: { cause?: unknown; message: string } = { message: "loop" }; loop.cause = loop;
    expect(classifyOutageError(loop)).toBeNull();
    let deep: unknown = coded("ECONNREFUSED"); for (let i = 0; i < 6; i++) deep = { message: "wrap", cause: deep };
    expect(classifyOutageError(deep)).toBeNull(); // deeper than the fixed depth: not guessed
  });
});

describe("throttledErrorLogger (the `error` listener of a Redis client, a queue or a worker)", () => {
  it("logs a safe code and class name (never the message), at most once per window, with how many it suppressed", () => {
    let t = 1_000_000; const lines: Array<Record<string, unknown>> = [];
    const on = throttledErrorLogger((f) => lines.push(f), 10_000, () => t);
    on(coded("ECONNREFUSED", "connect ECONNREFUSED 127.0.0.1:56470 password=hunter2")); // logged
    for (let i = 0; i < 5; i++) { t += 1000; on(coded("ECONNREFUSED")); } // suppressed
    t += 10_000; on(named("MaxRetriesPerRequestError", "Reached the max retries per request limit")); // logged, reports the 5
    expect(lines).toEqual([{ errorCode: "ECONNREFUSED", errorName: "Error", suppressedSinceLast: 0 }, { errorCode: "UNEXPECTED_ERROR", errorName: "MaxRetriesPerRequestError", suppressedSinceLast: 5 }]);
    expect(JSON.stringify(lines)).not.toMatch(/hunter2|127\.0\.0\.1/);
  });
  it("never throws, even when the log function does (a throwing listener would be an uncaught exception on the emitter)", () => {
    const on = throttledErrorLogger(() => { throw new Error("log sink down"); });
    expect(() => on(new Error("x"))).not.toThrow();
    const e = new EventEmitter(); e.on("error", on);
    expect(() => e.emit("error", coded("EPIPE"))).not.toThrow(); // with a listener an `error` event no longer throws
  });
});

describe("installOutageGuard (the process's last resort)", () => {
  const setup = () => {
    const proc = new EventEmitter(), logs: Array<[string, Record<string, unknown>]> = [], fatal: unknown[] = []; let t = 5_000_000;
    const guard = installOutageGuard({ service: "api", proc, log: (event, fields) => logs.push([event, fields]), fatal: (r) => fatal.push(r), now: () => t, windowMs: 10_000 });
    return { proc, logs, fatal, guard, tick: (ms: number) => { t += ms; } };
  };
  it("listens to unhandledRejection only (never uncaughtException)", () => {
    const { proc } = setup();
    expect(proc.listenerCount("unhandledRejection")).toBe(1); expect(proc.eventNames()).toEqual(["unhandledRejection"]);
  });
  it("a lost Redis connection nobody handled is logged and SURVIVED: the process is not ended", () => {
    const { proc, logs, fatal, guard } = setup();
    proc.emit("unhandledRejection", named("MaxRetriesPerRequestError", "Reached the max retries per request limit (which is 3)."), Promise.resolve());
    expect(fatal).toEqual([]);
    expect(logs).toEqual([["ops.outage.unhandled_rejection", { service: "api", kind: "REDIS", outageCode: "MAX_RETRIES_PER_REQUEST", errorCode: "UNEXPECTED_ERROR", errorName: "MaxRetriesPerRequestError", suppressedSinceLast: 0, survivedTotal: 1 }]]);
    expect(guard.survived()).toBe(1);
  });
  it("an outage is one log line per kind per window, however many rejections it causes; the next window reports what was suppressed", () => {
    const { proc, logs, fatal, guard, tick } = setup();
    for (let i = 0; i < 40; i++) { proc.emit("unhandledRejection", coded("ECONNREFUSED")); tick(100); } // 4 s of refused connections
    proc.emit("unhandledRejection", coded("57P01", "terminating connection due to administrator command")); // a different kind: its own line
    expect(logs.map(([e, f]) => [e, f["kind"], f["outageCode"], f["suppressedSinceLast"]])).toEqual([["ops.outage.unhandled_rejection", "NETWORK", "ECONNREFUSED", 0], ["ops.outage.unhandled_rejection", "POSTGRES", "57P01", 0]]);
    tick(10_000); proc.emit("unhandledRejection", coded("EPIPE"));
    expect(logs[2]![1]).toMatchObject({ kind: "NETWORK", outageCode: "EPIPE", suppressedSinceLast: 39, survivedTotal: 42 });
    expect(fatal).toEqual([]); expect(guard.survived()).toBe(42);
  });
  it("any OTHER unhandled rejection still ends the process, after one log line: a programming error stays loud", () => {
    const { proc, logs, fatal, guard } = setup();
    const bug = new TypeError("Cannot read properties of undefined (reading 'id')");
    proc.emit("unhandledRejection", bug);
    expect(fatal).toEqual([bug]); expect(guard.survived()).toBe(0);
    expect(logs).toEqual([["ops.unhandled_rejection.fatal", { service: "api", errorCode: "UNEXPECTED_ERROR", errorName: "TypeError" }]]);
    expect(guard.handle(coded("23505", "duplicate key value"))).toBe("FATAL"); expect(guard.handle(undefined)).toBe("FATAL");
  });
  it("the default way to end is to rethrow from the listener (Node then exits 1 with the stack, as it did without the guard); a non-error reason becomes an Error", () => {
    const proc = new EventEmitter(); installOutageGuard({ service: "worker", proc, log: () => undefined });
    const bug = new RangeError("bad");
    expect(() => proc.emit("unhandledRejection", bug)).toThrow(bug);
    expect(() => proc.emit("unhandledRejection", "just a string")).toThrow(/unhandled rejection with a non-error reason/);
    expect(() => proc.emit("unhandledRejection", coded("ECONNRESET"))).not.toThrow();
  });
  it("a failing log sink never turns a survived outage into a crash", () => {
    const proc = new EventEmitter(); const guard = installOutageGuard({ service: "scheduler", proc, log: () => { throw new Error("sink"); }, fatal: () => { throw new Error("must not be called"); } });
    expect(() => proc.emit("unhandledRejection", coded("ECONNREFUSED"))).not.toThrow(); expect(guard.survived()).toBe(1);
  });
});
