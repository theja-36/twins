/**
 * Phase 9 step 13 (GR-11, GR-15) against REAL PostgreSQL, under the REAL system role: the scheduler's alert evaluator reads the canary's status file and the owner feed files, and the
 * alert lifecycle follows them.
 *  - a canary never run: no alert. A FAILED canary: ops.canary.failed OPEN (CRITICAL). The next PASSED result: RESOLVED.
 *  - a 15-minute bar feed whose own time (as_of) is an hour old in session: ops.data.feed_stale OPEN for that file. Fresh data written again: RESOLVED.
 *  - nothing is fetched: only files on disk are read, and a feed file is re-read only when its size or modification time changes.
 * SYNTHETIC files in a temporary directory; the clock is fixed on a Monday in session (10:30 IST).
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { evaluateOpsAlertsOnce } from "../../../services/scheduler/src/opsAlerts";
import { loadExchangeCalendar } from "../../../packages/shared/src/index";

const SYS = `twins_sys_s13_${randomBytes(3).toString("hex")}`, cal = loadExchangeCalendar({});
const NOW = new Date("2031-01-06T05:00:00.000Z"); // Monday 6 Jan 2031, 10:30 IST: in session
let o: pg.Client, h: ReturnType<typeof dbAs>, statusDir = "", feedDir = "";
beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, SYS, ["app", "system"]); h = dbAs(SYS, 4);
  statusDir = mkdtempSync(join(tmpdir(), "s13-status-")); feedDir = mkdtempSync(join(tmpdir(), "s13-feed-"));
});
afterAll(async () => { await h.pool.end(); await dropRoles(o, [SYS]); await o.end(); rmSync(statusDir, { recursive: true, force: true }); rmSync(feedDir, { recursive: true, force: true }); });

const run = () => evaluateOpsAlertsOnce({ db: h.db, redis: null, sender: null, context: { environment: "test", service: "scheduler" }, statusDir, feedDir, calendar: cal, schedules: () => [], schedulerStartedAt: NOW,
  expectedComponents: [], queues: [], now: () => NOW, log: () => undefined });
const alert = async (rule: string, subject: string) => (await o.query("select state, severity from ops_alerts where rule_id = $1 and subject = $2 order by last_seen_at desc limit 1", [rule, subject])).rows[0] ?? null;
const canary = (outcome: string, finishedAt: string, stage: string | null = null) => writeFileSync(join(statusDir, "canary.json"), JSON.stringify({ format: "twins-canary-v1", outcome, startedAt: finishedAt, finishedAt, durationMs: 6000, database: { name: "twins_canary", migrations: 93 }, dataSource: "SYNTHETIC", stages: [], failure: stage ? { stage, message: "x" } : null, caveats: [], code: { commit: null } }));
const bars = (asOf: string, mtime: Date) => { const p = join(feedDir, "owner-feed.ohlc.json"); writeFileSync(p, JSON.stringify({ format: "twins-ohlc-v1", source: "synthetic", as_of: asOf, series: {} })); utimesSync(p, mtime, mtime); };

describe("GR-11 / GR-15: the canary and the feed files in the alert lifecycle", () => {
  it("no canary result: nothing; FAILED opens a CRITICAL ops.canary.failed; the next PASSED result resolves it", async () => {
    await run();
    expect(await alert("ops.canary.failed", "canary")).toBeNull(); expect(await alert("ops.canary.stale", "canary")).toBeNull();
    canary("FAILED", "2031-01-06T04:00:00.000Z", "paper_execution"); await run();
    expect(await alert("ops.canary.failed", "canary")).toEqual({ state: "OPEN", severity: "CRITICAL" });
    expect((await o.query("select details from ops_alerts where rule_id = 'ops.canary.failed' and subject = 'canary' and state = 'OPEN'")).rows[0]?.details).toMatchObject({ stage: "paper_execution", outcome: "FAILED" });
    canary("PASSED", "2031-01-06T04:50:00.000Z"); await run();
    expect(await alert("ops.canary.failed", "canary")).toMatchObject({ state: "RESOLVED" });
  });
  it("a bar feed an hour old in session opens ops.data.feed_stale for that file; fresh data resolves it", async () => {
    bars("2031-01-06T04:00:00.000Z", new Date("2031-01-06T04:00:05Z")); await run();
    expect(await alert("ops.data.feed_stale", "owner-feed.ohlc.json")).toEqual({ state: "OPEN", severity: "WARNING" });
    expect((await o.query("select details from ops_alerts where rule_id = 'ops.data.feed_stale' and subject = 'owner-feed.ohlc.json' and state = 'OPEN'")).rows[0]?.details).toMatchObject({ state: "STALE", kind: "PRICE_BARS_15M", thresholdSeconds: 1800, session: "OPEN", ageSeconds: 3600 });
    bars("2031-01-06T04:55:00.000Z", new Date("2031-01-06T04:55:05Z")); await run(); // a new write: the modification time changes, so the file is read again
    expect(await alert("ops.data.feed_stale", "owner-feed.ohlc.json")).toMatchObject({ state: "RESOLVED" });
    expect(await alert("ops.data.feed_stale", "owner-feed.option-quotes.json")).toBeNull(); // a feed this host does not produce raises nothing
  });
});
