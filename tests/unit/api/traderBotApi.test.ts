/** Phase 10 step 43: the trader bot's Bot API client. The token is part of every URL, so it must never reach an error, and the client must refuse redirects, odd shapes and non-bot accounts. SYNTHETIC token. */
import { describe, expect, it } from "vitest";
import { BotCallError, createTraderBotApi } from "../../../apps/api/src/traderBot";

const TOKEN = "123456789:AAFakeTokenForTestsOnly_abcdefghijklmnopqrstu"; // the allow-listed synthetic token (scripts/ci/secret-scan.mjs)
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
describe("the trader bot's Bot API client", () => {
  it("refuses a token of the wrong shape before any call", () => { expect(() => createTraderBotApi({ token: "not-a-token" })).toThrow(/unexpected shape/); });
  it("calls only the fixed host, POST, redirects refused; sends buttons as one inline row; returns the message id", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const api = createTraderBotApi({ token: TOKEN, fetch: (async (url: string, init: RequestInit) => { calls.push({ url, init }); return reply({ ok: true, result: { message_id: 42 } }); }) as never });
    expect(await api.sendMessage(5, "hello", [{ text: "Approve and paper-trade", callback_data: "ap:x" }, { text: "Reject", callback_data: "rj:x" }])).toBe(42);
    expect(calls[0]!.url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`); expect(calls[0]!.init.method).toBe("POST"); expect(calls[0]!.init.redirect).toBe("error");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ chat_id: 5, text: "hello", disable_web_page_preview: true, reply_markup: { inline_keyboard: [[{ text: "Approve and paper-trade", callback_data: "ap:x" }, { text: "Reject", callback_data: "rj:x" }]] } });
  });
  it("an error names the method and a code only: never the token, the URL or the body", async () => {
    for (const f of [async () => { throw new Error(`fetch failed for https://api.telegram.org/bot${TOKEN}/getUpdates`); }, async () => reply({ ok: false, error_code: 401, description: `bad token ${TOKEN}` }, 401), async () => new Response("<html>", { status: 502 })]) {
      const api = createTraderBotApi({ token: TOKEN, fetch: f as never });
      const e = await api.getUpdates(0, 0).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(BotCallError); expect(String((e as Error).message)).not.toContain(TOKEN.split(":")[1]!); expect(JSON.stringify(e)).not.toContain(TOKEN.split(":")[1]!); expect((e as { cause?: unknown }).cause).toBeUndefined();
    }
  });
  it("getMe requires a bot account and a plain username", async () => {
    const api = (result: unknown) => createTraderBotApi({ token: TOKEN, fetch: (async () => reply({ ok: true, result })) as never });
    expect(await api({ id: 9, is_bot: true, username: "twins_signals_bot" }).getMe()).toEqual({ id: 9, username: "twins_signals_bot" });
    await expect(api({ id: 9, is_bot: false, username: "a_person" }).getMe()).rejects.toBeInstanceOf(BotCallError);
    expect(await api({ id: 9, is_bot: true, username: "bad name<script>" }).getMe()).toEqual({ id: 9, username: null });
  });
});
