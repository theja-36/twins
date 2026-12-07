/** OpenRouter's OAuth PKCE pieces in the adapter: the sign-in address and the one code-for-key exchange (the provider is faked; nothing real is contacted). */
import { describe, expect, it } from "vitest";
import { AI_MANIFESTS, OPENROUTER_KEYS_URL, createAiAdapter } from "../../../apps/api/src/integrations/adapters/aiProviders";
import { isLoginCapable } from "../../../apps/api/src/integrations/contract";

const ctx = { config: {}, secret: {}, now: () => new Date(), signal: new AbortController().signal };
const fake = (status: number, body: unknown, seen: Array<{ url: string; init: RequestInit | undefined }> = []) => (async (url: string, init?: RequestInit) => { seen.push({ url, init }); return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }); }) as unknown as typeof fetch;

describe("OpenRouter sign-in (PKCE)", () => {
  it("declares a headless PKCE sign-in that needs no stored secret; OpenAI and Anthropic declare none (no official sign-in grants API access)", () => {
    expect(AI_MANIFESTS.openrouter.login).toMatchObject({ pkce: true, headless: true, codeParam: "code", requires: { config: [], secret: [] }, produces: "api_key" });
    expect(Object.keys(AI_MANIFESTS)).toEqual(["openrouter"]); // D49: OpenAI and Anthropic are retired (no direct integration)
    expect(isLoginCapable(createAiAdapter("openrouter"))).toBe(true); expect(() => createAiAdapter("openai" as never)).toThrow(/only AI gateway/);
  });
  it("builds the documented address with an S256 challenge and the state, and never without a challenge", () => {
    const a = createAiAdapter("openrouter") as never as { loginUrl: (c: object, s: string, ch?: string) => string | null };
    const u = new URL(a.loginUrl({}, "inst.state123", "c".repeat(43))!); expect(`${u.origin}${u.pathname}`).toBe("https://openrouter.ai/auth");
    expect(Object.fromEntries(u.searchParams)).toEqual({ code_challenge: "c".repeat(43), code_challenge_method: "S256", key_label: "TWINS", state: "inst.state123" }); // D50: no provider-side credit limit is requested: TWINS enforces the AI budget itself
    expect(a.loginUrl({}, "s")).toBeNull();
  });
  it("exchanges the code once, posting exactly code, verifier and method; maps refusals to fixed codes; refuses a malformed key", async () => {
    const seen: Array<{ url: string; init: RequestInit | undefined }> = [], key = `sk-or-v1-${"x".repeat(40)}`;
    const ok = createAiAdapter("openrouter", { fetch: fake(200, { key }, seen) }) as never as { exchange: (c: typeof ctx, code: string, v?: string) => Promise<{ ok: boolean; secret?: Record<string, string>; errorCode?: string }> };
    expect(await ok.exchange(ctx, "code-1", "verifier-1")).toMatchObject({ ok: true, secret: { api_key: key } });
    expect(seen[0]?.url).toBe(OPENROUTER_KEYS_URL); expect(JSON.parse(String(seen[0]?.init?.body))).toEqual({ code: "code-1", code_verifier: "verifier-1", code_challenge_method: "S256" }); expect(seen[0]?.init?.method).toBe("POST");
    expect(await ok.exchange(ctx, "code-1")).toMatchObject({ ok: false, errorCode: "AUTH_FAILED" }); // no verifier: nothing is sent
    for (const [st, code] of [[400, "AUTH_FAILED"], [403, "AUTH_FAILED"], [429, "RATE_LIMITED"], [502, "SERVER_ERROR"]] as const) expect(await (createAiAdapter("openrouter", { fetch: fake(st, {}) }) as never as typeof ok).exchange(ctx, "c", "v"), String(st)).toMatchObject({ ok: false, errorCode: code });
    expect(await (createAiAdapter("openrouter", { fetch: fake(200, { key: "short" }) }) as never as typeof ok).exchange(ctx, "c", "v")).toMatchObject({ ok: false, errorCode: "BAD_RESPONSE" });
  });
});
