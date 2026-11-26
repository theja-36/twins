import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { readAuditVerification } from "../../../apps/api/src/auditVerification";

const dir = mkdtempSync(join(tmpdir(), "twins-auditv-")), NOW = new Date("2026-11-19T12:00:00Z"), f = (name: string, body: string) => { const p = join(dir, name); writeFileSync(p, body); return p; };
afterAll(() => rmSync(dir, { recursive: true, force: true }));
describe("audit verification status (what the operator verifier last wrote)", () => {
  it("not configured, never run, unreadable", () => {
    expect(readAuditVerification(undefined, NOW).state).toBe("NOT_CONFIGURED"); expect(readAuditVerification(join(dir, "missing.json"), NOW).state).toBe("NEVER_RUN");
    expect(readAuditVerification(f("bad.json", "{not json"), NOW).state).toBe("UNREADABLE"); expect(readAuditVerification(f("shape.json", '{"ok":"yes"}'), NOW).state).toBe("UNREADABLE");
    const target = f("real.json", '{"ok":true,"ts":"2026-11-19T11:00:00.000Z"}'), link = join(dir, "link.json"); symlinkSync(target, link); expect(readAuditVerification(link, NOW).state).toBe("UNREADABLE");
  });
  it("a recent pass, an old pass, and a failure with its first code (the last pass is kept)", () => {
    const pass = readAuditVerification(f("p.json", JSON.stringify({ ok: true, ts: "2026-11-19T06:00:00.000Z", epoch: 1, last_ok_epoch: 1795586400, first_failure: null, chains: [{ chain: "audit_events", rows: 10, head: 10 }] })), NOW);
    expect(pass).toMatchObject({ state: "PASS", firstFailure: null, chains: [{ chain: "audit_events", rows: 10, head: 10 }] });
    expect(readAuditVerification(f("s.json", JSON.stringify({ ok: true, ts: "2026-11-17T06:00:00.000Z" })), NOW).state).toBe("STALE");
    expect(readAuditVerification(f("x.json", JSON.stringify({ ok: false, ts: "2026-11-19T06:00:00.000Z", last_ok_epoch: 1795500000, first_failure: "hash_mismatch" })), NOW)).toMatchObject({ state: "FAIL", firstFailure: "hash_mismatch", lastPassAt: new Date(1795500000 * 1000).toISOString() });
  });
});
