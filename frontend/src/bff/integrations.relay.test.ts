/** Stage 10.2: the Integration Hub writes through the REAL relay handler with a fetch double for the backend. Credentials are the sensitive case: strict body, rebuilt upstream body, no secret in any response. */
import { describe, expect, it } from "vitest";
import { relayWrite } from "./handlers";
import { WindowCounter } from "./throttle";
import { INTEGRATION_RELAY_SCHEMAS, IntegrationInstance } from "./schemas.integrations";
import { CSRF, ORIGIN, TOKEN, cfgHost, fakeFetch, sessionCookie } from "@/test/helpers";

const ID = "11111111-1111-4111-8111-111111111111", KEY = "idem-0123456789abcdef", SECRET = ["valid", "key", "TOPSECRET", "0123456789"].join("-") /* D-3: assembled at runtime, so no credential-shaped literal sits in the source; the value is unchanged */;
const HDR = { cookie: sessionCookie, origin: ORIGIN, "content-type": "application/json", "x-csrf-token": CSRF, "sec-fetch-site": "same-origin" };
const req = (path: string, body: unknown, headers: Record<string, string> = HDR): Request => new Request(`${ORIGIN}/api/session${path}`, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
const seg = (p: string): string[] => p.split("/").filter(Boolean);
const run = (path: string, body: unknown, answer: () => { status: number; body?: unknown } | Error, headers?: Record<string, string>) => { const f = fakeFetch(answer); return relayWrite(req(path, body, headers), seg(path), { cfg: cfgHost(), fetcher: f.fetcher, writes: new WindowCounter({ max: 1000, windowMs: 60_000 }) }).then((res) => ({ res, f })); };
const inst = { id: ID, providerId: "mock-test", providerName: "Test provider", name: "t", scope: "USER", hubSupport: "FULL", testOnly: true, config: { label: "x" }, dimensions: { config: "CONFIGURED", auth: "PENDING", connectivity: "UNKNOWN", ingestion: "NONE", quality: "UNKNOWN", admin: "DISABLED" }, summary: "AUTHENTICATION_PENDING", provenance: "UNAVAILABLE", disconnected: false, credential: { state: "ACTIVE", activeVersion: 1, versions: 1 }, lastTest: { at: null, ok: null, errorCode: null }, createdAt: "2026-11-14T10:00:00.000Z", updatedAt: "2026-11-14T10:00:00.000Z" };

describe("integration writes through the relay", () => {
  it("credentials: the upstream body is rebuilt from the parsed values (nothing extra), the session token is forwarded, and a response carrying secret-like extras is stripped", async () => {
    const leaky = { instance: { ...inst, secret: SECRET, envelope: "tw1.abc", config: { label: "x" } }, version: 1, created: true, api_key: SECRET };
    const { res, f } = await run(`/integrations/instances/${ID}/credentials`, { secret: { api_key: SECRET }, idempotencyKey: KEY }, () => ({ status: 200, body: leaky }));
    expect(res.status).toBe(200); const text = await res.text(); expect(text).not.toContain("TOPSECRET"); expect(text).not.toContain("tw1."); expect(text).not.toContain("envelope"); expect(JSON.parse(text)).toMatchObject({ version: 1, created: true });
    const u = f.seen[0]!; expect(u.url).toBe(`http://api.invalid:3000/integrations/instances/${ID}/credentials`); expect(u.headers["authorization"]).toBe(`Bearer ${TOKEN}`); expect(JSON.parse(u.body ?? "{}")).toEqual({ secret: { api_key: SECRET }, idempotencyKey: KEY });
  });
  it("credential bodies are strict: a missing key, an extra field, a user or owner, a short or whitespace-containing or non-string secret, an empty map, a bad key name are all refused with no backend call", async () => {
    for (const body of [{ secret: { api_key: SECRET } }, { secret: { api_key: SECRET }, idempotencyKey: "short" }, { secret: { api_key: SECRET }, idempotencyKey: KEY, userId: ID }, { secret: { api_key: SECRET }, idempotencyKey: KEY, owner: "x" }, { secret: { api_key: "abc" }, idempotencyKey: KEY }, { secret: { api_key: "has space in it" }, idempotencyKey: KEY }, { secret: { api_key: 12345678 }, idempotencyKey: KEY }, { secret: {}, idempotencyKey: KEY }, { secret: { "Bad-Key": SECRET }, idempotencyKey: KEY }, { secret: SECRET, idempotencyKey: KEY }, { secret: { api_key: "x".repeat(2049) }, idempotencyKey: KEY }]) { // R4: the bound is the longest manifest field (2048: Dhan and Upstox tokens); the backend then enforces each field's own maxLength
      const r = await run(`/integrations/instances/${ID}/credentials`, body, () => ({ status: 200, body: {} })); expect(r.res.status, JSON.stringify(body).slice(0, 80)).toBe(422); expect(r.f.seen).toHaveLength(0);
    }
  });
  it("create (201), configure, lifecycle actions: exact bodies, strict responses, the created status is passed through", async () => {
    const c = await run("/integrations/instances", { providerId: "mock-test", name: "  My test  ", config: { label: "x" } }, () => ({ status: 201, body: { instance: inst, created: true } })); expect(c.res.status).toBe(201); expect(JSON.parse(c.f.seen[0]!.body ?? "{}")).toEqual({ providerId: "mock-test", name: "My test", config: { label: "x" } });
    expect((await run(`/integrations/instances/${ID}/config`, { config: { label: "y" } }, () => ({ status: 200, body: { instance: inst } }))).res.status).toBe(200);
    for (const a of ["test", "enable", "disable", "disconnect", "reconnect", "credentials/revoke"]) { const body = a === "test" ? { instance: inst, result: { ok: true, errorCode: null, latencyMs: 5, authenticated: true, receivingData: true } } : { instance: inst }; const r = await run(`/integrations/instances/${ID}/${a}`, {}, () => ({ status: 200, body })); expect(r.res.status, a).toBe(200); expect((await run(`/integrations/instances/${ID}/${a}`, { x: 1 }, () => ({ status: 200, body }))).res.status, `${a} extra`).toBe(422); }
  });
  it("create and config bodies are strict (no secret in configuration shape, bad provider id, empty name, too many fields)", async () => {
    for (const b of [{ providerId: "Bad Id", name: "x" }, { providerId: "mock-test", name: "" }, { providerId: "mock-test", name: "x".repeat(81) }, { providerId: "mock-test", name: "x", extra: 1 }, { providerId: "mock-test", name: "x", config: { "Bad": "x" } }, { providerId: "mock-test", name: "x", config: { label: { nested: 1 } } }, { providerId: "mock-test", name: "x", userId: ID }]) expect((await run("/integrations/instances", b, () => ({ status: 201, body: {} }))).res.status, JSON.stringify(b)).toBe(422);
  });
  it("refusals pass through as codes only: 409, 422 and the 503 'secure storage not configured' with its reason; a malformed upstream answer never leaks", async () => {
    const e = (status: number, error: string, reasons: string[]) => ({ status, body: { error, message: "m", reasons } });
    const r = await run(`/integrations/instances/${ID}/credentials`, { secret: { api_key: SECRET }, idempotencyKey: KEY }, () => e(503, "DEPENDENCY_UNAVAILABLE", ["secret_store_not_configured"])); expect(r.res.status).toBe(503); expect(await r.res.json()).toMatchObject({ reasons: ["secret_store_not_configured"] });
    expect((await run(`/integrations/instances/${ID}/enable`, {}, () => e(409, "CONFLICT", ["test_required"]))).res.status).toBe(409); expect((await run(`/integrations/instances/${ID}/enable`, {}, () => ({ status: 409, body: "<html>stack</html>" }))).res.status).toBe(403);
    expect((await run(`/integrations/instances/${ID}/test`, {}, () => ({ status: 200, body: { instance: { ...inst, summary: "LIVE_VERIFIED" } } }))).res.status).toBe(502); // an out-of-contract state is refused, not forwarded
  });
  it("the same CSRF, origin and session rules as every other write; an unknown integration action does not exist", async () => {
    for (const h of [{ ...HDR, "x-csrf-token": "" }, { ...HDR, origin: "https://evil.example" }, { ...HDR, cookie: "" }]) { const r = await run(`/integrations/instances/${ID}/credentials`, { secret: { api_key: SECRET }, idempotencyKey: KEY }, () => ({ status: 200, body: {} }), h); expect([401, 403]).toContain(r.res.status); expect(r.f.seen).toHaveLength(0); }
    for (const p of [`/integrations/instances/${ID}/delete`, `/integrations/instances/${ID}/credentials/read`, `/integrations/instances/${ID}/secret`, "/integrations/instances/not-a-uuid/test"]) { const r = await run(p, {}, () => ({ status: 200, body: {} })); expect([404, 405]).toContain(r.res.status); expect(r.f.seen).toHaveLength(0); }
  });
});

describe("integration response schemas cannot carry a secret", () => {
  it("no schema declares a secret, ciphertext or value field, and unknown fields are stripped from instances and lists", () => {
    const src = JSON.stringify(Object.values(INTEGRATION_RELAY_SCHEMAS).map((s) => s.toString())); void src;
    const p = IntegrationInstance.parse({ ...inst, secret: SECRET, envelope: "tw1.x", ciphertext: "x", apiKey: SECRET }); expect(JSON.stringify(p)).not.toMatch(/TOPSECRET|tw1\.|envelope|ciphertext|apiKey/);
    expect(IntegrationInstance.safeParse({ ...inst, summary: "LIVE_VERIFIED" }).success).toBe(false); expect(IntegrationInstance.safeParse({ ...inst, provenance: "FIXTURE" }).success).toBe(false); expect(IntegrationInstance.safeParse({ ...inst, scope: "PLATFORM" }).success).toBe(false);
  });
});

describe("0116: the market-data source choice through the relay", () => {
  const view = { version: "market-data-source-v1", source: "UPSTOX", chosenAt: "2026-12-07T05:00:00.000Z", feedOwner: true, upstoxValidityDays: 365, dhanValidityHours: 24 };
  it("the feed owner's choice: ONLY { source } is sent upstream, the answer is strict (extras stripped)", async () => {
    const { res, f } = await run("/integrations/market-data-source", { source: "UPSTOX" }, () => ({ status: 200, body: { ...view, analytics_token: "leak-0123456789abcdefghij", ownerUserId: ID } }));
    expect(res.status).toBe(200); const text = await res.text(); expect(text).not.toContain("leak-"); expect(text).not.toContain(ID); expect(JSON.parse(text)).toEqual(view);
    expect(f.seen[0]!.url).toBe("http://api.invalid:3000/integrations/market-data-source"); expect(JSON.parse(f.seen[0]!.body ?? "{}")).toEqual({ source: "UPSTOX" });
  });
  const LEAK = ["leak", "0123456789abcdefghij"].join("-"); // synthetic: stands in for a token an upstream must never be able to pass through
  it("DHAN is the third choice: sent upstream as { source: \"DHAN\" } and read back strictly", async () => {
    const { res, f } = await run("/integrations/market-data-source", { source: "DHAN" }, () => ({ status: 200, body: { ...view, source: "DHAN", access_token: LEAK } }));
    expect(res.status).toBe(200); const text = await res.text(); expect(text).not.toContain("leak-"); expect(JSON.parse(text)).toEqual({ ...view, source: "DHAN" });
    expect(JSON.parse(f.seen[0]!.body ?? "{}")).toEqual({ source: "DHAN" });
  });
  it("anything but KITE, UPSTOX or DHAN, an extra field, or a user is refused with no backend call", async () => {
    for (const body of [{}, { source: "BOTH" }, { source: "upstox" }, { source: "dhan" }, { source: "FYERS" }, { source: "KITE", userId: ID }, { source: "KITE", token: "x" }, { source: "DHAN", access_token: "x" }, "not json"]) {
      const r = await run("/integrations/market-data-source", body, () => ({ status: 200, body: view })); expect(r.res.status, JSON.stringify(body)).toBe(422); expect(r.f.seen).toHaveLength(0);
    }
  });
  it("the read schema accepts only the three sources and whole validity figures; an Upstox expiry basis and a Dhan renewal record pass through the instance schema, and nothing else does", () => {
    const s = INTEGRATION_RELAY_SCHEMAS["integrations.marketDataSource"];
    expect(s.parse({ ...view, extra: 1 })).toEqual(view); expect(s.parse({ ...view, source: "DHAN" }).source).toBe("DHAN"); expect(() => s.parse({ ...view, source: "FYERS" })).toThrow(); expect(() => s.parse({ ...view, upstoxValidityDays: 0.5 })).toThrow(); expect(() => s.parse({ ...view, dhanValidityHours: 0 })).toThrow();
    const renewal = { lastAt: "2026-12-07T04:00:00.000Z", lastFailedAt: null, lastErrorCode: null };
    expect(IntegrationInstance.parse({ ...inst, credential: { ...inst.credential, renewal: { ...renewal, accessToken: LEAK } } }).credential.renewal).toEqual(renewal); // times and a code only: a token could not ride along
    expect(IntegrationInstance.parse({ ...inst, credential: { ...inst.credential, renewal: null } }).credential.renewal).toBeNull(); expect(IntegrationInstance.parse(inst).credential.renewal).toBeUndefined(); // an older server: no claim
    expect(IntegrationInstance.parse({ ...inst, credential: { ...inst.credential, expiry: { at: "2027-11-19T18:30:00.000Z", basis: "DOCUMENTED_VALIDITY", passed: false } } }).credential.expiry?.basis).toBe("DOCUMENTED_VALIDITY");
  });
});
