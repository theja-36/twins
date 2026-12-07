/**
 * R3: the BullMQ LOCK HYPOTHESIS, verified on REAL Redis instead of assumed. Hypothesis under test (from the R3 brief): "long-running jobs lose their lock and are processed twice".
 * Each case runs real BullMQ workers (in separate child processes where the case needs to block an event loop or kill a process) on the dedicated test Redis (127.0.0.1:16379), with short TEST-ONLY
 * lock settings so the effects appear in seconds. Production settings are in services/worker/src/reliability.ts.
 *
 * GATED like the existing crash suite: TWINS_CRASH_TEST=1 and TWINS_CI=1 (a dedicated Redis must be on 16379). Optional Docker case: TWINS_R3_REDIS_CONTAINER names the test Redis container to pause.
 */
import { execFileSync, fork, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { Queue, QueueEvents, Worker } from "bullmq";
import { Redis } from "ioredis";
import { afterAll, describe, expect, it } from "vitest";

const enabled = process.env["TWINS_CRASH_TEST"] === "1" && process.env["TWINS_CI"] === "1";
const REDIS = "redis://127.0.0.1:16379";
const CHILD = new URL("./crash/r3LockChild.ts", import.meta.url).pathname;
interface Child { proc: ChildProcess; ipc: Array<Record<string, unknown>> }
const children: Child[] = []; const closers: Array<() => Promise<unknown>> = [];
const spawn = (args: Record<string, string | number>): Child => {
  const proc = fork(CHILD, Object.entries(args).map(([k, v]) => `--${k}=${v}`), { execArgv: ["--import", "tsx"], silent: true, env: { ...process.env, REDIS_URL: REDIS, TWINS_CI: "1", NODE_ENV: "test" } });
  const c: Child = { proc, ipc: [] }; proc.on("message", (m) => c.ipc.push(m as Record<string, unknown>)); children.push(c); return c;
};
const until = async <T>(fn: () => T | undefined | null | false, ms: number, what: string): Promise<T> => { const end = Date.now() + ms; for (;;) { const v = fn(); if (v) return v as T; if (Date.now() > end) throw new Error(`timeout: ${what}`); await new Promise((r) => setTimeout(r, 50)); } };
const qname = (k: string): string => `r3-lock-${k}-${randomBytes(3).toString("hex")}`;
const queue = (name: string): Queue => { const q = new Queue(name, { connection: new Redis(REDIS, { maxRetriesPerRequest: 3 }) }); closers.push(async () => { await q.obliterate({ force: true }).catch(() => undefined); await q.close(); }); return q; };

afterAll(async () => {
  for (const c of children) if (c.proc.exitCode === null && c.proc.signalCode === null) c.proc.kill("SIGKILL"); // only our own child handles
  for (const f of closers.reverse()) await f().catch(() => undefined);
});

describe.skipIf(!enabled)("R3 BullMQ lock hypothesis (real Redis, real processes)", () => {
  it("REFUTED for asynchronous work: a job running 4x its lockDuration keeps its lock (renewed every lock/2), is never stalled and runs ONCE", async () => {
    const name = qname("async"); const q = queue(name);
    const c = spawn({ queue: name, mode: "async", blockMs: 4000, lock: 1000, stalled: 500 });
    const watcher = spawn({ queue: name, mode: "async", blockMs: 0, lock: 1000, stalled: 500 }); // a second worker running the stalled checker the whole time
    await until(() => c.ipc.find((m) => m["type"] === "ready") && watcher.ipc.find((m) => m["type"] === "ready"), 20_000, "ready");
    const job = await q.add("long", { n: 1 }, { attempts: 1 });
    await until(() => [...c.ipc, ...watcher.ipc].find((m) => m["type"] === "completed" && m["jobId"] === job.id), 20_000, "completed");
    await new Promise((r) => setTimeout(r, 1500));
    const started = [...c.ipc, ...watcher.ipc].filter((m) => m["type"] === "started" && m["jobId"] === job.id);
    expect(started).toHaveLength(1);
    expect([...c.ipc, ...watcher.ipc].filter((m) => m["type"] === "stalled")).toHaveLength(0);
    expect((await q.getJob(job.id!))?.finishedOn).toBeTruthy();
  }, 60_000);

  it("CONFIRMED for event-loop blocking: a job that blocks its process longer than lockDuration loses the lock, is detected STALLED by another worker and re-delivered (processed twice)", async () => {
    const name = qname("block"); const q = queue(name);
    const blocker = spawn({ queue: name, mode: "block", blockMs: 3500, lock: 1000, stalled: 500 });
    await until(() => blocker.ipc.find((m) => m["type"] === "ready"), 20_000, "blocker ready");
    const job = await q.add("cpu", { n: 1 }, { attempts: 1 });
    await until(() => blocker.ipc.find((m) => m["type"] === "started"), 10_000, "blocker started");
    const rescuer = spawn({ queue: name, mode: "async", blockMs: 10, lock: 1000, stalled: 500, maxStalled: 1 }); // joins while the blocker's loop is frozen
    await until(() => rescuer.ipc.find((m) => m["type"] === "started" && m["jobId"] === job.id), 20_000, "re-delivered to the rescuer");
    // the blocker's busy-wait ends and its handler RETURNS (its side effects already happened), but BullMQ refuses the stale completion: the lock is gone
    await until(() => blocker.ipc.find((m) => m["type"] === "error" && /Missing lock for job/.test(String(m["error"]))), 20_000, "blocker's stale completion refused");
    const all = [...blocker.ipc, ...rescuer.ipc];
    expect(all.filter((m) => m["type"] === "started" && m["jobId"] === job.id)).toHaveLength(2); // processed TWICE: the duplicate the hypothesis predicts, for this cause only
    expect(all.some((m) => m["type"] === "stalled" && m["jobId"] === job.id)).toBe(true);
    expect(rescuer.ipc.some((m) => m["type"] === "completed" && m["jobId"] === job.id)).toBe(true);
    expect(blocker.ipc.some((m) => m["type"] === "completed")).toBe(false); // the first run's result is discarded: only the re-delivered run completes
  }, 60_000);

  it("SIGKILL mid-job: the dead worker's job is recovered by a replacement after lockDuration + stalledInterval (re-delivery: the handler must be idempotent)", async () => {
    const name = qname("kill"); const q = queue(name);
    const victim = spawn({ queue: name, mode: "hold", lock: 1000, stalled: 500 });
    await until(() => victim.ipc.find((m) => m["type"] === "ready"), 20_000, "victim ready");
    const job = await q.add("work", { n: 1 }, { attempts: 1 });
    await until(() => victim.ipc.find((m) => m["type"] === "started"), 10_000, "victim started");
    const t0 = Date.now(); victim.proc.kill("SIGKILL");
    await until(() => victim.proc.signalCode === "SIGKILL" || null, 5000, "victim died");
    const replacement = spawn({ queue: name, mode: "async", blockMs: 10, lock: 1000, stalled: 500 });
    await until(() => replacement.ipc.find((m) => m["type"] === "completed" && m["jobId"] === job.id), 30_000, "recovered");
    const recoveredMs = Date.now() - t0;
    expect(recoveredMs).toBeLessThan(15_000);
    expect((await q.getJob(job.id!))?.returnvalue).toEqual({ by: replacement.proc.pid });
  }, 60_000);

  it("maxStalledCount bounds re-delivery: a job that stalls more than allowed ends FAILED (visible), never loops", async () => {
    const name = qname("maxstall"); const q = queue(name);
    const events = new QueueEvents(name, { connection: new Redis(REDIS, { maxRetriesPerRequest: null }) }); closers.push(() => events.close());
    const failedReasons: string[] = []; events.on("failed", ({ failedReason }) => failedReasons.push(failedReason));
    const a = spawn({ queue: name, mode: "hold", lock: 1000, stalled: 500, maxStalled: 1 });
    await until(() => a.ipc.find((m) => m["type"] === "ready"), 20_000, "a ready");
    const job = await q.add("work", {}, { attempts: 1 });
    await until(() => a.ipc.find((m) => m["type"] === "started"), 10_000, "a started"); a.proc.kill("SIGKILL");
    const b = spawn({ queue: name, mode: "hold", lock: 1000, stalled: 500, maxStalled: 1 });
    await until(() => b.ipc.find((m) => m["type"] === "started"), 20_000, "b got the re-delivery"); b.proc.kill("SIGKILL");
    const checker = spawn({ queue: name, mode: "async", blockMs: 10, lock: 1000, stalled: 500, maxStalled: 1 });
    await until(() => failedReasons.length > 0 || null, 30_000, "failed after the second stall");
    expect(failedReasons[0]).toMatch(/stalled more than allowable limit/i);
    expect(checker.ipc.filter((m) => m["type"] === "started" && m["jobId"] === job.id)).toHaveLength(0);
    expect(await (await q.getJob(job.id!))?.getState()).toBe("failed");
  }, 90_000);

  it("duplicate delivery: the same job id enqueued twice (a double scheduler fire) is ONE job", async () => {
    const name = qname("dup"); const q = queue(name);
    await q.add("x", {}, { jobId: "opportunity-2026-11-16T0400Z" }); await q.add("x", {}, { jobId: "opportunity-2026-11-16T0400Z" });
    expect(await q.count()).toBe(1);
    // FINDING (R3): BullMQ 6 refuses a custom id with ONE ':' - exactly the pre-R3 scheduler's opportunity job id, so every scheduled opportunity enqueue failed. The R3 scheduler drops the colon.
    await expect(q.add("x", {}, { jobId: "opportunity-2026-11-16T04:00Z" })).rejects.toThrow(/Custom Id cannot contain :/);
    const { opportunityJobId } = await import("../../../services/scheduler/src/durable");
    const id = opportunityJobId(new Date("2026-11-16T04:00:00Z"));
    await q.add("x", {}, { jobId: id }); expect(await q.getJob(id)).toBeTruthy();
  });

  it("graceful shutdown: close() waits for the active job to finish; nothing is re-delivered", async () => {
    const name = qname("close"); const q = queue(name);
    const c = spawn({ queue: name, mode: "async", blockMs: 1500, lock: 1000, stalled: 500 });
    await until(() => c.ipc.find((m) => m["type"] === "ready"), 20_000, "ready");
    const job = await q.add("work", {});
    await until(() => c.ipc.find((m) => m["type"] === "started"), 10_000, "started");
    c.proc.send({ type: "close" });
    await until(() => c.ipc.find((m) => m["type"] === "closed"), 20_000, "closed");
    const order = c.ipc.map((m) => m["type"]);
    expect(order.indexOf("completed")).toBeLessThan(order.indexOf("closed"));
    expect(await (await q.getJob(job.id!))?.getState()).toBe("completed");
  }, 40_000);

  it("Redis interruption: the worker's connection is killed server-side; it reconnects and keeps processing (no job lost)", async () => {
    const name = qname("redis"); const q = queue(name);
    const conn = new Redis(REDIS, { maxRetriesPerRequest: null, connectionName: `r3-victim-${name}` });
    const done: string[] = []; const errors: string[] = [];
    const w = new Worker(name, async (job) => { done.push(String(job.id)); }, { connection: conn, lockDuration: 2000, stalledInterval: 1000 });
    w.on("error", (e) => errors.push(e.message)); closers.push(() => w.close(true));
    await w.waitUntilReady();
    await q.add("a", {}); await until(() => done.length === 1 || null, 10_000, "first job");
    const admin = new Redis(REDIS, { maxRetriesPerRequest: 3 }); closers.push(() => admin.quit());
    const killed = Number(await admin.call("CLIENT", "KILL", "TYPE", "normal", "SKIPME", "yes")); // every client but this admin one: the worker's blocking and command connections included
    expect(killed).toBeGreaterThan(0);
    await q.add("b", {}).catch(async () => { await new Promise((r) => setTimeout(r, 500)); return q.add("b", {}); });
    await until(() => done.length === 2 || null, 20_000, "job after the interruption");
    expect(done).toHaveLength(2);
  }, 40_000);

  it.skipIf(!process.env["TWINS_R3_REDIS_CONTAINER"])("Docker: the test Redis container is PAUSED for 4 s mid-stream; jobs queued before and after are all processed exactly once", async () => {
    const container = process.env["TWINS_R3_REDIS_CONTAINER"]!;
    expect(container).toMatch(/^twins-redis-crash$/); // only the dedicated R2/R3 test container, never anything else
    const name = qname("pause"); const q = queue(name);
    const conn = new Redis(REDIS, { maxRetriesPerRequest: null });
    const done = new Map<string, number>();
    const w = new Worker(name, async (job) => { done.set(String(job.id), (done.get(String(job.id)) ?? 0) + 1); }, { connection: conn, lockDuration: 5000, stalledInterval: 2000 });
    w.on("error", () => undefined); closers.push(() => w.close(true));
    await w.waitUntilReady();
    for (let i = 0; i < 5; i++) await q.add("p", { i }, { jobId: `before-${i}` });
    execFileSync("docker", ["pause", container]);
    try { await new Promise((r) => setTimeout(r, 4000)); } finally { execFileSync("docker", ["unpause", container]); }
    for (let i = 0; i < 5; i++) await q.add("p", { i }, { jobId: `after-${i}` });
    await until(() => done.size === 10 || null, 30_000, "all ten processed");
    expect([...done.values()].every((n) => n === 1)).toBe(true);
  }, 60_000);
});

describe("R3 BullMQ production settings (no Redis needed)", () => {
  it("every queue has explicit lock, stall and concurrency settings with a documented purpose, idempotency, retry and side effects; none makes a paid external call", async () => {
    const { QUEUE_POLICIES, workerOptionsFor } = await import("../../../services/worker/src/reliability");
    for (const name of ["signal_queue", "market_queue", "opportunity_queue"] as const) {
      const p = QUEUE_POLICIES[name]!; const o = workerOptionsFor(name, {});
      expect(o.lockDuration).toBeGreaterThanOrEqual(60_000); expect(o.stalledInterval).toBeLessThanOrEqual(o.lockDuration); expect(o.maxStalledCount).toBe(1);
      for (const k of ["purpose", "idempotency", "retry", "sideEffects"] as const) expect(p[k].length, `${name}.${k}`).toBeGreaterThan(20);
      expect(p.paidExternalCall).toBe(false);
    }
    expect(() => workerOptionsFor("opportunity_queue", { TWINS_QUEUE_OPPORTUNITY_QUEUE_LOCK_MS: "500" })).toThrow();
  });
});
