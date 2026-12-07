/**
 * Phase C (BE-25): the scheduled audit-chain verification raises an ops alert on a break and when it goes stale. SYNTHETIC times; the status file format is the one
 * scripts/ops/verify-audit-chain.ts --status-file writes.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { evaluateOpsAlerts, RULE, type AuditVerifyFacts } from "../../../packages/shared/src/ops/alertRules";
import { readAuditVerify } from "../../../services/scheduler/src/opsAlerts";

const NOW = Date.parse("2026-12-02T10:00:00Z");
const base = { now: NOW, components: [], queues: [], schedules: [], budgets: [], backup: { exported: true, lastOkAt: "2026-12-02T01:00:00Z", lastAttemptOk: true }, redisOk: true };
const audit = (o: Partial<AuditVerifyFacts> = {}): AuditVerifyFacts => ({ present: true, readable: true, ok: true, ts: "2026-12-02T04:00:00Z", lastOkAt: "2026-12-02T04:00:00Z", firstFailure: null, ...o });

describe("audit-verification alert rules", () => {
  it("are declared: a failure is CRITICAL, staleness a WARNING, both delivered", () => {
    expect(RULE["ops.audit.verification_failed"]).toMatchObject({ severity: "CRITICAL", external: true });
    expect(RULE["ops.audit.verification_stale"]).toMatchObject({ severity: "WARNING", external: true });
  });
  it("never run here, or a caller without audit facts: nothing; a fresh pass: nothing", () => {
    expect(evaluateOpsAlerts(base)).toEqual([]);
    expect(evaluateOpsAlerts({ ...base, audit: audit({ present: false, readable: false, ok: null, ts: null, lastOkAt: null }) })).toEqual([]);
    expect(evaluateOpsAlerts({ ...base, audit: audit() })).toEqual([]);
  });
  it("a failed verification raises CRITICAL with the first failure code; a pass older than 26 h or an unreadable file raises the stale WARNING", () => {
    expect(evaluateOpsAlerts({ ...base, audit: audit({ ok: false, firstFailure: "hash_mismatch", lastOkAt: "2026-12-01T04:00:00Z" }) }))
      .toEqual([expect.objectContaining({ ruleId: "ops.audit.verification_failed", subject: "audit", severity: "CRITICAL", details: { firstFailure: "hash_mismatch", lastOkAgeSeconds: 108000 } })]);
    expect(evaluateOpsAlerts({ ...base, audit: audit({ lastOkAt: "2026-12-01T07:59:00Z" }) }).map((a) => a.ruleId)).toEqual(["ops.audit.verification_stale"]);
    expect(evaluateOpsAlerts({ ...base, audit: audit({ lastOkAt: "2026-12-01T08:01:00Z" }) })).toEqual([]);
    expect(evaluateOpsAlerts({ ...base, audit: audit({ readable: false, ok: null }) })).toEqual([expect.objectContaining({ ruleId: "ops.audit.verification_stale", details: { reason: "unreadable", lastOkAgeSeconds: 21600 } })]);
  });
  it("reads the verifier's status file; absent = not present; garbage = present but unreadable; a failed run keeps the last PASS time", async () => {
    const dir = mkdtempSync(join(tmpdir(), "phc-audit-"));
    expect((await readAuditVerify(dir)).present).toBe(false);
    expect((await readAuditVerify(null)).present).toBe(false);
    writeFileSync(join(dir, "audit-verify.json"), "{not json");
    expect(await readAuditVerify(dir)).toMatchObject({ present: true, readable: false });
    writeFileSync(join(dir, "audit-verify.json"), JSON.stringify({ ok: false, ts: "x", epoch: 1764669600, last_ok_epoch: 1764583200, first_failure: "chain gap!", chains: [] }));
    expect(await readAuditVerify(dir)).toEqual({ present: true, readable: true, ok: false, ts: "2025-12-02T10:00:00.000Z", lastOkAt: "2025-12-01T10:00:00.000Z", firstFailure: "chaingap" });
  });
});
