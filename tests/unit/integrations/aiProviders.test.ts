/** Stage 10.6 + D49: THE OpenRouter client and hub adapter against offline fakes (no network; keys generated), task output guards, worst-case bounding and the static guard that AI code cannot reach execution. */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AI_HOSTS, AI_MANIFESTS, OPENROUTER_AUTH_URL, createAiAdapter } from "../../../apps/api/src/integrations/adapters/aiProviders";
import { classifyStatus, createOpenRouterClient, failureDecision, parseModels } from "../../../apps/api/src/ai/openrouter";
import { TASK_SPECS, AI_TASKS, renderPrompt } from "../../../apps/api/src/ai/tasks";
import { worstCaseUsd } from "../../../apps/api/src/ai/aiService";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";

const KEY = `sk-or-v1-${randomBytes(20).toString("hex")}`;
const asF = (f: unknown) => f as typeof fetch;
const jr = (b: unknown, status = 200, h: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", ...h } });
const ctx = (secret: Record<string, string>) => ({ config: {}, secret, now: () => new Date(), signal: new AbortController().signal });
const PRIV = { dataCollectionDeny: true, zeroDataRetention: false };
const req = (o: Partial<{ model: string; jsonMode: boolean }> = {}) => ({ model: o.model ?? "deepseek/deepseek-v4-flash", system: "SYS", prompt: "P", maxOutputTokens: 50, jsonMode: o.jsonMode ?? true, privacy: PRIV });

describe("THE OpenRouter client (D49)", () => {
  it("one fixed host; the key travels only as a Bearer header on /key and completions, NEVER on the public catalogue; it never appears in a result", async () => {
    const seen: Array<{ url: string; h: Record<string, string> }> = [], f = asF(async (u: string, i: RequestInit) => { seen.push({ url: u, h: i.headers as Record<string, string> }); return u.endsWith("/models") ? jr({ data: [] }) : u.endsWith("/key") ? jr({ data: { usage: 0, limit: 9, limit_reset: "monthly", usage_monthly: 1.2 } }) : jr({ id: "gen-1", model: "deepseek/deepseek-v4-flash", choices: [{ message: { content: "{}" }, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 1, cost: 0.00001 } }); });
    const c = createOpenRouterClient({ fetch: f }), out = [await c.models(), await c.key(KEY), await c.complete(KEY, req())];
    expect(seen.map((s) => s.url)).toEqual([`${AI_HOSTS.openrouter}/models`, `${AI_HOSTS.openrouter}/key`, `${AI_HOSTS.openrouter}/chat/completions`]);
    expect(seen[0]!.h["authorization"]).toBeUndefined(); expect(seen[1]!.h["authorization"]).toBe(`Bearer ${KEY}`); expect(seen[2]!.h["authorization"]).toBe(`Bearer ${KEY}`);
    expect(JSON.stringify(out)).not.toContain(KEY); expect(out[1]).toEqual({ ok: true, value: { limitUsd: 9, limitReset: "monthly", limitRemainingUsd: null, usageMonthlyUsd: 1.2, freeTier: null } });
  });
  it("a completion asks for JSON where supported, denies data collection, never uses OpenRouter's model fallback and never sends a user id; it is sent EXACTLY once", async () => {
    let body: Record<string, unknown> = {}, n = 0; const c = createOpenRouterClient({ fetch: asF(async (_u: string, i: RequestInit) => { n++; body = JSON.parse(String(i.body)); return jr({ choices: [{ message: { content: "{}" } }] }); }) });
    await c.complete(KEY, req()); expect(n).toBe(1);
    expect(body).toMatchObject({ model: "deepseek/deepseek-v4-flash", stream: false, temperature: 0, max_tokens: 50, response_format: { type: "json_object" }, provider: { data_collection: "deny", require_parameters: true } });
    expect(body["models"]).toBeUndefined(); expect(body["user"]).toBeUndefined(); expect(body["route"]).toBeUndefined(); expect((body["provider"] as Record<string, unknown>)["zdr"]).toBeUndefined();
    await createOpenRouterClient({ fetch: asF(async (_u: string, i: RequestInit) => { body = JSON.parse(String(i.body)); return jr({ choices: [{ message: { content: "{}" } }] }); }) }).complete(KEY, { ...req({ jsonMode: false }), privacy: { dataCollectionDeny: true, zeroDataRetention: true } });
    expect(body["response_format"]).toBeUndefined(); expect(body["provider"]).toMatchObject({ data_collection: "deny", zdr: true, require_parameters: false });
    expect(await c.complete(KEY, req({ model: "bad model!" }))).toMatchObject({ ok: false, failure: "INVALID_INPUT", billed: "NO" });
  });
  it("classifies failures and decides: rate limit -> retry the same model; outage, timeout, malformed answer, missing model -> fallback; bad key, no credits, invalid input, content filter -> stop", async () => {
    const t = async (status: number, b: unknown = { error: { code: status, message: "x" } }, h: Record<string, string> = {}) => createOpenRouterClient({ fetch: asF(async () => jr(b, status, h)) }).complete(KEY, req());
    expect(await t(429, undefined, { "retry-after": "2" })).toMatchObject({ failure: "RATE_LIMIT", billed: "NO", retryAfterMs: 2000 });
    expect(await t(503)).toMatchObject({ failure: "PROVIDER_OUTAGE", billed: "NO" }); expect(await t(502)).toMatchObject({ failure: "PROVIDER_OUTAGE", billed: "MAYBE" }); expect(await t(401)).toMatchObject({ failure: "AUTH" });
    expect(await t(402)).toMatchObject({ failure: "CREDITS" }); expect(await t(402, { error: { code: 402, message: "x", metadata: { limit_source: "openrouter_in_flight_budget" } } })).toMatchObject({ failure: "RATE_LIMIT" });
    expect(await t(400)).toMatchObject({ failure: "INVALID_INPUT", billed: "NO" }); expect(await t(404)).toMatchObject({ failure: "MODEL_UNAVAILABLE" }); expect(await t(408)).toMatchObject({ failure: "TIMEOUT", billed: "MAYBE" });
    expect(await t(403, { error: { code: 403, message: "x", metadata: { reasons: ["violence"], flagged_input: "x" } } })).toMatchObject({ failure: "CONTENT_FILTER" });
    expect(await createOpenRouterClient({ fetch: asF(async () => new Response("<html>oops", { status: 200 })) }).complete(KEY, req())).toMatchObject({ failure: "MALFORMED_RESPONSE", billed: "MAYBE" });
    expect(await createOpenRouterClient({ fetch: asF(async () => jr({ error: { code: 502, message: "upstream" } })) }).complete(KEY, req())).toMatchObject({ failure: "PROVIDER_OUTAGE", billed: "MAYBE", detail: "error_in_body" }); // a 200 carrying an error
    expect(await createOpenRouterClient({ fetch: asF(async () => jr({ choices: [{ finish_reason: "error", error: { code: 429, message: "x" } }] })) }).complete(KEY, req())).toMatchObject({ failure: "RATE_LIMIT", billed: "MAYBE" });
    expect(await createOpenRouterClient({ fetch: asF(async () => jr({ choices: [{ finish_reason: "content_filter", message: { content: null, refusal: "no" } }] })) }).complete(KEY, req())).toMatchObject({ failure: "CONTENT_FILTER" });
    expect(await createOpenRouterClient({ fetch: asF(async () => { throw new TypeError("down"); }) }).complete(KEY, req())).toMatchObject({ failure: "NETWORK", billed: "MAYBE" });
    const ac = new AbortController(); ac.abort(); expect(await createOpenRouterClient({ fetch: asF(async () => { const e = new Error("a"); e.name = "AbortError"; throw e; }) }).complete(KEY, { ...req(), signal: ac.signal })).toMatchObject({ failure: "TIMEOUT", billed: "MAYBE" });
    expect(failureDecision("RATE_LIMIT")).toBe("RETRY_SAME"); for (const f of ["PROVIDER_OUTAGE", "TIMEOUT", "NETWORK", "MALFORMED_RESPONSE", "MODEL_UNAVAILABLE"] as const) expect(failureDecision(f)).toBe("FALLBACK");
    for (const f of ["AUTH", "CREDITS", "INVALID_INPUT", "CONTENT_FILTER"] as const) expect(failureDecision(f)).toBe("STOP");
    expect(classifyStatus(529, null)).toEqual({ failure: "PROVIDER_OUTAGE", billed: "MAYBE" });
  });
  it("a completion reports the ACTUAL model, upstream provider, tokens and OpenRouter's cost; missing usage stays null (never 0)", async () => {
    const ok = await createOpenRouterClient({ fetch: asF(async () => jr({ id: "gen-9", model: "deepseek/deepseek-v4-flash-0901", provider: "DeepInfra", choices: [{ message: { content: "{\"a\":1}" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 2, cost: 0.0001, prompt_tokens_details: { cached_tokens: 4 } } })) }).complete(KEY, req());
    expect(ok).toEqual({ ok: true, value: { text: '{"a":1}', inputTokens: 10, outputTokens: 2, cachedTokens: 4, costUsd: 0.0001, model: "deepseek/deepseek-v4-flash-0901", upstreamProvider: "DeepInfra", generationId: "gen-9", finishReason: "stop" } });
    const none = await createOpenRouterClient({ fetch: asF(async () => jr({ choices: [{ message: { content: "{}" } }], provider: "<script>" })) }).complete(KEY, req());
    expect(none).toMatchObject({ ok: true, value: { inputTokens: null, outputTokens: null, cachedTokens: null, costUsd: null, upstreamProvider: null, generationId: null } });
  });
  it("the dynamic catalogue keeps only what OpenRouter exposes: prices per MILLION, -1 routers and garbage prices UNKNOWN, free variants flagged, capabilities from supported_parameters; bad ids dropped; paging = incomplete", () => {
    const p = parseModels({ data: [
      { id: "deepseek/deepseek-v4-flash", name: "DeepSeek: V4 Flash", created: 1790000000, context_length: 128000, architecture: { input_modalities: ["text", "<script>"], output_modalities: ["text"] }, pricing: { prompt: "0.00000015", completion: "0.0000006", request: "0" }, top_provider: { max_completion_tokens: 8192, is_moderated: false }, supported_parameters: ["tools", "response_format", "structured_outputs", "reasoning", "BAD PARAM"] },
      { id: "openrouter/auto", name: "Auto", pricing: { prompt: "-1", completion: "-1" } }, { id: "qwen/qwen-flash:free", name: "Qwen Flash (free)", pricing: { prompt: "0", completion: "0" } }, { id: "x/y", pricing: { prompt: "1e-6", completion: "abc" } }, { id: "bad id!" }, "nope",
    ], links: { next: "/models?offset=1000" } })!;
    expect(p.dropped).toBe(2); expect(p.complete).toBe(false);
    expect(p.entries[0]).toMatchObject({ modelId: "deepseek/deepseek-v4-flash", contextWindow: 128000, maxOutputTokens: 8192, inputModalities: ["text"], price: { inputPerMTok: 0.15, outputPerMTok: 0.6 }, capabilities: { tools: true, structuredOutputs: true, jsonMode: true, reasoning: true, free: false, moderated: false, created: 1790000000, requestPriceUsd: 0 } });
    expect((p.entries[0]!.capabilities["supported_parameters"] as string[])).not.toContain("BAD PARAM");
    expect(p.entries.find((e) => e.modelId === "openrouter/auto")!.price).toBeNull(); expect(p.entries.find((e) => e.modelId === "x/y")!.price).toBeNull();
    expect(p.entries.find((e) => e.modelId === "qwen/qwen-flash:free")!.capabilities["free"]).toBe(true);
    expect(parseModels({ nope: 1 })).toBeNull();
  });
  it("the hub adapter: one manifest (OpenAI / Anthropic retired), a test that proves the key with /key and reports only whether a provider-side limit is set (informational, D50), a PKCE sign-in that requests no credit limit", async () => {
    expect(Object.keys(AI_MANIFESTS)).toEqual(["openrouter"]); expect(() => createAiAdapter("openai" as never)).toThrow(/only AI gateway/);
    const urls: string[] = []; const ad = createAiAdapter("openrouter", { fetch: asF(async (u: string) => { urls.push(String(u)); return jr({ data: { usage: 0.5, limit: 9, limit_reset: "monthly", usage_monthly: 0.5 } }); }) });
    expect(await ad.test(ctx({ api_key: KEY }))).toMatchObject({ ok: true, authenticated: true, receivingData: null, evidence: { keyLimit: "MONTHLY" } }); expect(urls).toEqual([`${AI_HOSTS.openrouter}/key`]);
    expect((await ad.test(ctx({ api_key: "short" }))).errorCode).toBe("AUTH_FAILED"); expect(urls).toHaveLength(1); // a malformed key is refused without a request
    const nolimit = createAiAdapter("openrouter", { fetch: asF(async () => jr({ data: { usage: 0, limit: null } })) }); expect((await nolimit.test(ctx({ api_key: KEY }))).evidence).toEqual({ keyLimit: "NOT_SET" });
    expect((await createAiAdapter("openrouter", { fetch: asF(async () => jr({}, 401)) }).test(ctx({ api_key: KEY })))).toMatchObject({ ok: false, errorCode: "AUTH_FAILED", authenticated: false });
    const login = ad as unknown as { loginUrl: (c: object, s: string, ch?: string) => string | null }, challenge = createHash("sha256").update("v").digest("base64url");
    const u = new URL(login.loginUrl({}, "state-1", challenge)!); expect(`${u.origin}${u.pathname}`).toBe(OPENROUTER_AUTH_URL);
    expect(Object.fromEntries(u.searchParams)).toEqual({ code_challenge: challenge, code_challenge_method: "S256", key_label: "TWINS", state: "state-1" }); expect(login.loginUrl({}, "s", undefined)).toBeNull();
    const cat = buildCatalogue({}, [ad]); expect(cat.manifests.find((m) => m.id === "openrouter")).toMatchObject({ hubSupport: "FULL", authMethod: "API_KEY" }); expect(cat.manifests.find((m) => m.id === "openai" || m.id === "anthropic")).toBeUndefined();
  });
});

describe("tasks, outputs and cost bounding", () => {
  it("every task has a hashed, versioned prompt and a CLOSED output shape: extra fields (an order, a size, an approval), wrong enums and over-long text are refused", () => {
    for (const t of AI_TASKS) { const s = TASK_SPECS[t]; expect(s.prompt.sha256).toMatch(/^[0-9a-f]{64}$/); expect(s.prompt.system).toMatch(/never place, approve or size trades/); }
    const g = TASK_SPECS.SENTIMENT.guard; expect(g({ label: "POSITIVE", confidence: 0.5, rationale: "x" })).toBe(true); expect(g({ label: "BUY", confidence: 0.5, rationale: "x" })).toBe(false); expect(g({ label: "POSITIVE", confidence: 1.5, rationale: "x" })).toBe(false); expect(g({ label: "POSITIVE", confidence: 0.5, rationale: "x", order: { side: "BUY" } })).toBe(false);
    expect(TASK_SPECS.EVENT_EXTRACTION.guard({ events: [{ type: "EARNINGS", description: "x", date: "2026-11-01" }] })).toBe(true); expect(TASK_SPECS.EVENT_EXTRACTION.guard({ events: [{ type: "EARNINGS", description: "x", date: "soon" }] })).toBe(false); expect(TASK_SPECS.GENERAL_ASSISTANT.guard({ answer: "a".repeat(1501) })).toBe(false);
    expect(() => renderPrompt(TASK_SPECS.SENTIMENT.prompt, { user_request: "x", evidence: "y", extra: "z" })).toThrow(); expect(() => renderPrompt(TASK_SPECS.SENTIMENT.prompt, { user_request: "x" })).toThrow();
  });
  it("the worst case is bounded only with a verified price (UNKNOWN price = no bound = refused); it covers the whole output allowance", () => {
    expect(worstCaseUsd({ inputPricePerMTok: null, outputPricePerMTok: 4 }, 3000, 400)).toBeNull(); expect(worstCaseUsd({ inputPricePerMTok: 2, outputPricePerMTok: 8 }, 3000, 400)).toBeCloseTo((1000 * 2 + 400 * 8) / 1e6, 12);
  });
  it("AI code cannot reach order execution, risk limits, sizing, approvals or circuit breakers (static guard over every AI module)", () => {
    const files = [...readdirSync(new URL("../../../apps/api/src/ai/", import.meta.url)).map((f) => `ai/${f}`), "integrations/adapters/aiProviders.ts", "aiApi.ts"];
    for (const f of files) { const src = readFileSync(new URL(`../../../apps/api/src/${f}`, import.meta.url), "utf8"); for (const m of src.matchAll(/from "([^"]+)"/g)) expect(m[1], `${f} imports ${m[1]}`).not.toMatch(/execution|decision|risk|planning|paper|kite|orders|stop-loss|runtime-state|circuit/i); expect(src).not.toMatch(/placeOrder|submitOrder|approveDecision|setRiskPolicy/); }
  });
});
