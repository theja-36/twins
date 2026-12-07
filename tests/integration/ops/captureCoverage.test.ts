/**
 * PHASE 9 STEP 22 (TG-14 / TG-15) on REAL PostgreSQL: Telegram capture coverage, delay and message-sequence gaps, read by the scheduler's own SYSTEM
 * role (app-role.sql + system-role.sql) from injected fixtures. Synthetic rows only, in 2032, so the 24-hour alert window sees nothing else.
 *  - the store returns ORIGINALS of the window (a revision row and an older message are left out), the observed deletions inside the id range,
 *    every method's all-time span, and a Bot-API-only source as not checkable;
 *  - the injected run of 25 ids (3 seen deleted) is a gap record and raises ops.capture.gap; the injected late message raises ops.capture.delayed;
 *  - with the window past them, both alerts RESOLVE; an ACTIVE registry channel with nothing stored is listed as NOTHING_STORED, never as silence.
 */
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { captureCoverageRows } from "../../../packages/database/src/stores/captureCoverageStore";
import { captureCoverage, loadExchangeCalendar } from "../../../packages/shared/src/index";
import { liveMessageType } from "../../../packages/quant/src/messageTypes";
import { evaluateOpsAlertsOnce } from "../../../services/scheduler/src/opsAlerts";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";

const SYS = `twins_sys_s22_${randomBytes(3).toString("hex")}`, cal = loadExchangeCalendar({});
const NOW = new Date("2032-03-01T05:00:00.000Z"), at = (minAgo: number, plusS = 0): Date => new Date(NOW.getTime() - minAgo * 60_000 + plusS * 1000);
let o: pg.Client, h: ReturnType<typeof dbAs>, A = "", B = "";
const chat = (): string => `-100${String(Date.now()).slice(-10)}${Math.floor(Math.random() * 90 + 10)}`;
async function source(): Promise<string> { const id = randomUUID(); await o.query("insert into telegram_sources (id, channel_identifier, chat_id) values ($1, $2, $3)", [id, `tg_chat_s22_${id.slice(0, 8)}`, chat()]); return id; }
async function msg(src: string, m: { ext: string; origin?: string; ts: Date; method: "api_live" | "api_history" | "bot_webhook"; lagS?: number }): Promise<void> {
  const observed = m.method === "bot_webhook" ? null : new Date(m.ts.getTime() + (m.lagS ?? 1) * 1000), received = new Date((observed ?? m.ts).getTime() + 500);
  await o.query("insert into telegram_messages (id, telegram_source_id, external_message_id, message_timestamp, received_at, raw_text, origin_message_id, raw_payload, capture_method, observed_at, imported_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
    [randomUUID(), src, m.ext, m.ts, received, "FIXTURE message", m.origin ?? (m.ext.includes("_") ? m.ext.split("_")[0] : m.ext), JSON.stringify({ source: "fixture" }), m.method, observed, m.method === "api_history" ? observed : null]);
}
async function deletion(src: string, ext: string, observed: Date): Promise<void> {
  await o.query("insert into telegram_message_events (id, telegram_source_id, external_message_id, event_type, capture_method, observed_at, idempotency_key) values ($1, $2, $3, 'deleted_observed', 'api_live', $4, $5)", [randomUUID(), src, ext, observed, `${src}:${ext}:deleted_observed:0:0`]);
}
const run = (now: Date) => evaluateOpsAlertsOnce({ db: h.db, redis: null, sender: null, context: { environment: "test", service: "scheduler" }, statusDir: null, calendar: cal, schedules: () => [], schedulerStartedAt: now, expectedComponents: [], queues: [], now: () => now, log: () => undefined });
const alert = async (rule: string, sid: string) => (await o.query("select state, severity, delivery_state, details from ops_alerts where rule_id = $1 and subject = $2 order by last_seen_at desc limit 1", [rule, `capture:${sid}`])).rows[0] ?? null;

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, SYS, ["app", "system"]); h = dbAs(SYS, 4);
  A = await source(); B = await source();
  for (let k = 0; k < 10; k++) await msg(A, { ext: String(4990 + k), ts: at(120 - k), method: "api_history", lagS: 7_000 }); // a history import of 4990..4999
  for (let k = 0; k < 10; k++) await msg(A, { ext: String(5000 + k), ts: at(60 - k), method: "api_live" }); // live 5000..5009, accepted 1 s later
  for (let k = 0; k < 4; k++) await msg(A, { ext: String(5035 + k), ts: at(20 - k), method: "api_live", lagS: 2 }); // live 5035..5038: 5010..5034 are not stored
  await msg(A, { ext: "5039", ts: at(10), method: "api_live", lagS: 900 }); // accepted 15 minutes late
  await msg(A, { ext: "5005_edit_1_s22", origin: "5005", ts: at(55), method: "api_live" }); // a revision row: not part of the sequence
  await msg(A, { ext: "100", ts: at(3 * 24 * 60), method: "api_live" }); // three days earlier: outside the 24 h window, inside the all-time span
  for (const id of ["5010", "5011", "5012"]) await deletion(A, id, at(30)); // three of the 25 were seen deleted
  await deletion(A, "4000", at(30)); // outside the window's id range: never counted
  for (let k = 0; k < 3; k++) await msg(B, { ext: String(70 + k * 30), ts: at(30 - k), method: "bot_webhook" }); // the Bot API path only
}, 60_000);
afterAll(async () => { await h.pool.end(); await dropRoles(o, [SYS]); await o.end(); });

describe("Telegram capture coverage on real PostgreSQL (TG-14 / TG-15)", () => {
  it("the store, as the scheduler's system role, returns the window's originals, the deletions inside its id range and every method's span", async () => {
    const rows = await captureCoverageRows(h.db, { from: at(24 * 60), to: NOW, perSourceLimit: 20_000, maxSources: 50, sourceIds: [A, B] });
    const a = rows.find((r) => r.sourceId === A)!, b = rows.find((r) => r.sourceId === B)!;
    expect(a.messages.map((m) => m.id)).toEqual([...Array.from({ length: 20 }, (_, k) => 4990 + k), 5035, 5036, 5037, 5038, 5039]);
    expect(a.deletedIds).toEqual([5010, 5011, 5012]); expect(a).toMatchObject({ truncated: false, uncheckedInWindow: 0 });
    expect(Object.fromEntries(a.spans.map((s) => [s.method, [s.messages, s.lowestId, s.highestId]]))).toEqual({ api_history: [10, 4990, 4999], api_live: [17, 100, 5039] }); // the revision row counts in the span, its id does not
    expect(b).toMatchObject({ messages: [], uncheckedInWindow: 3 }); expect(captureCoverage(b).state).toBe("NOT_CHECKABLE");
    const limited = (await captureCoverageRows(h.db, { from: at(24 * 60), to: NOW, perSourceLimit: 5, maxSources: 50, sourceIds: [A] }))[0]!;
    expect(limited.messages.map((m) => m.id)).toEqual([5035, 5036, 5037, 5038, 5039]); expect(limited.truncated).toBe(true); // the newest rows, and it says so
  });
  it("the injected gap and the injected late message are recorded as such", async () => {
    const c = captureCoverage((await captureCoverageRows(h.db, { from: at(24 * 60), to: NOW, perSourceLimit: 20_000, maxSources: 50, sourceIds: [A] }))[0]!);
    expect(c.state).toBe("GAPS_AND_DELAYED");
    expect(c.sequence).toMatchObject({ stored: 25, lowestId: 4990, highestId: 5039, missing: 25, deletedObserved: 3, unexplained: 22, gapCount: 1, alertGaps: 1 });
    expect(c.sequence.gaps).toEqual([{ afterId: 5009, beforeId: 5035, missing: 25, deletedObserved: 3, unexplained: 22, afterAt: at(51).toISOString(), beforeAt: at(20).toISOString() }]);
    expect(c.delay).toMatchObject({ measured: 15, p50Seconds: 1, maxSeconds: 900, overBudget: 1, queueP95Seconds: 0.5 }); expect(c.delay.worst).toEqual([{ id: 5039, at: at(10).toISOString(), delaySeconds: 900 }]); // the history import is not a delay
  });
  it("the scheduler's pass raises both warnings for that channel only, and resolves them once the window is past", async () => {
    const r = await run(NOW); expect(r.inputsUnavailable).not.toContain("capture_coverage");
    expect(await alert("ops.capture.gap", A)).toMatchObject({ state: "OPEN", severity: "WARNING", delivery_state: "NOT_CONFIGURED", details: { runs: 1, largestRun: 22 } });
    expect(await alert("ops.capture.delayed", A)).toMatchObject({ state: "OPEN", severity: "WARNING", details: { messages: 1, worstSeconds: 900 } });
    expect(await alert("ops.capture.gap", B)).toBeNull(); expect(await alert("ops.capture.delayed", B)).toBeNull();
    await run(new Date(NOW.getTime() + 2 * 86_400_000)); // two days on: nothing of the window is left to judge
    expect((await alert("ops.capture.gap", A))?.state).toBe("RESOLVED"); expect((await alert("ops.capture.delayed", A))?.state).toBe("RESOLVED");
  });
  it("step 27 (CL-01): the store returns the window's messages (edits included) with their reply link and stored parse, and each is typed by telegram-message-type-v1", async () => {
    const C = await source(), at2 = (minAgo: number): Date => at(minAgo);
    const put = async (ext: string, ts: Date, text: string, opt: { replyTo?: number; parse?: "claim" | "ambiguous"; origin?: string } = {}): Promise<void> => {
      const id = randomUUID(), observed = new Date(ts.getTime() + 1000);
      await o.query("insert into telegram_messages (id, telegram_source_id, external_message_id, message_timestamp, received_at, raw_text, origin_message_id, raw_payload, capture_method, observed_at) values ($1, $2, $3, $4, $5, $6, $7, $8, 'api_live', $9)",
        [id, C, ext, ts, observed, text, opt.origin ?? ext, JSON.stringify({ source: "fixture", message: { id: Number(opt.origin ?? ext), ...(opt.replyTo ? { replyTo: { messageId: opt.replyTo } } : {}) } }), observed]);
      if (opt.parse) await o.query("insert into options_claims (id, telegram_message_id, parser_version, result_kind, claim, detail, reasons, provenance) values ($1, $2, $3, $4, $5, $6, '[]', '{}')",
        [randomUUID(), id, `s27-${randomUUID().slice(0, 8)}`, opt.parse, opt.parse === "claim" ? JSON.stringify({ underlying: "NIFTY" }) : null, opt.parse === "ambiguous" ? JSON.stringify({ directives: [] }) : null]);
    };
    await put("300", at2(50), "BUY NIFTY 24500 CE ABOVE 118 SL 96 TGT 140 165", { parse: "claim" }); // NEW_SIGNAL
    await put("301", at2(45), "BUY NIFTY CE or PE above 118?", { parse: "ambiguous" }); // UNCLASSIFIED (ambiguous)
    await put("302", at2(40), "Cancel this call", { replyTo: 300 }); // CANCEL
    await put("300_edit_1_s27", at2(39), "BUY NIFTY 24500 CE ABOVE 120 SL 96 TGT 140 165", { origin: "300" }); // REVISION (an edit)
    await put("303", at2(35), "Trail SL to 110"); // UNCLASSIFIED (follow-up words, not a reply)
    await put("304", at2(30), "Target 1 hit"); // PERFORMANCE_CLAIM
    await put("305", at2(25), "good morning all"); // COMMENTARY
    const row = (await captureCoverageRows(h.db, { from: at(24 * 60), to: NOW, perSourceLimit: 20_000, maxSources: 50, sourceIds: [C], typedPerSource: 500 }))[0]!;
    const byExt = Object.fromEntries((row.typed ?? []).map((m) => [m.externalId, liveMessageType(m).type]));
    expect(byExt).toEqual({ "300": "NEW_SIGNAL", "301": "UNCLASSIFIED", "302": "CANCEL", "300_edit_1_s27": "REVISION", "303": "UNCLASSIFIED", "304": "PERFORMANCE_CLAIM", "305": "COMMENTARY" });
    expect(row.typed?.find((m) => m.externalId === "302")).toMatchObject({ replyTo: 300, isEdit: false, parse: null }); expect(row.typed?.find((m) => m.externalId === "301")?.parse).toBe("ambiguous");
    expect(row.messages.map((m) => m.id)).toEqual([300, 301, 302, 303, 304, 305]); // the revision row is typed, but it is not part of the id sequence
    expect((await captureCoverageRows(h.db, { from: at(24 * 60), to: NOW, perSourceLimit: 20_000, maxSources: 50, sourceIds: [C], typedPerSource: 3 }))[0]!.typed?.map((m) => m.externalId)).toEqual(["305", "304", "303"]); // the newest, bounded
    expect((await captureCoverageRows(h.db, { from: at(24 * 60), to: NOW, perSourceLimit: 20_000, maxSources: 50, sourceIds: [C] }))[0]!.typed).toBeUndefined(); // only when asked (the scheduler's pass does not read texts)
  });
  it("an ACTIVE registry channel with nothing stored is listed as NOTHING_STORED (inside a transaction that is rolled back)", async () => {
    const title = `S22 silent ${randomBytes(3).toString("hex")}`, c = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await c.connect();
    const dialect = new PgDialect(), viaClient = { execute: async (q: SQL) => { const b = dialect.sqlToQuery(q); return (await c.query(b.sql, b.params as unknown[])).rows; } }; // the store's reads, on this transaction
    try {
      await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)"); const uid = randomUUID();
      await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [uid, `s22-${uid.slice(0, 8)}@s22.example`]);
      await c.query("insert into telegram_channels (chat_id, title, purpose, state, created_by) values ($1, $2, 'SIGNAL', 'ACTIVE', $3)", [chat(), title, uid]);
      const mine = (await captureCoverageRows(viaClient as never, { from: at(7 * 24 * 60), to: NOW, perSourceLimit: 100, maxSources: 500 })).find((r) => r.channel === title);
      expect(mine).toMatchObject({ sourceId: null, messages: [], spans: [] }); const cov = captureCoverage(mine!);
      expect(cov.state).toBe("NOTHING_STORED"); expect(cov.notes[0]).toMatch(/never had a message stored. That is not evidence that it posted nothing/);
    } finally { await c.query("rollback").catch(() => undefined); await c.end(); }
    expect((await o.query("select count(*)::int n from telegram_channels where title = $1", [title])).rows[0].n).toBe(0); // rolled back: nothing left behind
  });
});
