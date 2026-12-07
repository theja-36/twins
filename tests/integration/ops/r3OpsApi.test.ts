/**
 * R3 Operations Centre API on the REAL API (buildApp) with its three pools as REAL roles (app-role.sql runtime, auth-role.sql, platform-role.sql) and real session tokens from /auth/login:
 * admin-only access, the evidenced reconciliation write (with its audit row), the metrics' hygiene (route templates only, no credential, no query string) and the backup claims derived only from
 * verified evidence. Synthetic users and reservations in the disposable test database.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/index";
import { DEFAULT_SCRYPT, hashPassword } from "../../../packages/auth/src/index";
import { requireTestDatabaseUrl } from "../targetConfig";
import { memoryOutbox } from "../../support/memoryOutbox";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { upsertHeartbeat } from "../../../packages/database/src/stores/opsStore";

const sfx = randomBytes(3).toString("hex");
const R = { app: `r3a_app_${sfx}`, auth: `r3a_auth_${sfx}`, plat: `r3a_plat_${sfx}`, sys: `r3a_sys_${sfx}` };
const PW = "Ops-centre-passphrase-not-real-9";
const KEY = `k-${randomBytes(16).toString("hex")}`;
let o: pg.Client, app: FastifyInstance, pools: Array<{ pool: pg.Pool }> = [], statusDir = "";
const U: Record<string, { id: string; email: string; token?: string }> = {};
const allow = { consume: async () => ({ outcome: "allowed" as const, remaining: 1000, source: "local" as const }) };
const call = (method: "GET" | "POST", url: string, token?: string, body?: unknown, raw?: string) => app.inject({ method, url, headers: { ...(token ? { authorization: raw ?? `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { payload: JSON.stringify(body) } : {}) });
const SECTIONS = ["overview", "api", "database", "redis", "workers", "scheduler", "providers", "budgets", "reservations", "reconciliations", "alerts", "backups", "audit"];
let aiRun = "", newsRun = "";

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, R.app, ["app"]); await roleFromScripts(o, R.auth, ["auth"]); await roleFromScripts(o, R.plat, ["platform"]); await roleFromScripts(o, R.sys, ["app", "system"]);
  const hash = await hashPassword(PW, DEFAULT_SCRYPT);
  for (const [k, role] of [["trader", "TRADER"], ["adm", "ADMIN"]] as const) {
    const id = randomUUID(), email = `${k}-${sfx}@r3ops.example`;
    await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, $3, $4, true)", [id, email, hash, role]); await o.query("commit");
    U[k] = { id, email };
  }
  // an uncertain AI cost and an Apify run with a provider run id, both owned by the trader
  aiRun = (await o.query("insert into ai_task_runs (user_id, task, idempotency_key, input_sha256, input_chars) values ($1, 'SENTIMENT', $2, $3, 3) returning id", [U["trader"]!.id, `r3a-${randomUUID()}`, "b".repeat(64)])).rows[0].id;
  await o.query("insert into ai_budget_reservations (run_id, user_id, reserved_usd, state, actual_usd, uncertain_usd, created_at, settled_at) values ($1, $2, 0.4, 'SETTLED', null, 0.4, now() - interval '1 hour', now() - interval '1 hour')", [aiRun, U["trader"]!.id]);
  const inst = (await o.query("insert into integration_instances (user_id, provider_id, name) values ($1, 'apify', 'apify') returning id", [U["trader"]!.id])).rows[0].id;
  newsRun = (await o.query("insert into news_collection_runs (user_id, instance_id, source_id, idempotency_key, external_run_id, cost_cap_usd) values ($1, $2, 'apify', $3, 'apifyRunXYZ1', 1) returning id", [U["trader"]!.id, inst, `r3a-${randomUUID()}`])).rows[0].id;
  await o.query("insert into news_budget_reservations (run_id, user_id, reserved_usd, created_at) values ($1, $2, 1, now() - interval '2 hours')", [newsRun, U["trader"]!.id]);
  // exported status files: a local backup and its verification pass; an off-host upload WITHOUT a verification; a same-host restore drill
  statusDir = mkdtempSync(join(tmpdir(), "r3-status-"));
  const e = Math.floor(Date.now() / 1000) - 3600;
  writeFileSync(join(statusDir, "backup.json"), JSON.stringify({ ok: true, ts: "x", epoch: e, detail: "ok" }));
  writeFileSync(join(statusDir, "backup-verify.json"), JSON.stringify({ ok: true, ts: "x", epoch: e, checked: 3, problems: 0, detail: "ok" }));
  writeFileSync(join(statusDir, "offhost-backup.json"), JSON.stringify({ ok: true, ts: "x", epoch: e, kind: "backup", step: "done", bytes: 1234, provider: "dir", sha256: "a".repeat(64) }));
  writeFileSync(join(statusDir, "offhost-drill.json"), JSON.stringify({ ok: true, ts: "x", epoch: e, kind: "drill", step: "done", crossHost: false, provider: "dir" }));
  process.env["TWINS_STATUS_DIR"] = statusDir;
  const [appDb, authDb, platDb, sysDb] = [dbAs(R.app, 4), dbAs(R.auth, 4), dbAs(R.plat, 2), dbAs(R.sys, 1)]; pools = [appDb, authDb, platDb, sysDb];
  await upsertHeartbeat(sysDb.db, { component: "worker", instanceId: `w-${sfx}`, pid: 7, version: null, startedAt: new Date(), state: "RUNNING", details: { intervalMs: 15000, queues: [], loops: [] } });
  app = await buildApp({ apiKey: KEY, telegramWebhookSecret: "itest-webhook-secret-0123456789", intakeOutbox: memoryOutbox(), telegramQueue: { add: async () => ({ id: "x" }) } as never, db: appDb.db, authDb: authDb.db, platformDb: platDb.db, rateLimiter: allow, logger: false });
  { const r = await call("POST", "/auth/login", undefined, { email: U["adm"]!.email, password: PW }); expect(r.statusCode).toBe(200); U["adm"]!.token = r.json().token; }
  // D47 (0075): a trader has no e-mail and password sign-in; their session is the one the Admin ID + Trader ID + Access Code sign-in creates (that sign-in: tests/integration/auth/onboarding.test.ts)
  expect((await call("POST", "/auth/login", undefined, { email: U["trader"]!.email, password: PW })).statusCode).toBe(401);
  { const t = "tws_" + randomBytes(32).toString("base64url"); await o.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, encode(sha256(convert_to($2, 'utf8')), 'hex'), now(), now() + interval '1 hour')", [U["trader"]!.id, t]); U["trader"]!.token = t; }
}, 120_000);
afterAll(async () => { delete process.env["TWINS_STATUS_DIR"]; await app?.close(); for (const p of pools) await p.pool.end().catch(() => undefined); await dropRoles(o, Object.values(R)); await o.end(); rmSync(statusDir, { recursive: true, force: true }); });

describe("R3 Operations Centre API: access", () => {
  it("every section: no session 401, a trader 403, the administrator 200 (no-store)", async () => {
    for (const s of SECTIONS) {
      expect((await call("GET", `/admin/operations/${s}`)).statusCode, s).toBe(401);
      expect((await call("GET", `/admin/operations/${s}`, U["trader"]!.token)).statusCode, s).toBe(403);
      const r = await call("GET", `/admin/operations/${s}`, U["adm"]!.token);
      expect(r.statusCode, `${s}: ${r.body.slice(0, 200)}`).toBe(200); expect(r.headers["cache-control"]).toBe("no-store");
    }
    expect((await call("GET", "/admin/operations/overview", undefined, undefined, `Bearer ${KEY}`)).statusCode).toBe(401); // the service key is not an administrator session
  });
  it("the administrator's worklist shows the trader's items only by pseudonym: no user id, e-mail or private content", async () => {
    const body = (await call("GET", "/admin/operations/reservations", U["adm"]!.token)).body;
    expect(body).toContain(aiRun); expect(body).toContain(newsRun);
    expect(body).not.toContain(U["trader"]!.id); expect(body).not.toContain(U["trader"]!.email);
  });
});

describe("R3 reconciliation through the API", () => {
  const base = () => ({ kind: "AI", runId: aiRun, decision: "SETTLE_ACTUAL", amountUsd: 0.12, evidenceKind: "PROVIDER_USAGE_REPORT", evidenceRef: "openai:usage:2026-11-15", reason: "usage dashboard checked for this request id", idempotencyKey: `api-${sfx}`, confirm: "RECONCILE" });
  it("strong confirmation, strict body, admin only", async () => {
    const { confirm: _c, ...noConfirm } = base();
    const noConf = await call("POST", "/admin/operations/reservations/reconcile", U["adm"]!.token, noConfirm);
    expect(noConf.statusCode).toBe(422); expect(noConf.json()).toMatchObject({ error: "VALIDATION", reasons: ["confirm must be RECONCILE"] }); // the platform's validation status
    const extra = await call("POST", "/admin/operations/reservations/reconcile", U["adm"]!.token, { ...base(), userId: U["trader"]!.id });
    expect(extra.statusCode).toBe(422); expect(extra.json()).toMatchObject({ error: "VALIDATION", reasons: ["not allowed: userId"] });
    expect((await call("POST", "/admin/operations/reservations/reconcile", U["trader"]!.token, base())).statusCode).toBe(403);
    const above = await call("POST", "/admin/operations/reservations/reconcile", U["adm"]!.token, { ...base(), amountUsd: 5 });
    expect(above.statusCode).toBe(422); expect(above.json()).toEqual({ error: "VALIDATION", message: "the reconciliation was refused", reasons: ["AMOUNT_ABOVE_RESERVATION"] });
  });
  it("RECORDED once (201), DUPLICATE on retry (200), audited with codes only; the worklist no longer lists it; the ledger shows it", async () => {
    const r1 = await call("POST", "/admin/operations/reservations/reconcile", U["adm"]!.token, base()); expect(r1.statusCode).toBe(201); expect(r1.json()).toEqual({ result: "RECORDED" });
    const r2 = await call("POST", "/admin/operations/reservations/reconcile", U["adm"]!.token, base()); expect(r2.statusCode).toBe(200); expect(r2.json()).toEqual({ result: "DUPLICATE" });
    const audit = (await o.query("select metadata from audit_events where event_type = 'budget.reconciliation_requested' and entity_id = $1 order by created_at", [aiRun])).rows.map((r) => r.metadata.result);
    expect(audit).toEqual(["REFUSED:AMOUNT_ABOVE_RESERVATION", "RECORDED", "DUPLICATE"]);
    expect(JSON.stringify((await o.query("select metadata from audit_events where entity_id = $1", [aiRun])).rows)).not.toContain("dashboard checked");
    expect((await call("GET", "/admin/operations/reservations", U["adm"]!.token)).body).not.toContain(aiRun);
    const log = (await call("GET", "/admin/operations/reconciliations", U["adm"]!.token)).json().items as Array<{ runId: string; decision: string; amountUsd: number }>;
    expect(log.find((x) => x.runId === aiRun)).toMatchObject({ decision: "SETTLE_ACTUAL", amountUsd: 0.12 });
    const ops = (await call("GET", "/admin/operations/audit", U["adm"]!.token)).json().events as Array<{ eventType: string; entityId: string }>;
    expect(ops.filter((e) => e.entityId === aiRun).length).toBe(3);
  });
  it("an Apify run that has a provider run id can never be released as 'not started' (422)", async () => {
    const r = await call("POST", "/admin/operations/reservations/reconcile", U["adm"]!.token, { kind: "NEWS", runId: newsRun, decision: "RELEASE_NOT_STARTED", evidenceKind: "PROVIDER_CONFIRMED_NOT_STARTED", evidenceRef: "apify:console", reason: "operator says it did not start", idempotencyKey: `api-n-${sfx}`, confirm: "RECONCILE" });
    expect(r.statusCode).toBe(422); expect(r.json()).toMatchObject({ error: "VALIDATION", reasons: ["PROVIDER_RUN_EXISTS"] });
  });
});

describe("R3 metrics hygiene and the sections' honesty", () => {
  it("/metrics needs the service key; records route TEMPLATES only - never an id, a query string, a token or a password", async () => {
    await call("GET", `/decisions/${randomUUID()}?token=supersecretvalue123`, U["trader"]!.token);
    await call("POST", "/auth/login", undefined, { email: U["trader"]!.email, password: "Wrong-passphrase-123456" });
    expect((await call("GET", "/metrics")).statusCode).toBe(401);
    expect((await call("GET", "/metrics", U["adm"]!.token)).statusCode).toBe(401); // an admin SESSION is not the service key
    const text = (await call("GET", "/metrics", "x", undefined, `Bearer ${KEY}`)).body;
    expect(text).toContain('route="/decisions/:id"'); expect(text).toContain("twins_http_auth_failures_total");
    for (const bad of [U["trader"]!.token!, U["adm"]!.token!, "supersecretvalue123", PW, "Wrong-passphrase", U["trader"]!.email, KEY]) expect(text).not.toContain(bad);
    expect(text).toMatch(/twins_db_pool_connections\{pool="runtime",state="total"\} \d+/);
    expect(text).toMatch(/twins_db_query_duration_ms_count\{pool="runtime"\} \d+/);
    const api = (await call("GET", "/admin/operations/api", U["adm"]!.token)).json();
    expect(api.authFailures.unauthenticated).toBeGreaterThan(0);
    expect(api.routes.every((r: { route: string }) => !/[0-9a-f]{8}-[0-9a-f]{4}-/.test(r.route))).toBe(true);
  });
  it("backups: claims come only from verified evidence (an unverified upload is not off-host success; a same-host drill is not DR readiness)", async () => {
    const b = (await call("GET", "/admin/operations/backups", U["adm"]!.token)).json();
    expect(b.local.status).toBe("OK"); expect(b.encryption).toBe("ENCRYPTED_AND_DECRYPT_VERIFIED");
    expect(b.offhost.state).toBe("UPLOADED_UNVERIFIED"); expect(b.restoreDrill.state).toBe("SAME_HOST_RESTORE_ONLY");
    expect(b.auditVerification.status).toBe("NOT_EXPORTED");
  });
  it("workers: the heartbeat (written by the system role) is shown with its writer's role and a verdict; without Redis the queues are UNAVAILABLE, never healthy", async () => {
    const w = (await call("GET", "/admin/operations/workers", U["adm"]!.token)).json();
    const mine = w.processes.find((p: { instanceId: string }) => p.instanceId === `w-${sfx}`);
    expect(mine).toMatchObject({ component: "worker", dbRole: R.sys, verdict: { state: "HEALTHY" } });
    expect(w.queues.every((q: { verdict: { state: string } }) => q.verdict.state === "UNAVAILABLE")).toBe(true);
    const ov = (await call("GET", "/admin/operations/overview", U["adm"]!.token)).json();
    expect(ov.tiles.queues.state).toBe("UNAVAILABLE"); expect(["HEALTHY", "DEGRADED", "FAILED", "UNKNOWN", "UNAVAILABLE", "STALE"]).toContain(ov.overall);
    expect(ov.tiles.scheduler.state === "UNKNOWN" || ov.tiles.scheduler.state === "HEALTHY" || ov.tiles.scheduler.state === "DEGRADED" || ov.tiles.scheduler.state === "FAILED").toBe(true);
  });
  it("D-1: a worker that died without its final beat, and that a later start replaced, is listed under 'previous' and never makes the worker state FAILED", async () => {
    // the live shape of 27 Nov 2026: a worker killed by a reboot stays RUNNING with an old last beat; the worker started afterwards is beating
    await o.query("insert into ops_process_heartbeats (component, instance_id, db_role, pid, version, started_at, last_beat_at, beats, state, details) values ('worker', $1, 'twins_system', 17480, null, now() - interval '5 days', now() - interval '4 days', 5407, 'RUNNING', '{\"intervalMs\":15000}'::jsonb)", [`w-dead-${sfx}`]);
    try {
      const w = (await call("GET", "/admin/operations/workers", U["adm"]!.token)).json();
      expect(w.processes.map((p: { instanceId: string }) => p.instanceId)).not.toContain(`w-dead-${sfx}`);
      expect(w.processes.find((p: { instanceId: string }) => p.instanceId === `w-${sfx}`)).toMatchObject({ verdict: { state: "HEALTHY" } });
      expect(w.previous.count).toBeGreaterThan(0);
      expect(w.processes.filter((p: { component: string; verdict: { state: string } }) => p.component === "worker" && p.verdict.state === "FAILED")).toEqual([]);
      expect(w.workerState).not.toBe("FAILED");
      const ov = (await call("GET", "/admin/operations/overview", U["adm"]!.token)).json();
      expect(ov.tiles.workers.state).not.toBe("FAILED");
    } finally { await o.query("delete from ops_process_heartbeats where instance_id = $1", [`w-dead-${sfx}`]); }
  });
  it("database: per-pool figures and per-role usage come from THIS role's own sessions (no superuser monitoring)", async () => {
    const d = (await call("GET", "/admin/operations/database", U["adm"]!.token)).json();
    const labels = d.pools.map((p: { pool: string }) => p.pool); expect(labels).toEqual(["runtime", "auth", "platform"]);
    for (const p of d.pools) { expect(p.ping.state).toBe("HEALTHY"); expect(p.roleUsage.data.role).toMatch(/^r3a_(app|auth|plat)_/); }
    expect(d.database.state).toBe("HEALTHY"); expect(typeof Number(d.database.data.deadlocks)).toBe("number");
  });
});
