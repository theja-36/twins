/**
 * R3 real-output parity: every Operations Centre route's REAL response (buildApp, REAL roles, real sessions, synthetic data covering every section: heartbeats, schedule runs, alerts, an uncertain
 * reservation, a reconciliation, exported backup files) is parsed by the BFF's strict relay schema (frontend/src/bff/schemas.ops.ts). A schema that does not accept the real output fails here.
 * With R3_CAPTURE=<file> the parsed outputs are written to that file (used to build frontend/e2e/fixtures/ops.sample.json from REAL output).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { STAGES, writeCanaryStatus } from "../../../scripts/ops/canary";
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
import { claimScheduleSlot, finishScheduleRun, raiseAlert, recordMissedSlots, upsertHeartbeat } from "../../../packages/database/src/stores/opsStore";
import { OPS_RELAY_SCHEMAS, ReconcileRelay } from "../../../frontend/src/bff/schemas.ops";

const sfx = randomBytes(3).toString("hex");
const R = { app: `r3c_app_${sfx}`, auth: `r3c_auth_${sfx}`, plat: `r3c_plat_${sfx}`, sys: `r3c_sys_${sfx}` };
const PW = "Ops-contract-passphrase-not-real-7";
let o: pg.Client, app: FastifyInstance, pools: Array<{ pool: pg.Pool }> = [], statusDir = "", adminToken = "";
const allow = { consume: async () => ({ outcome: "allowed" as const, remaining: 1000, source: "local" as const }) };
const captured: Record<string, unknown> = {};

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, R.app, ["app"]); await roleFromScripts(o, R.auth, ["auth"]); await roleFromScripts(o, R.plat, ["platform"]); await roleFromScripts(o, R.sys, ["app", "system"]);
  const hash = await hashPassword(PW, DEFAULT_SCRYPT); const ids: Record<string, string> = {};
  for (const [k, role] of [["trader", "TRADER"], ["adm", "ADMIN"]] as const) {
    ids[k] = randomUUID();
    await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, $3, $4, true)", [ids[k], `${k}-${sfx}@r3c.example`, hash, role]); await o.query("commit");
  }
  const ai = (await o.query("insert into ai_task_runs (user_id, task, idempotency_key, input_sha256, input_chars, status, provider, model, attempts, cost_class) values ($1, 'SENTIMENT', $2, $3, 3, 'UNCERTAIN', 'openai', 'gpt-test', $4::jsonb, 'UNKNOWN') returning id",
    [ids["trader"], `r3c-${randomUUID()}`, "c".repeat(64), JSON.stringify([{ provider: "openai", model: "gpt-test", outcome: "UNCERTAIN", code: "TIMEOUT", ms: 30000 }])])).rows[0].id;
  await o.query("insert into ai_budget_reservations (run_id, user_id, reserved_usd, state, uncertain_usd, created_at, settled_at) values ($1, $2, 0.3, 'SETTLED', 0.3, now() - interval '1 hour', now() - interval '1 hour')", [ai, ids["trader"]]);
  const inst = (await o.query("insert into integration_instances (user_id, provider_id, name) values ($1, 'apify', 'apify') returning id", [ids["trader"]])).rows[0].id;
  const nr = (await o.query("insert into news_collection_runs (user_id, instance_id, source_id, idempotency_key, cost_cap_usd) values ($1, $2, 'apify', $3, 1) returning id", [ids["trader"], inst, `r3c-${randomUUID()}`])).rows[0].id;
  await o.query("insert into news_budget_reservations (run_id, user_id, reserved_usd, created_at) values ($1, $2, 1, now() - interval '2 hours')", [nr, ids["trader"]]);
  statusDir = mkdtempSync(join(tmpdir(), "r3c-status-")); const e = Math.floor(Date.now() / 1000) - 1800;
  writeFileSync(join(statusDir, "backup.json"), JSON.stringify({ ok: true, ts: "x", epoch: e, detail: "ok" }));
  writeFileSync(join(statusDir, "backup-verify.json"), JSON.stringify({ ok: true, ts: "x", epoch: e, checked: 2, problems: 0, detail: "ok" }));
  writeFileSync(join(statusDir, "offhost-backup.json"), JSON.stringify({ ok: true, ts: "x", epoch: e, kind: "backup", step: "done", bytes: 2048, provider: "dir" }));
  writeFileSync(join(statusDir, "offhost-verify.json"), JSON.stringify({ ok: true, ts: "x", epoch: e, kind: "verify", step: "done", checked: 1, problemCount: 0 }));
  writeFileSync(join(statusDir, "offhost-drill.json"), JSON.stringify({ ok: false, ts: "x", epoch: e, kind: "drill", step: "restore", failure: "RESTORE_FAILED" }));
  writeFileSync(join(statusDir, "audit-verify.json"), JSON.stringify({ ok: true, epoch: e, last_ok_epoch: e }));
  // GR-11: the canary's own writer, with the result shape a real run produces (synthetic stage details; the real run is tests/integration/ops/canary.test.ts)
  const done = new Date(Date.now() - 600_000), began = new Date(done.getTime() - 6_500);
  await writeCanaryStatus(statusDir, { format: "twins-canary-v1", outcome: "FAILED", startedAt: began.toISOString(), finishedAt: done.toISOString(), durationMs: 6_500, database: { name: "twins_canary", migrations: 93 }, dataSource: "SYNTHETIC",
    stages: STAGES.map((n, i) => ({ name: n, status: i < 10 ? "PASSED" : i === 10 ? "FAILED" : "SKIPPED", ms: i < 11 ? 100 + i : 0, detail: i < 10 ? `stage ${n} passed` : i === 10 ? "execution refused: price_stale" : "not reached" })),
    failure: { stage: "paper_execution", message: "execution refused: price_stale" }, caveats: ["Synthetic data only, on an isolated database."], code: { commit: null } });
  process.env["TWINS_STATUS_DIR"] = statusDir;
  const [appDb, authDb, platDb, sysDb] = [dbAs(R.app, 4), dbAs(R.auth, 4), dbAs(R.plat, 2), dbAs(R.sys, 2)]; pools = [appDb, authDb, platDb, sysDb];
  await upsertHeartbeat(sysDb.db, { component: "worker", instanceId: `w-${sfx}`, pid: 11, version: "r3-test", startedAt: new Date(), state: "RUNNING", details: { intervalMs: 15000, eventLoopMaxBlockMs: 12,
    queues: [{ name: "signal_queue", concurrency: 2, active: 0, completed: 5, failed: 1, retried: 2, stalled: 0, lastStartedAt: new Date().toISOString(), lastCompletedAt: new Date().toISOString(), lastFailedAt: null, lastFailureCode: null, maxDurationMs: 120, lockDurationMs: 60000 }],
    loops: [{ name: "management", intervalMs: 15000, ticks: 9, failures: 0, lastTickAt: new Date().toISOString(), lastOkAt: new Date().toISOString(), lastFailureCode: null, running: false }] } });
  await upsertHeartbeat(sysDb.db, { component: "scheduler", instanceId: `s-${sfx}`, pid: 12, version: null, startedAt: new Date(Date.now() - 3600_000), state: "RUNNING", details: { intervalMs: 15000, timezone: "UTC",
    schedules: [{ id: `r3c_sched_${sfx}`, cron: "* * * * *", timezone: "UTC", policy: "RECONCILE", effect: "operations", enabled: true, sessionAware: false, graceMs: 180000, catchUpWindowMs: 86400000, detectable: true, detectError: null, lastSlot: null, lastOutcome: null }] } });
  const slot = new Date(Math.floor(Date.now() / 60_000) * 60_000 - 120_000);
  const run = await claimScheduleSlot(sysDb.db, { scheduleId: `r3c_sched_${sfx}`, slot, instanceId: `s-${sfx}`, catchUp: false }); if (run) await finishScheduleRun(sysDb.db, run, { outcome: "RAN", durationMs: 40, errorCode: null });
  await recordMissedSlots(sysDb.db, `r3c_sched_${sfx}`, [new Date(slot.getTime() - 60_000)], `s-${sfx}`, "NOT_RUN");
  await raiseAlert(sysDb.db, { ruleId: "ops.schedule.missed", subject: `contract-${sfx}`, severity: "WARNING", summary: "Schedule r3c contract missed a slot.", details: { count: 1 }, cooldownMs: 60_000, deliveryWanted: true, senderConfigured: false });
  // Phase 9 step 22 (TG-14/TG-15): one channel's live capture with a run of 25 ids not stored and one message accepted 15 minutes late (synthetic rows)
  const capSrc = randomUUID(); captured["captureSource"] = capSrc;
  await o.query("insert into telegram_sources (id, channel_identifier, chat_id) values ($1, $2, $3)", [capSrc, `tg_chat_r3c_${sfx}`, `-100${String(Date.now()).slice(-10)}${Math.floor(Math.random() * 90 + 10)}`]);
  for (const [k, ext] of [...Array.from({ length: 6 }, (_, i) => 7000 + i), 7031, 7032, 7033].entries()) { // 7033 is seconds old: the channel is the most recently active in the shared database
    const ts = ext === 7033 ? new Date(Date.now() - 5_000) : new Date(Date.now() - (60 - k * 4) * 60_000), lag = ext === 7032 ? 900_000 : 1_000, seen = new Date(ts.getTime() + lag);
    await o.query("insert into telegram_messages (id, telegram_source_id, external_message_id, message_timestamp, received_at, raw_text, origin_message_id, raw_payload, capture_method, observed_at) values ($1, $2, $3, $4, $5, 'FIXTURE message', $3, '{}'::jsonb, 'api_live', $6)",
      [randomUUID(), capSrc, String(ext), ts, new Date(seen.getTime() + 300), seen]);
  }
  // step 27 (CL-01/TG-10): on the same channel, a parsed call (7000), an ambiguous parse (7001), a reply that cancels 7000 (7034) and an edit of 7002: the route types each
  const msgId = async (ext: string) => (await o.query("select id from telegram_messages where telegram_source_id = $1 and external_message_id = $2", [capSrc, ext])).rows[0].id as string;
  await o.query("insert into options_claims (id, telegram_message_id, parser_version, result_kind, claim, detail, reasons, provenance) values ($1, $2, $3, 'claim', $4, null, '[]', '{}')", [randomUUID(), await msgId("7000"), `r3c-${sfx}`, JSON.stringify({ underlying: "NIFTY" })]);
  await o.query("insert into options_claims (id, telegram_message_id, parser_version, result_kind, claim, detail, reasons, provenance) values ($1, $2, $3, 'ambiguous', null, $4, '[]', '{}')", [randomUUID(), await msgId("7001"), `r3c-${sfx}`, JSON.stringify({ directives: [] })]);
  for (const [ext, origin, text, replyTo, ago] of [["7034", "7034", "Cancel this call", 7000, 3_000], ["7002_edit_1_r3c", "7002", "FIXTURE message (edited)", null, 2_000]] as const) {
    const ts = new Date(Date.now() - ago), seen = new Date(ts.getTime() + 500);
    await o.query("insert into telegram_messages (id, telegram_source_id, external_message_id, message_timestamp, received_at, raw_text, origin_message_id, raw_payload, capture_method, observed_at) values ($1, $2, $3, $4, $5, $6, $7, $8, 'api_live', $9)",
      [randomUUID(), capSrc, ext, ts, new Date(seen.getTime() + 300), text, origin, JSON.stringify({ message: { id: Number(origin), ...(replyTo ? { replyTo: { messageId: replyTo } } : {}) } }), seen]);
  }
  app = await buildApp({ apiKey: `k-${randomBytes(16).toString("hex")}`, telegramWebhookSecret: "itest-webhook-secret-0123456789", intakeOutbox: memoryOutbox(), telegramQueue: { add: async () => ({ id: "x" }) } as never, db: appDb.db, authDb: authDb.db, platformDb: platDb.db, rateLimiter: allow, logger: false });
  const login = await app.inject({ method: "POST", url: "/auth/login", headers: { "content-type": "application/json" }, payload: JSON.stringify({ email: `adm-${sfx}@r3c.example`, password: PW }) }); adminToken = login.json().token;
  const rec = await app.inject({ method: "POST", url: "/admin/operations/reservations/reconcile", headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" }, payload: JSON.stringify({ kind: "NEWS", runId: nr, decision: "ESCALATE", evidenceKind: "NONE", evidenceRef: "none", reason: "waiting for the provider's usage export", idempotencyKey: `c-${sfx}`, confirm: "RECONCILE" }) });
  captured["reconcile"] = ReconcileRelay.parse(rec.json());
}, 120_000);
afterAll(async () => {
  if (process.env["R3_CAPTURE"]) writeFileSync(process.env["R3_CAPTURE"], JSON.stringify(captured, null, 1));
  delete process.env["TWINS_STATUS_DIR"]; await app?.close(); for (const p of pools) await p.pool.end().catch(() => undefined); await dropRoles(o, Object.values(R)); await o.end(); rmSync(statusDir, { recursive: true, force: true });
});

describe("R3 Operations Centre: the REAL API output passes the BFF's strict relay schemas", () => {
  for (const [id, schema] of Object.entries(OPS_RELAY_SCHEMAS)) {
    const path = `/admin/operations/${id.split(".")[2]}`;
    it(`${id} (${path})`, async () => {
      const r = await app.inject({ method: "GET", url: path, headers: { authorization: `Bearer ${adminToken}` } });
      expect(r.statusCode, r.body.slice(0, 300)).toBe(200);
      const parsed = (schema as { safeParse: (x: unknown) => { success: boolean; data?: unknown; error?: { issues: unknown[] } } }).safeParse(r.json());
      expect(parsed.success, JSON.stringify(parsed.error?.issues ?? []).slice(0, 800)).toBe(true);
      captured[id] = parsed.data;
    });
  }
  it("the sections carry the facts the screen relies on (non-trivial real content, not empty shells)", () => {
    const w = captured["admin.operations.workers"] as { processes: Array<{ component: string }> }; expect(w.processes.map((p) => p.component)).toEqual(expect.arrayContaining(["worker", "scheduler"]));
    const s = captured["admin.operations.scheduler"] as { schedules: Array<{ id: string; recordedMissed: number }>; history: unknown[] }; expect(s.schedules[0]).toMatchObject({ id: `r3c_sched_${sfx}`, recordedMissed: 1, openMissed: 0, state: "HEALTHY" }); // the MISSED slot precedes a successful run: recovered expect(s.history.length).toBeGreaterThan(1);
    const rv = captured["admin.operations.reservations"] as { items: Array<{ category: string }> }; expect(rv.items.map((i) => i.category)).toEqual(expect.arrayContaining(["AI_UNCERTAIN_COST", "NEWS_START_UNCERTAIN"]));
    const b = captured["admin.operations.backups"] as { offhost: { state: string }; restoreDrill: { state: string } }; expect(b.offhost.state).toBe("VERIFIED_OFFHOST"); expect(b.restoreDrill.state).toBe("FAILED");
    expect((captured["admin.operations.reconciliations"] as { items: unknown[] }).items.length).toBeGreaterThan(0);
    const c = captured["admin.operations.canary"] as { state: string; opsState: string; failure: { stage: string }; stages: Array<{ status: string }>; history: unknown[] };
    expect(c).toMatchObject({ state: "FAILED", opsState: "FAILED", failure: { stage: "paper_execution" } }); expect(c.stages).toHaveLength(13); expect(c.history).toHaveLength(1);
    expect((captured["admin.operations.overview"] as { tiles: { canary: { state: string } } }).tiles.canary.state).toBe("FAILED");
    expect((captured["admin.operations.alerts"] as { alerts: Array<{ deliveryState: string }> }).alerts.some((a) => a.deliveryState === "NOT_CONFIGURED")).toBe(true);
    const cap = (captured["admin.operations.capture"] as { channels: Array<{ sourceId: string | null; state: string; sequence: { unexplained: number; alertGaps: number }; delay: { overBudget: number } }> }).channels.find((c) => c.sourceId === captured["captureSource"]);
    expect(cap).toMatchObject({ state: "GAPS_AND_DELAYED", sequence: { unexplained: 25, alertGaps: 1 }, delay: { overBudget: 1 } }); // step 22: the seeded channel, as the route reports it
    const types = (cap as unknown as { messageTypes: { version: string; counted: number; byType: Record<string, number>; review: Array<{ externalId: string; reason: string }> } }).messageTypes; // step 27
    expect(types).toMatchObject({ version: "telegram-message-type-v1", counted: 11, byType: { NEW_SIGNAL: 1, CANCEL: 1, REVISION: 1, UNCLASSIFIED: 1, COMMENTARY: 7, EXIT_UPDATE: 0, TARGET_UPDATE: 0, PERFORMANCE_CLAIM: 0 } });
    expect(types.review).toEqual([expect.objectContaining({ externalId: "7001", reason: "PARSE_AMBIGUOUS" })]);
  });
});
