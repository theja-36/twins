import { lstatSync, readFileSync } from "node:fs";

/**
 * The latest result of the operator's audit-chain verifier (`npm run audit:verify -- --status-file <path>`; scripts/ops/verify-audit-chain.ts), read-only. The API never verifies the chains itself:
 * its runtime role reads through row-level security and could not see every chained row, so a "pass" computed here would be meaningless. It reports what the verifier last wrote, and how old it is.
 * The file is `<TWINS_STATUS_DIR>/audit-verify.json`, the same monitor status file the Operations Centre reads.
 *   NOT_CONFIGURED  TWINS_STATUS_DIR is not set     NEVER_RUN  the file does not exist yet      UNREADABLE  not a regular small JSON file of the verifier's shape
 *   PASS            the last run passed within `maxAgeHours`        STALE      the last run passed, longer ago   FAIL       the last run found an integrity problem (its first code)
 */
export type AuditVerificationState = "NOT_CONFIGURED" | "NEVER_RUN" | "UNREADABLE" | "PASS" | "STALE" | "FAIL";
export interface AuditVerification { state: AuditVerificationState; checkedAt: string | null; lastPassAt: string | null; firstFailure: string | null; chains: Array<{ chain: string; rows: number; head: number }> }
const none = (state: AuditVerificationState): AuditVerification => ({ state, checkedAt: null, lastPassAt: null, firstFailure: null, chains: [] });

export function readAuditVerification(path: string | undefined, now: Date, maxAgeHours = 26): AuditVerification {
  if (!path) return none("NOT_CONFIGURED");
  let text: string;
  try { const st = lstatSync(path); if (!st.isFile() || st.isSymbolicLink() || st.size > 64_000) return none("UNREADABLE"); text = readFileSync(path, "utf8"); }
  catch (e) { return (e as { code?: string }).code === "ENOENT" ? none("NEVER_RUN") : none("UNREADABLE"); }
  let j: Record<string, unknown>;
  try { const v = JSON.parse(text) as unknown; if (typeof v !== "object" || v === null || Array.isArray(v)) return none("UNREADABLE"); j = v as Record<string, unknown>; } catch { return none("UNREADABLE"); }
  const ts = typeof j["ts"] === "string" && Number.isFinite(Date.parse(j["ts"])) ? new Date(Date.parse(j["ts"])).toISOString() : null;
  const lastOk = typeof j["last_ok_epoch"] === "number" && Number.isInteger(j["last_ok_epoch"]) ? new Date((j["last_ok_epoch"] as number) * 1000).toISOString() : null;
  if (typeof j["ok"] !== "boolean" || ts === null) return none("UNREADABLE");
  const code = typeof j["first_failure"] === "string" && /^[A-Za-z0-9_.:-]{1,80}$/.test(j["first_failure"]) ? j["first_failure"] : null;
  const chains = Array.isArray(j["chains"]) ? (j["chains"] as unknown[]).slice(0, 20).flatMap((c) => { const r = c as Record<string, unknown>; return typeof r?.["chain"] === "string" && /^[a-z_]{1,60}$/.test(r["chain"]) && Number.isInteger(r["rows"]) && Number.isInteger(r["head"]) ? [{ chain: r["chain"], rows: r["rows"] as number, head: r["head"] as number }] : []; }) : [];
  const state: AuditVerificationState = !j["ok"] ? "FAIL" : now.getTime() - Date.parse(ts) > maxAgeHours * 3_600_000 ? "STALE" : "PASS";
  return { state, checkedAt: ts, lastPassAt: lastOk, firstFailure: j["ok"] ? null : (code ?? "unknown"), chains };
}
