/**
 * D49 "OpenRouter central AI infrastructure" (rebuilding Stage 10.6) against REAL PostgreSQL (fresh database, all migrations through 0077), through the REAL routes, services and doors.
 * OpenRouter is an OFFLINE FAKE (no network; every key is generated per run): this proves platform behaviour, NOT real OpenRouter connectivity, and spends nothing.
 * Covers the directive's section 12: connection (success, invalid key, disconnection, rotation, one connection only), models (dynamic discovery, model unavailable, provider failure, fallback),
 * responses (invalid JSON, schema validation, evidence association), budget (exhaustion, concurrent reservations, daily/weekly/monthly reset, request ceiling, agent allowance, concurrency,
 * reconciliation), permissions (platform owner, other administrators, trader refusal), credentials (encryption, redaction), plus quality escalation, analytics, the TWINS agents, unchanged
 * deterministic controls, and the doors under the least-privilege runtime role.
 */
import { randomBytes, randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { aiAgentBudgetSpend, aiGatewayConnections, aiMonthlyHistory, aiReconcileActual, aiReconcileCandidates, aiSpendSummary, getAiBudgetPolicy, reserveAiBudgetPolicy, setAiOverride, setAiPaused, settleAiBudget, startAiRun, updateAiAgentBudget, updateAiBudgetPolicy } from "../../../packages/database/src/index";
import { runWithSessionCredential, withUser } from "../../../packages/database/src/withUser";
import { sql } from "drizzle-orm";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerIntegrationRoutes } from "../../../apps/api/src/integrationsApi";
import { registerAiRoutes } from "../../../apps/api/src/aiApi";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";
import { createAiAdapter } from "../../../apps/api/src/integrations/adapters/aiProviders";
import { EnvelopeCipher, loadKeyRing } from "../../../apps/api/src/integrations/secretCipher";
import { IntegrationService } from "../../../apps/api/src/integrations/service";
import { AiService } from "../../../apps/api/src/ai/aiService";
import { AgentService } from "../../../apps/api/src/ai/agents";
import { closeClients, db, owner } from "../support/tradingPipeline";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";

const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const cipher = new EnvelopeCipher(loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" }));
const KEY = `sk-or-v1-${randomBytes(24).toString("hex")}`, KEY2 = `sk-or-v1-${randomBytes(24).toString("hex")}`, BAD = `sk-or-v1-${randomBytes(24).toString("hex")}`;
const SFX = randomBytes(3).toString("hex");
const M = { flash: `deepseek/deepseek-v9-flash-${SFX}`, qwen: `qwen/qwen9-flash-${SFX}`, pro: `deepseek/deepseek-v9-pro-${SFX}`, lite: `google/gemini-9-flash-lite-${SFX}`, pricey: `deepseek/deepseek-v9-flash-max-${SFX}`, free: `qwen/qwen9-flash-${SFX}:free`, gpt: `openai/gpt-9-${SFX}`, gone: `deepseek/deepseek-v8-flash-${SFX}`, cheap: `deepseek/deepseek-v9-flash-0731-${SFX}`, batch: `deepseek/deepseek-v9-flash-${SFX}:batch` };
const jr = (b: unknown, status = 200, h: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", ...h } });
type Mode = "ok" | "429once" | "429" | "503" | "502" | "timeout" | "network" | "401" | "402" | "404" | "invalid" | "slow";
const SENT = (confidence = 0.9) => JSON.stringify({ label: "POSITIVE", confidence, rationale: "rate cut expectations" });
const net = { calls: [] as Array<{ path: string; method: string; auth: string | null; body: Record<string, unknown> | null }>, mode: {} as Record<string, Mode>, reply: {} as Record<string, string>, dflt: SENT(), cost: 0.0001 as number | null, keyAnswer: { usage: 0.4, limit: 9, limit_reset: "monthly", usage_monthly: 0.4 } as Record<string, unknown>, listed: Object.values(M), /* D50 */ gens: new Map<string, number>(), genCost: 0.0002 as number, genPending: false };
const seen429 = new Set<string>();
const fetchFake = (async (url: string, init: RequestInit = {}) => {
  const u = new URL(url), method = init.method ?? "GET", h = (init.headers ?? {}) as Record<string, string>, body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
  if (u.host !== "openrouter.ai") return jr({}, 404);
  net.calls.push({ path: u.pathname, method, auth: h["authorization"] ?? null, body });
  if (u.pathname === "/api/v1/models") return jr({ data: net.listed.map((id) => ({ id, name: id.includes("pro") ? "DeepSeek Pro" : id, created: 1790000000, context_length: 128000, architecture: { input_modalities: ["text"], output_modalities: ["text"] }, top_provider: { max_completion_tokens: 8192, is_moderated: false },
    supported_parameters: ["response_format", "structured_outputs", "tools"], pricing: id === M.pricey ? { prompt: "0.00002", completion: "0.00008" } : id === M.cheap || id === M.batch ? { prompt: "0.00000005", completion: "0.0000001" } : id.endsWith(":free") ? { prompt: "0", completion: "0" } : id.includes("pro") ? { prompt: "0.000001", completion: "0.000004" } : { prompt: "0.0000002", completion: "0.0000008" } })) });
  if (u.pathname === "/api/v1/key") return h["authorization"] === `Bearer ${BAD}` ? jr({ error: { code: 401, message: "no" } }, 401) : jr({ data: net.keyAnswer });
  if (u.pathname === "/api/v1/generation") { const id = u.searchParams.get("id") ?? "", c = net.gens.get(id); return net.genPending || c === undefined ? jr({ error: { code: 404, message: "not found" } }, 404) : jr({ data: { id, total_cost: c, native_tokens_cached: 12, tokens_prompt: 300, tokens_completion: 40, model: M.flash } }); } // D50
  if (u.pathname !== "/api/v1/chat/completions") return jr({}, 404);
  if (h["authorization"] === `Bearer ${BAD}`) return jr({ error: { code: 401, message: "invalid key" } }, 401);
  const model = String(body?.["model"]), m = net.mode[model] ?? "ok";
  if (m === "timeout") { const e = new Error("aborted"); e.name = "AbortError"; throw e; }
  if (m === "network") throw new TypeError("down");
  if (m === "slow") await new Promise((res) => setTimeout(res, 700)); // D50: every racer reserves before the first one settles
  if (m === "429once" && !seen429.has(model)) { seen429.add(model); return jr({ error: { code: 429, message: "slow" } }, 429, { "retry-after": "1" }); }
  if (m === "429") return jr({ error: { code: 429, message: "slow" } }, 429);
  if (["503", "502", "401", "402", "404"].includes(m)) return jr({ error: { code: Number(m), message: "x" } }, Number(m));
  const content = m === "invalid" ? "Sure! It looks positive to me." : net.reply[model] ?? net.dflt;
  const gid = `gen-${randomUUID()}`; net.gens.set(gid, net.cost ?? net.genCost);
  return jr({ id: gid, model, provider: "FakeHost", choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 300, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 12 }, ...(net.cost !== null ? { cost: net.cost } : {}) } });
}) as unknown as typeof fetch;
const catalogue = buildCatalogue({}, [createAiAdapter("openrouter", { fetch: fetchFake })]);
type U = { id: string; token: string };
let app: Awaited<ReturnType<typeof mount>>, OWN: U, ADM2: U, TR: U, connId = "", ai: AiService;
const pkg = { assessment: "RESEARCH_INCOMPLETE", score: 0, halt: true, haltReason: "HALT_REQUIRED_AGENT_MISSING", synthesisAlgorithmVersion: "research-synthesis-v2", contradictions: [], missingRequired: ["macro-global-v1"],
  reports: [{ agentId: "liquidity-v1", agentVersion: "1.1.0", role: "LIQUIDITY", verdict: "CAUTION", executionStatus: "COMPLETED", confidence: 0.6, riskFlags: [{ code: "WIDE_SPREAD" }], reasoningSummary: "Spread 80 bp." }, { agentId: "technical-structure-v1", agentVersion: "1.0.0", role: "TECHNICAL", verdict: "SUPPORT", executionStatus: "COMPLETED", confidence: 0.7, riskFlags: [], reasoningSummary: "Breakout above 25476." }] };
const PKG_ID = randomUUID();
async function mount() {
  const a = Fastify(); ai = new AiService({ db: db as never, cipher, env: {}, fetch: fetchFake, liveRate: { max: 5000, windowMs: 60_000 }, sleep: async () => undefined });
  const service = new IntegrationService({ db, catalogue, cipher, rateLimit: { max: 5000, windowMs: 60_000 }, connectGuard: (u, m, id) => ai.gateway.connectGuard(u, m, id) });
  registerAuthRoutes(a, { auth }); registerIntegrationRoutes(a, { auth, service, catalogue, cipher });
  registerAiRoutes(a, { auth, ai, agents: new AgentService({ ai, db: db as never, researchPackage: async (_u, id) => (id === PKG_ID ? pkg : null) }) }); await a.ready(); return a;
}
const mkUser = async (role: "TRADER" | "ADMIN", superAdmin = false): Promise<U> => { const id = randomUUID(), o = await owner(); await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', $3, true)", [id, `${id}@example.invalid`, role]); if (superAdmin) await o.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'd49-test')", [id]); await o.query("commit"); const t = newSessionToken(); await store.createSession({ userId: id as never, tokenHash: hashSessionToken(t), createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000) }); return { id, token: t }; };
const call = (method: "GET" | "POST", url: string, token?: string, payload?: unknown) => app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(payload !== undefined ? { payload: payload as object } : {}) });
const q = async <T,>(sql: string, args: unknown[] = []): Promise<T[]> => ((await (await owner()).query(sql, args)).rows as T[]);
const key = (): string => `idem-${randomUUID()}`;
const posts = () => net.calls.filter((c) => c.path === "/api/v1/chat/completions").length;
const ref = (model: string) => ({ provider: "openrouter", model });
const route = (task: string, o: Record<string, unknown>) => call("POST", "/admin/ai/routes", OWN.token, { task, enabled: true, maxOutputTokens: 200, timeoutMs: 5000, ...o });
const run = (task: string, input = "Summarise the RBI decision", t = OWN.token) => call("POST", "/ai/run", t, { task, idempotencyKey: key(), input });
const policy = async () => (await call("GET", "/admin/ai/policy", OWN.token)).json().policy as Record<string, number | boolean>;
const setPolicy = async (o: Record<string, unknown>) => { const p = await policy(); const r = await call("POST", "/admin/ai/policy", OWN.token, { version: p["version"], ...o }); expect(r.statusCode, r.body).toBe(200); return r.json().policy; };
const DEFAULT_POLICY = { monthlyTotalUsd: 10, warnPct: 70, criticalPct: 90, hardLimitPct: 100, weeklyTargetUsd: 2.25, dailyTargetUsd: 0.3, defaultRequestUsd: 0.02, complexRequestUsd: 0.05, maxInputTokens: 6000, maxOutputTokens: 1200, maxConcurrent: 3, dataCollectionDeny: true, zeroDataRetention: false }; // D50 (0078)
/** The platform budget is ONE database policy shared by every suite of this (reused) database; other suites leave reservations behind (e.g. R3's stale ones). Tests that are not about the limits run under roomy limits; the limit tests set their own; the directive's policy is restored at the end. */
const ROOMY = { ...DEFAULT_POLICY, monthlyTotalUsd: 10000, weeklyTargetUsd: 9000, dailyTargetUsd: 9000, maxConcurrent: 20 };
const committedMonth = async () => Number((await q<{ s: string }>("select coalesce(sum(public.twins_ai_committed(r)), 0)::text s from ai_budget_reservations r where created_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'"))[0]!.s);
const ceil4 = (n: number) => Math.ceil(n * 1e4 - 1e-9) / 1e4;
const floor4 = (n: number) => Math.floor(n * 1e4 + 1e-9) / 1e4;
/** A policy in which ONLY the monthly hard limit binds: hard limit = 50% of a monthly total of twice `usd` (so at most `usd`), with the weekly and daily targets at the full total. The override
 *  raises only the monthly hard limit (twins_ai_reserve_policy), so a test that lifts the limit with an override needs the weekly and daily targets ABOVE the hard limit; with weekly = monthly
 *  the override only "works" while this month holds spend from before the current calendar week (never in a week that began on or before the 1st, e.g. 30 Nov - 6 Dec 2026). */
const monthOnlyAt = (usd: number, o: Record<string, unknown> = {}) => { const total = floor4(2 * usd); return { monthlyTotalUsd: total, hardLimitPct: 50, warnPct: 30, criticalPct: 40, weeklyTargetUsd: total, dailyTargetUsd: total, defaultRequestUsd: 0.02, complexRequestUsd: 0.05, maxConcurrent: 20, ...o }; };
const UTC_START =(unit: "day" | "week" | "month") => `date_trunc('${unit}', now() at time zone 'UTC')`;
/** SQL for a moment just before a UTC `unit` boundary, as timestamptz. A moment that would be LAST MONTH but inside the CURRENT calendar week (a week that began last month, e.g. Mon 30 Nov when
 *  today is Wed 2 Dec) is moved to just before that week instead: the weekly budget counts the calendar week (0077/0078, by design), so such a fixture would silently use up this week's budget
 *  while the tests that let the MONTH bind (weekly limit = monthly limit) assume it does not. Still last month, still before the boundary; on most dates exactly the boundary minus `gap`. */
const justBefore = (unit: "day" | "month", gap = "1 minute") => `(case when ${UTC_START(unit)} <= ${UTC_START("month")} then least(${UTC_START(unit)}, ${UTC_START("week")}) else ${UTC_START(unit)} end) at time zone 'UTC' - interval '${gap}'`;
/** The database's own refusal text (drizzle wraps it as "Failed query: ..." with the PostgreSQL error as the cause). */
const why = async (p: Promise<unknown>): Promise<string> => { try { await p; return "ok"; } catch (e) { const c = (e as { cause?: { message?: string } }).cause; return String(c?.message ?? (e as Error).message); } };

beforeAll(async () => {
  [OWN, ADM2, TR] = [await mkUser("ADMIN", true), await mkUser("ADMIN"), await mkUser("TRADER")];
  // a database reused by earlier suites: make sure no other platform-owner OpenRouter connection is live (this suite owns THE gateway while it runs) and start from the directive's policy
  expect(await q("select id from integration_instances i where provider_id = 'openrouter' and disconnected_at is null and public.twins_is_super_admin(user_id)")).toHaveLength(0); // earlier suites release THE gateway
  app = await mount(); await setPolicy(ROOMY);
  // a database reused across runs keeps this month's spend: the allowances this suite exercises start roomy and the allowance test sets its own
  for (const t of ["SENTIMENT", "SIGNAL_CLASSIFICATION", "NEWS_CLASSIFICATION", "GENERAL_ASSISTANT", "CHALLENGER_EXPLANATION", "TELEGRAM_EXTRACTION"]) expect((await call("POST", "/admin/ai/routes", OWN.token, { task: t, enabled: false, primary: null, fallback: null, escalation: null, monthlyBudgetUsd: 100 })).statusCode).toBe(200);
  const c = await call("POST", "/integrations/instances", OWN.token, { providerId: "openrouter", name: `OpenRouter ${SFX}`, config: { label: "TWINS" } }); expect(c.statusCode, c.body).toBe(201); connId = c.json().instance.id;
  expect((await call("POST", `/integrations/instances/${connId}/credentials`, OWN.token, { secret: { api_key: KEY }, idempotencyKey: key() })).statusCode).toBe(200);
  const t = await call("POST", `/integrations/instances/${connId}/test`, OWN.token, {}); expect(t.json().result).toMatchObject({ ok: true, authenticated: true, evidence: { keyLimit: "MONTHLY" } });
  expect((await call("POST", `/integrations/instances/${connId}/enable`, OWN.token, {})).statusCode).toBe(200);
});
afterAll(async () => {
  await call("POST", `/integrations/instances/${connId}/disconnect`, OWN.token, {}).catch(() => undefined); // THE gateway is released for the next suite
  await setPolicy(DEFAULT_POLICY).catch(() => undefined); await call("POST", "/admin/ai/routes", OWN.token, { task: "SENTIMENT", enabled: false, primary: null, fallback: null, escalation: null, monthlyBudgetUsd: 0.5 }).catch(() => undefined); await app.close(); await closeClients();
});

describe("one OpenRouter connection (the platform owner's), secure credentials", () => {
  it("the connection works: READY, the key's provider-side monthly limit is read and recorded, the key is never returned or stored in clear", async () => {
    const o = (await call("GET", "/admin/ai/overview", ADM2.token)).json(); expect(o.gateway).toMatchObject({ state: "READY", provider: "openrouter", connections: 1, instanceId: connId, ownedByCaller: false }); expect(o.canEdit).toBe(false);
    const k = await call("POST", "/admin/ai/gateway/check-key", OWN.token, {}); expect(k.json().key).toMatchObject({ accepted: true, limitUsd: 9, limitReset: "monthly", usageMonthlyUsd: 0.4 }); expect(k.json().key).not.toHaveProperty("limitMatchesPolicy"); // D50: the provider-side limit is a fact, never a TWINS requirement
    expect((await call("GET", "/admin/ai/overview", OWN.token)).json()).toMatchObject({ canEdit: true, gateway: { key: { limitUsd: 9, limitReset: "monthly" } } });
    for (const tb of ["audit_events", "integration_events", "integration_test_runs", "integration_credentials", "ai_models", "ai_task_runs", "ai_usage_records", "ai_gateway_state"]) { const dump = JSON.stringify(await q(`select * from ${tb}`)); for (const k2 of [KEY, KEY2]) expect(dump, tb).not.toContain(k2); }
    expect(JSON.stringify(o)).not.toContain(KEY);
  });
  it("only the platform owner may hold THE connection, and only one: another administrator and a second connection are refused", async () => {
    const other = await call("POST", "/integrations/instances", ADM2.token, { providerId: "openrouter", name: "mine", config: { label: "x" } }); expect(other.statusCode).toBe(409); expect(other.json().reasons).toEqual(["openrouter_platform_owner_only"]);
    const second = await call("POST", "/integrations/instances", OWN.token, { providerId: "openrouter", name: `second ${SFX}`, config: { label: "x" } }); expect(second.statusCode).toBe(409); expect(second.json().reasons).toEqual(["openrouter_single_connection"]);
    for (const p of ["openai", "anthropic"]) expect((await call("POST", "/integrations/instances", OWN.token, { providerId: p, name: p, config: { label: "x" } })).statusCode, p).toBe(404); // retired: no direct OpenAI / Anthropic integration
    expect(((await call("GET", "/integrations/catalogue", OWN.token)).json().manifests as Array<{ id: string; category: string }>).filter((m) => m.category === "AI").map((m) => m.id)).toEqual(["openrouter"]);
  });
  it("an invalid key fails the test and stops all AI; rotating to a new key needs a passing test; the router then uses the NEW key", async () => {
    await call("POST", "/admin/ai/catalogue/refresh", OWN.token, {}); await call("POST", "/admin/ai/models/approval", OWN.token, { provider: "openrouter", model: M.flash, approval: "APPROVED" }); expect((await route("SENTIMENT", { primary: ref(M.flash) })).statusCode).toBe(200);
    expect((await call("POST", `/integrations/instances/${connId}/credentials`, OWN.token, { secret: { api_key: BAD }, idempotencyKey: key() })).statusCode).toBe(200);
    expect((await call("GET", "/admin/ai/overview", OWN.token)).json().gateway.state).toBe("NOT_TESTED"); const b0 = posts();
    expect((await run("SENTIMENT")).json().run).toMatchObject({ status: "BLOCKED", errorCode: "GATEWAY_NOT_TESTED" }); expect(posts()).toBe(b0); // nothing is sent with an unproven key
    expect((await call("POST", `/integrations/instances/${connId}/test`, OWN.token, {})).json().result).toMatchObject({ ok: false, errorCode: "AUTH_FAILED", authenticated: false });
    expect((await call("GET", "/admin/ai/overview", OWN.token)).json().gateway.state).toBe("AUTH_FAILED");
    expect((await call("POST", `/integrations/instances/${connId}/credentials`, OWN.token, { secret: { api_key: KEY2 }, idempotencyKey: key() })).statusCode).toBe(200);
    expect((await call("POST", `/integrations/instances/${connId}/test`, OWN.token, {})).json().result.ok).toBe(true); expect((await call("POST", `/integrations/instances/${connId}/enable`, OWN.token, {})).statusCode).toBe(200);
    expect((await run("SENTIMENT")).json().run.status).toBe("SUCCEEDED"); expect(net.calls.filter((c) => c.path === "/api/v1/chat/completions").at(-1)!.auth).toBe(`Bearer ${KEY2}`);
    expect((await q<{ n: string }>("select count(*)::text n from integration_credentials where instance_id = $1 and status = 'ACTIVE'", [connId]))[0]!.n).toBe("1");
  });
  it("disconnection stops paid AI immediately (nothing sent, nothing reserved); reconnecting needs a new key and a passing test", async () => {
    expect((await call("POST", `/integrations/instances/${connId}/disconnect`, OWN.token, {})).statusCode).toBe(200); const b0 = posts();
    expect((await call("GET", "/admin/ai/overview", OWN.token)).json()).toMatchObject({ gateway: { state: "NOT_CONNECTED" }, alerts: expect.arrayContaining([expect.objectContaining({ code: "GATEWAY_NOT_CONNECTED" })]) });
    const r = (await run("SENTIMENT")).json().run; expect(r).toMatchObject({ status: "BLOCKED", errorCode: "GATEWAY_NOT_CONNECTED" }); expect(posts()).toBe(b0);
    expect((await q("select 1 from ai_budget_reservations where run_id = $1", [r.id]))).toHaveLength(0);
    expect((await call("POST", `/integrations/instances/${connId}/reconnect`, OWN.token, {})).statusCode).toBe(200);
    expect((await call("GET", "/admin/ai/overview", OWN.token)).json().gateway.state).toBe("NO_CREDENTIAL");
    expect((await call("POST", `/integrations/instances/${connId}/credentials`, OWN.token, { secret: { api_key: KEY }, idempotencyKey: key() })).statusCode).toBe(200);
    expect((await call("POST", `/integrations/instances/${connId}/test`, OWN.token, {})).json().result.ok).toBe(true); expect((await call("POST", `/integrations/instances/${connId}/enable`, OWN.token, {})).statusCode).toBe(200);
    expect((await call("GET", "/admin/ai/overview", OWN.token)).json().gateway.state).toBe("READY");
  });
});

describe("the dynamic model registry and owner-approved routing", () => {
  it("discovers the catalogue from OpenRouter's PUBLIC list (no key sent): prices per million, capabilities, free variants flagged; a complete listing marks vanished models; approval is never touched", async () => {
    const r = await call("POST", "/admin/ai/catalogue/refresh", ADM2.token, {}); expect(r.statusCode, r.body).toBe(200); expect(r.json()).toMatchObject({ provider: "openrouter", models: Object.keys(M).length, complete: true });
    expect(net.calls.filter((c) => c.path === "/api/v1/models").every((c) => c.auth === null)).toBe(true);
    const ms = (await call("GET", "/admin/ai/models", ADM2.token)).json().models as Array<Record<string, unknown>>, m = (id: string) => ms.find((x) => x["modelId"] === id)!;
    expect(m(M.flash)).toMatchObject({ provider: "openrouter", contextWindow: 128000, maxOutputTokens: 8192, inputPricePerMTok: 0.2, outputPricePerMTok: 0.8, priceSource: "PROVIDER_API", approval: "APPROVED", listed: true, capabilities: { jsonMode: true, structuredOutputs: true, tools: true, free: false } });
    expect(m(M.free)["capabilities"]).toMatchObject({ free: true }); expect(m(M.pro)).toMatchObject({ approval: "UNREVIEWED" });
    net.listed = Object.values(M).filter((x) => x !== M.gone); await call("POST", "/admin/ai/catalogue/refresh", OWN.token, {}); expect(((await call("GET", "/admin/ai/models", OWN.token)).json().models as Array<Record<string, unknown>>).find((x) => x["modelId"] === M.gone)!["listed"]).toBe(false);
    expect((await call("GET", "/admin/ai/overview", OWN.token)).json().gateway.catalogue).toMatchObject({ models: Object.keys(M).length - 1, complete: true, error: null });
  });
  it("recommends per directive family (never on price alone), applies only when every model is APPROVED, and never routes to an unapproved one", async () => {
    const recs = (await call("GET", "/admin/ai/recommendations", OWN.token)).json().tasks as Array<{ task: string; primary: { best: { modelId: string } | null }; fallback: { best: { modelId: string } | null } | null; escalation: { best: { modelId: string } | null } | null }>;
    const ch = recs.find((r) => r.task === "CHALLENGER_EXPLANATION")!; expect([ch.primary.best?.modelId, ch.fallback?.best?.modelId, ch.escalation?.best?.modelId]).toEqual([M.qwen, M.pro, M.pro]);
    expect(recs.find((r) => r.task === "SENTIMENT")!.primary.best!.modelId).toBe(M.flash); // the APPROVED model wins over a cheaper unapproved one; free, batch and over-ceiling variants are never the pick
    expect(recs.find((r) => r.task === "SENTIMENT")!.primary.candidates.map((c: { modelId: string }) => c.modelId)).not.toContain(M.batch);
    const refused = (await call("POST", "/admin/ai/routes/apply-recommended", OWN.token, { tasks: ["CHALLENGER_EXPLANATION"], enable: true })).json().results; expect(refused).toEqual([{ task: "CHALLENGER_EXPLANATION", applied: false, reason: `approve ${M.qwen} first` }]);
    expect((await route("CHALLENGER_EXPLANATION", { primary: ref(M.qwen) })).json().reasons).toEqual(["model_not_approved"]);
    for (const id of [M.qwen, M.pro]) expect((await call("POST", "/admin/ai/models/approval", OWN.token, { provider: "openrouter", model: id, approval: "APPROVED", note: "D49 review" })).statusCode).toBe(200);
    const ok = (await call("POST", "/admin/ai/routes/apply-recommended", OWN.token, { tasks: ["TELEGRAM_EXTRACTION", "SIGNAL_CLASSIFICATION", "NEWS_CLASSIFICATION", "SENTIMENT", "RESEARCH_SUMMARY", "CHALLENGER_EXPLANATION", "OPTIONS_EXPLANATION", "LEARNING_EXPLANATION", "GENERAL_ASSISTANT"], enable: true })).json().results as Array<{ task: string; applied: boolean; reason: string | null }>;
    expect(ok.filter((x) => !x.applied).map((x) => x.task)).toEqual(["TELEGRAM_EXTRACTION", "SIGNAL_CLASSIFICATION"]); // the Telegram AI compliance gate: Telegram-sourced tasks are never enabled
    expect(ok.filter((x) => !x.applied).every((x) => /Telegram-sourced content may not be sent to AI models/.test(x.reason ?? ""))).toBe(true);
    const routes = (await call("GET", "/admin/ai/routes", OWN.token)).json().routes as Array<Record<string, unknown>>;
    expect(routes.find((r) => r["task"] === "NEWS_CLASSIFICATION")).toMatchObject({ enabled: true, primary: ref(M.flash), fallback: ref(M.qwen), escalation: ref(M.pro) });
    expect(routes.filter((r) => r["task"] === "TELEGRAM_EXTRACTION" || r["task"] === "SIGNAL_CLASSIFICATION").every((r) => r["enabled"] === false)).toBe(true); expect(((await call("GET", "/admin/ai/routes", OWN.token)).json().routes as Array<Record<string, unknown>>).find((r) => r["task"] === "LEARNING_EXPLANATION")).toMatchObject({ monthlyBudgetUsd: 0.75, complex: false });
    expect((await q<{ n: string }>("select count(*)::text n from audit_events where event_type = 'AI_ROUTING_RECOMMENDATION_APPLIED' and actor_id = $1", [OWN.id]))[0]!.n).toBe("2");
    expect((await route("SENTIMENT", { primary: { provider: "openai", model: "gpt-4o" } })).json().reasons).toEqual(["provider_retired"]); expect((await call("POST", "/admin/ai/models/approval", OWN.token, { provider: "openai", model: "gpt-4o", approval: "APPROVED" })).statusCode).toBe(409);
  });
});

describe("the central routing engine: classification, fallback, retry, escalation, validation", () => {
  it("uses the task's assigned model, records ACTUAL cost and the upstream provider, settles to the provider's cost (the unused reservation is released), and a repeat calls nothing", async () => {
    const r = await call("POST", "/ai/run", OWN.token, { task: "SENTIMENT", idempotencyKey: "same-key-d49-1", input: "RBI cut rates by 25 bp" }), run1 = r.json().run;
    expect(r.statusCode).toBe(201); expect(run1).toMatchObject({ status: "SUCCEEDED", provider: "openrouter", model: M.flash, costClass: "ACTUAL", actualCostUsd: 0.0001, agent: "workspace", routeRole: "PRIMARY", upstreamProvider: "FakeHost", quality: { passed: true, accepted: "PRIMARY" }, output: { label: "POSITIVE", _label: "AI_DERIVED", _advisory: true } });
    const res = (await q<{ reserved_usd: string; actual_usd: string; state: string; task: string; committed: string }>("select reserved_usd::text, actual_usd::text, state, task, public.twins_ai_committed(r)::text committed from ai_budget_reservations r where run_id = $1", [run1.id]))[0]!;
    expect(res).toMatchObject({ state: "SETTLED", task: "SENTIMENT" }); expect(Number(res.reserved_usd)).toBeGreaterThan(Number(res.actual_usd)); expect(Number(res.committed)).toBeCloseTo(0.0001, 10); // reconciled to the actual; the rest of the worst case is free again
    const use = (await q<Record<string, unknown>>("select outcome, failure_class, route_role, actual_model, upstream_provider, cost_class, provider_cost_usd::text p from ai_usage_records where run_id = $1", [run1.id]))[0]!; expect(use).toMatchObject({ outcome: "OK", failure_class: "NONE", route_role: "PRIMARY", actual_model: M.flash, upstream_provider: "FakeHost", cost_class: "ACTUAL", p: "0.00010000" });
    const b = posts(), again = await call("POST", "/ai/run", OWN.token, { task: "SENTIMENT", idempotencyKey: "same-key-d49-1", input: "RBI cut rates by 25 bp" }); expect(again.statusCode).toBe(200); expect(again.json().run.id).toBe(run1.id); expect(posts()).toBe(b);
    net.cost = null; const est = (await run("SENTIMENT")).json().run; net.cost = 0.0001; expect(est).toMatchObject({ status: "SUCCEEDED", costClass: "ESTIMATED", actualCostUsd: null }); expect(est.estimatedCostUsd).toBeCloseTo((300 * 0.2 + 40 * 0.8) / 1e6, 10); // never an estimate shown as actual
  });
  it("a provider outage falls back to the APPROVED fallback; a rate limit is retried once on the same model; a missing model is marked unavailable and skipped next time", async () => {
    net.reply[M.qwen] = JSON.stringify({ category: "MONETARY_POLICY", confidence: 0.8, rationale: "a central-bank decision" }); net.mode[M.flash] = "503"; const f = (await run("NEWS_CLASSIFICATION", "classify: RBI cuts rates")).json().run;
    expect(f).toMatchObject({ model: M.qwen }); expect(f.attempts.map((a: Record<string, unknown>) => [a["model"], a["leg"], a["outcome"], a["code"] ?? null])).toEqual([[M.flash, "PRIMARY", "FAILED", "PROVIDER_OUTAGE"], [M.qwen, "FALLBACK", "RESPONDED", null]]);
    expect((await q<{ route_role: string; failure_class: string }>("select route_role, failure_class from ai_usage_records where run_id = $1", [f.id])).map((x) => `${x.route_role}:${x.failure_class}`).sort()).toEqual(["FALLBACK:NONE", "PRIMARY:PROVIDER_OUTAGE"]);
    net.mode[M.flash] = "429once"; seen429.clear(); const r = (await run("SENTIMENT")).json().run; expect(r).toMatchObject({ status: "SUCCEEDED", model: M.flash }); expect(r.attempts.map((a: Record<string, unknown>) => a["outcome"])).toEqual(["FAILED", "RESPONDED"]);
    net.mode[M.flash] = "404"; const g = (await run("NEWS_CLASSIFICATION", "classify: RBI holds rates")).json().run; expect(g.model).toBe(M.qwen); net.mode[M.flash] = "ok";
    expect(((await call("GET", "/admin/ai/models", OWN.token)).json().models as Array<Record<string, unknown>>).find((x) => x["modelId"] === M.flash)!["listed"]).toBe(false);
    const n = (await run("SENTIMENT")).json().run; expect(n).toMatchObject({ status: "BLOCKED", errorCode: "MODEL_NOT_LISTED" }); // sentiment has no fallback: nothing else is tried
    await call("POST", "/admin/ai/catalogue/refresh", OWN.token, {}); expect((await run("SENTIMENT")).json().run.status).toBe("SUCCEEDED"); // listed again
  });
  it("a bad key, missing credits or an invalid request STOP (no fallback); a timeout is UNCERTAIN and stays counted; nothing about an unapproved model is ever sent", async () => {
    for (const [mode, code] of [["402", "CREDITS"], ["401", "AUTH"]] as const) { net.mode[M.flash] = mode; const b = posts(); const r = (await run("NEWS_CLASSIFICATION", "classify: RBI holds rates")).json().run; expect(r).toMatchObject({ status: "FAILED", errorCode: code, costClass: "NONE" }); expect(posts() - b).toBe(1); }
    net.mode[M.flash] = "timeout"; net.mode[M.qwen] = "network"; const u = (await run("NEWS_CLASSIFICATION", "classify: RBI holds rates")).json().run; net.mode[M.flash] = "ok"; net.mode[M.qwen] = "ok";
    expect(u).toMatchObject({ status: "UNCERTAIN", output: null, costClass: "UNKNOWN" }); const rs = (await q<{ uncertain_usd: string; state: string }>("select uncertain_usd::text, state from ai_budget_reservations where run_id = $1", [u.id]))[0]!; expect(rs.state).toBe("SETTLED"); expect(Number(rs.uncertain_usd)).toBeGreaterThan(0);
    await call("POST", "/admin/ai/models/approval", OWN.token, { provider: "openrouter", model: M.qwen, approval: "DISABLED" }); net.mode[M.flash] = "503"; const b = posts();
    const d = (await run("NEWS_CLASSIFICATION", "classify: RBI holds rates")).json().run; expect(d.attempts.map((a: Record<string, unknown>) => a["outcome"] === "SKIPPED" ? `${a["model"]}:${a["reason"]}` : a["outcome"])).toEqual([`${M.qwen}:MODEL_NOT_APPROVED`, "FAILED"]); expect(posts() - b).toBe(1); // the skip is decided (and recorded) before anything is sent
    net.mode[M.flash] = "ok"; await call("POST", "/admin/ai/models/approval", OWN.token, { provider: "openrouter", model: M.qwen, approval: "APPROVED" });
    expect(net.calls.filter((c) => c.path === "/api/v1/chat/completions").every((c) => [M.flash, M.qwen, M.pro].includes(String(c.body?.["model"])))).toBe(true);
  });
  it("an invalid JSON answer and a schema violation are never accepted; QUALITY escalation (separate from fallback) runs once to the approved escalation model, as its own linked, budgeted run", async () => {
    net.reply[M.pro] = JSON.stringify({ category: "MONETARY_POLICY", confidence: 0.95, rationale: "a central-bank decision" }); // the escalation model's answer
    net.mode[M.flash] = "invalid"; const r = (await call("POST", "/ai/run", OWN.token, { task: "NEWS_CLASSIFICATION", idempotencyKey: key(), input: "classify: RBI holds rates" })).json(); net.mode[M.flash] = "ok";
    expect(r.run).toMatchObject({ status: "FAILED", errorCode: "OUTPUT_NOT_JSON", output: null, quality: { accepted: "ESCALATION", escalation: { status: "SUCCEEDED" } } }); expect(r.escalation).toMatchObject({ status: "SUCCEEDED", model: M.pro, output: { category: "MONETARY_POLICY" } });
    expect((await q<{ failure_class: string }>("select failure_class from ai_usage_records where run_id = $1", [r.run.id]))[0]!.failure_class).toBe("SCHEMA_INVALID");
    net.reply[M.flash] = JSON.stringify({ category: "OTHER", confidence: 0.3, rationale: "unclear" });
    const weak = (await call("POST", "/ai/run", OWN.token, { task: "NEWS_CLASSIFICATION", idempotencyKey: key(), input: "classify: markets drift sideways" })).json(); delete net.reply[M.flash];
    expect(weak.run).toMatchObject({ status: "SUCCEEDED", model: M.flash, quality: { passed: false, accepted: "ESCALATION" } }); expect(weak.escalation).toMatchObject({ status: "SUCCEEDED", model: M.pro, routeRole: "ESCALATION", parentRunId: weak.run.id, output: { category: "MONETARY_POLICY" } });
    expect((await q("select 1 from ai_budget_reservations where run_id = $1", [weak.escalation.id]))).toHaveLength(1); // the escalation reserved its own budget
    expect((await q<{ route_role: string }>("select route_role from ai_usage_records where run_id = $1", [weak.escalation.id])).map((x) => x.route_role)).toEqual(["ESCALATION"]);
    delete net.reply[M.pro];
    net.reply[M.flash] = JSON.stringify({ label: "POSITIVE", confidence: 0.9, rationale: "x", order: { side: "BUY" } }); const ex = (await run("SENTIMENT")).json().run; delete net.reply[M.flash];
    expect(ex).toMatchObject({ status: "FAILED", errorCode: "OUTPUT_SCHEMA_MISMATCH" }); expect(ex.output).toBeNull(); // sentiment has no escalation model: nothing else is tried
  });
  it("evidence association: an explanation citing evidence that was not supplied is refused; agents build evidence server-side", async () => {
    net.reply[M.qwen] = JSON.stringify({ explanation: "x".repeat(150), challenges: ["the spread is wide"], evidence: ["E1", "E7"] }); net.reply[M.pro] = JSON.stringify({ explanation: "y".repeat(150), challenges: ["the liquidity agent flags an 80 bp spread"], evidence: ["E1"] });
    const r = (await call("POST", "/admin/ai/agents/run", OWN.token, { agent: "challenger", idempotencyKey: key(), packageId: PKG_ID })).json();
    expect(r.run).toMatchObject({ status: "FAILED", errorCode: "OUTPUT_EVIDENCE_NOT_SUPPLIED", agent: "challenger", evidenceRefs: [{ kind: "research_package", id: PKG_ID }] }); expect(r.escalation).toMatchObject({ status: "SUCCEEDED", output: { evidence: ["E1"] } });
    const sent = net.calls.filter((c) => c.path === "/api/v1/chat/completions").at(-2)!.body!; const prompt = JSON.stringify(sent["messages"]); expect(prompt).toContain("E1 [agent liquidity-v1 1.1.0 role LIQUIDITY]"); expect(prompt).toContain("<<UNTRUSTED evidence");
    expect((await call("POST", "/admin/ai/agents/run", OWN.token, { agent: "challenger", idempotencyKey: key(), packageId: randomUUID() })).statusCode).toBe(404);
    delete net.reply[M.qwen]; delete net.reply[M.pro];
  });
});

describe("the TWINS agents: proposals and explanations only; deterministic controls unchanged; privacy", () => {
  it("Telegram AI compliance gate: a Telegram extraction or signal classification is BLOCKED before anything is sent; the deterministic reading still works; such routes cannot be enabled", async () => {
    const counts = async () => JSON.stringify(await q("select (select count(*) from signals) s, (select count(*) from telegram_messages) m, (select count(*) from user_decisions) d, (select count(*) from risk_control_events) rc, (select count(*) from orders) o, (select count(*) from paper_positions) pp"));
    const before = await counts(), b = posts();
    const r = await call("POST", "/admin/ai/agents/run", OWN.token, { agent: "telegram-extraction", idempotencyKey: key(), text: "BUY RELIANCE @ 2500 SL 2450 TGT 2600" }); const j = r.json();
    expect(r.statusCode, r.body).toBe(201); expect(j).toMatchObject({ agent: "telegram-extraction", task: "TELEGRAM_EXTRACTION", run: { status: "BLOCKED", errorCode: "TELEGRAM_AI_PROHIBITED", output: null, provider: null }, deterministic: { kind: "SIGNAL", instrument: "RELIANCE", direction: "BUY", stopLoss: 2450 } });
    expect((await call("POST", "/admin/ai/agents/run", OWN.token, { agent: "signal-classification", idempotencyKey: key(), text: "SELL INFY 1500 SL 1530" })).json().run).toMatchObject({ status: "BLOCKED", errorCode: "TELEGRAM_AI_PROHIBITED" });
    expect((await run("SIGNAL_CLASSIFICATION", "BUY TCS")).json().run).toMatchObject({ status: "BLOCKED", errorCode: "TELEGRAM_AI_PROHIBITED" });
    expect(posts()).toBe(b); // nothing reached OpenRouter
    expect(await counts()).toBe(before);
    expect((await q<{ n: string }>("select count(*)::text n from ai_budget_reservations where run_id = $1", [j.run.id]))[0]!.n).toBe("0"); // refused before the budget is touched
    for (const task of ["TELEGRAM_EXTRACTION", "SIGNAL_CLASSIFICATION"]) {
      const e = await route(task, { primary: ref(M.flash), fallback: ref(M.qwen), escalation: null }); expect(e.statusCode, task).toBe(422); expect(e.json().reasons).toEqual(["telegram_ai_prohibited"]);
      expect((await call("POST", "/admin/ai/routes", OWN.token, { task, enabled: false, primary: ref(M.flash), fallback: null, escalation: null })).statusCode, task).toBe(200); // configuring it disabled stays possible
    }
    expect(((await call("GET", "/admin/ai/agents", ADM2.token)).json().agents as unknown[]).length).toBe(10);
  });
  it("Telegram AI compliance gate: news evidence from a Telegram channel never reaches a model (workspace run and news agents); other news evidence still does", async () => {
    const sfx = randomBytes(4).toString("hex"), tgSrc = randomUUID(), rssSrc = randomUUID(), tgEv = randomUUID(), rssEv = randomUUID();
    await q("insert into news_sources (id, name, tier) values ($1, $2, 'E'), ($3, $4, 'A')", [tgSrc, `telegram:-100${parseInt(sfx, 16)}`, rssSrc, `RBI gate ${sfx}`]);
    for (const [id, src, h] of [[tgEv, tgSrc, "Channel says RBI may cut"], [rssEv, rssSrc, "RBI holds repo rate"]] as const)
      await q("insert into news_evidence (id, news_source_id, source_url, headline, source_timestamp, dedupe_hash, raw_payload) values ($1, $2, $3, $4, now() - interval '1 hour', $5, '{}')", [id, src, `https://example.invalid/${sfx}/${id}`, h, randomBytes(32).toString("hex")]);
    await route("SENTIMENT", { primary: ref(M.flash), fallback: null, escalation: null, monthlyBudgetUsd: 100 });
    const b = posts();
    const ws = await call("POST", "/ai/run", OWN.token, { task: "SENTIMENT", idempotencyKey: key(), input: "How does the market read this?", evidence: [{ kind: "news_evidence", id: rssEv }, { kind: "news_evidence", id: tgEv }] });
    expect(ws.json().run).toMatchObject({ status: "BLOCKED", errorCode: "TELEGRAM_AI_PROHIBITED" });
    const ag = await call("POST", "/admin/ai/agents/run", OWN.token, { agent: "sentiment", idempotencyKey: key(), newsIds: [tgEv] });
    expect(ag.json().run).toMatchObject({ status: "BLOCKED", errorCode: "TELEGRAM_AI_PROHIBITED" });
    expect(posts()).toBe(b); // nothing about the Telegram headline was sent
    const ok = await call("POST", "/ai/run", OWN.token, { task: "SENTIMENT", idempotencyKey: key(), input: "How does the market read this?", evidence: [{ kind: "news_evidence", id: rssEv }] });
    expect(ok.json().run).toMatchObject({ status: "SUCCEEDED" }); expect(posts()).toBe(b + 1);
    expect(net.calls.filter((c) => c.path === "/api/v1/chat/completions").every((c) => !JSON.stringify(c.body).includes("Channel says RBI may cut"))).toBe(true);
  });
  it("privacy: secrets in an administrator's text never reach OpenRouter and the prompt text is never stored", async () => {
    await route("GENERAL_ASSISTANT", { primary: ref(M.flash), fallback: null, escalation: null, monthlyBudgetUsd: 100 });
    net.reply[M.flash] = JSON.stringify({ answer: "Rotate the credential in the Integration Hub." });
    const text = "How do I rotate this? my password: hunter2 and access code: 8F3K-22QX, call 9876543210";
    const r = await call("POST", "/admin/ai/agents/run", OWN.token, { agent: "admin-assistant", idempotencyKey: key(), text }); delete net.reply[M.flash]; const j = r.json();
    expect(r.statusCode, r.body).toBe(201); expect(j.run).toMatchObject({ status: "SUCCEEDED", output: { _label: "AI_DERIVED", _advisory: true } });
    const sent = JSON.stringify(net.calls.filter((c) => c.path === "/api/v1/chat/completions").at(-1)!.body); for (const leak of ["hunter2", "8F3K-22QX", "9876543210", OWN.id]) expect(sent, leak).not.toContain(leak);
    expect(net.calls.at(-1)!.body!["user"]).toBeUndefined();
    expect((await q<{ input_sha256: string }>("select input_sha256 from ai_task_runs where id = $1", [j.run.id]))[0]!.input_sha256).toMatch(/^[0-9a-f]{64}$/); // the prompt text itself is never stored
    expect(JSON.stringify(await q("select * from ai_task_runs where id = $1", [j.run.id]))).not.toContain("hunter2");
    expect((await call("POST", "/admin/ai/agents/run", OWN.token, { agent: "learning-explanation", idempotencyKey: key(), outcomeId: randomUUID() })).statusCode).toBe(404); // only the caller's own paper outcome
  });
});

describe("budget enforcement: policy, limits, atomicity, resets, notifications", () => {
  it("only the platform owner changes the budget (route AND database guard), optimistically, audited with old and new values; inconsistent limits are refused", async () => {
    await setPolicy(DEFAULT_POLICY); const p = await policy(); expect(p).toMatchObject(DEFAULT_POLICY);
    expect((await call("POST", "/admin/ai/policy", ADM2.token, { version: p["version"], dailyTargetUsd: 0.5 })).statusCode).toBe(403);
    expect(await why(updateAiBudgetPolicy(db, ADM2.id, p["version"] as number, { ...(p as never), dailyTargetUsd: 0.5 }))).toMatch(/only the platform owner changes the AI budget policy/);
    expect((await call("POST", "/admin/ai/policy", OWN.token, { version: p["version"], warnPct: 95 })).json().reasons[0]).toMatch(/warning threshold must be below the critical one/);
    expect((await call("POST", "/admin/ai/policy", OWN.token, { version: p["version"], dailyTargetUsd: 3 })).json().reasons[0]).toMatch(/daily budget must not exceed the weekly/);
    expect((await call("POST", "/admin/ai/policy", OWN.token, { version: (p["version"] as number) - 1, dailyTargetUsd: 0.25 })).json().reasons).toEqual(["stale_version"]);
    const n = await setPolicy({ dailyTargetUsd: 0.25 }); expect(n).toMatchObject({ dailyTargetUsd: 0.25, version: (p["version"] as number) + 1 });
    const a = (await q<{ metadata: Record<string, unknown> }>("select metadata from audit_events where event_type = 'AI_BUDGET_POLICY_CHANGED' and actor_id = $1 order by created_at desc limit 1", [OWN.id]))[0]!.metadata; expect(a).toMatchObject({ changed: "dailyTargetUsd", old_dailyTargetUsd: 0.3, new_dailyTargetUsd: 0.25 });
    await setPolicy(ROOMY);
  });
  it("a request whose worst case exceeds the request ceiling is never sent, not even as a fallback; the agent's monthly allowance is enforced", async () => {
    await call("POST", "/admin/ai/models/approval", OWN.token, { provider: "openrouter", model: M.pricey, approval: "APPROVED" }); expect((await route("GENERAL_ASSISTANT", { primary: ref(M.pricey), fallback: ref(M.flash) })).statusCode).toBe(200);
    net.reply[M.flash] = JSON.stringify({ answer: "Open Integrations, choose OpenRouter, press Test connection; a passing test switches the gateway to ready." });
    const b = posts(), r = (await run("GENERAL_ASSISTANT", "how do I test the gateway?")).json().run; delete net.reply[M.flash];
    expect(r.attempts[0]).toMatchObject({ model: M.pricey, outcome: "SKIPPED", reason: "REQUEST_CEILING", ceilingUsd: 0.02 }); expect(r).toMatchObject({ status: "SUCCEEDED", model: M.flash }); expect(posts() - b).toBe(1);
    expect((await route("SENTIMENT", { primary: ref(M.flash), monthlyBudgetUsd: 0 })).statusCode).toBe(200); const a0 = posts();
    expect((await run("SENTIMENT")).json().run).toMatchObject({ status: "BLOCKED", errorCode: "BUDGET_TASK" }); expect(posts()).toBe(a0); // D50: the TASK allowance (per-agent caps: d50InternalBudget.test.ts)
    await route("SENTIMENT", { primary: ref(M.flash), monthlyBudgetUsd: 100 }); await route("GENERAL_ASSISTANT", { primary: ref(M.flash), fallback: ref(M.pro), escalation: ref(M.pro) });
  });
  it("concurrent reservations: twelve requests racing for a ceiling that fits exactly four -> exactly four reserve, the rest MONTHLY; a repeat reserves once; release frees headroom", async () => {
    await route("SENTIMENT", { primary: ref(M.flash), monthlyBudgetUsd: 100 });
    const ceiling = ceil4((await committedMonth()) + 0.04); await setPolicy({ monthlyTotalUsd: ceiling, hardLimitPct: 100, weeklyTargetUsd: ceiling, dailyTargetUsd: ceiling, /* the monthly limit is checked first: it binds */ complexRequestUsd: 0.02, defaultRequestUsd: 0.01, maxConcurrent: 20 }); expect((await aiSpendSummary(db, OWN.id)).inFlight).toBeLessThanOrEqual(8); // 12 racers + what is already in flight stay within 20
    const runs = await Promise.all(Array.from({ length: 12 }, () => startAiRun(db, OWN.id, { task: "SENTIMENT", idempotencyKey: key(), inputSha256: "a".repeat(64), inputChars: 3, evidenceRefs: [], agent: "workspace" })));
    const out = await Promise.all(runs.map((r) => reserveAiBudgetPolicy(db, OWN.id, r.run.id, 0.01, 0.01)));
    expect(out.filter((x) => x === "RESERVED")).toHaveLength(4); expect(out.filter((x) => x === "MONTHLY")).toHaveLength(8);
    const w = runs[out.indexOf("RESERVED")]!; expect(await reserveAiBudgetPolicy(db, OWN.id, w.run.id, 0.01, 0.01)).toBe("ALREADY");
    expect((await call("GET", "/admin/ai/overview", OWN.token)).json().alerts.map((a: { code: string }) => a.code)).toContain("BUDGET_MONTHLY_EXHAUSTED");
    const b0 = posts(); expect((await run("SENTIMENT")).json().run).toMatchObject({ status: "BLOCKED", errorCode: "BUDGET_MONTHLY" }); expect(posts()).toBe(b0); // hard stop: nothing sent, never a cheaper-looking "other" model
    expect(await settleAiBudget(db, OWN.id, w.run.id, { actualUsd: null, estimatedUsd: null, uncertainUsd: 0, release: true })).toBe("RELEASED");
    const loser = runs[out.indexOf("MONTHLY")]!; expect(await reserveAiBudgetPolicy(db, OWN.id, loser.run.id, 0.01, 0.01)).toBe("RESERVED"); // released headroom is reusable
    expect(await reserveAiBudgetPolicy(db, OWN.id, runs[out.lastIndexOf("MONTHLY")]!.run.id, 0.02, 0.02)).toBe("MONTHLY");
    for (const [i, r] of runs.entries()) if (out[i] === "RESERVED" || r.run.id === loser.run.id) await settleAiBudget(db, OWN.id, r.run.id, { actualUsd: null, estimatedUsd: null, uncertainUsd: 0, release: true });
    expect((await q<{ level: string }>("select metadata->>'level' as level from audit_events where event_type = 'AI_BUDGET_THRESHOLD' and metadata->>'month' = to_char(now() at time zone 'UTC', 'YYYY-MM')")).length).toBeGreaterThan(0);
    await setPolicy(ROOMY); await route("SENTIMENT", { primary: ref(M.flash), monthlyBudgetUsd: 100 });
  });
  it("request ceiling, requests in flight and an over-ceiling single request are refused inside the database too", async () => {
    await route("MARKET_COMMENTARY", { enabled: false, primary: null, monthlyBudgetUsd: 100 }); // a budget-only agent for direct reservation tests (its route stays off)
    const busy = (await aiSpendSummary(db, OWN.id)).inFlight; expect(busy).toBeLessThan(19); // requests already in flight (other suites of a reused database may leave some for up to 15 minutes)
    await setPolicy({ maxConcurrent: busy + 1 }); const [a, b, c] = await Promise.all([0, 1, 2].map(() => startAiRun(db, OWN.id, { task: "MARKET_COMMENTARY", idempotencyKey: key(), inputSha256: "c".repeat(64), inputChars: 3, evidenceRefs: [], agent: "workspace" })));
    expect(await reserveAiBudgetPolicy(db, OWN.id, a!.run.id, 0.001, 0.001)).toBe("RESERVED"); expect(await reserveAiBudgetPolicy(db, OWN.id, b!.run.id, 0.001, 0.001)).toBe("CONCURRENCY"); // exactly one more fits
    await settleAiBudget(db, OWN.id, a!.run.id, { actualUsd: null, estimatedUsd: null, uncertainUsd: 0, release: true }); await setPolicy({ maxConcurrent: 20 });
    expect(await reserveAiBudgetPolicy(db, OWN.id, b!.run.id, 0.021, 0.021)).toBe("REQUEST"); // a default-ceiling task ($0.02)
    expect(await reserveAiBudgetPolicy(db, OWN.id, c!.run.id, 0.001, 0.002)).toBe("DENIED"); expect(await reserveAiBudgetPolicy(db, ADM2.id, c!.run.id, 0.001, 0.001)).toBe("DENIED"); // malformed / another user's run
  });
  it("daily, weekly and monthly totals RESET at UTC day / Monday / month boundaries: spend just before a boundary does not count after it, the same spend after it does", async () => {
    const T = "MARKET_COMMENTARY", mk = () => startAiRun(db, OWN.id, { task: T, idempotencyKey: key(), inputSha256: "d".repeat(64), inputChars: 3, evidenceRefs: [], agent: "workspace" });
    const past = async (when: string, usd: number) => { const r = await mk(); await q(`insert into ai_budget_reservations (run_id, user_id, reserved_usd, state, actual_usd, created_at, settled_at, task) values ($1, $2, $3, 'SETTLED', $3, ${when}, ${when}, '${T}')`, [r.run.id, OWN.id, usd]); };
    const s0 = await aiSpendSummary(db, OWN.id);
    await past(justBefore("day"), 0.02); const s1 = await aiSpendSummary(db, OWN.id); expect(s1.dayCommittedUsd).toBeCloseTo(s0.dayCommittedUsd, 8); // yesterday is not today's
    await past("date_trunc('week', now() at time zone 'UTC') at time zone 'UTC' - interval '1 minute'", 0.02); const s2 = await aiSpendSummary(db, OWN.id); expect(s2.weekCommittedUsd).toBeCloseTo(s1.weekCommittedUsd, 8); // last week is not this week's
    await past(justBefore("month"), 0.5); const s3 = await aiSpendSummary(db, OWN.id); expect(s3.monthCommittedUsd).toBeCloseTo(s2.monthCommittedUsd, 8); // last month is not this month's
    // limits that leave exactly 0.03 today, 0.04 this week and 0.05 this month: one 0.02 request fits, the second one exceeds TODAY's limit
    await setPolicy({ monthlyTotalUsd: ceil4(Math.max(s3.monthCommittedUsd, s3.weekCommittedUsd) + 0.05), hardLimitPct: 100, weeklyTargetUsd: ceil4(s3.weekCommittedUsd + 0.04), dailyTargetUsd: ceil4(s3.dayCommittedUsd + 0.03), complexRequestUsd: 0.02, defaultRequestUsd: 0.02 });
    const t = await mk(), u = await mk(); expect(await reserveAiBudgetPolicy(db, OWN.id, t.run.id, 0.02, 0.02)).toBe("RESERVED"); expect(await reserveAiBudgetPolicy(db, OWN.id, u.run.id, 0.02, 0.02)).toBe("DAILY");
    await settleAiBudget(db, OWN.id, t.run.id, { actualUsd: null, estimatedUsd: null, uncertainUsd: 0, release: true }); await setPolicy(ROOMY);
  });
});

describe("analytics, monitoring and permissions", () => {
  it("analytics separate actual from estimated, count fallbacks and escalations, filter by model and task; request history and errors carry no user", async () => {
    const a = (await call("GET", "/admin/ai/analytics", ADM2.token)).json(); expect(a.totals.requests).toBeGreaterThan(5); expect(a.totals.fallbacks).toBeGreaterThan(0); expect(a.totals.escalations).toBeGreaterThan(0); expect(a.totals.actualUsd).toBeGreaterThan(0); expect(a.totals.estimatedUsd).toBeGreaterThan(0);
    expect(a.byModel.map((x: { key: string }) => x.key)).toEqual(expect.arrayContaining([M.flash, M.qwen, M.pro])); expect(a.byTask.find((x: { key: string }) => x.key === "SENTIMENT")).toMatchObject({ agent: "Sentiment analysis" }); expect(a.daily.length).toBeGreaterThan(0);
    const f = (await call("GET", `/admin/ai/analytics?model=${encodeURIComponent(M.qwen)}&task=NEWS_CLASSIFICATION`, OWN.token)).json(); expect(f.byModel.map((x: { key: string }) => x.key)).toEqual([M.qwen]);
    expect((await call("GET", "/admin/ai/analytics?since=2026-01-01T00:00:00Z&until=2026-12-31T00:00:00Z", OWN.token)).statusCode).toBe(422); // at most 93 days
    const rq = (await call("GET", "/admin/ai/requests?failures=true&limit=20", ADM2.token)).json().requests as Array<Record<string, unknown>>; expect(rq.length).toBeGreaterThan(0); expect(rq.every((x) => x["outcome"] !== "OK")).toBe(true);
    expect(JSON.stringify(rq)).not.toContain(OWN.id); expect(Object.keys(rq[0]!)).not.toContain("userId");
    const h = (await call("GET", "/admin/ai/health", ADM2.token)).json().models as Array<{ modelId: string; state: string }>; expect(h.find((x) => x.modelId === M.flash)!.state).toMatch(/HEALTHY|DEGRADED|FAILING/);
  });
  it("a trader is refused everywhere; another administrator reads but cannot change anything", async () => {
    for (const u of ["/admin/ai/overview", "/admin/ai/policy", "/admin/ai/models", "/admin/ai/routes", "/admin/ai/analytics", "/admin/ai/requests", "/admin/ai/health", "/admin/ai/recommendations", "/admin/ai/agents", "/admin/ai/runs"]) expect([403, 404], u).toContain((await call("GET", u, TR.token)).statusCode);
    for (const [u, b] of [["/admin/ai/policy", { version: 1 }], ["/admin/ai/catalogue/refresh", {}], ["/admin/ai/gateway/check-key", {}], ["/admin/ai/routes", { task: "SENTIMENT", enabled: false }], ["/admin/ai/agents/run", { agent: "admin-assistant", idempotencyKey: key(), text: "hello there" }], ["/admin/ai/routes/apply-recommended", { tasks: ["SENTIMENT"], enable: true }]] as const) expect([403, 404], u).toContain((await call("POST", u, TR.token, b)).statusCode);
    for (const u of ["/ai/models", "/ai/runs", "/ai/usage", "/ai/routes"]) expect((await call("GET", u, TR.token)).statusCode, u).toBe(404); expect((await call("POST", "/ai/run", TR.token, { task: "SENTIMENT", idempotencyKey: key(), input: "abc" })).statusCode).toBe(404);
    expect((await call("POST", "/admin/ai/models/approval", ADM2.token, { provider: "openrouter", model: M.lite, approval: "APPROVED" })).statusCode).toBe(403);
    expect((await call("POST", "/admin/ai/routes", ADM2.token, { task: "SENTIMENT", enabled: false })).statusCode).toBe(403); expect((await call("POST", "/admin/ai/routes/apply-recommended", ADM2.token, { tasks: ["SENTIMENT"], enable: true })).statusCode).toBe(403);
    expect((await call("GET", "/admin/ai/overview", ADM2.token)).statusCode).toBe(200); expect((await call("POST", "/admin/ai/agents/run", ADM2.token, { agent: "admin-assistant", idempotencyKey: key(), text: "How do I rotate the key?" })).statusCode).toBe(201); // any administrator may USE AI within the budget
    await expect(q("update ai_task_runs set output = '{}'::jsonb where status <> 'RUNNING' and user_id = $1", [OWN.id])).rejects.toThrow(/immutable/); await expect(q("delete from ai_budget_policy")).rejects.toThrow(/never deleted/); await expect(q("insert into ai_budget_policy (id) values (1)")).rejects.toThrow();
    await expect(q("truncate ai_budget_policy")).rejects.toThrow(); await expect(q("update ai_gateway_state set catalogue_models = 1")).rejects.toThrow(/only an administrator/); // no administrator bound
  });
});

describe("the doors under the least-privilege runtime role (no bypass)", () => {
  const role = `d49_app_${SFX}`; let pool: { end: () => Promise<void> } | null = null, appDb: ReturnType<typeof dbAs>["db"];
  beforeAll(async () => { const o = await owner(); await roleFromScripts(o, role, ["app"]); const d = dbAs(role); pool = d.pool; appDb = d.db; });
  afterAll(async () => { await pool?.end(); await dropRoles(await owner(), [role]); });
  it("any administrator reaches THE sealed key only through the door; a trader gets nothing; nobody reads another user's credential rows directly; only the owner changes the policy", async () => {
    const asU = <T,>(u: U, fn: () => Promise<T>) => runWithSessionCredential(u.token, fn);
    const g = await asU(ADM2, () => aiGatewayConnections(appDb, ADM2.id)); expect(g).toHaveLength(1); expect(g[0]).toMatchObject({ instanceId: connId, ownerId: OWN.id, adminState: "ENABLED" }); expect(g[0]!.envelope).not.toContain(KEY);
    expect(await asU(TR, () => aiGatewayConnections(appDb, TR.id))).toHaveLength(0);
    const direct = await asU(ADM2, () => withUser(appDb, ADM2.id, async (tx) => (tx.execute(sql`select count(*)::int n from integration_credentials where instance_id = ${connId}::uuid`) as Promise<{ rows: unknown[] }>).then((r) => r.rows)));
    expect(direct).toEqual([{ n: 0 }]);
    const p = (await getAiBudgetPolicy(db, OWN.id))!; await expect(asU(ADM2, () => updateAiBudgetPolicy(appDb, ADM2.id, p.version, { ...p }))).rejects.toThrow();
    expect(await asU(OWN, () => updateAiBudgetPolicy(appDb, OWN.id, p.version, { ...p }))).toMatchObject({ version: p.version + 1 });
    expect(await asU(TR, () => aiSpendSummary(appDb, TR.id))).toMatchObject({ monthCommittedUsd: 0, monthRuns: 0 });
  });
  it("the WHOLE router works under the runtime role: a routed task succeeds end to end with every grant it needs (discovery, reservation, settlement, usage, audit)", async () => {
    const svc = new AiService({ db: appDb as never, cipher, env: {}, fetch: fetchFake, liveRate: { max: 500, windowMs: 60_000 }, sleep: async () => undefined });
    await route("SENTIMENT", { primary: ref(M.flash), monthlyBudgetUsd: 100 }); // (a database reused across runs may already hold this month's sentiment spend)
    const r = await runWithSessionCredential(OWN.token, () => svc.run(OWN.id, "SENTIMENT", { idempotencyKey: key(), input: "RBI cut rates" })); expect(r.run, JSON.stringify(r.run.attempts) + r.run.errorCode).toMatchObject({ status: "SUCCEEDED", costClass: "ACTUAL" });
    expect(await runWithSessionCredential(OWN.token, () => svc.refreshPlatformCatalogue(OWN.id))).toMatchObject({ complete: true });
    expect((await runWithSessionCredential(ADM2.token, () => svc.analytics(ADM2.id, {}))).totals.requests).toBeGreaterThan(0); await route("SENTIMENT", { primary: ref(M.flash), monthlyBudgetUsd: 100 });
  });
});

// ==================================================================================================================================================================================================
// D50 "TWINS internal AI budget management" (migration 0078): TWINS, not OpenRouter, owns the budget. Section 8 of the directive: monthly reset, budget exhaustion, 70% / 90% alerts, concurrent
// requests, failed requests, retry accounting, provider timeout, actual versus estimated cost, model fallback, admin permissions, budget override, direct API bypass attempts.
// ==================================================================================================================================================================================================
describe("D50: TWINS owns the AI budget", () => {
  const overview = async () => (await call("GET", "/admin/ai/overview", OWN.token)).json() as { budget: { state: string; hardLimitUsd: number; overrideUsd: number | null }; alerts: Array<{ code: string; level: string }>; policy: { version: number; paused: boolean; pausedAt: string | null } };
  const version = async () => (await policy())["version"] as number;
  /** A monthly hard limit at `usd` (daily and weekly as large, so the MONTH binds); request ceilings unchanged. */
  const hardAt = (usd: number) => setPolicy({ monthlyTotalUsd: ceil4(usd), hardLimitPct: 100, weeklyTargetUsd: ceil4(usd), dailyTargetUsd: ceil4(usd), defaultRequestUsd: 0.02, complexRequestUsd: 0.05, maxConcurrent: 20, warnPct: 70, criticalPct: 90 });
  const thresholdAudits = async (level: string) => (await q<{ n: number }>("select count(*)::int n from audit_events where event_type = 'AI_BUDGET_THRESHOLD' and metadata->>'month' = to_char(now() at time zone 'UTC', 'YYYY-MM') and metadata->>'level' = $1", [level]))[0]!.n;
  const reservationOf = async (runId: string) => (await q<{ state: string; reserved_usd: string; actual_usd: string | null; estimated_usd: string | null; uncertain_usd: string; agent: string | null; committed: string }>("select state, reserved_usd::text, actual_usd::text, estimated_usd::text, uncertain_usd::text, agent, public.twins_ai_committed(r)::text committed from ai_budget_reservations r where run_id = $1", [runId]))[0];
  const usageOf = async (runId: string) => q<{ model: string; route_role: string; attempt: number; outcome: string; cost_usd: string; agent: string | null; cached_tokens: number | null; provider_request_id: string | null }>("select model, route_role, attempt, outcome, cost_usd::text, agent, cached_tokens, provider_request_id from ai_usage_records where run_id = $1 order by occurred_at, attempt", [runId]);
  beforeAll(async () => {
    // a known amount of spend this month (synthetic, settled), so thresholds can be placed exactly: $1.00, as the AI workspace
    const r = await startAiRun(db, OWN.id, { task: "MARKET_COMMENTARY", idempotencyKey: key(), inputSha256: "e".repeat(64), inputChars: 3, evidenceRefs: [], agent: "workspace" });
    await q("insert into ai_budget_reservations (run_id, user_id, reserved_usd, state, actual_usd, settled_at, task, agent) values ($1, $2, 1, 'SETTLED', 1, now(), 'MARKET_COMMENTARY', 'workspace')", [r.run.id, OWN.id]);
    await setPolicy(ROOMY); await route("SENTIMENT", { primary: ref(M.flash), fallback: null, escalation: null, monthlyBudgetUsd: 100 });
  });
  beforeEach(() => { delete net.mode[M.flash]; delete net.mode[M.qwen]; net.cost = 0.0001; net.genPending = false; }); // one test's fake state never leaks into the next
  afterAll(async () => {
    const p = await policy(); if (p["paused"]) await call("POST", "/admin/ai/pause", OWN.token, { version: p["version"], paused: false });
    if ((await policy())["overrideUsd"] !== null) await call("POST", "/admin/ai/override", OWN.token, { version: await version(), clear: true });
    await call("POST", "/admin/ai/agent-budgets", OWN.token, { agent: "workspace", enabled: true, monthlyBudgetUsd: null }); delete net.mode[M.flash]; delete net.mode[M.qwen]; net.cost = 0.0001; net.genPending = false;
    await setPolicy(ROOMY);
  });

  it("the defaults are TWINS's: $10 a month, warning 70%, critical 90%, hard limit 100%, calendar month (UTC), USD; no OpenRouter key limit is part of the policy", async () => {
    const fresh = (await q<Record<string, unknown>>("select column_default from information_schema.columns where table_name = 'ai_budget_policy' and column_name in ('monthly_total_usd', 'warn_pct', 'critical_pct', 'hard_limit_pct', 'reset_period', 'currency') order by column_name")).map((r) => String(r["column_default"]));
    expect(fresh).toEqual(["90", "'USD'::text", "100", "10", "'CALENDAR_MONTH'::text", "70"]); // critical_pct, currency, hard_limit_pct, monthly_total_usd, reset_period, warn_pct
    const p = await policy(); expect(p).toMatchObject({ resetPeriod: "CALENDAR_MONTH", currency: "USD" }); expect(p).not.toHaveProperty("providerKeyLimitUsd"); expect(p).not.toHaveProperty("monthlyInferenceUsd");
    net.keyAnswer = { usage: 0, limit: null, limit_reset: null, usage_monthly: 0 }; // no provider-side limit at all: not an error
    const k = await call("POST", "/admin/ai/gateway/check-key", OWN.token, {}); expect(k.statusCode).toBe(200); expect(k.json().key).toMatchObject({ accepted: true, limitUsd: null, limitReset: null });
    expect((await overview()).alerts.map((a) => a.code).filter((c) => /KEY|LIMIT/.test(c))).toEqual([]);
    net.keyAnswer = { usage: 0.4, limit: 9, limit_reset: "monthly", usage_monthly: 0.4 };
  });

  it("70% and 90% alerts: the state and the alert follow the month's hard limit, each crossing is audited ONCE a month; from the critical level on, quality escalation to the more capable model is skipped", async () => {
    await route("SENTIMENT", { primary: ref(M.flash), fallback: null, escalation: ref(M.pro), monthlyBudgetUsd: 100 });
    // below the warning level, a weak answer IS escalated (the budget permits it)
    let s = (await aiSpendSummary(db, OWN.id)).monthCommittedUsd; await hardAt(s / 0.5);
    expect((await overview()).budget.state).toBe("OK"); net.mode[M.flash] = "invalid";
    let b = posts(), r = (await run("SENTIMENT")).json(); expect(r.run.quality.escalation).not.toBeNull(); expect(posts() - b).toBe(2);
    // 75% of the limit: WARNING, audited once
    s = (await aiSpendSummary(db, OWN.id)).monthCommittedUsd; await hardAt(s / 0.75);
    const w = await overview(); expect(w.budget.state).toBe("WARNING"); expect(w.alerts.map((a) => a.code)).toContain("BUDGET_MONTHLY_WARNING");
    await overview(); expect(await thresholdAudits("70")).toBe(1);
    // 92% of the limit: CRITICAL, audited once; a weak answer is NOT escalated (recorded), only the primary call is made
    s = (await aiSpendSummary(db, OWN.id)).monthCommittedUsd; await hardAt(s / 0.92);
    const c = await overview(); expect(c.budget.state).toBe("CRITICAL"); expect(c.alerts.find((a) => a.code === "BUDGET_MONTHLY_CRITICAL")).toMatchObject({ level: "WARN" });
    await overview(); expect(await thresholdAudits("90")).toBe(1);
    b = posts(); r = (await run("SENTIMENT")).json(); expect(r.run.quality).toMatchObject({ escalationSkipped: "BUDGET_CRITICAL", escalation: null }); expect(r.escalation).toBeNull(); expect(posts() - b).toBe(1);
    delete net.mode[M.flash]; await setPolicy(ROOMY); await route("SENTIMENT", { primary: ref(M.flash), fallback: null, escalation: null, monthlyBudgetUsd: 100 });
  });

  it("budget exhaustion: every new request is blocked before any call, the administrator sees a STOP alert, no other paid model is tried; deterministic readings keep working", async () => {
    await route("SENTIMENT", { primary: ref(M.flash), fallback: ref(M.qwen), escalation: null, monthlyBudgetUsd: 100 });
    await hardAt((await aiSpendSummary(db, OWN.id)).monthCommittedUsd); // nothing left this month
    const o = await overview(); expect(o.budget.state).toBe("EXHAUSTED"); expect(o.alerts.find((a) => a.code === "BUDGET_MONTHLY_EXHAUSTED")).toMatchObject({ level: "STOP" }); expect(await thresholdAudits("100")).toBe(1);
    const b = posts(), r = (await run("SENTIMENT")).json().run; expect(r).toMatchObject({ status: "BLOCKED", errorCode: "BUDGET_MONTHLY" }); expect(posts()).toBe(b); // neither the primary nor the fallback
    expect((await usageOf(r.id)).map((u) => [u.outcome, u.agent])).toEqual([["BUDGET_BLOCKED", "workspace"]]);
    // the deterministic Telegram reading is unaffected by AI being blocked
    const a = await call("POST", "/admin/ai/agents/run", OWN.token, { agent: "telegram-extraction", idempotencyKey: key(), text: "BUY RELIANCE @ 2500 SL 2450 TGT 2600" });
    expect(a.json()).toMatchObject({ run: { status: "BLOCKED" }, deterministic: { kind: "SIGNAL", instrument: "RELIANCE", stopLoss: 2450 } }); expect(posts()).toBe(b);
    await setPolicy(ROOMY);
  });

  it("budget override: extra USD for THIS calendar month only lets requests through again; one for another month never counts; only the platform owner sets it; audited and kept in the budget history", async () => {
    await route("SENTIMENT", { primary: ref(M.flash), fallback: null, escalation: null, monthlyBudgetUsd: 100 });
    await setPolicy(monthOnlyAt((await aiSpendSummary(db, OWN.id)).monthCommittedUsd)); // nothing left this month; the week and the day keep room, so only the override decides
    expect((await run("SENTIMENT")).json().run).toMatchObject({ status: "BLOCKED", errorCode: "BUDGET_MONTHLY" });
    expect((await call("POST", "/admin/ai/override", ADM2.token, { version: await version(), usd: 0.05, reason: "second admin tries" })).statusCode).toBe(403);
    expect((await call("POST", "/admin/ai/override", TR.token, { version: await version(), usd: 0.05, reason: "trader tries" })).statusCode).toBeGreaterThanOrEqual(403);
    expect((await call("POST", "/admin/ai/override", OWN.token, { version: await version(), usd: 0.05 })).statusCode).toBe(422); // a reason is required
    const set = await call("POST", "/admin/ai/override", OWN.token, { version: await version(), usd: 0.05, reason: "month-end research burst" }); expect(set.statusCode, set.body).toBe(200);
    expect(set.json().policy).toMatchObject({ overrideUsd: 0.05, overrideMonth: `${new Date().toISOString().slice(0, 7)}-01`, overrideReason: "month-end research burst" });
    const o = await overview(); expect(o.budget.overrideUsd).toBe(0.05); expect(o.alerts.map((a) => a.code)).toContain("BUDGET_OVERRIDE_ACTIVE"); expect(o.budget.state).not.toBe("EXHAUSTED");
    expect((await run("SENTIMENT")).json().run).toMatchObject({ status: "SUCCEEDED" });
    // the same override recorded for LAST month does not count this month (the database decides by calendar month)
    const lastMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
    expect(await setAiOverride(db, OWN.id, await version(), { usd: 0.05, month: lastMonth, reason: "an old override" })).toMatchObject({ overrideMonth: lastMonth });
    expect((await overview()).budget.overrideUsd).toBeNull(); expect((await run("SENTIMENT")).json().run).toMatchObject({ status: "BLOCKED", errorCode: "BUDGET_MONTHLY" });
    expect(await why(setAiOverride(db, ADM2.id, await version(), { usd: 1, month: lastMonth, reason: "guard test" }))).toMatch(/only the platform owner changes the AI budget policy/);
    expect((await call("POST", "/admin/ai/override", OWN.token, { version: await version(), clear: true })).json().policy.overrideUsd).toBeNull();
    expect((await q<{ e: string }>("select event_type e from audit_events where actor_id = $1 and event_type like 'AI_BUDGET_OVERRIDE%' order by created_at desc limit 2", [OWN.id])).map((x) => x.e)).toEqual(["AI_BUDGET_OVERRIDE_CLEARED", "AI_BUDGET_OVERRIDE_SET"]);
    const h = (await call("GET", "/admin/ai/history", ADM2.token)).json(); expect(h.versions.some((v: { values: Record<string, unknown> }) => v.values["override_usd"] === 0.05)).toBe(true);
    await setPolicy(ROOMY);
  });

  it("pause and resume: paused, every request is refused inside the database before any call (STOP alert); only the platform owner pauses or resumes, with a reason; resuming restores AI", async () => {
    await route("SENTIMENT", { primary: ref(M.flash), fallback: null, escalation: null, monthlyBudgetUsd: 100 });
    expect((await call("POST", "/admin/ai/pause", OWN.token, { version: await version(), paused: true })).statusCode).toBe(422); // a reason is required
    expect((await call("POST", "/admin/ai/pause", ADM2.token, { version: await version(), paused: true, reason: "not mine" })).statusCode).toBe(403);
    expect(await why(setAiPaused(db, ADM2.id, await version(), true, "guard test"))).toMatch(/only the platform owner changes the AI budget policy/);
    const p = await call("POST", "/admin/ai/pause", OWN.token, { version: await version(), paused: true, reason: "provider incident" }); expect(p.statusCode, p.body).toBe(200); expect(p.json().policy).toMatchObject({ paused: true, pausedReason: "provider incident", pausedBy: OWN.id.slice(0, 8) });
    const o = await overview(); expect(o.budget.state).toBe("PAUSED"); expect(o.alerts.find((a) => a.code === "AI_PAUSED")).toMatchObject({ level: "STOP" });
    const b = posts(); expect((await run("SENTIMENT")).json().run).toMatchObject({ status: "BLOCKED", errorCode: "BUDGET_PAUSED" });
    expect((await call("POST", "/admin/ai/agents/run", OWN.token, { agent: "admin-assistant", idempotencyKey: key(), text: "how do I connect OpenRouter?" })).json().run).toMatchObject({ status: "BLOCKED", errorCode: "BUDGET_PAUSED" }); expect(posts()).toBe(b);
    const r = await call("POST", "/admin/ai/pause", OWN.token, { version: await version(), paused: false }); expect(r.json().policy).toMatchObject({ paused: false, pausedReason: null, pausedAt: null });
    expect((await run("SENTIMENT")).json().run).toMatchObject({ status: "SUCCEEDED" }); expect(posts()).toBe(b + 1);
    expect((await q<{ e: string }>("select event_type e from audit_events where actor_id = $1 and event_type in ('AI_PAUSED', 'AI_RESUMED') order by created_at desc limit 2", [OWN.id])).map((x) => x.e)).toEqual(["AI_RESUMED", "AI_PAUSED"]);
  });

  it("per-agent budgets: every request names its agent; a switched-off agent, an agent over its own cap and an unknown agent are refused before any call; only the platform owner changes them", async () => {
    await route("SENTIMENT", { primary: ref(M.flash), fallback: null, escalation: null, monthlyBudgetUsd: 100 });
    const list = (await call("GET", "/admin/ai/agent-budgets", ADM2.token)).json(); expect(list.canEdit).toBe(false); expect(list.agents.map((a: { agent: string }) => a.agent)).toEqual(expect.arrayContaining(["workspace", "telegram-extraction", "integration-expert", "admin-assistant"])); expect(list.agents).toHaveLength(13);
    expect((await call("POST", "/admin/ai/agent-budgets", ADM2.token, { agent: "workspace", enabled: false })).statusCode).toBe(403);
    expect(await why(updateAiAgentBudget(db, ADM2.id, "workspace", { enabled: false, monthlyBudgetUsd: null }))).toMatch(/only the platform owner changes agent budgets/);
    const b = posts();
    expect((await call("POST", "/admin/ai/agent-budgets", OWN.token, { agent: "workspace", enabled: false })).json().agent).toMatchObject({ agent: "workspace", enabled: false });
    expect((await run("SENTIMENT")).json().run).toMatchObject({ status: "BLOCKED", errorCode: "BUDGET_AGENT_DISABLED" });
    expect((await call("POST", "/admin/ai/agent-budgets", OWN.token, { agent: "workspace", enabled: true, monthlyBudgetUsd: 0 })).statusCode).toBe(200);
    expect((await run("SENTIMENT")).json().run).toMatchObject({ status: "BLOCKED", errorCode: "BUDGET_AGENT" }); expect(posts()).toBe(b);
    expect((await call("POST", "/admin/ai/agent-budgets", OWN.token, { agent: "workspace", enabled: true, monthlyBudgetUsd: null })).statusCode).toBe(200);
    const ok = (await run("SENTIMENT")).json().run; expect(ok.status).toBe("SUCCEEDED"); expect((await reservationOf(ok.id))!.agent).toBe("workspace"); expect((await usageOf(ok.id)).map((u) => u.agent)).toEqual(["workspace"]);
    const ghost = await startAiRun(db, OWN.id, { task: "SENTIMENT", idempotencyKey: key(), inputSha256: "f".repeat(64), inputChars: 3, evidenceRefs: [], agent: "made-up-module" });
    expect(await reserveAiBudgetPolicy(db, OWN.id, ghost.run.id, 0.001, 0.001)).toBe("AGENT_UNKNOWN");
    const noAgent = await startAiRun(db, OWN.id, { task: "SENTIMENT", idempotencyKey: key(), inputSha256: "f".repeat(64), inputChars: 3, evidenceRefs: [] });
    expect(await reserveAiBudgetPolicy(db, OWN.id, noAgent.run.id, 0.001, 0.001)).toBe("AGENT_UNKNOWN"); // no untracked AI requests
    const spend = (await call("GET", "/admin/ai/agent-budgets", OWN.token)).json().agents.find((a: { agent: string }) => a.agent === "workspace"); expect(spend.monthCommittedUsd).toBeGreaterThan(1); expect(spend.runs).toBeGreaterThan(0);
  });

  it("retry accounting, failed requests and a provider timeout: one reservation per run, one billing row per attempt (a duplicate is refused), a failure costs nothing unless it may have been billed", async () => {
    await route("SENTIMENT", { primary: ref(M.flash), fallback: ref(M.qwen), escalation: null, monthlyBudgetUsd: 100 });
    // a rate limit is retried ONCE on the same model: two billing rows (attempt 1 refused, attempt 2 answered), one reservation settled ONCE at OpenRouter's cost
    seen429.delete(M.flash); net.mode[M.flash] = "429once";
    let r = (await run("SENTIMENT")).json().run; expect(r).toMatchObject({ status: "SUCCEEDED", model: M.flash, costClass: "ACTUAL" });
    expect((await usageOf(r.id)).map((u) => [u.model, u.route_role, u.attempt, u.outcome])).toEqual([[M.flash, "PRIMARY", 1, "RATE_LIMITED"], [M.flash, "PRIMARY", 2, "OK"]]);
    expect(await reservationOf(r.id)).toMatchObject({ state: "SETTLED", actual_usd: "0.00010000", uncertain_usd: "0.00000000", committed: "0.00010000" });
    expect(await why(q("insert into ai_usage_records (id, user_id, occurred_at, task, provider, model, prompt_id, prompt_version, prompt_sha256, input_tokens, output_tokens, cost_usd, latency_ms, attempt, outcome, request_id, gateway_version, run_id, route_role) select gen_random_uuid(), user_id, now(), task, provider, model, prompt_id, prompt_version, prompt_sha256, 1, 1, 0.5, 1, attempt, 'OK', request_id, gateway_version, run_id, route_role from ai_usage_records where run_id = $1 and attempt = 2", [r.id]))).toMatch(/ai_usage_records_attempt_uniq/);
    // the primary is down and refused the work (503, not billed): the approved fallback answers; the failed attempt costs 0 and nothing stays uncertain
    net.mode[M.flash] = "503"; r = (await run("SENTIMENT")).json().run; expect(r).toMatchObject({ status: "SUCCEEDED", model: M.qwen });
    expect((await usageOf(r.id)).map((u) => [u.model, u.route_role, u.outcome])).toEqual([[M.flash, "PRIMARY", "PROVIDER_ERROR"], [M.qwen, "FALLBACK", "OK"]]); expect((await usageOf(r.id))[0]!.cost_usd).toBe("0.00000000");
    expect(await reservationOf(r.id)).toMatchObject({ state: "SETTLED", uncertain_usd: "0.00000000" });
    // a TIMEOUT may have been billed: the fallback answers and the primary's worst case stays counted as UNCERTAIN (never silently dropped)
    net.mode[M.flash] = "timeout"; r = (await run("SENTIMENT")).json().run; expect(r).toMatchObject({ status: "SUCCEEDED", model: M.qwen }); expect(r.attempts[0]).toMatchObject({ model: M.flash, outcome: "UNCERTAIN", code: "TIMEOUT" });
    const t = (await reservationOf(r.id))!; expect(Number(t.uncertain_usd)).toBeGreaterThan(0); expect(Number(t.committed)).toBeCloseTo(Number(t.actual_usd) + Number(t.uncertain_usd), 8);
    // both refuse the work (503): the run fails, the whole reservation is RELEASED and nothing is counted
    net.mode[M.flash] = "503"; net.mode[M.qwen] = "503"; r = (await run("SENTIMENT")).json().run; expect(r).toMatchObject({ status: "FAILED" }); expect(await reservationOf(r.id)).toMatchObject({ state: "RELEASED", committed: "0" });
    delete net.mode[M.flash]; delete net.mode[M.qwen];
  });

  it("actual versus estimated: a cost OpenRouter did not report is ESTIMATED; checking with OpenRouter (GET /generation) replaces it ONCE with the actual figure, which then counts instead of the estimate, never in addition", async () => {
    await route("SENTIMENT", { primary: ref(M.flash), fallback: null, escalation: null, monthlyBudgetUsd: 100 });
    net.cost = null; net.genCost = 0.00042; const r = (await run("SENTIMENT")).json().run; net.cost = 0.0001;
    expect(r).toMatchObject({ status: "SUCCEEDED", costClass: "ESTIMATED", actualCostUsd: null }); const est = Number(r.estimatedCostUsd); expect(est).toBeGreaterThan(0);
    const u = (await usageOf(r.id))[0]!; expect(u.provider_request_id).toMatch(/^gen-/); expect(u.cached_tokens).toBe(12);
    expect(await reservationOf(r.id)).toMatchObject({ state: "SETTLED", actual_usd: null });
    // OpenRouter has not published the generation yet: left for the next check
    net.genPending = true; let c = (await call("POST", "/admin/ai/reconcile", ADM2.token, {})).json(); expect(c.reconciled).toBe(0); expect(c.pending).toBeGreaterThan(0); net.genPending = false;
    const g0 = net.calls.filter((x) => x.path === "/api/v1/generation").length;
    c = (await call("POST", "/admin/ai/reconcile", ADM2.token, {})).json(); expect(c.reconciled).toBeGreaterThanOrEqual(1);
    const gen = net.calls.filter((x) => x.path === "/api/v1/generation").slice(g0); expect(gen.every((x) => x.auth === `Bearer ${KEY}`)).toBe(true); // the key travels only in the Authorization header
    expect(await reservationOf(r.id)).toMatchObject({ state: "SETTLED", actual_usd: "0.00042000", committed: "0.00042000" }); // the actual REPLACES the estimate in the total
    expect((await q<{ actual: string; estimated: string; generation: string }>("select actual_usd::text actual, estimated_usd::text estimated, generation_id generation from ai_cost_reconciliations where run_id = $1", [r.id]))[0]).toMatchObject({ actual: "0.00042000", generation: u.provider_request_id });
    const req = (await call("GET", "/admin/ai/requests?limit=50&failures=false", OWN.token)).json().requests.find((x: { runId: string }) => x.runId === r.id); expect(req).toMatchObject({ costClass: "ACTUAL", providerCostUsd: 0.00042, cachedTokens: 12, agent: "workspace" });
    expect((await aiReconcileCandidates(db, OWN.id, 100)).map((x) => x.runId)).not.toContain(r.id); // once only
    expect(await aiReconcileActual(db, OWN.id, r.id, u.provider_request_id!, 0.9, null)).toBe("ALREADY");
    const other = (await run("SENTIMENT")).json().run; expect(await aiReconcileActual(db, OWN.id, other.id, u.provider_request_id!, 0.0001, null)).toBe("NOT_RECONCILABLE"); // another run's generation id, or an ACTUAL settlement
  });

  it("concurrent requests through the whole router never overspend: eight requests racing for headroom that fits exactly three -> exactly three are sent; the month's total stays within the hard limit", async () => {
    await route("SENTIMENT", { primary: ref(M.flash), fallback: null, escalation: null, monthlyBudgetUsd: 100 });
    const probe = (await run("SENTIMENT", "RBI holds rates")).json().run, W = Number((await reservationOf(probe.id))!.reserved_usd); expect(W).toBeGreaterThan(0);
    const s = (await aiSpendSummary(db, OWN.id)).monthCommittedUsd, hard = ceil4(s + 3.5 * W); await hardAt(hard);
    net.mode[M.flash] = "slow"; const b = posts();
    const out = await Promise.all(Array.from({ length: 8 }, () => run("SENTIMENT", "RBI holds rates").then((x) => x.json().run as { status: string; errorCode: string | null })));
    delete net.mode[M.flash];
    expect(out.filter((x) => x.status === "SUCCEEDED")).toHaveLength(3); expect(out.filter((x) => x.errorCode === "BUDGET_MONTHLY")).toHaveLength(5); expect(posts() - b).toBe(3);
    expect((await aiSpendSummary(db, OWN.id)).monthCommittedUsd).toBeLessThanOrEqual(hard + 1e-9);
    await setPolicy(ROOMY);
  });

  it("monthly reset: spend of an earlier calendar month (UTC) never counts against this month; the budget history keeps every month and every policy version", async () => {
    const before = (await aiSpendSummary(db, OWN.id)).monthCommittedUsd;
    const r = await startAiRun(db, OWN.id, { task: "MARKET_COMMENTARY", idempotencyKey: key(), inputSha256: "e".repeat(64), inputChars: 3, evidenceRefs: [], agent: "workspace" });
    await q(`insert into ai_budget_reservations (run_id, user_id, reserved_usd, state, actual_usd, settled_at, created_at, task, agent) values ($1, $2, 5, 'SETTLED', 5, now(), ${justBefore("month", "1 second")}, 'MARKET_COMMENTARY', 'workspace')`, [r.run.id, OWN.id]);
    expect((await aiSpendSummary(db, OWN.id)).monthCommittedUsd).toBeCloseTo(before, 8);
    const h = (await call("GET", "/admin/ai/history?months=3", ADM2.token)).json();
    const lastMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
    expect(h.months.find((m: { month: string }) => m.month === lastMonth).committedUsd).toBeGreaterThanOrEqual(5); expect(h.months[0].month).toBe(`${new Date().toISOString().slice(0, 7)}-01`);
    expect(h.versions[0].version).toBe(await version()); expect(h.versions.length).toBeGreaterThan(3);
    expect((await call("GET", "/admin/ai/history", TR.token)).statusCode).toBeGreaterThanOrEqual(403);
  });

  it("per-agent budgets are ISOLATED: an agent at its own cap is refused while another agent keeps working; spend is attributed to each agent separately", async () => {
    await route("SENTIMENT", { primary: ref(M.flash), fallback: null, escalation: null, monthlyBudgetUsd: 100 }); await route("GENERAL_ASSISTANT", { primary: ref(M.flash), fallback: null, escalation: null, monthlyBudgetUsd: 100 });
    const spend = async () => Object.fromEntries(((await call("GET", "/admin/ai/agent-budgets", OWN.token)).json().agents as Array<{ agent: string; monthCommittedUsd: number }>).map((a) => [a.agent, a.monthCommittedUsd]));
    const s0 = await spend(); const floor4 = (n: number) => Math.floor(n * 1e4) / 1e4;
    expect((await call("POST", "/admin/ai/agent-budgets", OWN.token, { agent: "workspace", enabled: true, monthlyBudgetUsd: floor4(s0["workspace"]!) })).statusCode).toBe(200); // the workspace is at its cap
    expect((await call("POST", "/admin/ai/agent-budgets", OWN.token, { agent: "admin-assistant", enabled: true, monthlyBudgetUsd: floor4(s0["admin-assistant"] ?? 0) + 0.05 })).statusCode).toBe(200);
    const b = posts();
    expect((await run("SENTIMENT")).json().run).toMatchObject({ status: "BLOCKED", errorCode: "BUDGET_AGENT" }); expect(posts()).toBe(b);
    net.reply[M.flash] = JSON.stringify({ answer: "Open Integrations, choose OpenRouter and press Test connection." });
    const a = await call("POST", "/admin/ai/agents/run", OWN.token, { agent: "admin-assistant", idempotencyKey: key(), text: "how do I test OpenRouter?" }); delete net.reply[M.flash];
    expect(a.json().run).toMatchObject({ status: "SUCCEEDED" }); expect(posts()).toBe(b + 1);
    const s1 = await spend(); expect(s1["workspace"]).toBeCloseTo(s0["workspace"]!, 8); expect(s1["admin-assistant"]!).toBeGreaterThan(s0["admin-assistant"] ?? 0);
    expect((await reservationOf(a.json().run.id))!.agent).toBe("admin-assistant");
    for (const agent of ["workspace", "admin-assistant"]) expect((await call("POST", "/admin/ai/agent-budgets", OWN.token, { agent, enabled: true, monthlyBudgetUsd: null })).statusCode).toBe(200);
  });

  it("concurrent settlement and reconciliation: racing settlements of one reservation settle it ONCE; racing reconciliations record ONE actual; the total counts it once", async () => {
    const r = await startAiRun(db, OWN.id, { task: "MARKET_COMMENTARY", idempotencyKey: key(), inputSha256: "f".repeat(64), inputChars: 3, evidenceRefs: [], agent: "workspace" });
    expect(await reserveAiBudgetPolicy(db, OWN.id, r.run.id, 0.004, 0.004)).toBe("RESERVED");
    const settled = await Promise.all([0.001, 0.002, 0.003, 0.0015, 0.0025].map((x) => settleAiBudget(db, OWN.id, r.run.id, { actualUsd: x, estimatedUsd: null, uncertainUsd: 0, release: false })));
    expect(settled.filter((x) => x === "SETTLED")).toHaveLength(1); expect(settled.filter((x) => x === "NOOP")).toHaveLength(4);
    const after = (await reservationOf(r.run.id))!; expect(after.state).toBe("SETTLED"); expect(Number(after.committed)).toBe(Number(after.actual_usd));
    // an ESTIMATED run, then six reconciliations racing with different amounts: one wins, the others see ALREADY; the ledger holds one row; the total counts the winner once
    await route("SENTIMENT", { primary: ref(M.flash), fallback: null, escalation: null, monthlyBudgetUsd: 100 }); net.cost = null;
    const e = (await run("SENTIMENT")).json().run; net.cost = 0.0001; expect(e.costClass).toBe("ESTIMATED"); const gen = (await usageOf(e.id))[0]!.provider_request_id!;
    const out = await Promise.all([0.0003, 0.0004, 0.0005, 0.0006, 0.0007, 0.0008].map((x) => aiReconcileActual(db, OWN.id, e.id, gen, x, 3)));
    expect(out.filter((x) => x === "RECONCILED")).toHaveLength(1); expect(out.filter((x) => x === "ALREADY")).toHaveLength(5);
    const led = await q<{ actual: string }>("select actual_usd::text actual from ai_cost_reconciliations where run_id = $1", [e.id]); expect(led).toHaveLength(1);
    expect((await reservationOf(e.id))!).toMatchObject({ actual_usd: led[0]!.actual, committed: led[0]!.actual });
    expect(await why(q("update ai_cost_reconciliations set actual_usd = 0 where run_id = $1", [e.id]))).toMatch(/append-only/); // even the database owner cannot rewrite the ledger
  });

  it("every D50 change is the platform owner's: through the API another administrator and a trader are refused on every write, an anonymous caller is unauthenticated; administrators read; nothing changed", async () => {
    const v = await version(), before = JSON.stringify(await policy()), writes: Array<[string, Record<string, unknown>]> = [["/admin/ai/policy", { version: v, monthlyTotalUsd: 1 }], ["/admin/ai/pause", { version: v, paused: true, reason: "not mine to pause" }], ["/admin/ai/override", { version: v, usd: 100, reason: "not mine to raise" }], ["/admin/ai/agent-budgets", { agent: "workspace", enabled: false }], ["/admin/ai/routes", { task: "SENTIMENT", enabled: false }], ["/admin/ai/models/approval", { provider: "openrouter", model: M.lite, approval: "APPROVED" }], ["/admin/ai/routes/apply-recommended", { tasks: ["SENTIMENT"], enable: true }]];
    for (const [path, body] of writes) {
      expect((await call("POST", path, ADM2.token, body)).statusCode, `admin ${path}`).toBe(403);
      expect((await call("POST", path, TR.token, body)).statusCode, `trader ${path}`).toBeGreaterThanOrEqual(403);
      expect((await call("POST", path, undefined, body)).statusCode, `anonymous ${path}`).toBe(401);
    }
    expect(JSON.stringify(await policy())).toBe(before); expect((await call("GET", "/admin/ai/agent-budgets", OWN.token)).json().agents.find((a: { agent: string }) => a.agent === "workspace").enabled).toBe(true);
    for (const path of ["/admin/ai/overview", "/admin/ai/policy", "/admin/ai/history", "/admin/ai/agent-budgets", "/admin/ai/analytics", "/admin/ai/requests"]) { expect((await call("GET", path, ADM2.token)).statusCode, `admin reads ${path}`).toBe(200); expect((await call("GET", path, TR.token)).statusCode, `trader ${path}`).toBeGreaterThanOrEqual(403); }
    expect((await call("GET", "/admin/ai/overview", ADM2.token)).json().canEdit).toBe(false);
  });

  it("budget history is preserved: every policy version is kept immutable (not even the database owner can rewrite it), in order, and spend of past months stays readable", async () => {
    const v0 = await version(); await setPolicy({ dailyTargetUsd: 9000 }); await setPolicy({ dailyTargetUsd: 8999 });
    const rows = await q<{ version: number; d: string }>("select version, snapshot->>'daily_target_usd' d from ai_budget_policy_history where version > $1 order by version", [v0]);
    expect(rows.map((x) => x.version)).toEqual([v0 + 1, v0 + 2]); expect(rows.map((x) => Number(x.d))).toEqual([9000, 8999]);
    expect(await why(q("update ai_budget_policy_history set snapshot = '{}'::jsonb where version = $1", [v0 + 1]))).toMatch(/append-only/);
    expect(await why(q("delete from ai_budget_policy_history where version = $1", [v0 + 1]))).toMatch(/append-only/);
    const h = (await call("GET", "/admin/ai/history?months=24", OWN.token)).json(); expect(h.versions[0].version).toBe(v0 + 2); expect(h.versions.map((x: { version: number }) => x.version)).toEqual([...h.versions.map((x: { version: number }) => x.version)].sort((a, b) => b - a));
    await setPolicy(ROOMY);
  });

  // D50 accounting policy at the month boundary (UTC calendar months). A request belongs to the month in which its budget was RESERVED (when it started); settling, failing, being released or
  // being reconciled later changes its AMOUNT in that month, never its month. One reservation = one month: nothing counts in two months. The tests place reservations in the last minute of the
  // previous month, or just before the current calendar week when that week began last month (justBefore; the database's own clock decides the months) and then settle / release / reconcile them now, in the current month.
  describe("D50: month boundaries (a request counts in the month it was reserved in, once)", () => {
    const TRUE_PREV_LAST_MINUTE = "date_trunc('month', now() at time zone 'UTC') at time zone 'UTC' - interval '1 minute'", PREV_LAST_MINUTE = justBefore("month"); // the second is the first unless this calendar week began last month (see justBefore)
    const curMonth = `${new Date().toISOString().slice(0, 7)}-01`, prevMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
    /** Both months from the SAME door (budget history), plus the figure the current month's limits are checked against. */
    const totals = async () => { const h = (await call("GET", "/admin/ai/history?months=2", OWN.token)).json() as { months: Array<{ month: string; committedUsd: number }> };
      return { prev: h.months.find((m) => m.month === prevMonth)?.committedUsd ?? 0, cur: h.months.find((m) => m.month === curMonth)?.committedUsd ?? 0, enforcedCur: (await aiSpendSummary(db, OWN.id)).monthCommittedUsd }; };
    /** A run whose reservation was made in the last minute of the previous month (still RESERVED, i.e. in flight across the reset), as the workspace. */
    const lastMinuteReservation = async (usd: number, state: "RESERVED" | "SETTLED" = "RESERVED", estimated: number | null = null, at = PREV_LAST_MINUTE) => {
      const r = await startAiRun(db, OWN.id, { task: "MARKET_COMMENTARY", idempotencyKey: key(), inputSha256: "9".repeat(64), inputChars: 3, evidenceRefs: [], agent: "workspace" });
      await q(`insert into ai_budget_reservations (run_id, user_id, reserved_usd, state, estimated_usd, settled_at, created_at, task, agent) values ($1, $2, $3, $4, $5, ${state === "SETTLED" ? at : "null"}, ${at}, 'MARKET_COMMENTARY', 'workspace')`, [r.run.id, OWN.id, usd, state, estimated]);
      return r.run.id;
    };
    const monthOfRun = async (id: string) => (await q<{ m: string; settled: string | null }>("select to_char(created_at at time zone 'UTC', 'YYYY-MM-01') m, to_char(settled_at at time zone 'UTC', 'YYYY-MM-01') settled from ai_budget_reservations where run_id = $1", [id]))[0]!;
    afterAll(async () => { await setPolicy(ROOMY); });

    it("reserved on the last day of a month, settled in the next: the ACTUAL cost replaces the reservation in the OLD month; the new month is untouched", async () => {
      const t0 = await totals(), id = await lastMinuteReservation(0.004);
      const t1 = await totals(); expect(t1.prev - t0.prev).toBeCloseTo(0.004, 8); expect(t1.cur).toBeCloseTo(t0.cur, 8); expect(t1.enforcedCur).toBeCloseTo(t0.enforcedCur, 8); // while in flight: its worst case, in the old month
      expect(await settleAiBudget(db, OWN.id, id, { actualUsd: 0.0011, estimatedUsd: null, uncertainUsd: 0, release: false })).toBe("SETTLED");
      expect(await monthOfRun(id)).toEqual({ m: prevMonth, settled: curMonth }); // settled THIS month, accounted LAST month
      const t2 = await totals(); expect(t2.prev - t0.prev).toBeCloseTo(0.0011, 8); expect(t2.cur).toBeCloseTo(t0.cur, 8); expect(t2.enforcedCur).toBeCloseTo(t0.enforcedCur, 8);
    });

    it("outstanding reservations at the reset count only against the month they were made in: the new month's limit ignores them; released later, the old month gets them back", async () => {
      const id = await lastMinuteReservation(0.25, "RESERVED", null, TRUE_PREV_LAST_MINUTE), t0 = await totals(); // the real last minute (it is released below, so it leaves nothing in any week)
      // a new month's hard limit that only fits its own spend + $0.01: a request this month still fits, although last month holds an outstanding $0.25 reservation
      const room = ceil4(t0.enforcedCur + 0.01); await setPolicy({ monthlyTotalUsd: room, hardLimitPct: 100, weeklyTargetUsd: room, dailyTargetUsd: room, defaultRequestUsd: 0.005, complexRequestUsd: 0.005, maxConcurrent: 20 });
      const weekSpansReset = (await q<{ b: boolean }>("select date_trunc('week', now() at time zone 'UTC') < date_trunc('month', now() at time zone 'UTC') b"))[0]!.b; // a calendar week that began last month still counts last month's days (the weekly budget is the week's, by design)
      const now = await startAiRun(db, OWN.id, { task: "MARKET_COMMENTARY", idempotencyKey: key(), inputSha256: "9".repeat(64), inputChars: 3, evidenceRefs: [], agent: "workspace" });
      const got = await reserveAiBudgetPolicy(db, OWN.id, now.run.id, 0.005, 0.005); expect(got).toBe(weekSpansReset ? "WEEKLY" : "RESERVED"); expect(got).not.toBe("MONTHLY");
      if (got === "RESERVED") await settleAiBudget(db, OWN.id, now.run.id, { actualUsd: null, estimatedUsd: null, uncertainUsd: 0, release: true });
      await setPolicy(ROOMY);
      // the outstanding one fails without being billed (released now): last month's total drops by its worst case; this month is unchanged
      expect(await settleAiBudget(db, OWN.id, id, { actualUsd: null, estimatedUsd: null, uncertainUsd: 0, release: true })).toBe("RELEASED");
      const t1 = await totals(); expect(t0.prev - t1.prev).toBeCloseTo(0.25, 8); expect(t1.cur).toBeCloseTo(t0.cur, 8); expect(t1.enforcedCur).toBeCloseTo(t0.enforcedCur, 8);
    });

    it("a request that FAILS across the boundary: one that may have been billed keeps its worst case in the old month (uncertain); one that was not billed is released from the old month; the new month never sees either", async () => {
      const t0 = await totals(), maybe = await lastMinuteReservation(0.003), notBilled = await lastMinuteReservation(0.002);
      expect(await settleAiBudget(db, OWN.id, maybe, { actualUsd: null, estimatedUsd: null, uncertainUsd: 0.003, release: false })).toBe("SETTLED"); // a timeout: may have been billed
      expect(await settleAiBudget(db, OWN.id, notBilled, { actualUsd: null, estimatedUsd: null, uncertainUsd: 0, release: true })).toBe("RELEASED"); // a refusal: not billed
      const t1 = await totals(); expect(t1.prev - t0.prev).toBeCloseTo(0.003, 8); expect(t1.cur).toBeCloseTo(t0.cur, 8); expect(t1.enforcedCur).toBeCloseTo(t0.enforcedCur, 8);
      expect((await reservationOf(maybe))!).toMatchObject({ state: "SETTLED", uncertain_usd: "0.00300000", committed: "0.00300000" });
    });

    it("history stays with its period and nothing is counted twice: an estimate from last month reconciled THIS month replaces the estimate in LAST month; every reservation belongs to exactly one month", async () => {
      const t0 = await totals(), est = 0.0002, id = await lastMinuteReservation(0.004, "SETTLED", est), gen = `gen-boundary-${randomUUID()}`;
      await q("insert into ai_usage_records (id, user_id, occurred_at, task, provider, model, prompt_id, prompt_version, prompt_sha256, input_tokens, output_tokens, cost_usd, latency_ms, attempt, outcome, request_id, gateway_version, cost_class, run_id, route_role, failure_class, provider_request_id, agent) values ($1, $2, " + PREV_LAST_MINUTE + ", 'MARKET_COMMENTARY', 'openrouter', $3, 'sentiment', '1.1.0', $4, 300, 40, $5, 900, 1, 'OK', $6, 'openrouter-router-v2', 'ESTIMATED', $7, 'PRIMARY', 'NONE', $8, 'workspace')",
        [randomUUID(), OWN.id, M.flash, "b".repeat(64), est, id, id, gen]);
      const t1 = await totals(); expect(t1.prev - t0.prev).toBeCloseTo(est, 8);
      expect((await aiReconcileCandidates(db, OWN.id, 100)).map((c) => c.runId)).toContain(id); // last month's estimates are still reconcilable (62 days)
      expect(await aiReconcileActual(db, OWN.id, id, gen, 0.0009, 4)).toBe("RECONCILED"); // reconciled THIS month
      const t2 = await totals(); expect(t2.prev - t0.prev).toBeCloseTo(0.0009, 8); expect(t2.cur).toBeCloseTo(t0.cur, 8); expect(t2.enforcedCur).toBeCloseTo(t0.enforcedCur, 8); // the actual REPLACES the estimate, in the old month
      expect((await q<{ m: string }>("select to_char(created_at at time zone 'UTC', 'YYYY-MM-01') m from ai_cost_reconciliations where run_id = $1", [id]))[0]!.m).toBe(curMonth); // the ledger records WHEN it was reconciled; the amount stays in its period
      // no reservation is in two months: the sum of the per-month totals equals the sum over every reservation
      const sums = (await q<{ by_month: string; all_rows: string }>("select (select coalesce(sum(s), 0) from (select sum(public.twins_ai_committed(r)) s from ai_budget_reservations r group by date_trunc('month', r.created_at at time zone 'UTC')) m)::text by_month, (select coalesce(sum(public.twins_ai_committed(r)), 0) from ai_budget_reservations r)::text all_rows"))[0]!;
      expect(sums.by_month).toBe(sums.all_rows);
      const runsInHistory = (await call("GET", "/admin/ai/history?months=24", OWN.token)).json().months.reduce((a: number, m: { runs: number; released: number }) => a + m.runs + m.released, 0);
      expect(runsInHistory).toBe((await q<{ n: number }>("select count(*)::int n from ai_budget_reservations where created_at >= (date_trunc('month', now() at time zone 'UTC') - interval '23 months') at time zone 'UTC'"))[0]!.n);
    });

    it("an override set for last month never raises this month's limit, and last month's spend never uses this month's override", async () => {
      const t0 = await totals(); await setPolicy(monthOnlyAt(t0.enforcedCur + 0.001, { defaultRequestUsd: 0.001, complexRequestUsd: 0.001 })); // at most $0.001 left this month; the week and the day keep room
      await setAiOverride(db, OWN.id, await version(), { usd: 1, month: prevMonth, reason: "last month's override" });
      const r = await startAiRun(db, OWN.id, { task: "MARKET_COMMENTARY", idempotencyKey: key(), inputSha256: "9".repeat(64), inputChars: 3, evidenceRefs: [], agent: "workspace" });
      expect(await reserveAiBudgetPolicy(db, OWN.id, r.run.id, 0.005, 0.001)).toBe("MONTHLY"); // $0.005 > the $0.001 left this month: last month's $1 override does not apply
      await call("POST", "/admin/ai/override", OWN.token, { version: await version(), usd: 1, reason: "this month's override" });
      expect(await reserveAiBudgetPolicy(db, OWN.id, r.run.id, 0.005, 0.001)).toBe("RESERVED"); await settleAiBudget(db, OWN.id, r.run.id, { actualUsd: null, estimatedUsd: null, uncertainUsd: 0, release: true });
      const t1 = await totals(); expect(t1.prev).toBeCloseTo(t0.prev, 8); // nothing moved between months
      await call("POST", "/admin/ai/override", OWN.token, { version: await version(), clear: true }); await setPolicy(ROOMY);
    });
  });

  it("direct API bypass attempts are refused: unknown body fields, retired policy fields, unauthenticated or non-owner writes, a model the route does not permit", async () => {
    await route("SENTIMENT", { primary: ref(M.flash), fallback: null, escalation: null, monthlyBudgetUsd: 100 }); const b = posts();
    const extra = await call("POST", "/ai/run", OWN.token, { task: "SENTIMENT", idempotencyKey: key(), input: "RBI cut rates", skipBudget: true }); expect(extra.statusCode).toBe(422); expect(extra.json().reasons).toEqual(["not allowed: skipBudget"]);
    expect((await call("POST", "/admin/ai/policy", OWN.token, { version: await version(), monthlyInferenceUsd: 9000 })).json().reasons).toEqual(["not allowed: monthlyInferenceUsd"]);
    expect((await call("POST", "/admin/ai/policy", OWN.token, { version: await version(), providerKeyLimitUsd: 9 })).statusCode).toBe(422);
    expect((await call("POST", "/admin/ai/pause", undefined, { version: 1, paused: false })).statusCode).toBe(401);
    expect((await call("POST", "/admin/ai/agent-budgets", TR.token, { agent: "workspace", enabled: true })).statusCode).toBeGreaterThanOrEqual(403);
    expect((await call("POST", "/admin/ai/reconcile", TR.token, {})).statusCode).toBeGreaterThanOrEqual(403);
    expect((await call("POST", "/ai/run", OWN.token, { task: "SENTIMENT", idempotencyKey: key(), input: "RBI cut rates", model: { provider: "openrouter", model: M.pro } })).json().run).toMatchObject({ status: "BLOCKED", errorCode: "MODEL_NOT_PERMITTED_FOR_TASK" });
    expect(posts()).toBe(b);
  });
});

describe("D50: the budget doors under the least-privilege runtime role (no bypass)", () => {
  const role = `d50_app_${SFX}`; let pool: { end: () => Promise<void> } | null = null, appDb: ReturnType<typeof dbAs>["db"];
  beforeAll(async () => { const o = await owner(); await roleFromScripts(o, role, ["app"]); const d = dbAs(role); pool = d.pool; appDb = d.db; });
  afterAll(async () => { await pool?.end(); await dropRoles(await owner(), [role]); });
  it("the runtime role cannot reserve without the policy, write the cost ledger or the history, or change budget, pause or agents unless it acts for the platform owner", async () => {
    const asU = <T,>(u: U, fn: () => Promise<T>) => runWithSessionCredential(u.token, fn);
    const exec = (u: U, text: string) => asU(u, () => withUser(appDb, u.id, async (tx) => (tx.execute(sql.raw(text)) as Promise<{ rows: unknown[] }>).then((r) => r.rows)));
    const r = await startAiRun(db, OWN.id, { task: "SENTIMENT", idempotencyKey: key(), inputSha256: "f".repeat(64), inputChars: 3, evidenceRefs: [], agent: "workspace" });
    expect(await why(exec(OWN, `insert into ai_budget_reservations (run_id, user_id, reserved_usd, task, agent) values ('${r.run.id}', '${OWN.id}', 0, 'SENTIMENT', 'workspace')`))).toMatch(/permission denied|written only through the AI budget door/);
    expect(await exec(OWN, `select twins_ai_reserve('${r.run.id}', 0.001, 1, 1, 1, 1) r`)).toEqual([{ r: "DENIED" }]); // the retired Stage 10.6 door
    expect(await why(exec(OWN, `insert into ai_cost_reconciliations (run_id, generation_id, estimated_usd, actual_usd, reconciled_by) values ('${r.run.id}', 'gen-forged', 0, 0, '${OWN.id}')`))).toMatch(/permission denied|written only through the AI budget door/);
    expect(await why(exec(OWN, "insert into ai_budget_policy_history (version, snapshot) values (999999, '{}')"))).toMatch(/permission denied|written only by a policy change/);
    expect(await why(exec(ADM2, "update ai_budget_policy set paused = false, hard_limit_pct = 100 where id = 1"))).toMatch(/only the platform owner changes the AI budget policy/);
    expect(await why(exec(ADM2, "update ai_agent_budgets set enabled = true where agent = 'workspace'"))).toMatch(/only the platform owner changes agent budgets/);
    expect(await why(exec(TR, "update ai_agent_budgets set enabled = true where agent = 'workspace'"))).toMatch(/only the platform owner changes agent budgets|permission denied/);
    expect(await asU(OWN, () => reserveAiBudgetPolicy(appDb, OWN.id, r.run.id, 0.001, 0.001))).toBe("RESERVED"); // the door itself works for the run's owner
    await settleAiBudget(db, OWN.id, r.run.id, { actualUsd: null, estimatedUsd: null, uncertainUsd: 0, release: true });
    expect(await asU(TR, () => aiAgentBudgetSpend(appDb, TR.id))).toEqual([]); // admin-only aggregates: nothing for a trader
    expect(await asU(TR, () => aiMonthlyHistory(appDb, TR.id, 12))).toEqual([]);
  });
});
