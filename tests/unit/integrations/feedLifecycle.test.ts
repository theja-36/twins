/**
 * RSS / Atom completion and the source lifecycle (21 Nov 2026). MOCKED providers only (no network). Fixtures model what the owner's real sources answered on 21 Nov 2026:
 * RBI (RSS, every time without a zone), NSE's directory address (301 to another host), PIB (an HTML page with 200), SEBI (an empty feed), BSE / Federal Reserve (usable entries).
 */
import { describe, expect, it } from "vitest";
import { fetchFeed, retryAfterSeconds } from "../../../apps/api/src/news/feedFetch";
import { createNewsFeedAdapter, feedTestFacts } from "../../../apps/api/src/integrations/adapters/newsFeed";
import { cleanEvidence } from "../../../apps/api/src/integrations/contract";
import { onTestResult, FRESH_DIMENSIONS } from "../../../apps/api/src/integrations/lifecycle";
import { deriveSourceLifecycle, SOURCE_STATES, type LifecycleFacts } from "../../../apps/api/src/news/sourceLifecycle";
import { accessBlocks, sourceById, sourceForHost } from "../../../apps/api/src/news/sourceCatalogue";
import { normaliseCandidates } from "../../../apps/api/src/news/pipeline";
import { parseDeclared } from "../../../packages/webintel/src/index";

const NOW = new Date("2026-11-21T15:00:00Z");
const ok = async () => undefined;
const asF = (f: unknown) => f as typeof fetch;
const RSS = (items: string) => `<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>${items}</channel></rss>`;
const ATOM = (entries: string) => `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>t</title>${entries}</feed>`;
const item = (t: string, link: string, date?: string) => `<item><title>${t}</title><link>${link}</link>${date ? `<pubDate>${date}</pubDate>` : ""}</item>`;
const entry = (t: string, link: string, published: string) => `<entry><title>${t}</title><link rel="alternate" href="${link}"/><id>${link}</id><published>${published}</published></entry>`;
const reply = (body: string, status = 200, headers: Record<string, string> = {}) => asF(async () => new Response(body, { status, headers }));
const get = (f: typeof fetch, hosts = ["rbi.org.in"], prev = {}) => fetchFeed("https://rbi.org.in/feed.xml", hosts, { fetch: f, resolve: ok }, prev);

describe("every feed answer is classified (what actually happened, never a generic failure)", () => {
  it("RSS 2.0 and Atom feeds with entries are FEED_OK; validators are kept for the next request", async () => {
    expect(await get(reply(RSS(item("a", "https://rbi.org.in/a", "Fri, 21 Nov 2026 10:00:00 +0530")), 200, { etag: '"abc"', "last-modified": "Fri, 21 Nov 2026 09:00:00 GMT" }))).toMatchObject({ ok: true, responseClass: "FEED_OK", format: "RSS", status: 200, etag: '"abc"', lastModified: "Fri, 21 Nov 2026 09:00:00 GMT" });
    expect(await get(reply(ATOM(entry("a", "https://rbi.org.in/a", "2026-11-21T10:00:00Z"))))).toMatchObject({ ok: true, responseClass: "FEED_OK", format: "ATOM" });
  });
  it("an empty feed is FEED_EMPTY (SEBI on 21 Nov), not a failure and not data", async () => {
    expect(await get(reply(RSS("")))).toMatchObject({ ok: true, responseClass: "FEED_EMPTY", items: [] });
  });
  it("conditional requests: the previous validators are sent; 304 is NOT_MODIFIED with no items", async () => {
    let sent: Record<string, string> = {};
    const f = asF(async (_u: string, init: RequestInit) => { sent = init.headers as Record<string, string>; return new Response(null, { status: 304, headers: { etag: '"abc"' } }); });
    expect(await get(f, ["rbi.org.in"], { etag: '"abc"', lastModified: "Fri, 21 Nov 2026 09:00:00 GMT" })).toMatchObject({ ok: true, responseClass: "NOT_MODIFIED", items: [], status: 304, etag: '"abc"' });
    expect(sent["if-none-match"]).toBe('"abc"'); expect(sent["if-modified-since"]).toBe("Fri, 21 Nov 2026 09:00:00 GMT");
    // a validator that is not short printable text is never sent back
    await get(f, ["rbi.org.in"], { etag: "bad\nvalue", lastModified: "x".repeat(65) }); expect(sent["if-none-match"]).toBeUndefined(); expect(sent["if-modified-since"]).toBeUndefined();
  });
  it("a web page where a feed was expected is NOT_A_FEED (PIB on 21 Nov); a DOCTYPE/ENTITY feed is FEED_UNSAFE_CONSTRUCT; a declared or real oversize is FEED_TOO_LARGE", async () => {
    expect(await get(reply("<!DOCTYPE html><html><head></head><body>PIB</body></html>"))).toMatchObject({ ok: false, responseClass: "NOT_A_FEED", reason: "NOT_A_FEED_HTML", code: "BAD_RESPONSE" });
    expect(await get(reply('<?xml version="1.0"?><!DOCTYPE rss [<!ENTITY x "y">]><rss><channel></channel></rss>'))).toMatchObject({ ok: false, responseClass: "FEED_UNSAFE_CONSTRUCT" });
    expect(await get(reply(RSS(""), 200, { "content-length": "9999999" }))).toMatchObject({ ok: false, responseClass: "FEED_TOO_LARGE" });
    expect(await fetchFeed("https://rbi.org.in/f", ["rbi.org.in"], { fetch: reply(RSS(item("x".repeat(500), "https://rbi.org.in/a"))), resolve: ok, maxBytes: 100 })).toMatchObject({ ok: false, responseClass: "FEED_TOO_LARGE" });
    expect(await get(reply("<rss><channel><item><title>never closed"))).toMatchObject({ ok: true, items: [] }); // malformed: no complete item is read, nothing is guessed
  });
  it("a redirect is never followed; it is reported with its target host and whether that host is the source's own (NSE's directory address on 21 Nov: 301 to www.nseindia.in)", async () => {
    let calls = 0; const moved = (to: string) => asF(async () => { calls++; return new Response(null, { status: 301, headers: { location: to } }); });
    expect(await fetchFeed("https://www.nseindia.com/static/rss-feed", ["nsearchives.nseindia.com", "www.nseindia.com"], { fetch: moved("https://www.nseindia.in/static/rss-feed"), resolve: ok })).toMatchObject({ ok: false, responseClass: "REDIRECTED", status: 301, redirectHost: "www.nseindia.in", redirectAllowed: false });
    expect(await fetchFeed("https://www.nseindia.com/a", ["nsearchives.nseindia.com", "www.nseindia.com"], { fetch: moved("https://nsearchives.nseindia.com/content/RSS/x.xml"), resolve: ok })).toMatchObject({ responseClass: "REDIRECTED", redirectHost: "nsearchives.nseindia.com", redirectAllowed: true });
    expect(await get(moved("/relative/path"))).toMatchObject({ responseClass: "REDIRECTED", redirectHost: "rbi.org.in", redirectAllowed: true });
    expect(calls).toBe(3); // one request each: never followed
  });
  it("refusals (401/403/418/451) are HTTP_REFUSED; 429 and 503 carry the provider's Retry-After; 5xx, other 4xx, network and time-out are distinct", async () => {
    for (const s of [401, 403, 418, 451]) expect(await get(reply("", s))).toMatchObject({ ok: false, code: "PERMISSION_DENIED", responseClass: "HTTP_REFUSED", status: s });
    expect(await get(reply("", 429, { "retry-after": "120" }))).toMatchObject({ code: "RATE_LIMITED", responseClass: "RATE_LIMITED", retryAfterSeconds: 120 });
    expect(await get(reply("", 503, { "retry-after": "999999" }))).toMatchObject({ code: "SERVER_ERROR", responseClass: "SERVER_ERROR", retryAfterSeconds: 86_400 });
    expect(await get(reply("", 500))).toMatchObject({ responseClass: "SERVER_ERROR", retryAfterSeconds: null });
    expect(await get(reply("", 404))).toMatchObject({ code: "BAD_RESPONSE", responseClass: "HTTP_ERROR", reason: "HTTP_404" });
    expect(await get(asF(async () => { throw new TypeError("fetch failed"); }))).toMatchObject({ code: "NETWORK", responseClass: "NETWORK_ERROR" });
    const ac = new AbortController(); ac.abort();
    expect(await fetchFeed("https://rbi.org.in/f", ["rbi.org.in"], { fetch: asF(async () => { const e = new Error("x"); e.name = "AbortError"; throw e; }), resolve: ok, signal: ac.signal })).toMatchObject({ code: "TIMEOUT", responseClass: "TIMEOUT" });
    expect(await fetchFeed("https://other.example/f", ["rbi.org.in"], { fetch: reply(RSS("")), resolve: ok })).toMatchObject({ code: "PERMISSION_DENIED", responseClass: "ADDRESS_REFUSED" });
  });
  it("Retry-After is read as seconds or an HTTP date and capped at one day", () => {
    expect(retryAfterSeconds("30")).toBe(30); expect(retryAfterSeconds(null)).toBeNull(); expect(retryAfterSeconds("soon")).toBeNull();
    expect(retryAfterSeconds(new Date(NOW.getTime() + 90_000).toUTCString(), NOW.getTime())).toBe(90);
    expect(retryAfterSeconds("99999999")).toBe(86_400);
  });
});

describe("what a connection test learned (bounded facts; a test never stores anything and never counts as data received)", () => {
  const facts = async (body: string, url = "https://rbi.org.in/f", hosts = ["rbi.org.in", "www.rbi.org.in"]) => feedTestFacts(await fetchFeed(url, hosts, { fetch: reply(body), resolve: ok }), hosts, NOW);
  it("RBI on 21 Nov: 10 entries, every time without a zone -> 0 usable, 10 without a zone; receivingData false", async () => {
    const ten = Array.from({ length: 10 }, (_, i) => item(`Press release ${i}`, `https://rbi.org.in/p${i}`, "Fri, 21 Nov 2026 19:30:00")).join("");
    expect(await facts(RSS(ten))).toEqual({ receivingData: false, evidence: { feedCheck: "FEED_OK", feedHttp: "2XX", feedItems: 10, feedUsable: 0, feedNoZone: 10, feedNoTime: 0, feedBadTime: 0 } });
  });
  it("usable entries make receivingData true; foreign hosts and missing times are counted, never accepted", async () => {
    const body = RSS(item("ok", "https://rbi.org.in/a", "Fri, 21 Nov 2026 10:00:00 GMT") + item("elsewhere", "https://evil.example/a", "Fri, 21 Nov 2026 10:00:00 GMT") + item("undated", "https://rbi.org.in/b"));
    expect(await facts(body)).toMatchObject({ receivingData: true, evidence: { feedItems: 3, feedUsable: 1, feedNoTime: 1 } });
  });
  it("an empty feed and a redirect are reported as such", async () => {
    expect(await facts(RSS(""))).toMatchObject({ receivingData: false, evidence: { feedCheck: "FEED_EMPTY", feedItems: 0 } });
    const r = await fetchFeed("https://www.nseindia.com/static/rss-feed", ["www.nseindia.com"], { fetch: asF(async () => new Response(null, { status: 301, headers: { location: "https://www.nseindia.in/x" } })), resolve: ok });
    expect(feedTestFacts(r, ["www.nseindia.com"], NOW)).toEqual({ receivingData: null, evidence: { feedCheck: "REDIRECTED", feedHttp: "3XX", feedRedirectHost: "www.nseindia.in", feedRedirectAllowed: false } });
  });
  it("only bounded counts, known codes and a plain host survive into the stored evidence", () => {
    expect(cleanEvidence({ feedCheck: "FEED_OK", feedItems: 10, feedUsable: -1, feedNoZone: 1.5, feedRedirectHost: "www.nseindia.in", feedHttp: "2XX", other: "x" } as never)).toEqual({ feedCheck: "FEED_OK", feedItems: 10, feedRedirectHost: "www.nseindia.in", feedHttp: "2XX" });
    expect(cleanEvidence({ feedRedirectHost: "https://evil/x?a=b", feedCheck: "SOMETHING_ELSE", feedItems: 10_000_000 } as never)).toEqual({});
  });
  it("the adapter reports the facts with the test result", async () => {
    const ad = createNewsFeedAdapter({ fetch: reply("<html><body>x</body></html>"), resolve: ok });
    expect(await ad.test({ config: { source: "rss-pib", feed_url: "https://www.pib.gov.in/ViewRss.aspx?reg=111" }, secret: {}, now: () => NOW, signal: new AbortController().signal })).toMatchObject({ ok: false, errorCode: "BAD_RESPONSE", evidence: { feedCheck: "NOT_A_FEED", feedHttp: "2XX" } });
  });
  it("a passing feed test proves the source can be read, never that data was received: ingestion, quality and the data time are left to collections", () => {
    const d = { ...FRESH_DIMENSIONS(), configState: "CONFIGURED" as const };
    const r = { ok: true, errorCode: null, latencyMs: 1, authenticated: true, receivingData: true };
    expect(onTestResult(d, r, { dataProof: "COLLECTION" })).toMatchObject({ connectivityState: "CONNECTED", ingestionState: "NONE", qualityState: "UNKNOWN" });
    expect(onTestResult(d, r)).toMatchObject({ ingestionState: "RECEIVING", qualityState: "OK" }); // a provider whose test IS the data fetch keeps the old rule
  });
  it("an administrator-declared format and offset makes zone-less times readable (never guessed); without it they stay refused", () => {
    const c = [{ title: "a", url: "https://rbi.org.in/a", publishedAt: "Fri, 21 Nov 2026 19:30:00" }];
    expect(normaliseCandidates(c, { now: new Date("2026-11-22T00:00:00Z"), maxItems: 10 }).rejected).toEqual([{ ref: "#1", reason: "TIMESTAMP_WITHOUT_ZONE" }]);
    const ok2 = normaliseCandidates(c, { now: new Date("2026-11-22T00:00:00Z"), maxItems: 10, declaredTime: (raw) => parseDeclared(raw, { format: "DD MMM YYYY HH:mm:ss", utcOffset: "+05:30" }) });
    expect(ok2.items.map((i) => i.publishedAt)).toEqual(["2026-11-21T14:00:00.000Z"]);
  });
});

describe("the reviewed access status gates approval and activation", () => {
  it("RBI (access denied), SEBI (permission required), PIB (robots) and Moneycontrol (terms prohibit) block; NSE, BSE, the Federal Reserve and a generic feed do not", () => {
    expect(["rss-rbi", "rss-sebi", "rss-pib", "moneycontrol"].map((id) => accessBlocks(sourceById(id)!))).toEqual([true, true, true, true]);
    expect(["rss-nse", "rss-bse", "rss-fed", "rss-generic"].map((id) => accessBlocks(sourceById(id)!))).toEqual([false, false, false, false]);
  });
  it("a website on Moneycontrol's hosts is recognised as Moneycontrol (exact host only)", () => {
    expect(sourceForHost("www.moneycontrol.com")?.id).toBe("moneycontrol"); expect(sourceForHost("MONEYCONTROL.COM")?.id).toBe("moneycontrol");
    expect(sourceForHost("www.moneycontrol.com.evil.net")).toBeUndefined(); expect(sourceForHost("example.org")).toBeUndefined();
  });
});

describe("the derived source lifecycle (state, reason, next permitted action)", () => {
  const base: LifecycleFacts = { kind: "FEED", disconnected: false, configured: true, enabled: false, everEnabled: false, access: { status: "AVAILABLE", blocks: false, note: "" }, licenceStatus: "UNKNOWN", approval: null, rulesApproved: null, lastTest: null, lastRun: null, lastSuccessAt: null, lastDataAt: null };
  const passed = (ev: Record<string, unknown>) => ({ passed: true, at: "2026-11-21T14:00:00.000Z", detail: { errorCode: null, authenticated: true, receivingData: (ev["ev_feedUsable"] as number) > 0, ...ev } });
  const failed = (ev: Record<string, unknown>) => ({ passed: false, at: "2026-11-21T14:00:00.000Z", detail: { errorCode: "BAD_RESPONSE", authenticated: false, receivingData: null, ...ev } });
  const usable = passed({ ev_feedCheck: "FEED_OK", ev_feedHttp: "2XX", ev_feedItems: 20, ev_feedUsable: 20, ev_feedNoZone: 0 });
  const L = (f: Partial<LifecycleFacts>) => deriveSourceLifecycle({ ...base, ...f });
  it("covers every state with its reason and next action", () => {
    const seen = new Set<string>();
    const cases: Array<[Partial<LifecycleFacts>, string, string, string]> = [
      [{ disconnected: true }, "DISCONNECTED", "DISCONNECTED", "RECONNECT"],
      [{ configured: false }, "NOT_CONFIGURED", "SETTINGS_INCOMPLETE", "COMPLETE_SETTINGS"],
      [{}, "CONFIGURED", "NOT_TESTED", "RUN_TEST"],
      [{ lastTest: failed({ ev_feedCheck: "REDIRECTED", ev_feedHttp: "3XX", ev_feedRedirectHost: "www.nseindia.in", ev_feedRedirectAllowed: false }) }, "CONNECTION_FAILED", "REDIRECT_TO_OTHER_HOST", "FIX_ADDRESS"],
      [{ lastTest: failed({ ev_feedCheck: "NOT_A_FEED", ev_feedHttp: "2XX" }) }, "CONNECTION_FAILED", "NOT_A_FEED", "FIX_ADDRESS"],
      [{ lastTest: failed({ ev_feedCheck: "RATE_LIMITED", ev_feedHttp: "429" }) }, "CONNECTION_FAILED", "RATE_LIMITED", "RETRY_LATER"],
      [{ lastTest: { passed: true, at: "2026-11-21T14:00:00.000Z", detail: { errorCode: null } } }, "TEST_PASSED", "DATA_NOT_MEASURED", "RUN_TEST"],
      [{ lastTest: passed({ ev_feedCheck: "FEED_EMPTY", ev_feedItems: 0, ev_feedUsable: 0 }) }, "WAITING_FOR_DATA", "FEED_EMPTY", "WAIT_FOR_PUBLISHER"],
      [{ lastTest: passed({ ev_feedCheck: "FEED_OK", ev_feedItems: 10, ev_feedUsable: 0, ev_feedNoZone: 10 }) }, "WAITING_FOR_DATA", "TIMES_WITHOUT_ZONE", "REQUEST_APPROVAL_WITH_TIME_ZONE"],
      [{ lastTest: usable }, "WAITING_FOR_LICENCE_APPROVAL", "LICENCE_NOT_REQUESTED", "REQUEST_APPROVAL"],
      [{ lastTest: usable, approval: { status: "PENDING", declaredTimeZone: false, withEvidence: false } }, "WAITING_FOR_LICENCE_APPROVAL", "LICENCE_PENDING", "WAIT_FOR_ADMIN"],
      [{ lastTest: usable, approval: { status: "REJECTED", declaredTimeZone: false, withEvidence: false } }, "WAITING_FOR_LICENCE_APPROVAL", "LICENCE_REJECTED", "REQUEST_APPROVAL_AGAIN"],
      [{ lastTest: usable, approval: { status: "APPROVED", declaredTimeZone: false, withEvidence: false } }, "VERIFIED", "READY_TO_TURN_ON", "TURN_ON"],
      [{ lastTest: usable, approval: { status: "APPROVED", declaredTimeZone: false, withEvidence: false }, enabled: true }, "ACTIVE", "NO_COLLECTION_YET", "COLLECT"],
      [{ lastTest: usable, approval: { status: "APPROVED", declaredTimeZone: false, withEvidence: false }, enabled: true, lastDataAt: "2026-11-21T14:30:00.000Z", lastRun: { status: "SUCCEEDED", at: "2026-11-21T14:30:00.000Z", inserted: 20, rejected: 0, errorCode: null, httpStatus: 200, responseClass: "FEED_OK" } }, "ACTIVE", "DATA_RECEIVED", "COLLECT"],
      [{ lastTest: usable, approval: { status: "APPROVED", declaredTimeZone: false, withEvidence: false }, everEnabled: true }, "PAUSED", "TURNED_OFF", "TURN_ON"],
      [{ lastTest: usable, approval: { status: "APPROVED", declaredTimeZone: false, withEvidence: false }, enabled: true, lastRun: { status: "FAILED", at: "2026-11-21T14:30:00.000Z", inserted: 0, rejected: 0, errorCode: "HTTP_500", httpStatus: 500, responseClass: "SERVER_ERROR" } }, "CONNECTION_FAILED", "LAST_COLLECTION_SERVER_ERROR", "RETRY_LATER"],
      [{ access: { status: "ACCESS_DENIED", blocks: true, note: "written permission needed" }, lastTest: passed({ ev_feedCheck: "FEED_OK", ev_feedItems: 10, ev_feedUsable: 0, ev_feedNoZone: 10 }) }, "BLOCKED", "ACCESS_ACCESS_DENIED", "OBTAIN_PERMISSION"],
      [{ lastTest: failed({ ev_feedCheck: "HTTP_REFUSED", ev_feedHttp: "403" }) }, "BLOCKED", "PROVIDER_HTTP_REFUSED_403", "OBTAIN_PERMISSION"],
    ];
    for (const [f, state, reason, next] of cases) { const r = L(f); expect([r.state, r.reason, r.next], JSON.stringify(f).slice(0, 160)).toEqual([state, reason, next]); seen.add(r.state); }
    expect([...seen].sort()).toEqual([...SOURCE_STATES].sort());
  });
  it("each stage is reported on its own: reached, data seen, verified, approval, active, data received", () => {
    const r = L({ access: { status: "ACCESS_DENIED", blocks: true, note: "n" }, lastTest: passed({ ev_feedCheck: "FEED_OK", ev_feedHttp: "2XX", ev_feedItems: 10, ev_feedUsable: 0, ev_feedNoZone: 10 }) });
    expect(r.stages).toEqual({ configured: true, reached: true, authentication: "NOT_REQUIRED", data: { items: 10, usable: 0, noZone: 10, noTime: null, badTime: null }, verified: false, approval: "NOT_AVAILABLE", active: false, dataReceived: false });
    expect(r.test).toMatchObject({ passed: true, check: "FEED_OK", http: "2XX" });
  });
  it("a declared time zone carried by the request lets a zone-less feed proceed to approval and activation", () => {
    const noZone = passed({ ev_feedCheck: "FEED_OK", ev_feedItems: 10, ev_feedUsable: 0, ev_feedNoZone: 10 });
    expect(L({ lastTest: noZone, approval: { status: "PENDING", declaredTimeZone: true, withEvidence: false } })).toMatchObject({ state: "WAITING_FOR_LICENCE_APPROVAL", reason: "LICENCE_PENDING" });
    expect(L({ lastTest: noZone, approval: { status: "APPROVED", declaredTimeZone: true, withEvidence: false }, enabled: true })).toMatchObject({ state: "ACTIVE" });
  });
  it("websites: terms (with the reviewed text) before any contact, then a test, then approved extraction rules; Moneycontrol is blocked whatever was requested", () => {
    const W = (f: Partial<LifecycleFacts>) => L({ kind: "WEBSITE", rulesApproved: false, ...f });
    expect(W({ lastTest: failed({ ev_webCheck: "TERMS_NOT_APPROVED", errorCode: "PERMISSION_DENIED" }) })).toMatchObject({ state: "WAITING_FOR_LICENCE_APPROVAL", reason: "TERMS_NOT_REQUESTED", next: "REQUEST_TERMS_REVIEW", stages: { reached: null } });
    expect(W({ approval: { status: "APPROVED", declaredTimeZone: false, withEvidence: true }, lastTest: { passed: true, at: "2026-11-21T14:00:00.000Z", detail: { ev_webCheck: "REACHED" } } })).toMatchObject({ state: "WAITING_FOR_LICENCE_APPROVAL", reason: "RULES_NOT_APPROVED", next: "WAIT_FOR_RULES_APPROVAL" });
    expect(W({ approval: { status: "APPROVED", declaredTimeZone: false, withEvidence: true }, rulesApproved: true, lastTest: { passed: true, at: "2026-11-21T14:00:00.000Z", detail: { ev_webCheck: "REACHED" } } })).toMatchObject({ state: "VERIFIED", next: "TURN_ON" });
    expect(W({ access: { status: "TERMS_PROHIBIT", blocks: true, note: "terms prohibit" }, licenceStatus: "NOT_PERMITTED", approval: { status: "PENDING", declaredTimeZone: false, withEvidence: false } })).toMatchObject({ state: "BLOCKED", reason: "ACCESS_TERMS_PROHIBIT", next: "OBTAIN_PERMISSION", stages: { approval: "NOT_AVAILABLE" } });
  });
  it("time alone never changes a state (no STALE by age)", () => {
    const f: Partial<LifecycleFacts> = { lastTest: { ...usable, at: "2020-01-01T00:00:00.000Z" }, approval: { status: "PENDING", declaredTimeZone: false, withEvidence: false } };
    expect(L(f).state).toBe("WAITING_FOR_LICENCE_APPROVAL");
    expect(L({ ...f, approval: { status: "APPROVED", declaredTimeZone: false, withEvidence: false }, enabled: true, lastDataAt: "2020-01-01T00:00:00.000Z" })).toMatchObject({ state: "ACTIVE", reason: "DATA_RECEIVED" });
  });
});
