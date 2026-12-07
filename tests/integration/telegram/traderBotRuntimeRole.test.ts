/**
 * STEP 45 SECURITY REVIEW, FINDING 4 (migration 0105) on REAL PostgreSQL under the REAL trader-bot role (Phase C SE-13, migration 0106: built from infrastructure/staging/app-role.sql then
 * trader-bot-role.sql: NOSUPERUSER, NOBYPASSRLS, no system door, no session door). The API role (app-role.sql alone) holds NONE of the bot doors any more: it is checked here too.
 * The trader Telegram bot runs in the API process OUTSIDE any request. Before 0105 every one of its per-trader calls fell back to twins_bind_system_user, which this role may not call, so the bot
 * could never start under the deployed roles (its older tests passed only on the owner connection). Proves, with a FAKE Telegram (no network) and synthetic users:
 *  - the linked trader is bound through the (chat, Telegram user) pair of their ACTIVE link (twins_bind_telegram_link), and withUser accepts only that trader;
 *  - an unlinked chat, a revoked link, the right chat with another Telegram user, and an administrator's link bind NOBODY;
 *  - the door cannot be used to bind an arbitrary user id (withUser refuses a different requested user; the door takes no user id; the system door stays refused to this role);
 *  - the bot's own paths run under this role: linking with a one-time code (and its audit row), a button press reaching the shared ops bound as the linked trader, the outbound pass, /stop;
 *  - the supervisor reads THE bot connection's sealed token through twins_trader_bot_credential and nothing else, and starts the bot.
 * The teardown disconnects the connection it created and drops the role.
 */
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { mintSessionToken } from "../support/boundSession";
import { appendIntegrationCredential, createIntegrationInstance, issueTelegramLinkCode, telegramLinkOf, traderBotCredential, traderBotSource, updateIntegrationInstance } from "../../../packages/database/src/index";
import { runWithSessionCredential, runWithTelegramLink, withUser } from "../../../packages/database/src/withUser";
import { EnvelopeCipher, loadKeyRing, secretAad } from "../../../apps/api/src/integrations/secretCipher";
import { createTraderBot, superviseTraderBot, traderBotStatus, type BotUpdate, type TraderBotApi } from "../../../apps/api/src/traderBot";
import { closeClients, db as ownerDb } from "../support/tradingPipeline";

const sfx = randomBytes(3).toString("hex"), R = { bot: `tg45_bot_${sfx}`, app: `tg45_app_${sfx}` };
let o: pg.Client, bot: ReturnType<typeof dbAs>, app: ReturnType<typeof dbAs>;
const ids = { linked: randomUUID(), other: randomUUID(), revoked: randomUUID(), admin: randomUUID(), fresh: randomUUID(), owner: randomUUID() };
const chat = (): number => 600_000_000 + Math.floor(Math.random() * 100_000_000);
const chats = { linked: chat(), revoked: chat(), admin: chat(), unlinked: chat() };
const created: Array<{ userId: string; id: string }> = [];
const cipher = new EnvelopeCipher(loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" }));

const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
/** The user the database bound to a withUser transaction under the trader-bot role. */
const boundAs = (userId: string): Promise<string> => withUser(bot.db, userId, async (tx) => String(rowsOf(await tx.execute(sql`select public.twins_bound_user_id() as u`))[0]?.["u"]));
const asLink = <T>(chatId: number, telegramUserId: number, fn: () => Promise<T>): Promise<T> => runWithTelegramLink({ chatId, telegramUserId }, fn);
/** Runs raw SQL as the trader-bot role (or, with `as`, another role's pool) in one rolled-back transaction. */
async function rawAsBot<T>(fn: (c: pg.PoolClient) => Promise<T>, as: { pool: pg.Pool } = bot): Promise<T> {
  const c = await as.pool.connect();
  try { await c.query("begin"); return await fn(c); } finally { await c.query("rollback").catch(() => undefined); c.release(); }
}

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, R.bot, ["app", "traderBot"]); // Phase C SE-13: the bot's own role
  await roleFromScripts(o, R.app, ["app"]); // the API role: holds none of the bot doors
  await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
  for (const [k, role] of [["linked", "TRADER"], ["other", "TRADER"], ["revoked", "TRADER"], ["admin", "ADMIN"], ["fresh", "TRADER"], ["owner", "ADMIN"]] as const)
    await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', $3, true)", [ids[k], `tg45-${k}-${ids[k]}@example.invalid`, role]);
  await o.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'traderBotRuntimeRole.test')", [ids.owner]);
  await o.query("commit");
  // links written by the owner (the redeem door is exercised by the bot test below); a link's chat and Telegram user are its private chat's id, as the bot requires
  await o.query("insert into trader_telegram_links (user_id, chat_id, telegram_user_id) values ($1, $2, $2), ($3, $4, $4), ($5, $6, $6)", [ids.linked, chats.linked, ids.revoked, chats.revoked, ids.admin, chats.admin]);
  await o.query("update trader_telegram_links set revoked_at = now(), revoked_reason = 'TRADER_UNLINKED' where user_id = $1", [ids.revoked]);
  bot = dbAs(R.bot); app = dbAs(R.app);
}, 120_000);
afterAll(async () => {
  for (const c of created) await updateIntegrationInstance(ownerDb, c.userId, c.id, { disconnected: true, dims: { adminState: "DISABLED" } }).catch(() => undefined);
  await bot?.pool.end(); await app?.pool.end(); await dropRoles(o, Object.values(R)); await o.end(); await closeClients();
});

describe("Phase C SE-13 (0106): the API role holds none of the bot doors", () => {
  it("the API role cannot bind through a link, list the links, read the bot credential, redeem a code or look up a chat (permission denied), even for a REAL active link", async () => {
    for (const s of [["select twins_bind_telegram_link($1, $1)", [chats.linked]], ["select * from twins_telegram_active_link_identities()", []], ["select * from twins_trader_bot_credential()", []],
      ["select * from twins_telegram_link_for_chat($1, $1)", [chats.linked]], ["select * from twins_telegram_link_redeem(repeat('0', 64), $1, $1, null)", [chats.linked]]] as const)
      await expect(rawAsBot((c) => c.query(s[0], [...s[1]]), app), s[0]).rejects.toThrow(/permission denied/);
    // and withUser under the API role cannot use a Telegram-link proof to bind the linked trader
    await expect(asLink(chats.linked, chats.linked, () => withUser(app.db, ids.linked, async () => 1))).rejects.toMatchObject({ cause: { code: "42501" } }); // drizzle wraps the driver's permission-denied error
  });
});

describe("finding 4: the bot binds a trader only through that trader's active Telegram link (0105)", () => {
  it("the role is the real trader-bot role: no superuser, no BYPASSRLS, no system door, no session door; with no proof the bot's old path fails closed", async () => {
    expect((await o.query("select rolsuper, rolbypassrls from pg_roles where rolname = $1", [R.bot])).rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
    await expect(rawAsBot((c) => c.query("select twins_bind_session('tws_not_a_session')"))).rejects.toThrow(/permission denied/);
    await expect(rawAsBot((c) => c.query("select twins_bind_system_user($1::uuid)", [ids.linked]))).rejects.toThrow(/permission denied/);
    await expect(boundAs(ids.linked)).rejects.toThrow(); // what the bot did before 0105: no session, so the system door, which this role may not call
  });
  it("the linked trader is bound through their (chat, Telegram user) pair", async () => {
    expect(await asLink(chats.linked, chats.linked, () => boundAs(ids.linked))).toBe(ids.linked);
    expect(await rawAsBot(async (c) => (await c.query("select twins_bind_telegram_link($1, $1) as u", [chats.linked])).rows[0].u)).toBe(ids.linked);
  });
  it("an unlinked chat, a revoked link, the right chat with another Telegram user and an administrator's link bind nobody", async () => {
    for (const [c, u, who] of [[chats.unlinked, chats.unlinked, ids.other], [chats.revoked, chats.revoked, ids.revoked], [chats.linked, chats.linked + 1, ids.linked], [chats.linked + 1, chats.linked, ids.linked], [chats.admin, chats.admin, ids.admin]] as const) {
      await expect(asLink(c, u, () => boundAs(who)), `${c}/${u}`).rejects.toThrow();
      await expect(rawAsBot((x) => x.query("select twins_bind_telegram_link($1, $2)", [c, u])), `${c}/${u}`).rejects.toThrow(/not linked/);
    }
    expect(() => runWithTelegramLink({ chatId: 0, telegramUserId: 1 }, () => 1)).toThrow(TypeError); // malformed pairs never reach the database
  });
  it("the door cannot bind an arbitrary user: withUser refuses any other requested user; a bound transaction cannot switch user; the door takes no user id", async () => {
    for (const who of [ids.other, ids.admin, ids.owner]) await expect(asLink(chats.linked, chats.linked, () => boundAs(who)), who).rejects.toThrow(/does not match/);
    await expect(rawAsBot(async (c) => { await c.query("select twins_bind_telegram_link($1, $1)", [chats.linked]); await c.query("select twins_bind_telegram_link($1, $1)", [chats.admin]); })).rejects.toThrow();
    const args = (await o.query("select pg_get_function_identity_arguments('public.twins_bind_telegram_link(bigint, bigint)'::regprocedure) as a")).rows[0].a as string;
    expect(args).toBe("p_chat bigint, p_tg_user bigint");
    // the link rows stay private: the trader-bot role, bound as the linked trader, reads its own link only
    expect(await asLink(chats.linked, chats.linked, () => withUser(bot.db, ids.linked, async (tx) => Number(rowsOf(await tx.execute(sql`select count(*)::int as n from trader_telegram_links where user_id <> ${ids.linked}::uuid`))[0]?.["n"])))).toBe(0);
  });
});

describe("finding 4: the bot's own paths under the trader-bot role", () => {
  function fakeTelegram() {
    const queue: BotUpdate[] = [], sent: Array<{ chatId: number; text: string }> = [], answers: string[] = [];
    let next = 1;
    const api: TraderBotApi = { getMe: async () => ({ id: 1, username: "tg45_bot" }), getWebhookInfo: async () => ({ url: "" }), getUpdates: async (offset) => queue.filter((u) => u.update_id >= offset),
      sendMessage: async (chatId, text) => { sent.push({ chatId, text }); return sent.length; }, editMessageText: async () => undefined, answerCallbackQuery: async (_id, text) => { answers.push(text); } };
    const msg = (c: number, from: number, text: string) => queue.push({ update_id: next++, message: { message_id: 1, from: { id: from, is_bot: false, username: `u${from}` }, chat: { id: c, type: "private" }, text } });
    const press = (c: number, from: number, data: string) => queue.push({ update_id: next++, callback_query: { id: `cb${next}`, from: { id: from, is_bot: false }, message: { message_id: 9, chat: { id: c, type: "private" }, text: "card" }, data } });
    return { api, sent, answers, msg, press };
  }
  it("link with a one-time code, a button press reaches the ops bound as the linked trader, the outbound pass, /stop: all under the trader-bot role (the session parts under the API role)", async () => {
    const tg = fakeTelegram(), events: string[] = [], seenBound: string[] = [], c = chat();
    const ops = {
      redeemLink: async (userId: string) => { seenBound.push(await boundAs(userId)); return { ok: false as const, refusal: "NOT_FOUND" as const, notificationId: null }; },
      execute: async () => ({ status: "REFUSED" }),
    };
    const tbot = createTraderBot({ db: bot.db, api: tg.api, ops: ops as never, log: (e) => events.push(e) });
    const token = await mintSessionToken(o, ids.fresh);
    const code = await runWithSessionCredential(token, () => issueTelegramLinkCode(app.db, ids.fresh)); if (code === "TOO_MANY") throw new Error("codes");
    tg.msg(c, c, `/start ${code.code}`); expect(await tbot.pollOnce()).toMatchObject({ linked: 1 });
    expect(tg.sent.at(-1)!.text).toMatch(/^Linked to your TWINS account/);
    expect(await runWithSessionCredential(token, () => telegramLinkOf(app.db, ids.fresh))).toMatchObject({ username: `u${c}` });
    expect((await o.query("select count(*)::int n from audit_events where event_type = 'telegram_link.linked' and actor_id = $1", [ids.fresh])).rows[0].n).toBe(1); // written in the trader's own bound transaction
    // a button press from the linked chat and user: the shared ops run bound as that trader; from another Telegram user on that chat nothing runs
    const data = `ap:tl1_${"A".repeat(43)}`;
    tg.press(c, c, data); tg.press(c, c + 1, data);
    expect(await tbot.pollOnce()).toMatchObject({ updates: 2, refused: 2 }); expect(seenBound).toEqual([ids.fresh]);
    // the outbound pass reads the inbox, the result keys and the paper positions in the trader's bound transactions
    expect(await tbot.deliverOnce({ users: [ids.fresh, ids.linked] })).toMatchObject({ links: 2, signalsFailed: 0, resultsFailed: 0 });
    expect(events.filter((e) => e === "trader_bot.deliver_failed" || e === "trader_bot.update_failed")).toEqual([]);
    // /stop revokes the link in the trader's bound transaction; afterwards the pair binds nobody
    tg.msg(c, c, "/stop"); await tbot.pollOnce(); expect(tg.sent.at(-1)!.text).toMatch(/^Unlinked/);
    expect(await runWithSessionCredential(token, () => telegramLinkOf(app.db, ids.fresh))).toBeNull();
    await expect(asLink(c, c, () => boundAs(ids.fresh))).rejects.toThrow();
    expect(events.filter((e) => e === "trader_bot.update_failed")).toEqual([]);
  }, 120_000);

  it("the supervisor reads THE bot connection's sealed token through its own door, opens it and starts the bot; no other credential is readable", async () => {
    const inst = await createIntegrationInstance(ownerDb, ids.owner, { providerId: "telegram-signals", name: `tg45-${randomUUID().slice(0, 8)}`, config: { label: "signals" }, configState: "CONFIGURED" });
    const id = inst.instance.id; created.push({ userId: ids.owner, id });
    const tokenValue = "454545:TGFORTYFIVExxxxxxxxxxxxxxxxxxxxxxxxx";
    expect((await appendIntegrationCredential(ownerDb, ids.owner, { instanceId: id, envelope: (v) => cipher.seal({ bot_token: tokenValue }, secretAad({ userId: ids.owner, instanceId: id, version: v, providerId: "telegram-signals" })), idempotencyKey: `k-${randomUUID()}`, actor: "system:test" })).ok).toBe(true);
    await updateIntegrationInstance(ownerDb, ids.owner, id, { dims: { authState: "AUTHENTICATED", connectivityState: "CONNECTED", adminState: "ENABLED" } });
    // the trader-bot role has no privilege on stored credentials at all (Phase C SE-13); unbound, the API role reads no credential row; the door returns exactly the one the source names
    await expect(rawAsBot((c) => c.query("select count(*)::int n from integration_credentials"))).rejects.toThrow(/permission denied/);
    expect(await rawAsBot(async (c) => (await c.query("select count(*)::int n from integration_credentials")).rows[0].n, app)).toBe(0);
    const src = (await traderBotSource(bot.db))!, cred = (await traderBotCredential(bot.db))!;
    expect(cred).toMatchObject({ instanceId: src.instanceId, userId: src.userId, version: src.version });
    expect(cred.envelope).toBe((await o.query("select envelope from integration_credentials where instance_id = $1 and status = 'ACTIVE'", [src.instanceId])).rows[0].envelope);
    expect((await o.query("select public.twins_is_super_admin($1) as s", [cred.userId])).rows[0].s).toBe(true);
    if (src.instanceId !== id) return; // another suite's connection is newer on this shared database: the door still named only the platform owner's one
    expect(String(cipher.open(cred.envelope, secretAad({ userId: cred.userId, instanceId: cred.instanceId, version: cred.version, providerId: "telegram-signals" }))["bot_token"])).toBe(tokenValue);
    // the supervisor exactly as the API wires it (apps/api/src/index.ts), under the trader-bot role
    const sup = superviseTraderBot({ db: bot.db, ops: { redeemLink: async () => ({ ok: false, refusal: "NOT_FOUND", notificationId: null }), execute: async () => ({ status: "REFUSED" }) }, everyMs: 3_600_000, pollSeconds: 0,
      source: () => traderBotSource(bot.db),
      openToken: async (s) => { const env = await traderBotCredential(bot.db); if (!env || env.instanceId !== s.instanceId || env.userId !== s.userId || env.version !== s.version) throw new Error("token_unreadable"); return String(cipher.open(env.envelope, secretAad({ userId: s.userId, instanceId: s.instanceId, version: env.version, providerId: "telegram-signals" }))["bot_token"] ?? ""); },
      makeApi: (t) => { expect(t).toBe(tokenValue); return { getMe: async () => ({ id: 1, username: "tg45_bot" }), getWebhookInfo: async () => ({ url: "" }), getUpdates: async () => { await new Promise((r) => setTimeout(r, 20)); return []; }, sendMessage: async () => 1, editMessageText: async () => undefined, answerCallbackQuery: async () => undefined }; } });
    await expect.poll(() => traderBotStatus(), { timeout: 10_000 }).toEqual({ enabled: true, username: "tg45_bot" });
    await updateIntegrationInstance(ownerDb, ids.owner, id, { dims: { adminState: "DISABLED" } });
    expect(await sup.check()).toBe("off"); await sup.stop();
  }, 120_000);
});
