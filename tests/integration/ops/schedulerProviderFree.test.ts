/**
 * D-4 END TO END (27 Nov 2026): the REAL scheduler process, started as the launcher starts it on :3180 (`TWINS_SCHEDULER_PROVIDER_JOBS=off`), against real PostgreSQL and Redis.
 *  - risk housekeeping runs: a stale PENDING risk decision gets an EXPIRED version (append-only; the original row stays);
 *  - the operational alert evaluation runs;
 *  - the provider job (`market_bars_enqueue`, the one that leads to an outside provider call) NEVER fires, even with its cron set to every 5 seconds, and nothing reaches the market queue.
 * The scheduler itself never calls a provider: its only provider-bound effect is that enqueue, and the worker is not running here.
 * Every cron is set to every 5 seconds; a fire still runs at most once per minute slot (the durable slot claim), so the test waits for real minute slots (about 1-2 minutes).
 */
import { randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import pg from "pg";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBoundedDb, schema, type BoundedDbHandle } from "../../../packages/database/src/index";
import { createRiskDecision } from "../../../packages/risk/src/index";
import { requireTestDatabaseUrl } from "../targetConfig";
import { must } from "../runtime/harness";

const DATABASE_URL = requireTestDatabaseUrl(), REDIS_URL = process.env["REDIS_URL"] ?? "";
const ROOT = join(__dirname, "../../..");
const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 3 });
let handle: BoundedDbHandle, child: ChildProcess | null = null, log = "";
const q = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows as T[];
afterAll(async () => { if (child && child.exitCode === null) child.kill("SIGKILL"); await handle?.close(); await pool.end(); });
beforeAll(() => { handle = createBoundedDb(DATABASE_URL, { max: 2, idleTimeoutMillis: 5_000 }); });

async function pendingDecision(): Promise<string> {
  const db = handle.db, symbol = `SCH${randomUUID().slice(0, 6).toUpperCase()}`;
  const [existing] = await db.select().from(schema.instruments).where(and(eq(schema.instruments.symbol, symbol), eq(schema.instruments.exchange, "NSE")));
  const [instrument] = existing ? [existing] : await db.insert(schema.instruments).values({ symbol, exchange: "NSE", instrumentType: "equity" }).returning();
  const [signal] = await db.insert(schema.signals).values({ sourceType: "synthetic", instrumentId: must(instrument).id, parserVersion: "sched-test", direction: "buy", entryPrice: "100", stopLoss: "95", targets: [110], signalTimestamp: new Date() }).returning();
  const [ev] = await db.insert(schema.stopLossValidations).values({ subjectKind: "signal", signalId: must(signal).id, ruleVersion: "stop-loss-v1", result: "VALID", levelBasis: "price", normalizedStopLoss: "95", entryPrice: "100", riskDistance: "5", riskPct: "5", maxRiskPct: "10" }).returning();
  const d = await createRiskDecision(db, { subject: { kind: "signal", signalId: must(signal).id }, stopLossValidationId: must(ev).id, status: "PENDING", idempotencyKey: `sched-p:${randomUUID()}`, createdBy: "service:risk-decision", instrumentType: "equity", market: "NSE", symbol, side: "BUY",
    entryPrice: 100, stopLoss: 95, stopLossBasis: "price", target1: 110, sourceTrustTier: "HIGH", decisionReasonCode: "awaiting_risk_gates", inputSnapshot: { synthetic: true }, outputSnapshot: { stage: "risk_decision_foundation", sized: false, limitsApplied: false }, evidenceReferences: { fixture: true } });
  return d.id; // the first version's row id; a later version names it in supersedes_id
}
async function until(what: string, ok: () => Promise<boolean>, ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await ok()) return; await new Promise((r) => setTimeout(r, 2_000)); }
  throw new Error(`timed out waiting for ${what}; scheduler log tail:\n${log.slice(-2000)}`);
}

describe("D-4: the provider-free scheduler, end to end", () => {
  it("runs risk housekeeping and the ops alerts, expires a stale PENDING decision, and never fires the provider job", async () => {
    expect(REDIS_URL, "REDIS_URL is required").not.toBe("");
    const firstId = await pendingDecision(), started = new Date();
    child = spawn(join(ROOT, "node_modules/.bin/tsx"), ["services/scheduler/src/index.ts", "--twins-instance=itest"], {
      cwd: ROOT, stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env["PATH"] ?? "", HOME: process.env["HOME"] ?? "", NODE_ENV: "development", APP_ENV: "development", LIVE_TRADING: "false", TRADING_MODE: "paper", DATABASE_URL, REDIS_URL,
        TWINS_SCHEDULER_PROVIDER_JOBS: "off", MARKET_WATCHLIST: "", TWINS_OPPORTUNITY_ENABLED: "false", TWINS_SCHEDULER_TIMEZONE: "UTC", TWINS_RISK_EXPIRY_PENDING_MINUTES: "1",
        MARKET_CRON_EXPRESSION: "*/5 * * * * *", TWINS_RISK_EXPIRY_CRON: "*/5 * * * * *", TWINS_OPS_ALERT_CRON: "*/5 * * * * *", TWINS_BREAKER_CRON: "*/5 * * * * *",
      },
    });
    child.stdout?.on("data", (b: Buffer) => { log += b.toString(); }); child.stderr?.on("data", (b: Buffer) => { log += b.toString(); });
    await until("the provider-free start line", async () => log.includes("provider-free mode (TWINS_SCHEDULER_PROVIDER_JOBS=off)"), 60_000);
    expect(log).toContain("market-bars schedule: DISABLED (provider-free mode)");

    // the stale PENDING decision (1-minute window) gets an EXPIRED version written by the scheduler's own housekeeping
    await until("the EXPIRED version", async () => (await q("select count(*)::int n from risk_decisions where supersedes_id = $1 and status = 'EXPIRED'", [firstId]))[0]!["n"] === 1, 150_000);
    expect(await q("select status, decision_version from risk_decisions where id = $1 or supersedes_id = $1 order by decision_version", [firstId])).toEqual([{ status: "PENDING", decision_version: 1 }, { status: "EXPIRED", decision_version: 2 }]); // append-only: the original row stays
    await until("an ops alert evaluation run", async () => (await q("select count(*)::int n from ops_schedule_runs where schedule_id = 'ops_alert_evaluation' and outcome = 'RAN' and started_at >= $1", [started]))[0]!["n"] >= 1, 90_000);
    expect((await q("select count(*)::int n from ops_schedule_runs where schedule_id = 'risk_decision_expiry' and outcome = 'RAN' and started_at >= $1", [started]))[0]!["n"]).toBeGreaterThanOrEqual(1);

    // the provider job never ran, and nothing was put on the market queue
    expect(await q("select outcome, count(*)::int n from ops_schedule_runs where schedule_id = 'market_bars_enqueue' and started_at >= $1 and outcome = 'RAN' group by outcome", [started])).toEqual([]);
    const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: 2 }), market = new Queue("market_queue", { connection: redis });
    try { const c = await market.getJobCounts("waiting", "active", "delayed", "completed", "failed"); expect(Object.values(c).reduce((a, b) => a + b, 0)).toBe(0); } finally { await market.close(); await redis.quit(); }

    // a clean stop
    const exited = new Promise<number | null>((r) => child!.once("exit", (code) => r(code)));
    child.kill("SIGTERM");
    await Promise.race([exited, new Promise((r) => setTimeout(r, 15_000))]);
  }, 300_000);
});
