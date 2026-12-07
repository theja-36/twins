/** R4.1: the provider sign-in writes through the REAL relay handler with a fetch double for the backend, and the relay schemas that keep a credential out of every response. All values are SYNTHETIC. */
import { describe, expect, it } from "vitest";
import { relayWrite } from "./handlers";
import { WindowCounter } from "./throttle";
import { IntegrationInstance, IntegrationLoginCompleteBody, IntegrationLoginStartRelay, IntegrationManifest } from "./schemas.integrations";
import { CSRF, ORIGIN, cfgHost, fakeFetch, sessionCookie } from "@/test/helpers";

const ID = "11111111-1111-4111-8111-111111111111", STATE = `${ID}.c3ludGhldGljLXN0YXRlLTAwMDE`, CODE = "syntheticrequesttoken0001";
const KITE_URL = `https://kite.zerodha.com/connect/login?v=3&api_key=kitepublickey01&redirect_params=${encodeURIComponent(`state=${STATE}`)}`;
const HDR = { cookie: sessionCookie, origin: ORIGIN, "content-type": "application/json", "x-csrf-token": CSRF, "sec-fetch-site": "same-origin" };
const req = (path: string, body: unknown, headers: Record<string, string> = HDR): Request => new Request(`${ORIGIN}/api/session${path}`, { method: "POST", headers, body: JSON.stringify(body) });
const run = (path: string, body: unknown, answer: () => { status: number; body?: unknown } | Error, headers?: Record<string, string>) => { const f = fakeFetch(answer); return relayWrite(req(path, body, headers), path.split("/").filter(Boolean), { cfg: cfgHost(), fetcher: f.fetcher, writes: new WindowCounter({ max: 1000, windowMs: 60_000 }) }).then((res) => ({ res, f })); };
const inst = { id: ID, providerId: "kite", providerName: "Zerodha Kite Connect", name: "k", scope: "USER", hubSupport: "FULL", testOnly: false, config: { plan: "connect", api_key: "kitepublickey01" }, dimensions: { config: "CONFIGURED", auth: "PENDING", connectivity: "UNKNOWN", ingestion: "NONE", quality: "UNKNOWN", admin: "DISABLED" }, summary: "AUTHENTICATION_PENDING", provenance: "UNAVAILABLE", disconnected: false,
  credential: { state: "ACTIVE", activeVersion: 2, versions: 2, storedAt: "2026-11-16T05:00:00.000Z", fields: [{ key: "api_secret", hint: "WXYZ" }, { key: "access_token", hint: null }], expiry: { at: "2026-11-17T00:30:00.000Z", basis: "DOCUMENTED_DAILY_CUTOFF", passed: false } },
  login: { codeParam: "request_token", ready: true, missing: [], tokenStored: true, steps: ["Sign in."], returnUrl: "http://127.0.0.1:8765/callback" }, marketData: { instruments: [{ id: "NSE:NIFTY 50", verified: true }] }, lastTest: { at: null, ok: null, errorCode: null }, lastVerifiedAt: null, lastDataAt: null, createdAt: "2026-11-16T05:00:00.000Z", updatedAt: "2026-11-16T05:00:00.000Z" };

describe("provider sign-in through the relay", () => {
  it("start: an empty body only; the provider's address and state are relayed; the upstream call carries the session and nothing from the browser", async () => {
    const { res, f } = await run(`/integrations/instances/${ID}/login/start`, {}, () => ({ status: 200, body: { url: KITE_URL, state: STATE, expiresAt: "2026-11-16T05:10:00.000Z", codeParam: "request_token", accessToken: "must-never-pass" } }));
    expect(res.status).toBe(200); expect(await res.json()).toEqual({ url: KITE_URL, state: STATE, expiresAt: "2026-11-16T05:10:00.000Z", codeParam: "request_token" }); // the undeclared field is stripped
    expect(f.seen).toHaveLength(1); expect(f.seen[0]?.url).toMatch(new RegExp(`/integrations/instances/${ID}/login/start$`)); expect(JSON.parse(f.seen[0]?.body ?? "null")).toEqual({});
    expect((await run(`/integrations/instances/${ID}/login/start`, { redirect: "https://evil.example" }, () => ({ status: 200 }))).res.status).toBe(422);
  });
  it("start: a sign-in address that is NOT on a provider's own sign-in page never reaches the browser (no open redirect through the hub)", async () => {
    for (const url of ["https://evil.example/connect/login?v=3", "https://kite.zerodha.com.evil.example/connect/login?v=3", "http://kite.zerodha.com/connect/login?v=3", "https://kite.zerodha.com/other?x=1", "javascript:alert(1)", "https://api.upstox.com/v2/login/authorization/token?x=1"]) {
      const { res } = await run(`/integrations/instances/${ID}/login/start`, {}, () => ({ status: 200, body: { url, state: STATE, expiresAt: "2026-11-16T05:10:00.000Z", codeParam: "request_token" } }));
      expect(res.status, url).toBe(502); expect(await res.text()).not.toContain("evil.example");
    }
    expect(IntegrationLoginStartRelay.safeParse({ url: `https://api.upstox.com/v2/login/authorization/dialog?response_type=code&client_id=abcd1234-ef56&state=${STATE}`, state: STATE, expiresAt: "2026-11-16T05:10:00.000Z", codeParam: "code" }).success).toBe(true);
  });
  it("complete: exactly a one-time code and a state, rebuilt for the backend; the CSRF token is required; the response is metadata only", async () => {
    const { res, f } = await run(`/integrations/instances/${ID}/login/complete`, { code: CODE, state: STATE }, () => ({ status: 200, body: { instance: { ...inst, envelope: "tw1.must-never-pass", secret: { access_token: "must-never-pass" } }, result: { ok: true, errorCode: null, version: 2, accessToken: "must-never-pass" } } }));
    expect(res.status).toBe(200); const text = await res.text(); expect(text).not.toContain("must-never-pass"); expect(text).not.toContain(CODE);
    expect(JSON.parse(text)).toEqual({ instance: inst, result: { ok: true, errorCode: null, version: 2 } }); expect(JSON.parse(f.seen[0]?.body ?? "null")).toEqual({ code: CODE, state: STATE });
    for (const body of [{ code: CODE }, { state: STATE }, { code: CODE, state: STATE, userId: ID }, { code: "has space", state: STATE }, { code: CODE, state: "bad state!" }, { code: "x".repeat(129), state: STATE }, { code: CODE, state: STATE, redirect_uri: "https://evil.example" }]) { const r = await run(`/integrations/instances/${ID}/login/complete`, body, () => ({ status: 200 })); expect(r.res.status, JSON.stringify(body)).toBe(422); expect(r.f.seen).toHaveLength(0); }
    const noCsrf = await run(`/integrations/instances/${ID}/login/complete`, { code: CODE, state: STATE }, () => ({ status: 200 }), { ...HDR, "x-csrf-token": "" }); expect(noCsrf.res.status).toBe(403); expect(noCsrf.f.seen).toHaveLength(0);
    expect(IntegrationLoginCompleteBody.safeParse({ code: CODE, state: STATE }).success).toBe(true);
  });
});

describe("relay schemas cannot carry a credential", () => {
  it("a hint is at most four characters; anything longer is refused, so no stored value can pass as a hint", () => {
    const withHint = (hint: unknown) => IntegrationInstance.safeParse({ ...inst, credential: { ...inst.credential, fields: [{ key: "access_token", hint }] } }).success;
    expect([withHint("WXYZ"), withHint(null)]).toEqual([true, true]);
    for (const bad of ["WXYZ1", "syntheticaccesstoken0000WXYZ", "", "ab", "a b "]) expect(withHint(bad), String(bad)).toBe(false);
    expect(IntegrationInstance.safeParse({ ...inst, credential: { ...inst.credential, expiry: { at: "2026-11-17T00:30:00.000Z", basis: "GUESSED", passed: false } } }).success).toBe(false); // only the two real bases
    expect(IntegrationInstance.safeParse({ ...inst, login: { ...inst.login, missing: ["secret:api_secret", "value:abcd"] } }).success).toBe(false);
  });
  it("an answer from an older server (no R4.1 fields) is accepted with honest defaults: nothing recorded, no sign-in, no expiry", () => {
    const { credential, login: _l, marketData: _m, lastVerifiedAt: _v, lastDataAt: _d, ...old } = inst; void _l; void _m; void _v; void _d;
    const p = IntegrationInstance.parse({ ...old, credential: { state: credential.state, activeVersion: 1, versions: 1 } });
    expect(p.credential).toEqual({ state: "ACTIVE", activeVersion: 1, versions: 1, storedAt: null, fields: [], expiry: null }); expect([p.login, p.marketData, p.lastVerifiedAt, p.lastDataAt]).toEqual([null, null, null, null]);
    const m = IntegrationManifest.parse({ id: "fred-macro", name: "FRED", version: "1", category: "ECONOMIC_DATA", classification: "OFFICIAL_API", hubSupport: "FULL", authMethod: "API_KEY", capabilities: [], docUrl: null, summary: "s", testOnly: false, externalSteps: [], licensingNote: "l", fields: [] });
    expect([m.login, m.tokenExpiry]).toEqual([null, null]);
  });
});
