/** Stage 10.6: AI governance through the REAL relay handlers with a fetch double: strict bodies (no identity, URL, endpoint or unknown field), rebuilt upstream bodies, stripped responses. */
import { describe, expect, it } from "vitest";
import { relay, relayWrite } from "./handlers";
import { WindowCounter } from "./throttle";
import { CSRF, ORIGIN, TOKEN, cfgHost, fakeFetch, sessionCookie } from "@/test/helpers";

const ID = "11111111-1111-4111-8111-111111111111", EV = "22222222-2222-4222-8222-222222222222", KEY = "idem-0123456789abcdef";
const HDR = { cookie: sessionCookie, origin: ORIGIN, "content-type": "application/json", "x-csrf-token": CSRF, "sec-fetch-site": "same-origin" };
const seg = (p: string): string[] => p.split("?")[0]!.split("/").filter(Boolean);
const write = (path: string, body: unknown, answer: () => { status: number; body?: unknown }) => { const f = fakeFetch(answer); return relayWrite(new Request(`${ORIGIN}/api/session${path}`, { method: "POST", headers: HDR, body: JSON.stringify(body) }), seg(path), { cfg: cfgHost(), fetcher: f.fetcher, writes: new WindowCounter({ max: 1000, windowMs: 60_000 }) }).then((res) => ({ res, f })); };
const read = (path: string, answer: () => { status: number; body?: unknown }) => { const f = fakeFetch(answer); return relay(new Request(`${ORIGIN}/api/session${path}`, { headers: { cookie: sessionCookie } }), seg(path), { cfg: cfgHost(), fetcher: f.fetcher }).then((res) => ({ res, f })); };
const model = { provider: "openai", modelId: "gpt-x", displayName: "gpt-x", listed: true, lifecycle: null, contextWindow: null, maxOutputTokens: null, inputModalities: [], outputModalities: [], capabilities: {}, inputPricePerMTok: null, outputPricePerMTok: null, priceSource: null, priceReference: null, priceVerifiedAt: null, catalogueSeenAt: "2026-11-02T04:00:00.000Z", approval: "UNREVIEWED", approvalAt: null, approvalNote: null, lastSuccessAt: null };
const run = { id: ID, task: "SENTIMENT", status: "BLOCKED", requestedAt: "2026-11-02T04:00:00.000Z", respondedAt: null, provider: null, model: null, attempts: [], promptId: null, promptVersion: null, promptSha256: null, inputChars: 3, evidenceRefs: [], label: "AI_DERIVED", output: null, inputTokens: null, outputTokens: null, costClass: null, actualCostUsd: null, estimatedCostUsd: null, errorCode: "TASK_NOT_ENABLED" };

describe("AI relay", () => {
  it("an expert diagnosis run (one evidence reference per tool call, here 6) is relayed; more than the API's bound of 40 is still refused (Stage 10.10, D-04)", async () => {
    const refs = (n: number) => Array.from({ length: n }, (_, i) => ({ kind: "expert_tool_result", id: `E${i + 1}:get_provider_status` }));
    const ok = await read("/ai/runs", () => ({ status: 200, body: { runs: [{ ...run, task: "INTEGRATION_DIAGNOSIS", errorCode: "TASK_NOT_ENABLED", evidenceRefs: refs(6) }] } }));
    expect(ok.res.status).toBe(200); expect((await ok.res.json()).runs[0].evidenceRefs).toHaveLength(6);
    expect((await read("/ai/runs", () => ({ status: 200, body: { runs: [{ ...run, evidenceRefs: refs(41) }] } }))).res.status).toBeGreaterThanOrEqual(500);
  });
  it("reads strip anything undeclared (a key, a prompt, a user id) and refuse unknown query keys", async () => {
    const r = await read("/ai/models", () => ({ status: 200, body: { models: [{ ...model, apiKey: "SHOULD-NOT-PASS", systemPrompt: "SHOULD-NOT-PASS" }], tasks: ["SENTIMENT"], ownerId: "SHOULD-NOT-PASS" } })); expect(r.res.status).toBe(200); expect(await r.res.text()).not.toContain("SHOULD-NOT-PASS");
    const runs = await read("/ai/runs", () => ({ status: 200, body: { runs: [{ ...run, input: "SHOULD-NOT-PASS", userId: "SHOULD-NOT-PASS" }] } })); expect(await runs.res.text()).not.toContain("SHOULD-NOT-PASS");
    expect((await read("/ai/models?provider=openai", () => ({ status: 200, body: {} }))).res.status).toBeGreaterThanOrEqual(400);
    expect((await read("/ai/runs", () => ({ status: 200, body: { runs: [{ ...run, label: "RAW" }] } }))).res.status).toBeGreaterThanOrEqual(500); // an output not labelled AI_DERIVED is never forwarded
  });
  it("a task request is rebuilt exactly; identity fields, unknown tasks, foreign evidence kinds, URLs as models and oversize input are refused before the backend", async () => {
    const ok = await write("/ai/run", { task: "SENTIMENT", idempotencyKey: KEY, input: "hello there", evidence: [{ kind: "news_evidence", id: EV }], model: { provider: "openai", model: "gpt-x" } }, () => ({ status: 201, body: { run, created: true } }));
    expect(ok.res.status).toBe(201); expect(ok.f.seen[0]!.headers["authorization"]).toBe(`Bearer ${TOKEN}`); expect(JSON.parse(ok.f.seen[0]!.body ?? "{}")).toEqual({ task: "SENTIMENT", idempotencyKey: KEY, input: "hello there", evidence: [{ kind: "news_evidence", id: EV }], model: { provider: "openai", model: "gpt-x" } });
    for (const b of [{ task: "PLACE_ORDER", idempotencyKey: KEY, input: "abc" }, { task: "SENTIMENT", idempotencyKey: KEY, input: "abc", userId: ID }, { task: "SENTIMENT", idempotencyKey: KEY, input: "abc", evidence: [{ kind: "telegram_messages", id: EV }] }, { task: "SENTIMENT", idempotencyKey: KEY, input: "abc", model: { provider: "evil", model: "x" } }, { task: "SENTIMENT", idempotencyKey: KEY, input: "abc", model: { provider: "openai", model: "https://evil.example/v1" } }, { task: "SENTIMENT", idempotencyKey: KEY, input: "a".repeat(1801) }, { task: "SENTIMENT", idempotencyKey: KEY, input: "abc", endpoint: "https://evil.example" }, { task: "SENTIMENT", idempotencyKey: KEY, input: "abc", evidence: Array.from({ length: 6 }, () => ({ kind: "news_evidence", id: EV })) }]) {
      const r = await write("/ai/run", b, () => ({ status: 200, body: {} })); expect(r.res.status, JSON.stringify(b).slice(0, 80)).toBe(422); expect(r.f.seen).toHaveLength(0);
    }
  });
  it("admin writes are strict: approval values, price ranges and an https reference, routes with known tasks and providers only", async () => {
    expect((await write("/admin/ai/models/approval", { provider: "openai", model: "gpt-x", approval: "APPROVED", note: "ok" }, () => ({ status: 200, body: { model } }))).res.status).toBe(200);
    expect((await write("/admin/ai/models/price", { provider: "openai", model: "gpt-x", inputPerMTok: 1, outputPerMTok: 4, reference: "https://openai.com/api/pricing" }, () => ({ status: 200, body: { model } }))).res.status).toBe(200);
    for (const [p, b] of [["/admin/ai/models/approval", { provider: "openai", model: "gpt-x", approval: "YES" }], ["/admin/ai/models/price", { provider: "openai", model: "gpt-x", inputPerMTok: -1 }], ["/admin/ai/models/price", { provider: "openai", model: "gpt-x", inputPerMTok: 1, outputPerMTok: 1, reference: "http://x.example" }], ["/admin/ai/routes", { task: "SENTIMENT", enabled: true, primary: { provider: "local", model: "x" } }], ["/admin/ai/routes", { task: "NOPE", enabled: true }], ["/admin/ai/routes", { task: "SENTIMENT", enabled: true, baseUrl: "http://127.0.0.1" }]] as Array<[string, unknown]>) {
      const r = await write(p, b, () => ({ status: 200, body: {} })); expect(r.res.status, `${p} ${JSON.stringify(b).slice(0, 60)}`).toBe(422); expect(r.f.seen).toHaveLength(0);
    }
    expect((await write(`/ai/connections/${ID}/catalogue/refresh`, {}, () => ({ status: 200, body: { provider: "openai", models: 3, delisted: 0, complete: true } }))).res.status).toBe(200);
  });
});
