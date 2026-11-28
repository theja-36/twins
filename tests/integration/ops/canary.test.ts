/**
 * GR-11 (Phase 8 step 11) against REAL PostgreSQL: the END-TO-END CANARY, run exactly as the launcher runs it, on its OWN database (twins_canary_it<random>) created on the test server
 * and dropped afterwards. It migrates that database to the repository head, then every stage passes: scanner, research queue, the administrator's gate, distribution, evaluation, decision,
 * the fixture guard, the trader's approval, paper execution, the first target, the stop and the recorded outcome. A second run on the same database passes too (the canary only adds its own
 * synthetic rows). Once a user the canary did not create exists, it REFUSES and writes nothing. SYNTHETIC data; nothing here calls a provider.
 */
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configureRuntimeState, inMemoryStateSource } from "../../../packages/runtime-state/src/index";
import { main, runCanary, STAGES } from "../../../scripts/ops/canary";
import { canaryView } from "../../../apps/api/src/opsApi";
import { requireTestDatabaseUrl } from "../targetConfig";

const BASE = requireTestDatabaseUrl(), NAME = `twins_canary_it${randomUUID().replace(/-/g, "").slice(0, 8)}`;
const url = (() => { const u = new URL(BASE); u.pathname = `/${NAME}`; return u.toString(); })();
const admin = new pg.Client({ connectionString: BASE });
let statusDir = "";
beforeAll(async () => { await admin.connect(); await admin.query(`create database ${NAME}`); statusDir = mkdtempSync(join(tmpdir(), "canary-it-")); });
afterAll(async () => {
  configureRuntimeState({ source: inMemoryStateSource(), ttlMs: 0, failureTtlMs: 0 }); // the canary resets the process's safety state when it ends; give the rest of this worker the test default back
  await admin.query(`drop database if exists ${NAME} with (force)`).catch(() => undefined); await admin.end(); rmSync(statusDir, { recursive: true, force: true });
});
const inCanary = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []): Promise<T[]> => { const c = new pg.Client({ connectionString: url }); await c.connect(); try { return (await c.query(sql, p)).rows as T[]; } finally { await c.end(); } };

describe("GR-11: the end-to-end canary on an isolated database", () => {
  it("passes every stage on a fresh database, migrated to the repository head, and records the result Operations reads", async () => {
    const out: string[] = [];
    const code = await main(["--status-dir", statusDir], { TWINS_CANARY_DATABASE_URL: url.replace(`/${NAME}`, "/twins_canary_x"), LIVE_TRADING: "false" }, () => undefined);
    expect(code).toBe(1); // twins_canary_x does not exist on this server: a connection failure is a FAILED run, never a pass
    const r = await runCanary({ url, name: NAME, commit: "test-commit", log: (l) => out.push(l) });
    expect(r.outcome, JSON.stringify(r.failure)).toBe("PASSED");
    expect(r.stages.map((s) => [s.name, s.status])).toEqual(STAGES.map((n) => [n, "PASSED"]));
    expect(r.database).toEqual({ name: NAME, migrations: JSON.parse(readFileSync(join(__dirname, "../../../packages/database/drizzle/meta/_journal.json"), "utf8")).entries.length });
    expect(r.stages.find((s) => s.name === "fixture_guard")?.detail).toMatch(/FIXTURE_CANDIDATE.*refused/);
    expect(r.stages.find((s) => s.name === "distribution_evaluation")?.detail).toMatch(/only after the administrator's approval/);
    expect(r.stages.find((s) => s.name === "outcome")?.detail).toMatch(/one outcome recorded: P&L -?\d/);
    expect(r.caveats.join(" ")).toMatch(/Research agents were not exercised/);
    // XC-06 (step 20): every stage is timed against a stated budget (a machine under load may breach one, so the breach itself is not asserted here; its alert is unit-tested)
    expect(r.latency).toMatchObject({ version: "canary-latency-v1", totalMs: r.durationMs, totalBudgetMs: 90_000, unbudgeted: [] });
    expect(r.latency?.overBudget.every((o) => o.ms > o.budgetMs)).toBe(true);
    // what the canary database now holds: only its own users, one closed position with exactly one outcome, the administrator's audited reviews
    expect(await inCanary("select count(*)::int n from users where email not like '%@canary.twins.invalid'")).toEqual([{ n: 0 }]);
    expect(await inCanary("select status, count(*)::int n from paper_positions group by status")).toEqual([{ status: "CLOSED", n: 1 }]);
    expect(await inCanary("select count(*)::int n from trade_outcomes")).toEqual([{ n: 1 }]);
    expect((await inCanary<{ n: number }>("select count(*)::int n from audit_events where event_type in ('candidate.admin_approved', 'candidate.admin_review_refused')"))[0]!.n).toBe(3);
  }, 180_000);
  it("passes again on the same database, and Operations shows the newest result with its history", async () => {
    const code = await main(["--status-dir", statusDir], { TWINS_CANARY_DATABASE_URL: url, LIVE_TRADING: "false" }, () => undefined);
    expect(code).toBe(0);
    const v = await canaryView(statusDir, Date.now());
    expect(v).toMatchObject({ state: "PASSED", opsState: "HEALTHY", failure: null, database: { name: NAME } });
    expect(v["latency"]).toMatchObject({ version: "canary-latency-v1", totalBudgetMs: 90_000 }); // XC-06: Operations sees the verdict
    expect((v["history"] as Array<{ outcome: string }>).map((h) => h.outcome)).toEqual(["PASSED", "FAILED"]);
    expect(await inCanary("select count(*)::int n from trade_outcomes")).toEqual([{ n: 2 }]);
  }, 180_000);
  it("REFUSES a database that holds a user it did not create, and writes nothing to it", async () => {
    await inCanary("insert into users (id, email, password_hash) values (gen_random_uuid(), 'someone@example.invalid', 'x')");
    const before = await inCanary("select (select count(*) from users)::int u, (select count(*) from opportunity_candidates)::int c, (select count(*) from audit_events)::int a");
    const r = await runCanary({ url, name: NAME });
    expect(r).toMatchObject({ outcome: "REFUSED", failure: { stage: "isolation" } });
    expect(r.stages[0]).toMatchObject({ name: "isolation", status: "FAILED", detail: expect.stringMatching(/1 user\(s\) the canary did not create/) });
    expect(r.stages.slice(1).every((s) => s.status === "SKIPPED")).toBe(true);
    expect(await inCanary("select (select count(*) from users)::int u, (select count(*) from opportunity_candidates)::int c, (select count(*) from audit_events)::int a")).toEqual(before);
  }, 60_000);
});
