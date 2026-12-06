/**
 * T4 (5 Dec 2026, T-1) against REAL PostgreSQL, under the REAL system role: a followed SIGNAL channel that posted nothing for N trading hours raises ops.telegram.channel_silent
 * through the scheduler's alert evaluator (deduplicated, NOT_CONFIGURED without a destination), and a new stored message resolves it. A NEWS channel and a PAUSED SIGNAL channel never alert.
 * Synthetic channels and messages only; the clock is injected.
 */
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { evaluateOpsAlertsOnce } from "../../../services/scheduler/src/opsAlerts";
import { signalChannelActivity } from "../../../packages/database/src/index";
import { loadExchangeCalendar } from "../../../packages/shared/src/index";

const SYS = `twins_sys_t4_${randomBytes(3).toString("hex")}`, cal = loadExchangeCalendar({});
const NOW = new Date("2031-01-07T06:30:00.000Z"); // Tue 12:00 IST
const chat = () => `-100${String(Date.now()).slice(-9)}${Math.floor(Math.random() * 900 + 100)}`;
let o: pg.Client, h: ReturnType<typeof dbAs>, user = "", signal = "", news = "", paused = "", signalChat = "", src = "";
beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, SYS, ["app", "system"]); h = dbAs(SYS, 4);
  user = randomUUID();
  await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [user, `${user}@example.invalid`]); await o.query("commit");
  await o.query("delete from ops_alerts where rule_id = 'ops.telegram.channel_silent'");
  await o.query("update telegram_channels set state = 'PAUSED' where purpose = 'SIGNAL' and state = 'ACTIVE'"); // other suites' channels stay out of this one
  const ins = async (purpose: string, state: string, c: string) => (await o.query("insert into telegram_channels (chat_id, title, purpose, state, created_by, state_changed_at) values ($1, $2, $3, $4, $5, '2031-01-01T04:00:00Z') returning id", [c, `T4 ${purpose} ${state}`, purpose, state, user])).rows[0].id as string;
  signalChat = chat(); signal = await ins("SIGNAL", "ACTIVE", signalChat); news = await ins("NEWS", "ACTIVE", chat()); paused = await ins("SIGNAL", "PAUSED", chat());
  src = randomUUID();
  await o.query("insert into telegram_sources (id, channel_identifier, chat_id) values ($1, $2, $3)", [src, `t4-${src}`, signalChat]);
  // the newest message: Fri 2031-01-03 11:00 IST -> by Tue 12:00 IST: Fri 4.5 h + Mon 6.25 h + Tue 2.75 h = 13.5 trading hours
  await o.query("insert into telegram_messages (id, telegram_source_id, external_message_id, message_timestamp, raw_text) values ($1, $2, '101', '2031-01-03T05:30:00Z', 'x')", [randomUUID(), src]);
});
afterAll(async () => { await o.query("delete from ops_alerts where rule_id = 'ops.telegram.channel_silent'"); await h.pool.end(); await dropRoles(o, [SYS]); await o.end(); });

const run = (hours: number | null, now = NOW) => evaluateOpsAlertsOnce({ db: h.db, redis: null, sender: null, context: { environment: "test", service: "scheduler" }, statusDir: null, feedDir: null, calendar: cal, schedules: () => [], schedulerStartedAt: now,
  expectedComponents: [], queues: [], now: () => now, log: () => undefined, channelSilenceHours: hours });
const alerts = async () => (await o.query("select subject, state, severity, occurrences, delivery_state, details from ops_alerts where rule_id = 'ops.telegram.channel_silent' order by first_seen_at")).rows as Array<Record<string, unknown>>;

describe("T-1: signal-channel silence in trading hours", () => {
  it("the system role reads the ACTIVE SIGNAL channels and their newest message (NEWS and PAUSED excluded)", async () => {
    const rows = await signalChannelActivity(h.db);
    const mine = rows.filter((r) => [signal, news, paused].includes(r.channelId));
    expect(mine).toEqual([{ channelId: signal, label: "T4 SIGNAL ACTIVE", lastMessageAt: "2031-01-03T05:30:00.000Z", activeSince: "2031-01-01T04:00:00.000Z" }]);
  });
  it("below the threshold: nothing; above it: ONE alert per channel, deduplicated, NOT_CONFIGURED without a destination", async () => {
    await run(20); expect(await alerts()).toEqual([]);
    await run(6);
    expect(await alerts()).toMatchObject([{ subject: `channel:${signal}`, state: "OPEN", severity: "WARNING", occurrences: 1, delivery_state: "NOT_CONFIGURED", details: { channelId: signal, ageSeconds: 13.5 * 3600, windowSeconds: 6 * 3600, reason: "LAST_MESSAGE" } }]);
    await run(6); expect(await alerts()).toMatchObject([{ state: "OPEN", occurrences: 2 }]);
  });
  it("a new stored message resolves it", async () => {
    await o.query("insert into telegram_messages (id, telegram_source_id, external_message_id, message_timestamp, raw_text) values ($1, $2, '102', $3, 'y')", [randomUUID(), src, new Date(NOW.getTime() - 10 * 60_000)]);
    await run(6);
    expect(await alerts()).toMatchObject([{ state: "RESOLVED" }]);
  });
});
