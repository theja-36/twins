/**
 * Step 45 against REAL PostgreSQL, under the REAL system role: the scheduler's alert evaluator and the host disk (host-disk-policy-v1).
 *  - an OK reading: no alert. A WARN reading: ops.host.disk_low OPEN (WARNING). The same reading again: the SAME row, counted (deduplicated), not a second alert.
 *  - a CRITICAL reading: the same row, ESCALATED to CRITICAL. No alert destination is configured, so the delivery state is NOT_CONFIGURED: the alert is visible in Operations only.
 *  - a probe that cannot be read: ops.host.disk_unreadable OPEN, and the low-disk alert STAYS open (an unreadable disk is not evidence that space came back).
 *  - an OK reading again: both RESOLVED.
 * The readings are SYNTHETIC (an injected probe); the real disk is never read here.
 */
import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { evaluateOpsAlertsOnce } from "../../../services/scheduler/src/opsAlerts";
import { GIB, hostDiskVerdict, loadExchangeCalendar, type HostDiskFacts } from "../../../packages/shared/src/index";

const SYS = `twins_sys_s45_${randomBytes(3).toString("hex")}`, cal = loadExchangeCalendar({});
const NOW = new Date("2031-01-06T05:00:00.000Z");
let o: pg.Client, h: ReturnType<typeof dbAs>, reading: HostDiskFacts | "THROWS" = { readable: true, freeBytes: 100 * GIB, totalBytes: 228 * GIB };
beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, SYS, ["app", "system"]); h = dbAs(SYS, 4);
  await o.query("delete from ops_alerts where rule_id like 'ops.host.%'"); // a clean start for these two rules only
});
afterAll(async () => { await o.query("delete from ops_alerts where rule_id like 'ops.host.%'"); await h.pool.end(); await dropRoles(o, [SYS]); await o.end(); });

const run = () => evaluateOpsAlertsOnce({ db: h.db, redis: null, sender: null, context: { environment: "test", service: "scheduler" }, statusDir: null, feedDir: null, calendar: cal, schedules: () => [], schedulerStartedAt: NOW,
  expectedComponents: [], queues: [], now: () => NOW, log: () => undefined,
  hostDisk: async () => { if (reading === "THROWS") throw new Error("probe bug"); return hostDiskVerdict(reading); } });
const alerts = async (rule: string) => (await o.query("select state, severity, occurrences, delivery_state, details from ops_alerts where rule_id = $1 and subject = 'disk' order by first_seen_at", [rule])).rows as Array<{ state: string; severity: string; occurrences: number; delivery_state: string; details: Record<string, unknown> }>;
const free = (gib: number): HostDiskFacts => ({ readable: true, freeBytes: gib * GIB, totalBytes: 228 * GIB });

describe("step 45: the host disk in the alert lifecycle", () => {
  it("OK raises nothing; WARN opens ONE ops.host.disk_low WARNING; the same reading again is the same row, counted", async () => {
    await run();
    expect(await alerts("ops.host.disk_low")).toEqual([]); expect(await alerts("ops.host.disk_unreadable")).toEqual([]);
    // the default policy (host-disk-policy-v1): WARN below 10 GiB, CRITICAL below 5 GiB; the percentage rule is OFF by default, so 16 GiB of 228 (7%) is OK and 8 GiB is a WARN
    reading = free(16); await run();
    expect(await alerts("ops.host.disk_low")).toEqual([]);
    reading = free(8); await run();
    expect(await alerts("ops.host.disk_low")).toMatchObject([{ state: "OPEN", severity: "WARNING", occurrences: 1, delivery_state: "NOT_CONFIGURED", details: { freeBytes: 8 * GIB, totalBytes: 228 * GIB, freePercent: 3.5, reason: "FREE_BYTES_BELOW_WARN" } }]);
    await run();
    expect(await alerts("ops.host.disk_low")).toMatchObject([{ state: "OPEN", severity: "WARNING", occurrences: 2 }]);
  });
  it("CRITICAL escalates the same row; nothing is 'sent' without a destination", async () => {
    reading = free(3.4); const r = await run();
    expect(await alerts("ops.host.disk_low")).toMatchObject([{ state: "OPEN", severity: "CRITICAL", occurrences: 3, delivery_state: "NOT_CONFIGURED", details: { freePercent: 1.5 } }]);
    expect(r.delivered).toBe(0); expect(r.notConfigured).toBeGreaterThanOrEqual(1);
    expect((await o.query("select count(*)::int n from audit_events where event_type = 'ops.alert.escalated' and metadata->>'rule' = 'ops.host.disk_low'")).rows[0].n).toBeGreaterThanOrEqual(1);
  });
  it("an unreadable probe (or one that throws) opens ops.host.disk_unreadable and does NOT resolve the low-disk alert", async () => {
    reading = { readable: false, reason: "UNREADABLE" }; await run();
    expect(await alerts("ops.host.disk_unreadable")).toMatchObject([{ state: "OPEN", severity: "WARNING", details: { reason: "PROBE_UNREADABLE" } }]);
    expect(await alerts("ops.host.disk_low")).toMatchObject([{ state: "OPEN", severity: "CRITICAL", occurrences: 3 }]); // kept open, not counted again
    reading = "THROWS"; await run();
    expect(await alerts("ops.host.disk_unreadable")).toMatchObject([{ state: "OPEN", occurrences: 2 }]); expect((await alerts("ops.host.disk_low"))[0]?.state).toBe("OPEN");
  });
  it("space back above the WARNING threshold resolves both", async () => {
    reading = free(100); await run();
    expect((await alerts("ops.host.disk_low")).map((a) => a.state)).toEqual(["RESOLVED"]); expect((await alerts("ops.host.disk_unreadable")).map((a) => a.state)).toEqual(["RESOLVED"]);
  });
});
