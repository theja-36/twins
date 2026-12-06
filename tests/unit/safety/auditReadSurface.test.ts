/**
 * G-19 residual guard (migration 0087, 26 Nov 2026 Phase 2). The database restricts audit reads for every BOUND transaction; an UNBOUND transaction (system processes) still reads every row.
 * So the API must never read audit_events unbound on a route a trader can reach. This test pins the exact set of API-side files that read the table, each with the reason its routes are
 * administrator-only (or bound to the caller). A new reader fails here until it is reviewed and listed.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? (f === "node_modules" || f === "dist" ? [] : walk(p)) : /\.ts$/.test(f) && !/\.test\.ts$/.test(f) ? [p] : []; });
const READS = /\bfrom\s+(public\.)?audit_events\b/i;
const REVIEWED: Record<string, string> = {
  "apps/api/src/opsApi.ts": "/admin/operations/* (ADMIN_ROLE scope): the Operations Centre's audit view",
  "apps/api/src/adminObservability.ts": "/admin/audit (ADMIN_ROLE scope): the Audit Trail",
  "apps/api/src/traderOps.ts": "/admin/traders (ADMIN_ROLE scope): Access Code state and last sign-in of the administrator's own traders",
  "apps/api/src/signalHistoryApi.ts": "/admin/signal-history/* (ADMIN_ROLE scope, every route requireAdmin): TR-01, the last track-record build per channel and the platform owner's playbook idempotency replay (its own SIGNAL_HISTORY_* events only)",
  "apps/api/src/telegramChannelsApi.ts": "/integrations/telegram/* (administrator-only prefix, D25 / ADR-030): one channel's history",
  "apps/api/src/ai/aiService.ts": "the AI budget threshold check inside an administrator's AI request (AI routes are administrator-only, D49/D50); reads whether an alert was already written",
  "packages/database/src/stores/expertStore.ts": "auditSummaryForEntity: called only by the Integration Experts tools (/experts, administrator-only prefix, D25)",
  "packages/database/src/stores/newsSourceStore.ts": "inside withUser: bound, so the database restricts it (news routes are administrator-only, D25)",
  "services/worker/src/securityMonitor.ts": "the worker's system process (unbound by design): the security monitor reads the chain head and security events",
};

describe("audit_events read surface (G-19 residual)", () => {
  it("only the reviewed files read audit_events; each is administrator-only, bound, or a system process", () => {
    const files = [...walk("apps/api/src"), ...walk("packages/database/src"), ...walk("services/worker/src")].filter((f) => READS.test(readFileSync(f, "utf8"))).sort();
    expect(files).toEqual(Object.keys(REVIEWED).sort());
  });
  it("no trader-reachable route file reads it: the trader routes (userApi, inboxOps, userOps) never name the table", () => {
    for (const f of ["apps/api/src/userApi.ts", "apps/api/src/userOps.ts", "apps/api/src/inboxOps.ts"]) expect(READS.test(readFileSync(f, "utf8")), f).toBe(false);
  });
});
