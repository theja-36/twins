/**
 * "Scan now" against REAL Redis and BullMQ: the adapter the API uses to queue one hand-requested scan. A unique test-owned queue is used (obliterated at the end); the scanner's own queue is never touched.
 * Proves the three answers the route relies on: nothing is queued while no worker consumes the queue; one request delivers exactly one job with the scanner's job shape and a single attempt; the same
 * minute requested again adds nothing.
 */
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { bullScanQueue } from "../../../apps/api/src/scanNowApi";
import { manualScanSlot } from "../../../packages/shared/src/index";
import { REDIS_URL, waitFor } from "./harness";

const name = `scan_now_test_${randomUUID().slice(0, 8)}`, producer = new Redis(REDIS_URL, { maxRetriesPerRequest: 3 }), consumer = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
const inspect = new Queue(name, { connection: producer });
let worker: Worker | null = null;
afterAll(async () => { await worker?.close(); await inspect.obliterate({ force: true }).catch(() => undefined); await inspect.close(); await producer.quit(); await consumer.quit(); });

describe("scan now: the queue adapter on real Redis", () => {
  const scans = bullScanQueue(producer, name), slot = manualScanSlot(new Date("2031-01-06T04:30:42.000Z"));
  it("with no worker consuming the queue nothing is queued: the answer is NO_SCANNER and the queue stays empty", async () => {
    expect(await scans.request(slot)).toBe("NO_SCANNER");
    expect(await inspect.getJobCounts("waiting", "active", "delayed", "completed", "failed")).toEqual({ waiting: 0, active: 0, delayed: 0, completed: 0, failed: 0 });
  });
  it("with a worker: one request delivers exactly one job, shaped like the scheduler's, with a single attempt; the same minute again adds nothing", async () => {
    const seen: Array<{ id: string | undefined; name: string; data: unknown; attempts: number | undefined }> = [];
    worker = new Worker(name, async (job) => { seen.push({ id: job.id, name: job.name, data: job.data, attempts: job.opts.attempts }); }, { connection: consumer });
    await worker.waitUntilReady();
    await waitFor(async () => (await inspect.getWorkersCount()) >= 1, 10_000, "the worker to be listed");
    expect(await scans.request(slot)).toBe("QUEUED");
    await waitFor(async () => seen.length === 1, 10_000, "the first job");
    expect(seen[0]).toEqual({ id: "opportunity-manual-2031-01-06T0430Z", name: "opportunity_cycle", data: { jobType: "opportunity_cycle", slotKey: "manual-2031-01-06T04:30Z" }, attempts: 1 });
    expect(await scans.request(slot)).toBe("ALREADY_REQUESTED");
    expect(await scans.request(manualScanSlot(new Date("2031-01-06T04:30:59.000Z")))).toBe("ALREADY_REQUESTED"); // same minute, later second
    await new Promise((r) => setTimeout(r, 500)); expect(seen).toHaveLength(1);
    expect(await scans.request(manualScanSlot(new Date("2031-01-06T04:31:00.000Z")))).toBe("QUEUED"); // the next minute is a new request
    await waitFor(async () => seen.length === 2, 10_000, "the second job");
    expect(producer.status).toBe("ready"); // the shared connection is left open by the per-request queue handle
  });
});
