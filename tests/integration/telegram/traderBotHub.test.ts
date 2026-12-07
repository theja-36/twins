/**
 * PHASE 10 STEP 44 on REAL PostgreSQL (migration 0102): the trader bot runs from the platform owner's "Telegram signals bot" hub connection, with a FAKE Telegram (no network).
 *  - the door names ONLY an enabled, authenticated, not disconnected telegram-signals connection of an ACTIVE platform owner (a trader's, or a plain administrator's, is never chosen);
 *  - the supervisor opens the sealed token in the owner's own transaction, starts the bot (status: enabled, the bot's username) and stops it when the connection is turned off; a new credential
 *    version restarts it;
 *  - the connect guard: only the platform owner, and one connection.
 * The teardown disconnects what it created, so the shared test database is left with no running source.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { appendIntegrationCredential, createIntegrationInstance, getActiveIntegrationEnvelope, traderBotSource, updateIntegrationInstance } from "../../../packages/database/src/index";
import { EnvelopeCipher, loadKeyRing, secretAad } from "../../../apps/api/src/integrations/secretCipher";
import { superviseTraderBot, traderBotConnectGuard, traderBotStatus, type TraderBotApi } from "../../../apps/api/src/traderBot";
import { closeClients, db, owner } from "../support/tradingPipeline";

const cipher = new EnvelopeCipher(loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" }));
const created: Array<{ userId: string; id: string }> = [];
afterAll(async () => { for (const c of created) await updateIntegrationInstance(db, c.userId, c.id, { disconnected: true, dims: { adminState: "DISABLED" } }); await closeClients(); });
async function mkUser(role: "ADMIN" | "TRADER", superAdmin = false): Promise<string> {
  const id = randomUUID(), c = await owner(); await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)");
  await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', $3, true)", [id, `tgh-${id}@example.invalid`, role]);
  if (superAdmin) await c.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'traderBotHub.test')", [id]);
  await c.query("commit"); return id;
}
async function connection(userId: string, token: string, enabled = true): Promise<string> {
  const inst = await createIntegrationInstance(db, userId, { providerId: "telegram-signals", name: `tgs-${randomUUID().slice(0, 8)}`, config: { label: "signals" }, configState: "CONFIGURED" });
  const id = inst.instance.id; created.push({ userId, id });
  const c = await appendIntegrationCredential(db, userId, { instanceId: id, envelope: (v) => cipher.seal({ bot_token: token }, secretAad({ userId, instanceId: id, version: v, providerId: "telegram-signals" })), idempotencyKey: `k-${randomUUID()}`, actor: "system:test" });
  expect(c.ok).toBe(true);
  await updateIntegrationInstance(db, userId, id, { dims: { authState: "AUTHENTICATED", connectivityState: "CONNECTED", adminState: enabled ? "ENABLED" : "DISABLED" } });
  return id;
}
const fake = (username: string): TraderBotApi => ({ getMe: async () => ({ id: 1, username }), getWebhookInfo: async () => ({ url: "" }), getUpdates: async () => { await new Promise((r) => setTimeout(r, 20)); return []; }, sendMessage: async () => 1, editMessageText: async () => undefined, answerCallbackQuery: async () => undefined });
const tokens: string[] = [];
const supervise = () => superviseTraderBot({ db: db as never, ops: { redeemLink: async () => ({ ok: false, refusal: "NOT_FOUND", notificationId: null }), execute: async () => ({ status: "REFUSED" }) }, everyMs: 3_600_000, pollSeconds: 0,
  source: () => traderBotSource(db), openToken: async (s) => { const env = (await getActiveIntegrationEnvelope(db, s.userId, s.instanceId))!; const t = String(cipher.open(env.envelope, secretAad({ userId: s.userId, instanceId: s.instanceId, version: env.version, providerId: "telegram-signals" }))["bot_token"]); tokens.push(t); return t; },
  makeApi: (t) => fake(t.startsWith("111") ? "first_bot" : "second_bot") });

describe("the trader bot from the hub (0102)", () => {
  it("the door names only the platform owner's enabled, authenticated connection; the supervisor starts, swaps and stops the bot", async () => {
    const ownerId = await mkUser("ADMIN", true), plainAdmin = await mkUser("ADMIN"), trader = await mkUser("TRADER");
    await connection(trader, "999999:TRADERTOKENxxxxxxxxxxxxxxxxxxxxxxxxx"); await connection(plainAdmin, "888888:ADMINTOKENxxxxxxxxxxxxxxxxxxxxxxxxxx");
    const off = await connection(ownerId, "777777:DISABLEDTOKENxxxxxxxxxxxxxxxxxxxxxxx", false);
    const before = await traderBotSource(db); expect(before === null || before.userId !== trader && before.userId !== plainAdmin && before.instanceId !== off).toBe(true);
    const id = await connection(ownerId, "111111:FIRSTTOKENxxxxxxxxxxxxxxxxxxxxxxxxxx");
    expect(await traderBotSource(db)).toEqual({ instanceId: id, userId: ownerId, version: 1 });
    const sup = supervise();
    await expect.poll(() => traderBotStatus(), { timeout: 10_000 }).toEqual({ enabled: true, username: "first_bot" });
    expect(tokens.at(-1)).toBe("111111:FIRSTTOKENxxxxxxxxxxxxxxxxxxxxxxxxxx"); // opened from the vault in the owner's transaction
    expect(await sup.check()).toBe("unchanged");
    // a rotated credential (version 2) restarts it with the new token
    await appendIntegrationCredential(db, ownerId, { instanceId: id, envelope: (v) => cipher.seal({ bot_token: "222222:SECONDTOKENxxxxxxxxxxxxxxxxxxxxxxxxx" }, secretAad({ userId: ownerId, instanceId: id, version: v, providerId: "telegram-signals" })), idempotencyKey: `k-${randomUUID()}`, actor: "system:test" });
    expect(await sup.check()).toBe("started"); expect(traderBotStatus()).toEqual({ enabled: true, username: "second_bot" });
    // turned off in the hub: the bot stops and the trader screens say it is not available
    await updateIntegrationInstance(db, ownerId, id, { dims: { adminState: "DISABLED" } });
    expect(await sup.check()).toBe("off"); expect(traderBotStatus()).toEqual({ enabled: false, username: null });
    await sup.stop();
  }, 60_000);

  it("an unreachable database never escapes as an unhandled rejection: the check reports an error, logs it by class, and keeps what runs", async () => {
    const events: string[] = [], seen: unknown[] = [], onRej = (e: unknown) => seen.push(e); process.on("unhandledRejection", onRej);
    const sup = superviseTraderBot({ db: db as never, ops: { redeemLink: async () => ({ ok: false, refusal: "NOT_FOUND", notificationId: null }), execute: async () => ({ status: "REFUSED" }) }, everyMs: 3_600_000,
      source: async () => { throw new Error("connect ECONNREFUSED"); }, openToken: async () => "x", log: (e) => events.push(e) });
    await expect.poll(() => events.includes("trader_bot.check_failed")).toBe(true); // the supervisor's own first check, at start
    expect(await sup.check()).toBe("error"); await new Promise((r) => setTimeout(r, 50));
    expect(events.filter((e) => e === "trader_bot.check_failed")).toHaveLength(2); expect(seen).toEqual([]);
    process.off("unhandledRejection", onRej); await sup.stop();
  });
  it("the connect guard: only the platform owner, and one connection", async () => {
    const ownerId = await mkUser("ADMIN", true), plainAdmin = await mkUser("ADMIN");
    expect(await traderBotConnectGuard(db as never, plainAdmin, "telegram-signals", null)).toBe("telegram_signals_platform_owner_only");
    expect(await traderBotConnectGuard(db as never, ownerId, "telegram-signals", null)).toBeNull();
    expect(await traderBotConnectGuard(db as never, plainAdmin, "apify", null)).toBeNull(); // other providers pass
    const id = await connection(ownerId, "333333:THIRDTOKENxxxxxxxxxxxxxxxxxxxxxxxxxx", false);
    expect(await traderBotConnectGuard(db as never, ownerId, "telegram-signals", null)).toBe("telegram_signals_single_connection");
    expect(await traderBotConnectGuard(db as never, ownerId, "telegram-signals", id)).toBeNull(); // reconnecting that same one is allowed
  }, 60_000);
});
