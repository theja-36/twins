/** Phase 10 step 44: the Telegram signals bot's hub connection test. Two read-only questions to Telegram (getMe, getWebhookInfo); a webhook bot cannot be polled; the token never reaches a result. SYNTHETIC token. */
import { describe, expect, it } from "vitest";
import { createTelegramSignalsAdapter, TELEGRAM_SIGNALS_MANIFEST } from "../../../apps/api/src/integrations/adapters/telegramSignals";

const TOKEN = "123456789:AAFakeTokenForTestsOnly_abcdefghijklmnopqrstu"; // the allow-listed synthetic token (scripts/ci/secret-scan.mjs)
const ctx = (token = TOKEN) => ({ config: {}, secret: { bot_token: token }, now: () => new Date(), signal: AbortSignal.timeout(5000) });
const replies = (m: Record<string, { status?: number; body: unknown }>) => { const calls: string[] = []; const f = (async (url: string) => { const method = url.split("/").pop()!; calls.push(method); const r = m[method] ?? { status: 404, body: { ok: false, error_code: 404 } }; return new Response(JSON.stringify(r.body), { status: r.status ?? 200 }); }) as never; return { f, calls }; };
const ME = { ok: true, result: { id: 9, is_bot: true, username: "twins_signals_bot" } };

describe("the Telegram signals bot connection test", () => {
  it("is a FULL hub provider under Notifications with exactly a label and a secret token", () => {
    expect(TELEGRAM_SIGNALS_MANIFEST).toMatchObject({ id: "telegram-signals", category: "NOTIFICATIONS", hubSupport: "FULL", authMethod: "API_KEY" });
    expect(TELEGRAM_SIGNALS_MANIFEST.fields.map((f) => [f.key, f.secret])).toEqual([["label", false], ["bot_token", true]]);
  });
  it("token accepted and no webhook: verified (authenticated, receiving); only getMe and getWebhookInfo are asked", async () => {
    const r = replies({ getMe: { body: ME }, getWebhookInfo: { body: { ok: true, result: { url: "", pending_update_count: 0 } } } });
    expect(await createTelegramSignalsAdapter({ fetch: r.f }).test(ctx())).toMatchObject({ ok: true, errorCode: null, authenticated: true, receivingData: true });
    expect(r.calls).toEqual(["getMe", "getWebhookInfo"]);
  });
  it("a bot with a webhook cannot be polled: NOT_SUPPORTED (use a separate bot)", async () => {
    const r = replies({ getMe: { body: ME }, getWebhookInfo: { body: { ok: true, result: { url: "https://example.invalid/hook", pending_update_count: 3 } } } });
    expect(await createTelegramSignalsAdapter({ fetch: r.f }).test(ctx())).toMatchObject({ ok: false, errorCode: "NOT_SUPPORTED", authenticated: true, receivingData: false });
  });
  it("a refused token is AUTH_FAILED; a malformed one is refused before any call; nothing returned carries the token", async () => {
    const r = replies({ getMe: { status: 401, body: { ok: false, error_code: 401, description: `bad ${TOKEN}` } } });
    const out = await createTelegramSignalsAdapter({ fetch: r.f }).test(ctx());
    expect(out).toMatchObject({ ok: false, errorCode: "AUTH_FAILED", authenticated: false }); expect(JSON.stringify(out)).not.toContain(TOKEN.split(":")[1]!);
    const none = replies({}); expect(await createTelegramSignalsAdapter({ fetch: none.f }).test(ctx("not-a-token"))).toMatchObject({ ok: false, errorCode: "AUTH_FAILED" }); expect(none.calls).toEqual([]);
  });
});
