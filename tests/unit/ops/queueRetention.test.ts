import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { OUTBOX_JOB_RETENTION } from "../../../packages/ingestion/src/intakeOutbox";

/**
 * Phase C (BE-15, BE-19, queue-retention-v1). The producers are entry scripts (importing them would start a process), so their options are checked in the source text with a precise scope.
 * Redis runs with maxmemory-policy noeviction (BullMQ requires it): unbounded finished-job history would end in OOM refusals of new jobs, so every producer bounds it.
 */
const src = (p: string) => readFileSync(p, "utf8");

describe("queue hygiene", () => {
  it("the outbox retention keeps a bounded number of finished jobs, failed ones longer", () => {
    expect(OUTBOX_JOB_RETENTION).toEqual({ removeOnComplete: { count: 1000 }, removeOnFail: { count: 5000 } });
  });
  it("every BullMQ producer bounds finished-job retention", () => {
    expect(src("apps/api/src/index.ts")).toMatch(/telegramQueue\.add\(OUTBOX_QUEUE_JOB_NAME,[^\n]*\.\.\.OUTBOX_JOB_RETENTION \}/);
    expect(src("services/worker/src/outbox.ts")).toMatch(/OUTBOX_JOB_ID\(row\.id, row\.attemptCount, row\.replayCount\),[\s\S]{0,120}\.\.\.OUTBOX_JOB_RETENTION/);
    const sched = src("services/scheduler/src/index.ts");
    expect(sched).toMatch(/MARKET_JOB_RETENTION = \{ removeOnComplete: \{ count: 1000 \}, removeOnFail: \{ count: 5000 \} \}/);
    expect(sched).toMatch(/backoff: \{ type: "exponential", delay: 2000 \},[\s\S]{0,200}\.\.\.MARKET_JOB_RETENTION/);
    expect(sched).toMatch(/opportunityQueue\.add\([^\n]*removeOnComplete: 500, removeOnFail: 500/);
    expect(src("apps/api/src/scanNowApi.ts")).toMatch(/removeOnComplete: 500, removeOnFail: 500/);
    expect(src("apps/api/src/web/webIntelService.ts")).toMatch(/removeOnComplete: 1000, removeOnFail: 1000/);
    expect(src("services/worker/src/webCrawl.ts")).toMatch(/removeOnComplete: 1000, removeOnFail: 1000/);
  });
  it("the ops alert watches all four queues, web_crawl_queue included (BE-19)", () => {
    expect(src("services/scheduler/src/index.ts")).toMatch(/OPS_ALERT_QUEUES = \["signal_queue", "market_queue", "opportunity_queue", "web_crawl_queue"\] as const/);
    expect(src("services/scheduler/src/index.ts")).toContain("queues: OPS_ALERT_QUEUES");
  });
  it("the launcher's Redis runs with a memory cap and noeviction (BullMQ needs noeviction)", () => {
    const l = src("tools/local-persistent/twins-local.sh");
    expect(l).toMatch(/redis-server --appendonly yes --appendfsync everysec --aclfile \/data\/users\.acl --maxmemory "\$REDIS_MAXMEMORY" --maxmemory-policy noeviction/);
    expect(src("infrastructure/production/docker-compose.production.yml")).toContain("--maxmemory-policy noeviction");
  });
});
