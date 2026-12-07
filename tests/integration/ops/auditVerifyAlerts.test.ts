/**
 * Phase C (BE-25) against REAL PostgreSQL, under the REAL system role: the scheduler's alert evaluator reads the audit-chain verification's status file (written by
 * scripts/ops/verify-audit-chain.ts --status-file) and the alert lifecycle follows it. No file: nothing. A FAILED verification: ops.audit.verification_failed OPEN (CRITICAL). The next
 * PASS: RESOLVED. A pass older than 26 h: ops.audit.verification_stale. SYNTHETIC files in a temporary directory; a fixed clock far in the future (no clash with other rows).
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { evaluateOpsAlertsOnce } from "../../../services/scheduler/src/opsAlerts";
import { loadExchangeCalendar } from "../../../packages/shared/src/index";

const SYS = `twins_sys_phc_${randomBytes(3).toString("hex")}`, cal = loadExchangeCalendar({});
const NOW = new Date("2032-02-02T10:00:00.000Z");
let o: pg.Client, h: ReturnType<typeof dbAs>, statusDir = "";
beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, SYS, ["app", "system"]); h = dbAs(SYS, 4);
  statusDir = mkdtempSync(join(tmpdir(), "phc-audit-status-"));
});
afterAll(async () => { await h.pool.end(); await dropRoles(o, [SYS]); await o.end(); rmSync(statusDir, { recursive: true, force: true }); });

const run = (now = NOW) => evaluateOpsAlertsOnce({ db: h.db, redis: null, sender: null, context: { environment: "test", service: "scheduler" }, statusDir, feedDir: null, calendar: cal, schedules: () => [], schedulerStartedAt: now,
  expectedComponents: [], queues: [], now: () => now, log: () => undefined });
const alert = async (rule: string) => (await o.query("select state, severity, details from ops_alerts where rule_id = $1 and subject = 'audit' order by last_seen_at desc limit 1", [rule])).rows[0] ?? null;
const status = (ok: boolean, at: Date, lastOk: Date | null, firstFailure: string | null = null) => writeFileSync(join(statusDir, "audit-verify.json"),
  JSON.stringify({ ok, ts: at.toISOString(), epoch: Math.floor(at.getTime() / 1000), last_ok_epoch: lastOk ? Math.floor(lastOk.getTime() / 1000) : null, first_failure: firstFailure, chains: [] }));

describe("Phase C: the audit-chain verification in the alert lifecycle", () => {
  it("no status file: nothing; a FAILED verification opens a CRITICAL alert; the next PASS resolves it; a stale pass warns", async () => {
    await run();
    expect(await alert("ops.audit.verification_failed")).toBeNull(); expect(await alert("ops.audit.verification_stale")).toBeNull();
    status(false, new Date("2032-02-02T09:00:00Z"), new Date("2032-02-01T09:00:00Z"), "hash_mismatch"); await run();
    expect(await alert("ops.audit.verification_failed")).toMatchObject({ state: "OPEN", severity: "CRITICAL", details: { firstFailure: "hash_mismatch", lastOkAgeSeconds: 90000 } });
    status(true, new Date("2032-02-02T09:30:00Z"), new Date("2032-02-02T09:30:00Z")); await run();
    expect(await alert("ops.audit.verification_failed")).toMatchObject({ state: "RESOLVED" });
    const later = new Date("2032-02-03T12:00:00.000Z"); await run(later); // 26.5 h after the last pass
    expect(await alert("ops.audit.verification_stale")).toMatchObject({ state: "OPEN", severity: "WARNING", details: { reason: "stale" } });
  });
});
