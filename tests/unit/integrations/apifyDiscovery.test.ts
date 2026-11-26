/**
 * 26 Nov 2026, admin/trader integration correction: Apify ACTOR DISCOVERY. Store search and Actor details are GET-only (no run, no POST), bounded and parsed field by field; TWINS's site
 * permission register annotates Actors and never approves one. Offline fake fetch: the shapes follow Apify API v2's documented /store, /acts/{id} and /acts/{id}/builds/default answers.
 * Nothing here is real provider evidence.
 */
import { describe, expect, it } from "vitest";
import { createApifyClient, parseActorSummary, parseInputSchema } from "../../../apps/api/src/integrations/adapters/apify";
import { discoveryVerdict, siteConcerns } from "../../../apps/api/src/news/actorReview";

const ID = "AbCdEf0123456789X";
const STORE_ITEM = {
  id: ID, name: "nse-corporate-announcements", username: "some_dev", title: "NSE Corporate Announcements", description: "Scrapes corporate announcements from NSE India.",
  categories: ["NEWS", "bad category"], url: "https://apify.com/some_dev/nse-corporate-announcements", isVerified: false,
  stats: { totalUsers: 12, totalRuns: 340, actorReviewRating: 4.5, actorReviewCount: 2 },
  currentPricingInfo: { pricingModel: "PAY_PER_EVENT", isPPEPlatformUsagePaidByUser: false, pricingPerEvent: { actorChargeEvents: {
    "apify-actor-start": { eventTitle: "Actor start", eventPriceUsd: 0.00005, isOneTimeEvent: true },
    "result-item": { eventTitle: "Result", eventTieredPricingUsd: { FREE: { tieredEventPriceUsd: 0.003 }, GOLD: { tieredEventPriceUsd: 0.001 } }, isPrimaryEvent: true },
    "bad key!": { eventTitle: "x", eventPriceUsd: 1 },
  } } },
  token: "never-copied", userId: "never-copied",
};
const BUILD = { actorDefinition: { input: { type: "object", required: ["symbol"], properties: { symbol: { type: "string", title: "Symbol", description: "NSE symbol", editor: "textfield" }, maxItems: { type: "integer", default: 10 }, "bad key!": { type: "string" } } } } };
type Call = { url: URL; method: string };
const fakeFetch = (calls: Call[], answer: (u: URL) => Response) => (async (url: string, init: RequestInit = {}) => { const u = new URL(url); calls.push({ url: u, method: init.method ?? "GET" }); return answer(u); }) as unknown as typeof fetch;
const jr = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

describe("parseActorSummary: field by field, bounded, nothing else copied", () => {
  it("keeps documented fields; tiered prices show the FREE tier; bad keys and categories are dropped; nothing undeclared is copied", () => {
    const a = parseActorSummary(STORE_ITEM);
    expect(a).toMatchObject({ id: ID, name: "nse-corporate-announcements", username: "some_dev", categories: ["NEWS"], isVerified: false, stats: { totalUsers: 12, totalRuns: 340, rating: 4.5, reviews: 2 }, pricing: { model: "PAY_PER_EVENT", platformUsagePaidByUser: false } });
    expect(a?.pricing.events).toEqual([
      { key: "apify-actor-start", title: "Actor start", priceUsd: 0.00005, tiered: false, primary: false, oneTime: true },
      { key: "result-item", title: "Result", priceUsd: 0.003, tiered: true, primary: true, oneTime: false },
    ]);
    expect(JSON.stringify(a)).not.toContain("never-copied");
  });
  it("refuses an item without a valid id, name or username, and a url outside apify.com", () => {
    expect(parseActorSummary({ ...STORE_ITEM, id: "short" })).toBeNull();
    expect(parseActorSummary({ ...STORE_ITEM, name: "../etc" })).toBeNull();
    expect(parseActorSummary({ ...STORE_ITEM, username: undefined })).toBeNull();
    expect(parseActorSummary({ ...STORE_ITEM, url: "https://evil.example/x" })?.url).toBeNull();
    expect(parseActorSummary(null)).toBeNull();
  });
});

describe("parseInputSchema", () => {
  it("reads actorDefinition.input; required and default flags; bad names dropped", () => {
    expect(parseInputSchema(BUILD)).toEqual({ fields: [
      { name: "symbol", type: "string", title: "Symbol", description: "NSE symbol", required: true, editor: "textfield", hasDefault: false },
      { name: "maxItems", type: "integer", title: null, description: null, required: false, editor: null, hasDefault: true },
    ], truncated: false });
  });
  it("falls back to the deprecated JSON-string inputSchema; refuses junk; caps at 60 fields", () => {
    expect(parseInputSchema({ inputSchema: JSON.stringify(BUILD.actorDefinition.input) })?.fields.map((f) => f.name)).toEqual(["symbol", "maxItems"]);
    expect(parseInputSchema({ inputSchema: "{not json" })).toBeNull();
    expect(parseInputSchema(null)).toBeNull();
    const many = Object.fromEntries(Array.from({ length: 75 }, (_, i) => [`f${i}`, { type: "string" }]));
    expect(parseInputSchema({ actorDefinition: { input: { properties: many } } })).toMatchObject({ truncated: true });
    expect(parseInputSchema({ actorDefinition: { input: { properties: many } } })?.fields).toHaveLength(60);
  });
});

describe("client: discovery is GET only and starts nothing", () => {
  it("storeSearch: ONE GET /v2/store with search and limit <= 20; invalid items counted as dropped", async () => {
    const calls: Call[] = [], c = createApifyClient({ token: "t", fetch: fakeFetch(calls, () => jr({ data: { total: 45, items: [STORE_ITEM, { id: "x" }] } })) });
    const r = await c.storeSearch("NSE announcements", 500);
    expect(r).toMatchObject({ ok: true, value: { total: 45, dropped: 1 } });
    expect(r.ok && r.value.items.map((i) => i.id)).toEqual([ID]);
    expect(calls.map((x) => `${x.method} ${x.url.pathname}`)).toEqual(["GET /v2/store"]);
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({ search: "NSE announcements", limit: "20" });
  });
  it("storeSearch refuses an out-of-pattern query BEFORE any request", async () => {
    const calls: Call[] = [], c = createApifyClient({ token: "t", fetch: fakeFetch(calls, () => jr({})) });
    for (const q of ["a", "x".repeat(101), "nse&token=1", "<script>", "a/../b"]) expect((await c.storeSearch(q)).ok).toBe(false);
    expect(calls).toEqual([]);
  });
  it("actorDetail: two GETs (the Actor and its default build); never /runs, never POST", async () => {
    const calls: Call[] = [], c = createApifyClient({ token: "t", fetch: fakeFetch(calls, (u) => (u.pathname.endsWith("/builds/default") ? jr({ data: BUILD }) : jr({ data: { ...STORE_ITEM, isPublic: true, pricingInfos: [{ pricingModel: "FREE" }, STORE_ITEM.currentPricingInfo], defaultRunOptions: { timeoutSecs: 3600, memoryMbytes: 1024, maxItems: null } } }))) });
    const r = await c.actorDetail(ID);
    expect(calls.map((x) => `${x.method} ${x.url.pathname}`)).toEqual([`GET /v2/acts/${ID}`, `GET /v2/acts/${ID}/builds/default`]);
    expect(r).toMatchObject({ ok: true, value: { isPublic: true, defaultRunOptions: { timeoutSecs: 3600, memoryMbytes: 1024, maxItems: null, maxTotalChargeUsd: null }, summary: { pricing: { model: "PAY_PER_EVENT" } } } });
    expect(r.ok && r.value.input?.fields).toHaveLength(2);
    expect(calls.some((x) => x.method !== "GET" || /\/runs|\/run-sync|\/call/.test(x.url.pathname))).toBe(false);
  });
  it("actorDetail refuses a non-id (username~name, a path) before any request; a missing build still reports the Actor", async () => {
    const calls: Call[] = [], c = createApifyClient({ token: "t", fetch: fakeFetch(calls, (u) => (u.pathname.endsWith("/builds/default") ? jr({}, 404) : jr({ data: STORE_ITEM }))) });
    for (const bad of ["some_dev~nse", "../users/me", ""]) expect((await c.actorDetail(bad)).ok).toBe(false);
    expect(calls).toEqual([]);
    const r = await c.actorDetail(ID);
    expect(r).toMatchObject({ ok: true, value: { input: null } });
  });
  it("a 403 or 401 from the store is reported, not retried; a 429 is retried within the read budget", async () => {
    let n = 0; const calls: Call[] = [];
    const c403 = createApifyClient({ token: "t", fetch: fakeFetch(calls, () => jr({}, 403)), sleep: async () => undefined });
    expect(await c403.storeSearch("nse news")).toMatchObject({ ok: false, code: "PERMISSION_DENIED" }); expect(calls).toHaveLength(1);
    const c429 = createApifyClient({ token: "t", fetch: fakeFetch([], () => (++n < 2 ? jr({}, 429) : jr({ data: { total: 0, items: [] } }))), sleep: async () => undefined });
    expect(await c429.storeSearch("nse news")).toMatchObject({ ok: true, value: { total: 0, items: [] } }); expect(n).toBe(2);
  });
});

describe("TWINS's site permission register annotates, never approves", () => {
  const a = (name: string, title: string | null = null, description: string | null = null) => ({ name, title, description, pricing: { model: "PAY_PER_EVENT", events: [], platformUsagePaidByUser: null } });
  it("Moneycontrol, RBI and PIB are PROHIBITED; licensed publishers need a licence: verdict BLOCKED_BY_SOURCE_TERMS", () => {
    for (const x of [a("moneycontrol-news"), a("rbi-circulars"), a("x", "PIB press releases"), a("x", null, "Reuters headlines")]) {
      const c = siteConcerns(x); expect(c.length).toBeGreaterThan(0); expect(discoveryVerdict(x, c)).toBe("BLOCKED_BY_SOURCE_TERMS");
    }
  });
  it("NSE, BSE, Screener, Investing.com and ForexFactory are NOT_REVIEWED (never 'allowed'): verdict NEEDS_TERMS_REVIEW", () => {
    for (const [x, site] of [[a("nse-corporate-announcements"), "nseindia.com"], [a("bse-filings"), "bseindia.com"], [a("screener-in-scraper"), "screener.in"], [a("x", "Investing.com calendar"), "investing.com"], [a("forexfactory-calendar"), "forexfactory.com"]] as const) {
      const c = siteConcerns(x); expect(c.map((y) => y.site)).toContain(site); expect(c.every((y) => y.permission === "NOT_REVIEWED")).toBe(true); expect(discoveryVerdict(x, c)).toBe("NEEDS_TERMS_REVIEW");
    }
  });
  it("an Actor naming no known site still NEEDS_REVIEW; the same site is listed once", () => {
    const x = a("generic-web-scraper", "Website Content Crawler"); expect(siteConcerns(x)).toEqual([]); expect(discoveryVerdict(x, [])).toBe("NEEDS_REVIEW");
    expect(siteConcerns(a("nse-nseindia", "NSE", "nseindia.com NSE")).filter((c) => c.site === "nseindia.com")).toHaveLength(1);
  });
  it("no verdict is ever an approval", () => {
    const verdicts = new Set([a("moneycontrol"), a("nse"), a("generic")].map((x) => discoveryVerdict(x, siteConcerns(x))));
    for (const v of verdicts) expect(v).not.toMatch(/APPROV|ALLOW|PERMIT/);
  });
});
