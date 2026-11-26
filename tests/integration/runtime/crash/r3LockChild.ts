/**
 * R3 lock-reliability child worker (TEST ONLY). A real BullMQ Worker in its own process on the dedicated test Redis (127.0.0.1:16379 only), on a test-owned queue, so the parent can block THIS process's
 * event loop or SIGKILL it without touching the test runner. Modes:
 *   --mode=block   each job busy-waits `--blockMs` SYNCHRONOUSLY (the lock-renewal timer cannot fire), then returns
 *   --mode=async   each job awaits `--blockMs` asynchronously (the renewal timer keeps firing)
 *   --mode=hold    each job reports 'started' and never settles (the parent SIGKILLs the process)
 * Lock settings come from the arguments (test-only values). IPC: {type:'ready'} {type:'started', jobId} {type:'completed', jobId} {type:'failed', jobId, error} {type:'stalled', jobId}.
 */
import { Worker } from "bullmq";
import { Redis } from "ioredis";

const arg = (n: string, d?: string): string => { const h = process.argv.find((a) => a.startsWith(`--${n}=`)); if (!h) { if (d !== undefined) return d; throw new Error(`missing --${n}`); } return h.slice(n.length + 3); };
const url = new URL(process.env["REDIS_URL"] ?? "redis://missing");
if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.port !== "16379" || process.env["TWINS_CI"] !== "1") throw new Error("refusing: not the dedicated test Redis");
const send = (m: Record<string, unknown>): void => { process.send?.(m); };
const mode = arg("mode"), blockMs = Number(arg("blockMs", "0"));
const conn = new Redis(url.toString(), { maxRetriesPerRequest: null });
const w = new Worker(arg("queue"), async (job) => {
  send({ type: "started", jobId: job.id, attemptsMade: job.attemptsMade, pid: process.pid });
  if (mode === "hold") await new Promise<never>(() => undefined);
  if (mode === "block") { const end = Date.now() + blockMs; while (Date.now() < end) { /* synchronous: no timer can run */ } }
  if (mode === "async") await new Promise((r) => setTimeout(r, blockMs));
  return { by: process.pid };
}, { connection: conn, lockDuration: Number(arg("lock")), stalledInterval: Number(arg("stalled")), maxStalledCount: Number(arg("maxStalled", "1")), concurrency: 1 });
w.on("completed", (j) => send({ type: "completed", jobId: j.id }));
w.on("failed", (j, e) => send({ type: "failed", jobId: j?.id, error: e?.message?.slice(0, 120) }));
w.on("stalled", (id) => send({ type: "stalled", jobId: id }));
w.on("error", (e) => send({ type: "error", error: e?.message?.slice(0, 120) }));
void w.waitUntilReady().then(() => send({ type: "ready", pid: process.pid }));
process.on("message", (m: { type?: string }) => { if (m?.type === "close") void w.close().then(() => conn.quit()).then(() => { send({ type: "closed" }); process.exit(0); }); });
