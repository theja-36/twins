/** Stage 10.4: source catalogue invariants, feed parsing, the pure normalisation pipeline, controlled egress (SSRF), the news-feed adapter and the Apify client/adapter (fake fetch, no network). */
import { describe, expect, it } from "vitest";
import { NEWS_SOURCES, collectable, sourceById } from "../../../apps/api/src/news/sourceCatalogue";
import { parseFeed } from "../../../apps/api/src/news/feedParser";
import { normaliseCandidates, parsePublished, urlDedupeKey } from "../../../apps/api/src/news/pipeline";
import { fetchFeed } from "../../../apps/api/src/news/feedFetch";
import { createNewsFeedAdapter } from "../../../apps/api/src/integrations/adapters/newsFeed";
import { createApifyAdapter, createApifyClient, isActorId } from "../../../apps/api/src/integrations/adapters/apify";
import { computeNewsDedupeHash } from "../../../packages/ingestion/src/dedupe";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";

const NOW = new Date("2026-11-02T05:00:00Z");
const asF = (f: unknown) => f as typeof fetch;
const jr = (b: unknown, status = 200, h: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", ...h } });
const RSS = (items: string) => `<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>${items}</channel></rss>`;
const item = (t: string, l: string, d?: string, extra = "") => `<item><title>${t}</title><link>${l}</link>${d ? `<pubDate>${d}</pubDate>` : ""}${extra}</item>`;
const ok = async () => undefined;

describe("source catalogue: licence honesty", () => {
  it("UNKNOWN is never approved: every non-approved source requires approval; unlicensed or unverified sources are not collectable", () => {
    for (const s of NEWS_SOURCES) { if (s.licence.status !== "APPROVED_TERMS") expect(s.approvalRequired, s.id).toBe(true); expect(s.provenance).toBe("LIVE_WHEN_COLLECTED"); }
    expect(collectable(sourceById("reuters")!)).toBe(false); expect(sourceById("reuters")!.licence.status).toBe("LICENCE_REQUIRED");
    expect(collectable(sourceById("google-news")!)).toBe(false); expect(sourceById("google-news")!.collector).toBe("NONE");
    expect(collectable(sourceById("gdelt")!)).toBe(false); // driven by the existing exporter, not the hub
    expect(collectable(sourceById("rss-generic")!) && collectable(sourceById("apify")!)).toBe(true);
    expect(sourceById("apify")!.paid).toBe(true); expect(NEWS_SOURCES.some((s) => s.licence.status === "APPROVED_TERMS")).toBe(false); // nothing is pre-approved
  });
  it("official sources are restricted to their own hosts; ids are unique", () => {
    expect(sourceById("rss-rbi")!.allowedHosts).toEqual(["rbi.org.in", "www.rbi.org.in"]); expect(new Set(NEWS_SOURCES.map((s) => s.id)).size).toBe(NEWS_SOURCES.length);
  });
});

describe("feed parser", () => {
  it("reads RSS and Atom, CDATA and entities, and caps items", () => {
    const r = parseFeed(RSS(item("<![CDATA[Rate &amp; hold]]>", "https://rbi.org.in/a", "Mon, 02 Nov 2026 04:30:00 GMT")));
    expect(r.ok && r.items[0]).toMatchObject({ title: "Rate &amp; hold", url: "https://rbi.org.in/a" });
    const a = parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>A &amp; B</title><link rel="alternate" href="https://example.org/x"/><published>2026-11-02T04:00:00Z</published><id>urn:1</id></entry></feed>`);
    expect(a.ok && a.format).toBe("ATOM"); expect(a.ok && a.items[0]).toMatchObject({ title: "A & B", url: "https://example.org/x", publishedAt: "2026-11-02T04:00:00Z" });
    const many = parseFeed(RSS(Array.from({ length: 500 }, (_, i) => item(`t${i}`, `https://e.org/${i}`, "Mon, 02 Nov 2026 04:30:00 GMT")).join(""))); expect(many.ok && many.items.length).toBe(200);
  });
  it("refuses DOCTYPE/ENTITY (XXE and entity expansion), non-feeds and oversize documents", () => {
    expect(parseFeed(`<?xml version="1.0"?><!DOCTYPE r [<!ENTITY x "y">]><rss><channel></channel></rss>`)).toEqual({ ok: false, error: "FEED_FORBIDDEN_CONSTRUCT" });
    expect(parseFeed("<html></html>")).toEqual({ ok: false, error: "FEED_NOT_RSS_OR_ATOM" }); expect(parseFeed("<rss>" + "x".repeat(2_100_000))).toEqual({ ok: false, error: "FEED_TOO_LARGE" });
  });
});

describe("normalisation pipeline: nothing is invented", () => {
  const c = (title: unknown, url: unknown, publishedAt: unknown, summary?: unknown) => ({ title, url, publishedAt, summary });
  it("publication time is parsed strictly: missing, relative, offset-less and future times are rejected, never guessed", () => {
    expect(parsePublished("Mon, 02 Nov 2026 04:30:00 GMT")).toEqual({ ok: true, iso: "2026-11-02T04:30:00.000Z" });
    expect(parsePublished("2026-11-02T10:00:00+05:30")).toEqual({ ok: true, iso: "2026-11-02T04:30:00.000Z" });
    expect(parsePublished(undefined)).toEqual({ ok: false, reason: "MISSING_TIMESTAMP" }); expect(parsePublished("  ")).toEqual({ ok: false, reason: "MISSING_TIMESTAMP" });
    for (const bad of ["yesterday", "2 hours ago", "2026-11-02", "11/02/2026", "21-Nov-2026 19:30:00", 12345, "0001-01-01T00:00:00Z"]) expect(parsePublished(bad), String(bad)).toMatchObject({ ok: false, reason: "INVALID_TIMESTAMP" });
    // a date AND time with no zone (RBI's feed, 21 Nov 2026) has its own reason: refused, never assigned a zone
    for (const noZone of ["2026-11-02T10:00:00", "2026-11-02 10:00", "Fri, 21 Nov 2026 19:30:00", "21 Nov 2026 19:30"]) expect(parsePublished(noZone), noZone).toEqual({ ok: false, reason: "TIMESTAMP_WITHOUT_ZONE" });
    const r = normaliseCandidates([c("Future", "https://e.org/f", "2026-11-03T00:00:00Z")], { now: NOW, maxItems: 10 }); expect(r.rejected).toEqual([{ ref: "#1", reason: "FUTURE_TIMESTAMP" }]);
  });
  it("rejects missing headlines and unsafe URLs, strips markup, dedupes within a batch with the same identity as the evidence ledger", () => {
    const r = normaliseCandidates([c("<b>Hello</b>\u0000 world", "https://e.org/a/", "2026-11-02T04:00:00Z", "<p>sum</p>"), c("Dup", "https://E.org/a", "2026-11-02T04:00:00Z"), c("", "https://e.org/b", "2026-11-02T04:00:00Z"), c("x", "http://e.org/c", "2026-11-02T04:00:00Z"), c("x", "https://127.0.0.1/c", "2026-11-02T04:00:00Z"), c("x", "https://u:p@e.org/c", "2026-11-02T04:00:00Z"), c("x", "javascript:alert(1)", "2026-11-02T04:00:00Z")], { now: NOW, maxItems: 10 });
    expect(r.items).toHaveLength(1); expect(r.items[0]).toMatchObject({ headline: "Hello world", bodyExcerpt: "sum", publishedAt: "2026-11-02T04:00:00.000Z" });
    expect(r.rejected.map((x) => x.reason)).toEqual(["DUPLICATE_IN_BATCH", "MISSING_HEADLINE", "BAD_URL", "BAD_URL", "BAD_URL", "BAD_URL"]);
    expect(urlDedupeKey("https://e.org/a/")).toBe(computeNewsDedupeHash("https://e.org/a/"));
  });
  it("enforces the source's host list, the relevance filter and the item cap", () => {
    const r = normaliseCandidates([c("RBI holds repo", "https://rbi.org.in/a", "2026-11-02T04:00:00Z"), c("RBI holds repo", "https://evil.example/a", "2026-11-02T04:00:00Z"), c("Cricket", "https://rbi.org.in/b", "2026-11-02T04:00:00Z")], { now: NOW, maxItems: 10, allowedHosts: ["rbi.org.in"], keywords: ["repo"] });
    expect(r.items.map((i) => i.sourceUrl)).toEqual(["https://rbi.org.in/a"]); expect(r.rejected.map((x) => x.reason)).toEqual(["URL_HOST_NOT_ALLOWED", "NOT_RELEVANT"]);
    expect(normaliseCandidates([c("a", "https://e.org/1", "2026-11-02T04:00:00Z"), c("b", "https://e.org/2", "2026-11-02T04:00:00Z")], { now: NOW, maxItems: 1 }).rejected).toEqual([{ ref: "#2", reason: "TOO_MANY_ITEMS" }]);
  });
});

describe("controlled egress for feeds (SSRF)", () => {
  const body = RSS(item("t", "https://rbi.org.in/a", "Mon, 02 Nov 2026 04:30:00 GMT"));
  it("refuses http, credentials, private or literal addresses, odd ports, disallowed hosts and private DNS resolutions before any request", async () => {
    let calls = 0; const f = asF(async () => { calls++; return new Response(body); });
    for (const u of ["http://rbi.org.in/f", "https://u:p@rbi.org.in/f", "https://127.0.0.1/f", "https://169.254.169.254/latest", "https://rbi.org.in:8443/f", "https://other.example/f", "https://localhost/f", "not a url"]) {
      const r = await fetchFeed(u, ["rbi.org.in"], { fetch: f, resolve: ok }); expect(r, u).toMatchObject({ ok: false, code: "PERMISSION_DENIED" });
    }
    const dns = await fetchFeed("https://rbi.org.in/f", ["rbi.org.in"], { fetch: f, resolve: async () => { throw new Error("private"); } }); expect(dns).toMatchObject({ ok: false, code: "PERMISSION_DENIED" });
    expect(calls).toBe(0);
  });
  it("maps provider failures to fixed codes and never echoes the URL", async () => {
    const run = (f: unknown, sig?: AbortSignal) => fetchFeed("https://rbi.org.in/f?token=SECRETVALUE", ["rbi.org.in"], { fetch: asF(f), resolve: ok, ...(sig ? { signal: sig } : {}) });
    expect(await run(async () => new Response(body, { status: 200 }))).toMatchObject({ ok: true, format: "RSS" });
    expect((await run(async () => new Response("", { status: 429 }))).ok).toBe(false);
    const codes = await Promise.all([429, 500, 403, 404].map(async (s) => (await run(async () => new Response("", { status: s }))) as { code: string }));
    expect(codes.map((x) => x.code)).toEqual(["RATE_LIMITED", "SERVER_ERROR", "PERMISSION_DENIED", "BAD_RESPONSE"]);
    expect(await run(async () => { throw new TypeError("net"); })).toMatchObject({ code: "NETWORK" });
    const ac = new AbortController(); ac.abort(); expect(await run(async () => { const e = new Error("a"); e.name = "AbortError"; throw e; }, ac.signal)).toMatchObject({ code: "TIMEOUT" });
    // a web page where a feed was expected (PIB's answer on 21 Nov 2026) is NOT_A_FEED, not "untrusted data"; other non-feed text stays a parse refusal
    expect(await run(async () => new Response("<html>nope</html>"))).toMatchObject({ code: "BAD_RESPONSE", reason: "NOT_A_FEED_HTML", responseClass: "NOT_A_FEED", status: 200 });
    expect(await run(async () => new Response("<!DOCTYPE html><html><body>x</body></html>"))).toMatchObject({ reason: "NOT_A_FEED_HTML", responseClass: "NOT_A_FEED" });
    expect(await run(async () => new Response("plain words"))).toMatchObject({ reason: "FEED_NOT_RSS_OR_ATOM", responseClass: "NOT_A_FEED" });
    expect(await run(async () => { throw Object.assign(new TypeError("redirect"), {}); })).toMatchObject({ ok: false });
    expect(JSON.stringify(await run(async () => new Response("", { status: 500 })))).not.toContain("SECRETVALUE");
  });
  it("the news-feed adapter needs no credential, reports receivingData only when an item has a valid time, and is host-restricted by source", async () => {
    // each source's entries link to that source's own host (an entry linking elsewhere is not usable evidence: the ledger refuses it)
    const ad = createNewsFeedAdapter({ fetch: asF(async (u: string) => new Response(RSS(item("t", `https://${new URL(u).hostname}/a`, "Mon, 02 Nov 2026 04:30:00 GMT")))), resolve: ok });
    const t = (cfg: Record<string, string | number>) => ad.test({ config: cfg, secret: {}, now: () => NOW, signal: new AbortController().signal });
    expect(await t({ source: "rss-rbi", feed_url: "https://rbi.org.in/f" })).toMatchObject({ ok: true, authenticated: true, receivingData: true });
    expect(await t({ source: "rss-rbi", feed_url: "https://evil.example/f" })).toMatchObject({ ok: false, errorCode: "PERMISSION_DENIED" });
    // the exchanges' own feeds (NSE's archive host, BSE's notices) are accepted only on their own hosts, and a feed URL for one exchange cannot borrow the other's source
    expect(await t({ source: "rss-nse", feed_url: "https://nsearchives.nseindia.com/content/RSS/Financial_Results.xml" })).toMatchObject({ ok: true, receivingData: true });
    expect(await t({ source: "rss-bse", feed_url: "https://www.bseindia.com/data/xml/notices.xml" })).toMatchObject({ ok: true, receivingData: true });
    expect(await t({ source: "rss-nse", feed_url: "https://www.bseindia.com/data/xml/notices.xml" })).toMatchObject({ ok: false, errorCode: "PERMISSION_DENIED" });
    expect(await t({ source: "bogus", feed_url: "https://rbi.org.in/f" })).toMatchObject({ ok: false });
    const undated = createNewsFeedAdapter({ fetch: asF(async () => new Response(RSS(item("t", "https://e.org/a")))), resolve: ok });
    expect((await undated.test({ config: { source: "rss-generic", feed_url: "https://e.org/f" }, secret: {}, now: () => NOW, signal: new AbortController().signal })).receivingData).toBe(false);
    const foreign = createNewsFeedAdapter({ fetch: asF(async () => new Response(body)), resolve: ok }); // entries on rbi.org.in, feed on NSE's host
    expect(await foreign.test({ config: { source: "rss-nse", feed_url: "https://nsearchives.nseindia.com/content/RSS/x.xml" }, secret: {}, now: () => NOW, signal: new AbortController().signal })).toMatchObject({ ok: true, receivingData: false, evidence: { feedCheck: "FEED_OK", feedItems: 1, feedUsable: 0 } });
  });
});

describe("Apify client and adapter", () => {
  const TOKEN = "apify_api_TOPSECRETTOKEN123";
  const run = (o: Record<string, unknown> = {}) => ({ data: { id: "RUN12345", actId: "ACT1", status: "RUNNING", defaultDatasetId: "DS12345", usageTotalUsd: 0.1234, startedAt: "2026-11-02T04:00:00.000Z", ...o } });
  it("authenticates with a Bearer header to the fixed host; failures map to fixed codes; the token never appears in a result", async () => {
    const seen: Array<{ url: string; h: Record<string, string> }> = [];
    const mk = (f: unknown) => createApifyAdapter({ fetch: asF(f) });
    const t = (a: ReturnType<typeof mk>, token = TOKEN) => a.test({ config: {}, secret: { api_token: token }, now: () => NOW, signal: new AbortController().signal });
    const good = await t(mk(async (url: string, init: RequestInit) => { seen.push({ url, h: init.headers as Record<string, string> }); return jr({ data: { username: "me" } }); }));
    expect(good).toMatchObject({ ok: true, authenticated: true, receivingData: null }); expect(seen[0]!.url).toBe("https://api.apify.com/v2/users/me"); expect(seen[0]!.h["authorization"]).toBe(`Bearer ${TOKEN}`);
    const codes = await Promise.all([[401, "CREDENTIAL_EXPIRED"], [403, "PERMISSION_DENIED"], [429, "RATE_LIMITED"], [500, "SERVER_ERROR"]].map(async ([s, c]) => [(await t(mk(async () => jr({}, s as number)))).errorCode, c]));
    for (const [got, want] of codes) expect(got).toBe(want);
    expect((await t(mk(async () => { throw new TypeError("x"); }))).errorCode).toBe("NETWORK"); expect((await t(mk(async () => new Response("<html>")))).errorCode).toBe("BAD_RESPONSE");
    expect(JSON.stringify(await t(mk(async () => jr({}, 401))))).not.toContain(TOKEN); expect((await createApifyAdapter().test({ config: {}, secret: {}, now: () => NOW, signal: new AbortController().signal })).errorCode).toBe("AUTH_FAILED");
  });
  it("reads are retried a bounded number of times honouring 429, but starting a run is attempted EXACTLY ONCE", async () => {
    let gets = 0, posts = 0; const sleeps: number[] = [];
    const f = asF(async (_u: string, init: RequestInit) => { if (init.method === "POST") { posts++; return jr({}, 503); } gets++; return gets < 3 ? jr({}, 429, { "retry-after": "1" }) : jr(run({ status: "SUCCEEDED" })); });
    const c = createApifyClient({ token: TOKEN, fetch: f, sleep: async (ms) => { sleeps.push(ms); } });
    expect(await c.run("RUN12345")).toMatchObject({ ok: true, value: { status: "SUCCEEDED", usageTotalUsd: 0.1234 } }); expect(gets).toBe(3); expect(sleeps).toEqual([1000, 1000]);
    expect(await c.startRun("user~actor", { q: 1 }, { timeoutSecs: 60, memoryMbytes: 1024, maxItems: 10, maxTotalChargeUsd: 0.5 })).toMatchObject({ ok: false, code: "SERVER_ERROR" }); expect(posts).toBe(1);
    let g2 = 0; const always = createApifyClient({ token: TOKEN, fetch: asF(async () => { g2++; return jr({}, 500); }), sleep: async () => undefined, maxReadAttempts: 3 }); await always.run("RUN12345"); expect(g2).toBe(3);
  });
  it("starts a run with an explicit timeout, item cap and hard cost cap, and the frozen input as the body", async () => {
    let seen: { url: string; body: unknown } | null = null;
    const c = createApifyClient({ token: TOKEN, fetch: asF(async (url: string, init: RequestInit) => { seen = { url, body: JSON.parse(String(init.body)) }; return jr(run({ status: "READY" })); }) });
    const r = await c.startRun("user/actor-name", { startUrls: [{ url: "https://e.org" }] }, { timeoutSecs: 90, memoryMbytes: 1024, maxItems: 25, maxTotalChargeUsd: 0.75 });
    expect(r).toMatchObject({ ok: true, value: { id: "RUN12345", status: "READY", defaultDatasetId: "DS12345" } });
    const u = new URL(seen!.url); expect(u.pathname).toBe("/v2/acts/user~actor-name/runs"); expect(Object.fromEntries(u.searchParams)).toMatchObject({ timeout: "90", memory: "1024", maxItems: "25", maxTotalChargeUsd: "0.75", waitForFinish: "0" }); expect(seen!.body).toEqual({ startUrls: [{ url: "https://e.org" }] });
    expect(await c.startRun("../etc/passwd", {}, { timeoutSecs: 60, memoryMbytes: 1024, maxItems: 1, maxTotalChargeUsd: 1 })).toMatchObject({ ok: false });
  });
  it("validates provider responses: unknown statuses, bad ids, negative or non-numeric usage are not trusted; dataset pages are bounded", async () => {
    const mk = (b: unknown, h: Record<string, string> = {}) => createApifyClient({ token: TOKEN, fetch: asF(async () => jr(b, 200, h)) });
    expect(await mk(run({ status: "WEIRD" })).run("RUN12345")).toMatchObject({ ok: false, code: "BAD_RESPONSE" }); expect(await mk(run({ id: "bad id!" })).run("RUN12345")).toMatchObject({ ok: false });
    expect((await mk(run({ usageTotalUsd: -1 })).run("RUN12345") as { value: { usageTotalUsd: number | null } }).value.usageTotalUsd).toBeNull(); expect((await mk(run({ usageTotalUsd: "0.1" })).run("RUN12345") as { value: { usageTotalUsd: number | null } }).value.usageTotalUsd).toBeNull();
    const p = await mk([{ a: 1 }, "junk", null, { b: 2 }], { "x-apify-pagination-total": "250" }).items("DS12345", { offset: 0, limit: 100 }); expect(p).toMatchObject({ ok: true, value: { items: [{ a: 1 }, { b: 2 }], total: 250 } });
    expect(await mk({}).items("DS12345", { offset: 0, limit: 100 })).toMatchObject({ ok: false, code: "BAD_RESPONSE" }); expect(await mk([]).items("DS12345", { offset: 0, limit: 5000 })).toMatchObject({ ok: false });
    expect(isActorId("user~actor") && isActorId("user/actor") && isActorId("a1b2c3d4e5f6g7h8")).toBe(true); expect(isActorId("../x") || isActorId("a b~c") || isActorId("")).toBe(false);
  });
  it("both adapters register in the catalogue as FULL hub providers", () => {
    const cat = buildCatalogue({}, [createApifyAdapter(), createNewsFeedAdapter()]);
    expect(cat.manifests.find((m) => m.id === "apify")).toMatchObject({ hubSupport: "FULL", category: "NEWS" }); expect(cat.manifests.find((m) => m.id === "news-feed")).toMatchObject({ authMethod: "NONE" });
    expect(cat.manifests.find((m) => m.id === "apify")!.fields.filter((f) => f.secret).map((f) => f.key)).toEqual(["api_token"]);
  });
});
