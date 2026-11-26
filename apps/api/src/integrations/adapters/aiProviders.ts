import type { ExchangeResult, ProviderAdapter, ProviderManifest, TestContext, TestResult } from "../contract.js";
import { createOpenRouterClient, OPENROUTER_API } from "../../ai/openrouter.js";

/**
 * D49: OpenRouter is the ONLY external AI gateway of TWINS. This adapter is its Integration Hub side: the connection lifecycle (key or OAuth PKCE sign-in, test, switch on/off, rotate,
 * disconnect) runs in the Integration Control Plane like every provider's, with the key sealed at rest and never shown again. The router (apps/api/src/ai) uses THE platform owner's connection.
 * The Stage 10.6 direct OpenAI and Anthropic adapters are RETIRED (directive: "Do not implement separate direct OpenAI or Anthropic integrations"): they are no longer offered by the hub, an
 * existing connection of theirs is shown as history only, and their catalogue rows can never be approved or routed.
 */
export type AiProvider = "openrouter";
export const AI_HOSTS: Record<AiProvider, string> = { openrouter: OPENROUTER_API };
const KEY = "[A-Za-z0-9_-]{20,300}";
export const OPENROUTER_MANIFEST: ProviderManifest = {
  id: "openrouter", version: "2", name: "OpenRouter", category: "AI", classification: "THIRD_PARTY_SERVICE", hubSupport: "FULL", authMethod: "API_KEY", docUrl: "https://openrouter.ai/docs/api-reference",
  summary: "TWINS's single AI gateway: one key, many approved models. Its model list exposes context length, modalities and per-token prices, and each answer reports its own cost (shown as ACTUAL).",
  fields: [
    { key: "label", label: "Connection label", type: "string", required: true, secret: false, pattern: "[A-Za-z0-9 _.-]{1,60}", maxLength: 60, help: "A name for this connection." },
    { key: "api_key", label: "API key", type: "string", required: true, secret: true, pattern: KEY, maxLength: 300, hint: "LAST4", help: "Created at openrouter.ai (Settings, Keys). Give it a monthly credit limit there. Stored encrypted; never shown again." },
  ],
  capabilities: ["API_KEY", "TEST_CONNECTION", "DISCONNECT", "CREDENTIAL_ROTATION", "USAGE_REPORTING"],
  licensingNote: "Usage is billed by OpenRouter against prepaid credits; each response reports its cost. Credit purchases carry OpenRouter's fee and applicable taxes, planned separately in the AI budget (fee and tax reserve). TWINS never buys credits.",
  login: { codeParam: "code", requires: { config: [], secret: [] }, produces: "api_key", pkce: true, headless: true,
    steps: ["Press Sign in with OpenRouter: OpenRouter opens in a new tab and asks you to approve a key for TWINS, with the monthly credit limit pre-filled.", "Copy the code OpenRouter shows and paste it here. The key is created on the server and stored encrypted; it is never shown."] },
};
export const AI_MANIFESTS: Record<AiProvider, ProviderManifest> = { openrouter: OPENROUTER_MANIFEST };

/**
 * OpenRouter's documented OAuth PKCE sign-in (https://openrouter.ai/docs, "OAuth PKCE", read 19 and 20 November 2026): the person approves a key on openrouter.ai; with no callback address
 * (headless) OpenRouter shows a single-use code (10 minutes) that is pasted into the hub and exchanged ONCE, server-side, at POST /api/v1/auth/keys with the S256 verifier. The answer is the
 * person's own API key, stored as an encrypted credential exactly like a pasted one. D50: no provider-side credit limit is requested or required: TWINS enforces the AI budget itself (any limit
 * the owner sets on openrouter.ai is an extra, optional safeguard, reported as a provider fact only).
 */
export const OPENROUTER_AUTH_URL = "https://openrouter.ai/auth", OPENROUTER_KEYS_URL = "https://openrouter.ai/api/v1/auth/keys";
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
function openRouterLogin(f: typeof fetch) {
  return {
    loginUrl: (_c: Readonly<Record<string, string | number | boolean>>, state: string, challenge?: string): string | null => {
      if (!challenge) return null;
      return `${OPENROUTER_AUTH_URL}?${new URLSearchParams({ code_challenge: challenge, code_challenge_method: "S256", key_label: "TWINS", state }).toString()}`;
    },
    async exchange(ctx: TestContext, code: string, verifier?: string): Promise<ExchangeResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0;
      if (!verifier) return { ok: false, errorCode: "AUTH_FAILED", latencyMs: ms() };
      const r = await f(OPENROUTER_KEYS_URL, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }), signal: ctx.signal, redirect: "error" });
      if (r.status === 400 || r.status === 401 || r.status === 403) return { ok: false, errorCode: "AUTH_FAILED", latencyMs: ms() };
      if (r.status === 429) return { ok: false, errorCode: "RATE_LIMITED", latencyMs: ms() };
      if (!r.ok) return { ok: false, errorCode: "SERVER_ERROR", latencyMs: ms() };
      const key = rec(await r.json().catch(() => null))?.["key"];
      if (typeof key !== "string" || !new RegExp(`^${KEY}$`).test(key)) return { ok: false, errorCode: "BAD_RESPONSE", latencyMs: ms() };
      return { ok: true, secret: { api_key: key }, latencyMs: ms() };
    },
  };
}

/** The connection test proves the key with GET /api/v1/key (the model list is public, so listing models proves nothing) and reports, as a fixed enum, whether the key carries a provider-side credit limit (informational: never required, D50). */
export function createAiAdapter(provider: AiProvider = "openrouter", opts: { fetch?: typeof fetch } = {}): ProviderAdapter {
  if (provider !== "openrouter") throw new Error("OpenRouter is the only AI gateway");
  const f = opts.fetch ?? fetch;
  return {
    ...openRouterLogin(f),
    manifest: OPENROUTER_MANIFEST,
    async test(ctx: TestContext): Promise<TestResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0, key = ctx.secret["api_key"];
      if (!key || !new RegExp(`^${KEY}$`).test(key)) return { ok: false, errorCode: "AUTH_FAILED", latencyMs: ms(), authenticated: false, receivingData: null };
      const r = await createOpenRouterClient({ fetch: f, signal: ctx.signal }).key(key, ctx.signal);
      if (!r.ok) return { ok: false, errorCode: r.failure === "AUTH" || r.failure === "CREDITS" ? (r.failure === "AUTH" ? "AUTH_FAILED" : "PERMISSION_DENIED") : r.failure === "RATE_LIMIT" ? "RATE_LIMITED" : r.failure === "TIMEOUT" ? "TIMEOUT" : r.failure === "NETWORK" ? "NETWORK" : r.failure === "MALFORMED_RESPONSE" ? "BAD_RESPONSE" : "SERVER_ERROR", latencyMs: ms(), authenticated: false, receivingData: null };
      const k = r.value, keyLimit = k.limitUsd === null ? "NOT_SET" : k.limitReset === "monthly" ? "MONTHLY" : k.limitReset === null ? "NO_RESET" : "OTHER_RESET";
      return { ok: true, errorCode: null, latencyMs: ms(), authenticated: true, receivingData: null, evidence: { keyLimit } }; // the key was accepted; that does not prove a paid completion works
    },
  };
}
