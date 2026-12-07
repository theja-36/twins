/** Stage 10.3: Kite and Dhan adapters (fake fetch, no network) and provider-neutral normalisation/routing. */
import { describe, expect, it } from "vitest";
import { createKiteAdapter } from "../../../apps/api/src/integrations/adapters/kite";
import { createDhanAdapter } from "../../../apps/api/src/integrations/adapters/dhan";
import { canonicalInstrument, normaliseQuote, routeQuote, type NormalisedQuote } from "../../../apps/api/src/integrations/marketData";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";

const NOW = new Date("2026-11-02T05:00:00Z");
const jr = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const asF = (f: unknown) => f as typeof fetch;
const ctx = (config: Record<string, string>, secret: Record<string, string>, signal = new AbortController().signal) => ({ config, secret, now: () => NOW, signal });
const kiteSecret = { api_key: "abcdefghij", access_token: "acc_token_0123456789abcdef" };

describe("kite adapter", () => {
  it("personal plan: authenticated, data not measured (no market-data entitlement)", async () => {
    const r = await createKiteAdapter({ fetch: asF(async () => jr({ status: "success", data: { user_id: "X" } })) }).test(ctx({ plan: "personal" }, kiteSecret));
    expect(r).toMatchObject({ ok: true, authenticated: true, receivingData: null });
  });
  it("connect plan: fresh NIFTY quote => receivingData true; old quote => false; missing timestamp => false", async () => {
    const mk = (ts: string | undefined) => asF(async (url: string) => String(url).includes("/user/profile") ? jr({ status: "success", data: {} }) : jr({ status: "success", data: { "NSE:NIFTY 50": { last_price: 24000, ...(ts ? { timestamp: ts } : {}) } } }));
    const t = (s: string | undefined) => createKiteAdapter({ fetch: mk(s) }).test(ctx({ plan: "connect" }, kiteSecret));
    expect((await t("2026-11-02 10:29:50")).receivingData).toBe(true);
    expect((await t("2026-11-01 15:29:59")).receivingData).toBe(false);
    expect((await t(undefined)).receivingData).toBe(false);
  });
  it("maps rejected token, rate limit, server error, network and malformed to fixed codes; never leaks secrets", async () => {
    const run = (f: unknown) => createKiteAdapter({ fetch: asF(f) }).test(ctx({ plan: "personal" }, kiteSecret));
    expect((await run(async () => jr({ status: "error", message: "bad", error_type: "TokenException" }, 403))).errorCode).toBe("CREDENTIAL_EXPIRED");
    expect((await run(async () => jr({}, 429))).errorCode).toBe("RATE_LIMITED");
    expect((await run(async () => jr({}, 502))).errorCode).toBe("SERVER_ERROR");
    expect((await run(async () => { throw new TypeError("boom"); })).errorCode).toBe("NETWORK");
    const m = await run(async () => new Response("<html>", { status: 200 }));
    expect(m.ok).toBe(false); expect(JSON.stringify(m)).not.toContain(kiteSecret.access_token);
  });
  it("missing credentials fail without any request", async () => {
    let called = false;
    expect((await createKiteAdapter({ fetch: asF(async () => { called = true; return jr({}); }) }).test(ctx({ plan: "connect" }, { api_key: "x" }))).errorCode).toBe("AUTH_FAILED");
    expect(called).toBe(false);
  });
});

describe("dhan adapter", () => {
  const cfg = { client_id: "1000000001" }, sec = { access_token: "tok.en.value" };
  const prof = (o: Record<string, unknown> = {}) => ({ dhanClientId: "1000000001", tokenValidity: "30/12/2026 15:37", activeSegment: "Equity, Derivative", dataPlan: "Active", ...o });
  it("sends the documented headers to the documented host; authenticated with data NOT measured", async () => {
    let seen: { url: string; h: Record<string, string> } | null = null;
    const f = asF(async (url: string, init: RequestInit) => { seen = { url, h: init.headers as Record<string, string> }; return jr(prof()); });
    const r = await createDhanAdapter({ fetch: f }).test(ctx(cfg, sec));
    expect(r).toMatchObject({ ok: true, authenticated: true, receivingData: null });
    expect(seen!.url).toBe("https://api.dhan.co/v2/profile");
    expect(seen!.h["access-token"]).toBe("tok.en.value"); expect(seen!.h["client-id"]).toBe("1000000001");
  });
  it("rejects other-account tokens, expired validity, 401, 429, malformed, timeout", async () => {
    const run = (f: unknown, signal?: AbortSignal) => createDhanAdapter({ fetch: asF(f) }).test(ctx(cfg, sec, signal));
    expect((await run(async () => jr(prof({ dhanClientId: "999" })))).errorCode).toBe("PERMISSION_DENIED");
    expect((await run(async () => jr(prof({ tokenValidity: "01/01/2026 10:00" })))).errorCode).toBe("CREDENTIAL_EXPIRED");
    expect((await run(async () => jr({}, 401))).errorCode).toBe("CREDENTIAL_EXPIRED");
    expect((await run(async () => jr({}, 429))).errorCode).toBe("RATE_LIMITED");
    expect((await run(async () => jr({ x: 1 }))).errorCode).toBe("BAD_RESPONSE");
    const ac = new AbortController(); ac.abort();
    expect((await run(async () => { const e = new Error("a"); e.name = "AbortError"; throw e; }, ac.signal)).errorCode).toBe("TIMEOUT");
  });
});

describe("normalisation and routing", () => {
  const q = (providerId: string, price: string, exchangeTime: string | null, over: Partial<NormalisedQuote> = {}): NormalisedQuote => ({ providerId, instrument: "NSE:NIFTY 50", price, exchangeTime, ingestedAt: NOW.toISOString(), provenance: "LIVE", ...over });
  const ago = (s: number) => new Date(NOW.getTime() - s * 1000).toISOString();
  it("normalises instruments, decimal prices and timestamps; refuses bad ones", () => {
    expect(canonicalInstrument("nse:nifty 50")).toBe("NSE:NIFTY 50"); expect(canonicalInstrument("NIFTY")).toBeNull();
    const ok = normaliseQuote({ providerId: "kite", instrument: "nse:nifty 50", price: 24000.5, exchangeTime: "2026-11-02T04:59:58Z", provenance: "LIVE" }, NOW);
    expect(ok.ok && ok.quote.price).toBe("24000.5");
    // Stage 10.9: a quote that does not state its provenance is refused, never assumed LIVE; a fixture stays a fixture
    expect(normaliseQuote({ providerId: "kite", instrument: "NSE:X", price: "1", exchangeTime: null }, NOW)).toEqual({ ok: false, reason: "no_provenance" });
    expect(normaliseQuote({ providerId: "kite", instrument: "NSE:X", price: "1", exchangeTime: null, provenance: "BOGUS" as never }, NOW)).toEqual({ ok: false, reason: "no_provenance" });
    const fx = normaliseQuote({ providerId: "mock", instrument: "NSE:X", price: "1", exchangeTime: null, provenance: "FIXTURE" }, NOW); expect(fx.ok && fx.quote.provenance).toBe("FIXTURE");
    for (const price of [0, -1, "abc", NaN, "1e5", ""]) expect(normaliseQuote({ providerId: "k", instrument: "NSE:X", price, exchangeTime: null }, NOW)).toEqual({ ok: false, reason: "bad_price" });
    expect(normaliseQuote({ providerId: "k", instrument: "NSE:X", price: "1", exchangeTime: "nope" }, NOW)).toEqual({ ok: false, reason: "bad_time" });
    expect(normaliseQuote({ providerId: "k", instrument: "NSE:X", price: "1", exchangeTime: "2027-01-01T00:00:00Z" }, NOW)).toEqual({ ok: false, reason: "bad_time" });
  });
  it("primary fresh wins; stale primary falls back to a fresh secondary; both stale => STALE, not served", () => {
    expect(routeQuote("NSE:NIFTY 50", [q("kite", "100", ago(2)), q("dhan", "100.1", ago(1))], NOW).chosen?.providerId).toBe("kite");
    const fb = routeQuote("NSE:NIFTY 50", [q("kite", "100", ago(600)), q("dhan", "100.1", ago(1))], NOW);
    expect(fb.state).toBe("FRESH"); expect(fb.chosen?.providerId).toBe("dhan");
    expect(routeQuote("NSE:NIFTY 50", [q("kite", "100", ago(600)), q("dhan", "100", ago(700))], NOW)).toMatchObject({ state: "STALE", chosen: null, provenance: "UNAVAILABLE" });
  });
  it("no exchange time is never fresh; conflicting fresh quotes are CONFLICT; mismatched instruments ignored", () => {
    expect(routeQuote("NSE:NIFTY 50", [q("dhan", "100", null)], NOW).state).toBe("STALE");
    expect(routeQuote("NSE:NIFTY 50", [q("kite", "100", ago(1)), q("dhan", "103", ago(1))], NOW)).toMatchObject({ state: "CONFLICT", chosen: null });
    const mm = routeQuote("NSE:NIFTY 50", [q("kite", "100", ago(1), { instrument: "NSE:NIFTY BANK" })], NOW);
    expect(mm.state).toBe("UNAVAILABLE"); expect(mm.reasons.join()).toContain("instrument_mismatch");
    expect(routeQuote("garbage", [], NOW).state).toBe("UNAVAILABLE");
  });
  it("simulated data is never promoted over, or mixed with, live data", () => {
    const r = routeQuote("NSE:NIFTY 50", [q("mock", "1", ago(1), { provenance: "SIMULATED" }), q("kite", "100", ago(1))], NOW);
    expect(r.chosen?.providerId).toBe("kite"); expect(r.provenance).toBe("LIVE");
  });
});

describe("catalogue registration", () => {
  it("kite and dhan have adapters only when supplied", () => {
    const withA = buildCatalogue({}, [createKiteAdapter(), createDhanAdapter()]);
    expect(withA.adapters.has("kite") && withA.adapters.has("dhan")).toBe(true);
    expect(withA.manifests.find((m) => m.id === "kite")?.hubSupport).toBe("FULL");
    expect(buildCatalogue({}, []).adapters.has("kite")).toBe(false);
  });
});
