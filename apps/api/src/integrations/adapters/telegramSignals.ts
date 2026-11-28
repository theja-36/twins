import type { ProviderAdapter, ProviderManifest, TestContext, TestResult } from "../contract.js";
import { BotCallError, createTraderBotApi } from "../../traderBot.js";

/**
 * Phase 10 step 44: the TELEGRAM SIGNALS BOT as an Integration Hub connection (owner, 28 November 2026). The platform owner pastes the token of a bot made with @BotFather; it is sealed in the vault
 * like every hub credential. While the connection is enabled, the API runs the trader bot with it (traderBot.ts): each linked trader receives their approval requests with Approve / Reject buttons
 * and their paper results. Only the platform owner may connect it (connectGuard in index.ts), and one connection serves every trader.
 *
 * The connection test asks Telegram two read-only questions: who the bot is (getMe) and whether a webhook is set (getWebhookInfo). A bot with a webhook cannot be polled, so TWINS could never read a
 * trader's button press: that is reported as NOT_SUPPORTED. Both answered and no webhook = verified, because then everything this connection needs from Telegram has been shown to work. The token
 * travels only in the request path to the fixed host and never appears in a result, an error or a log.
 */
export const TELEGRAM_SIGNALS_MANIFEST: ProviderManifest = {
  id: "telegram-signals", version: "1", name: "Telegram signals bot (to traders)", category: "NOTIFICATIONS", classification: "OFFICIAL_API", hubSupport: "FULL", authMethod: "API_KEY", docUrl: "https://core.telegram.org/bots/api",
  summary: "Sends each linked trader their signals with Approve and Reject buttons, and their paper results. A button press goes through the same checks as the app; paper only. Only the platform owner connects it, and one bot serves every trader.",
  fields: [
    { key: "label", label: "Connection label", type: "string", required: true, secret: false, pattern: "[A-Za-z0-9 _.-]{1,60}", maxLength: 60, help: "A name for this connection." },
    { key: "bot_token", label: "Bot token", type: "string", required: true, secret: true, maxLength: 80, hint: "LAST4", pattern: "[0-9]{5,15}:[A-Za-z0-9_-]{30,60}", help: "From @BotFather (/newbot). Use a bot made for this purpose, not the message-intake bot. Stored encrypted; never shown again." },
  ],
  capabilities: ["API_KEY", "TEST_CONNECTION", "DISCONNECT", "CREDENTIAL_ROTATION", "POLLING"],
  licensingNote: "The Telegram Bot API is free. Messages go only to traders who linked their own chat with a one-time code from their signed-in session.",
};

export function createTelegramSignalsAdapter(opts: { fetch?: typeof fetch } = {}): ProviderAdapter {
  return {
    manifest: TELEGRAM_SIGNALS_MANIFEST,
    async test(ctx: TestContext): Promise<TestResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0, token = ctx.secret["bot_token"] ?? "";
      let api; try { api = createTraderBotApi({ token, ...(opts.fetch ? { fetch: opts.fetch } : {}) }); } catch { return { ok: false, errorCode: "AUTH_FAILED", latencyMs: ms(), authenticated: false, receivingData: null }; }
      const code = (e: unknown) => { const c = e instanceof BotCallError ? e.code : 0; return c === 401 || c === 404 ? "AUTH_FAILED" as const : c === 429 ? "RATE_LIMITED" as const : c >= 500 ? "SERVER_ERROR" as const : c === 0 ? "NETWORK" as const : "BAD_RESPONSE" as const; };
      try { await api.getMe(); } catch (e) { return { ok: false, errorCode: code(e), latencyMs: ms(), authenticated: false, receivingData: null }; }
      try {
        const hook = await api.getWebhookInfo();
        if (hook.url !== "") return { ok: false, errorCode: "NOT_SUPPORTED", latencyMs: ms(), authenticated: true, receivingData: false }; // a webhook bot cannot be polled: use a separate bot
        return { ok: true, errorCode: null, latencyMs: ms(), authenticated: true, receivingData: true };
      } catch (e) { return { ok: false, errorCode: code(e), latencyMs: ms(), authenticated: true, receivingData: null }; }
    },
  };
}
