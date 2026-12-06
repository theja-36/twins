/**
 * R3 scheduler reliability on REAL PostgreSQL, as a role built from the REAL scripts (app-role.sql + system-role.sql = the scheduler's system role): concurrent slot claims, bounded catch-up for every
 * policy, abandoned runs, and the operational alert evaluator (deduplication, resolution, cooldown, delivery recorded only on the sender's confirmation, audit). Time is injected; nothing sleeps for minutes.
 */
import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { DurableSchedules } from "../../../services/scheduler/src/durable";
import { evaluateOpsAlertsOnce } from "../../../services/scheduler/src/opsAlerts";
import { loadExchangeCalendar, parseCron, type PublishedSchedule, type CatchUpPolicy } from "../../../packages/shared/src/index";
import { upsertHeartbeat } from "../../../packages/database/src/stores/opsStore";
import type { AlertPayload, AlertSender } from "../../../packages/alerting/src/index";

const sfx = randomBytes(3).toString("hex");
const SYS = `r3s_sys_${sfx}`;
let o: pg.Client; let h: ReturnType<typeof dbAs>;
const cal = loadExchangeCalendar({});
const pub = (id: string, policy: CatchUpPolicy, cron = "* * * * *", catchUpWindowMs = 3600_000): PublishedSchedule & { spec: ReturnType<typeof parseCron> } =>
  ({ id, cron, timezone: "UTC", policy, effect: "operations", enabled: true, sessionAware: false, graceMs: 60_000, catchUpWindowMs, detectable: true, detectError: null, spec: parseCron(cron) });
const runs = async (id: string) => (await o.query("select to_char(slot at time zone 'UTC', 'HH24:MI') s, outcome, catch_up, error_code, db_role from ops_schedule_runs where schedule_id = $1 order by slot", [id])).rows;
const T = (hhmm: string): Date => new Date(`2026-11-16T${hhmm}:00.000Z`);

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, SYS, ["app", "system"]); h = dbAs(SYS, 6);
});
afterAll(async () => { await h.pool.end(); await dropRoles(o, [SYS]); await o.end(); });

describe("R3 durable schedules on real PostgreSQL (system role)", () => {
  it("two scheduler instances fire the same slot concurrently: exactly one runs it, the outcome is recorded by the system role", async () => {
    const id = `r3_dup_${sfx}`; let ran = 0;
    const mk = (inst: string) => { const d = new DurableSchedules({ db: h.db, instanceId: inst, calendar: cal, log: () => undefined }); d.register({ published: pub(id, "RECONCILE"), job: { name: id, effect: "operations" }, run: async () => { ran++; await new Promise((r) => setTimeout(r, 50)); } }); return d; };
    const a = mk("sched-a"), b = mk("sched-b");
    const out = await Promise.all([a.fire(id, T("04:00")), b.fire(id, T("04:00")), a.fire(id, T("04:00")), b.fire(id, T("04:00"))]);
    expect(out.filter((x) => x === "ran")).toHaveLength(1); expect(out.filter((x) => x === "already_claimed")).toHaveLength(3); expect(ran).toBe(1);
    expect(await runs(id)).toEqual([{ s: "04:00", outcome: "RAN", catch_up: false, error_code: null, db_role: SYS }]);
  });

  const scenario = async (policy: CatchUpPolicy, windowMs = 3600_000) => {
    const id = `r3_${policy.toLowerCase()}_${sfx}`; let ran = 0; let now = T("04:00");
    const d = new DurableSchedules({ db: h.db, instanceId: `sched-${policy}`, calendar: cal, log: () => undefined, now: () => now });
    d.register({ published: pub(id, policy, "*/5 * * * *", windowMs), job: { name: id, effect: "operations" }, run: async () => { ran++; } });
    expect(await d.fire(id, T("04:00"))).toBe("ran"); // history begins
    now = T("04:31"); // the scheduler was down from 04:01 to 04:31: 04:05 .. 04:30 were never run (04:31 - grace 1 min)
    const [rep] = await d.catchUpAll();
    const again = await d.catchUpAll(); // idempotent: nothing left to do
    return { id, ran, rep: rep!, again: again[0]!, rows: await runs(id) };
  };
  it("RECONCILE: ONE catch-up run for the newest missed slot (catch_up=true); the older ones recorded MISSED; a second pass does nothing", async () => {
    const r = await scenario("RECONCILE");
    expect(r.rep).toMatchObject({ missing: 6, recordedMissed: 5, caughtUp: "2026-11-16T04:30:00.000Z", outcome: "ran" });
    expect(r.ran).toBe(2); expect(r.again).toMatchObject({ missing: 0, caughtUp: null });
    expect(r.rows.map((x) => `${x.s}:${x.outcome}${x.catch_up ? "*" : ""}`)).toEqual(["04:00:RAN", "04:05:MISSED", "04:10:MISSED", "04:15:MISSED", "04:20:MISSED", "04:25:MISSED", "04:30:RAN*"]);
    expect(r.rows.filter((x) => x.outcome === "MISSED").every((x) => x.error_code === "CAUGHT_UP_BY_LATER_RUN")).toBe(true);
  });
  it("RUN_ONCE outside its catch-up window: nothing runs late, every missed slot recorded NOT_RUN", async () => {
    const r = await scenario("RUN_ONCE", 30_000); // the newest missed slot (04:30) is 60 s old at 04:31: outside a 30 s window
    expect(r.rep).toMatchObject({ missing: 6, recordedMissed: 6, caughtUp: null }); expect(r.ran).toBe(1);
    expect(r.rows.filter((x) => x.outcome === "MISSED").every((x) => x.error_code === "NOT_RUN")).toBe(true);
  });
  it("SKIP: missed slots recorded MISSED, never run late", async () => {
    const r = await scenario("SKIP"); expect(r.ran).toBe(1); expect(r.rep).toMatchObject({ recordedMissed: 6, caughtUp: null });
  });
  it("MANUAL_REVIEW: recorded MISSED with NEEDS_MANUAL_REVIEW, never run automatically", async () => {
    const r = await scenario("MANUAL_REVIEW"); expect(r.ran).toBe(1);
    expect(r.rows.filter((x) => x.outcome === "MISSED").map((x) => x.error_code)).toEqual(Array(6).fill("NEEDS_MANUAL_REVIEW"));
  });
  it("missed slots followed by a NEWER successful run are recorded (CAUGHT_UP_BY_LATER_RUN) and nothing runs late (found on the real stack: slots inside the grace at restart)", async () => {
    const id = `r3_later_${sfx}`; let ran = 0; let now = T("04:00");
    const d = new DurableSchedules({ db: h.db, instanceId: "sched-later", calendar: cal, log: () => undefined, now: () => now });
    d.register({ published: pub(id, "RECONCILE"), job: { name: id, effect: "operations" }, run: async () => { ran++; } });
    expect(await d.fire(id, T("04:00"))).toBe("ran");
    now = T("04:10"); expect(await d.fire(id, T("04:10"))).toBe("ran"); // the scheduler came back and fired 04:10 before any catch-up pass saw 04:01..04:08
    const [rep] = await d.catchUpAll();
    expect(rep).toMatchObject({ caughtUp: null, recordedMissed: 9 }); expect(ran).toBe(2); // 04:01..04:09 (the test grace is 1 min)
    expect((await runs(id)).filter((x) => x.outcome === "MISSED").every((x) => x.error_code === "CAUGHT_UP_BY_LATER_RUN")).toBe(true);
  });
  it("catch-up is bounded: a 3-day outage of an every-minute schedule considers at most the newest 200 slots in the 24 h window and runs at most once", async () => {
    const id = `r3_bound_${sfx}`; let ran = 0; let now = T("04:00");
    const d = new DurableSchedules({ db: h.db, instanceId: "sched-bound", calendar: cal, log: () => undefined, now: () => now });
    d.register({ published: pub(id, "RECONCILE", "* * * * *", 24 * 3600_000), job: { name: id, effect: "operations" }, run: async () => { ran++; } });
    await o.query("insert into ops_schedule_runs (schedule_id, slot, instance_id, outcome, finished_at, duration_ms) values ($1, '2026-11-13T04:00:00Z', 'old', 'RAN', now(), 1)", [id]);
    now = T("04:00");
    const [rep] = await d.catchUpAll();
    expect(rep!.truncated).toBe(true); expect(rep!.missing).toBeLessThanOrEqual(200); expect(ran).toBe(1);
  });
  it("a RUNNING slot left by a dead scheduler instance is closed FAILED / ABANDONED (never re-run blindly); a live instance's slot is kept", async () => {
    const id = `r3_aband_${sfx}`;
    await o.query("insert into ops_schedule_runs (schedule_id, slot, instance_id, outcome, started_at) values ($1, '2026-11-16T03:00:00Z', 'sched-dead', 'RUNNING', now() - interval '2 hours'), ($1, '2026-11-16T03:01:00Z', 'sched-live', 'RUNNING', now() - interval '2 hours')", [id]);
    await upsertHeartbeat(h.db, { component: "scheduler", instanceId: "sched-live", pid: 1, version: null, startedAt: new Date(), state: "RUNNING", details: { intervalMs: 15000 } });
    const d = new DurableSchedules({ db: h.db, instanceId: "sched-me", calendar: cal, log: () => undefined });
    await d.catchUpAll();
    expect((await runs(id)).map((x) => [x.s, x.outcome, x.error_code])).toEqual([["03:00", "FAILED", "ABANDONED"], ["03:01", "RUNNING", null]]);
  });
});

describe("R3 operational alert evaluator on real PostgreSQL (system role)", () => {
  const sent: AlertPayload[] = [];
  const sender = (ok: boolean): AlertSender => ({ label: "webhook:test.invalid", send: async (p) => { sent.push(p); return ok; } });
  const run = (s: AlertSender | null, components: string[]) => evaluateOpsAlertsOnce({ db: h.db, redis: null, sender: s, context: { environment: "test", service: "scheduler" }, statusDir: null, calendar: cal,
    schedules: () => [], schedulerStartedAt: new Date(), expectedComponents: components, queues: [], log: () => undefined });
  const ghost = `r3ghost${sfx}`;
  const alert = async () => (await o.query("select id, state, severity, occurrences, delivery_state, delivery_attempts, delivered_at is not null delivered, db_role from ops_alerts where rule_id = 'ops.component.heartbeat_missing' and subject = $1", [ghost])).rows[0];

  it("D-1/D-4: a dead instance that a later start replaced raises no alert; the component is judged by its running instance", async () => {
    const comp = `r3repl${sfx}`;
    await o.query("insert into ops_process_heartbeats (component, instance_id, db_role, pid, version, started_at, last_beat_at, beats, state, details) values ($1, $2, $3, 17480, null, now() - interval '5 days', now() - interval '4 days', 10, 'RUNNING', '{\"intervalMs\":15000}'::jsonb)", [comp, `${comp}-dead`, SYS]);
    await upsertHeartbeat(h.db, { component: comp, instanceId: `${comp}-live`, pid: 2, version: null, startedAt: new Date(), state: "RUNNING", details: { intervalMs: 15000 } });
    await run(null, [comp]);
    const open = (await o.query("select count(*)::int n from ops_alerts where rule_id = 'ops.component.heartbeat_missing' and subject = $1 and state = 'OPEN'", [comp])).rows[0].n;
    expect(open).toBe(0);
  });
  it("a missing heartbeat raises ONE alert; a failed delivery is recorded FAILED (never 'sent'), retried later; DELIVERED only on the sender's confirmation; audited", async () => {
    await run(sender(false), [ghost]);
    let a = await alert(); expect(a).toMatchObject({ state: "OPEN", severity: "CRITICAL", occurrences: 1, delivery_state: "FAILED", delivery_attempts: 1, delivered: false, db_role: SYS });
    await run(sender(true), [ghost]); // within the 5-min back-off: no new attempt yet
    a = await alert(); expect(a).toMatchObject({ occurrences: 2, delivery_state: "FAILED", delivery_attempts: 1 });
    await o.query("update ops_alerts set last_delivery_at = now() - interval '10 minutes' where id = $1", [a.id]);
    await run(sender(true), [ghost]);
    a = await alert(); expect(a).toMatchObject({ delivery_state: "DELIVERED", delivery_attempts: 2, delivered: true });
    expect(sent.filter((p) => p.event === "ops.component.heartbeat_missing").length).toBe(2);
    expect(JSON.stringify(sent)).not.toMatch(/password|token|secret/i);
    const au = (await o.query("select event_type from audit_events where entity_type = 'ops_alert' and entity_id = $1 order by created_at, id", [a.id])).rows.map((r) => r.event_type);
    expect(au).toEqual(expect.arrayContaining(["ops.alert.opened", "ops.alert.delivery_failed", "ops.alert.delivered"]));
  });
  it("the condition clears (the process beats) -> RESOLVED and audited; it re-appears inside the cooldown -> REOPENED in place, NOT re-delivered", async () => {
    await upsertHeartbeat(h.db, { component: ghost, instanceId: "g1", pid: 1, version: null, startedAt: new Date(), state: "RUNNING", details: { intervalMs: 15000 } });
    await run(sender(true), [ghost]);
    let a = await alert(); expect(a.state).toBe("RESOLVED");
    await o.query("update ops_process_heartbeats set last_beat_at = now() - interval '1 hour' where component = $1", [ghost]);
    const before = sent.length;
    await run(sender(true), [ghost]);
    a = await alert(); expect(a).toMatchObject({ state: "OPEN", delivery_state: "DELIVERED" }); expect(sent.length).toBe(before);
    const n = (await o.query("select count(*)::int n from ops_alerts where rule_id = 'ops.component.heartbeat_missing' and subject = $1", [ghost])).rows[0].n; expect(n).toBe(1);
  });
  it("no destination configured -> NOT_CONFIGURED (the in-app alert exists; nothing claims an external delivery)", async () => {
    const other = `r3none${sfx}`;
    await evaluateOpsAlertsOnce({ db: h.db, redis: null, sender: null, context: { environment: "test", service: "scheduler" }, statusDir: null, calendar: cal, schedules: () => [], schedulerStartedAt: new Date(), expectedComponents: [other], queues: [], log: () => undefined });
    expect((await o.query("select delivery_state, delivered_at from ops_alerts where subject = $1 and state = 'OPEN'", [other])).rows[0]).toEqual({ delivery_state: "NOT_CONFIGURED", delivered_at: null });
  });
  it("SA-12 (final audit): an alert raised while no destination existed is delivered once one exists, even if it keeps firing; a database-raised CRITICAL alert too; INFO and in-app-only alerts are untouched", async () => {
    const other = `r3late${sfx}`;
    await evaluateOpsAlertsOnce({ db: h.db, redis: null, sender: null, context: { environment: "test", service: "scheduler" }, statusDir: null, calendar: cal, schedules: () => [], schedulerStartedAt: new Date(), expectedComponents: [other], queues: [], log: () => undefined });
    const row = async () => (await o.query("select id, delivery_state, delivered_at is not null delivered, occurrences from ops_alerts where subject = $1 and state = 'OPEN'", [other])).rows[0];
    expect(await row()).toMatchObject({ delivery_state: "NOT_CONFIGURED", delivered: false });
    // the worker's security monitor raises its CRITICAL alert with no sender by design (the worker sends nothing)
    const sec = `r3sec${sfx}`;
    await o.query("insert into ops_alerts (rule_id, subject, severity, state, summary, details, delivery_state) values ('security.integrity_failed', $1, 'CRITICAL', 'OPEN', 'test', '{}'::jsonb, 'NOT_CONFIGURED')", [sec]);
    const before = sent.length;
    const r = await run(sender(true), [other]); // the same condition still firing, now with a destination
    expect(r.armed).toBeGreaterThanOrEqual(2);
    expect(await row()).toMatchObject({ delivery_state: "DELIVERED", delivered: true, occurrences: 2 });
    expect((await o.query("select delivery_state from ops_alerts where rule_id = 'security.integrity_failed' and subject = $1", [sec])).rows[0]).toEqual({ delivery_state: "DELIVERED" });
    expect(sent.length - before).toBeGreaterThanOrEqual(2);
    const au = (await o.query("select event_type from audit_events where entity_type = 'ops_alert' and entity_id = $1 order by created_at, id", [(await row()).id])).rows.map((x) => x.event_type);
    expect(au).toEqual(expect.arrayContaining(["ops.alert.opened", "ops.alert.delivery_armed", "ops.alert.delivered"]));
    expect((await o.query("select delivery_state from ops_alerts where rule_id = 'ops.backup.status_unavailable' and state = 'OPEN'")).rows[0]).toEqual({ delivery_state: "NOT_REQUIRED" }); // in-app only stays in-app
    await o.query("update ops_alerts set state = 'RESOLVED', resolved_at = now() where subject = $1", [sec]);
  });
  it("an unexported backup status is reported (not guessed healthy) and is in-app only", async () => {
    expect((await o.query("select severity, delivery_state from ops_alerts where rule_id = 'ops.backup.status_unavailable' and state = 'OPEN'")).rows[0]).toEqual({ severity: "WARNING", delivery_state: "NOT_REQUIRED" });
  });
});
