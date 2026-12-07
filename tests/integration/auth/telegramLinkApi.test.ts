/**
 * PHASE 10 STEP 43 against REAL PostgreSQL: the trader's Telegram link routes (migration 0101), as the API registers them.
 *  - GET /telegram-link: the bot's state and the trader's OWN link (username and time only: never the chat id);
 *  - POST /telegram-link/code: refused while the bot is off (409 bot_off); a one-time code while it is on (only its hash stored); a sixth open code refused (409 too_many_codes); an empty body only;
 *  - POST /telegram-link/unlink: revokes the trader's own link only.
 * With R5_CAPTURE=1 the real outputs are written to frontend/e2e/fixtures/telegramLink.sample.json for the browser stub. TEST data on a throwaway database.
 */
import { writeFileSync } from "node:fs";
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { redeemTelegramLinkCode } from "../../../packages/database/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerUserRoutes } from "../../../apps/api/src/userApi";
import { buildUserOps } from "../../../apps/api/src/userOps";
import { setTraderBotStatus } from "../../../apps/api/src/traderBot";
import { closeClients, db, newUser, NOW, owner, px } from "../support/tradingPipeline";

const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const ops = buildUserOps(db, process.env, () => NOW, { name: "memory-fixture", dataSource: "FIXTURE", price: async () => px.current });
const app = Fastify(); registerAuthRoutes(app, { auth }); registerUserRoutes(app, { auth, ops, now: () => NOW });
const call = (method: "GET" | "POST", url: string, token?: string, payload?: unknown) => app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(payload !== undefined ? { payload: payload as object } : {}) });
async function sessionFor(userId: string): Promise<string> { const token = newSessionToken(), c = new Date(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(token), createdAt: c, expiresAt: new Date(c.getTime() + 3600_000) }); return token; }
const captured: Record<string, unknown> = {};
afterAll(async () => {
  setTraderBotStatus({ enabled: false, username: null });
  if (process.env["R5_CAPTURE"] === "1") writeFileSync("frontend/e2e/fixtures/telegramLink.sample.json", JSON.stringify({ _note: "Captured from the REAL routes /telegram-link, /telegram-link/code and /telegram-link/unlink by tests/integration/auth/telegramLinkApi.test.ts (R5_CAPTURE=1). TEST data on a throwaway database: a synthetic trader and a synthetic bot name; the code is a test code that was never sent anywhere.", ...captured }, null, 1) + "\n");
  await closeClients();
});

describe("the trader's Telegram link routes (0101)", () => {
  it("bot off: the state says so and no code is issued; bot on: a one-time code, at most 5 open; the link shows username and time only; unlink is the trader's own", async () => {
    const { userId: a } = await newUser(), { userId: b } = await newUser(), ta = await sessionFor(a), tb = await sessionFor(b);
    expect((await call("GET", "/telegram-link")).statusCode).toBe(401);
    setTraderBotStatus({ enabled: false, username: null });
    const off = (await call("GET", "/telegram-link", ta)).json(); expect(off).toMatchObject({ version: "trader-telegram-v1", bot: { enabled: false, username: null }, link: null }); captured["botOff"] = off;
    const refused = await call("POST", "/telegram-link/code", ta, {}); expect(refused.statusCode).toBe(409); expect(refused.json()).toMatchObject({ reasons: ["bot_off"] });
    setTraderBotStatus({ enabled: true, username: "twins_signals_test_bot" });
    const none = (await call("GET", "/telegram-link", ta)).json(); expect(none).toMatchObject({ bot: { enabled: true, username: "twins_signals_test_bot" }, link: null }); captured["notLinked"] = none;
    expect((await call("POST", "/telegram-link/code", ta, { userId: b })).statusCode).toBe(422); // an empty body only
    const c = await call("POST", "/telegram-link/code", ta, {}); expect(c.statusCode, c.body).toBe(200);
    expect(c.json()).toMatchObject({ code: expect.stringMatching(/^TW-[23456789A-HJKMNP-Z]{8}$/), expiresAt: expect.any(String), bot: { enabled: true, username: "twins_signals_test_bot" } }); expect(c.headers["cache-control"]).toBe("no-store"); captured["code"] = c.json();
    for (let i = 0; i < 4; i++) expect((await call("POST", "/telegram-link/code", ta, {})).statusCode).toBe(200);
    const sixth = await call("POST", "/telegram-link/code", ta, {}); expect(sixth.statusCode).toBe(409); expect(sixth.json()).toMatchObject({ reasons: ["too_many_codes"] });
    expect(await redeemTelegramLinkCode(db, { code: c.json().code, chatId: 912345678, telegramUserId: 912345678, username: "synthetic_trader" })).toMatchObject({ status: "LINKED" });
    const on = (await call("GET", "/telegram-link", ta)).json(); expect(on.link).toEqual({ username: "synthetic_trader", linkedAt: expect.any(String) }); captured["linked"] = on;
    expect(JSON.stringify(on)).not.toContain("912345678"); // never the chat id
    expect((await call("GET", "/telegram-link", tb)).json().link).toBeNull(); // the other trader sees their own (none)
    expect((await call("POST", "/telegram-link/unlink", tb, {})).json()).toEqual({ unlinked: false }); // b has nothing to unlink, and cannot touch a's
    expect((await (await owner()).query("select count(*)::int as n from trader_telegram_links where user_id = $1 and revoked_at is null", [a])).rows).toEqual([{ n: 1 }]);
    const u = await call("POST", "/telegram-link/unlink", ta, {}); expect(u.json()).toEqual({ unlinked: true }); captured["unlinked"] = u.json();
    expect((await call("GET", "/telegram-link", ta)).json().link).toBeNull();
  }, 120_000);
});
