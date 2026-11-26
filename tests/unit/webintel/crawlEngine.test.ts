/**
 * The web-intelligence crawl engine (real Crawlee CheerioCrawler) against a LOCAL fixture site on 127.0.0.1 through the TWINS egress client. No internet access: the fixture names are pinned to loopback by the
 * test-only `fixtureEgress` policy; the production policy's refusals are tested separately in egress.test.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assessCrawl, baselineFrom, crawl, fixtureEgress, rulesSha256, urlKey, USER_AGENT, validateRules, type CrawlResult, type KnownPage, type WebRules } from "@twins/webintel";
import { startFixtureSite, type FixtureSite } from "../../support/webFixtureSite";

let site: FixtureSite;
beforeAll(async () => { site = await startFixtureSite(); });
afterAll(async () => { await site.close(); });
beforeEach(() => { site.layout = "v1"; site.robots = "User-agent: *\nDisallow: /private/\n"; site.articles = 3; site.hits.length = 0; });

const NOW = () => new Date("2026-11-20T12:00:00Z");
const egress = () => fixtureEgress(site.hosts, { allowedDomains: ["news.fixture.test"] });
function rules(over: Record<string, unknown> = {}, discovery: Record<string, unknown> = {}): WebRules {
  const raw = { schema: 1, discovery: { mode: "LISTING", startUrls: [site.url("/news/")], linkSelector: "a[href]", maxArticlesPerRun: 20, recheckHours: 24, ...discovery },
    fetch: { mode: "HTTP" }, extract: { title: [{ from: "meta", selector: "og:title" }, { from: "css", selector: "h1" }], publishedAt: [{ from: "meta", selector: "article:published_time" }, { from: "jsonld", selector: "datePublished" }], summary: [{ from: "meta", selector: "description" }], author: [{ from: "jsonld", selector: "author.name" }] },
    metadata: [{ key: "category", rule: [{ from: "css", selector: ".category" }] }], validation: { minTitleChars: 10, minBodyChars: 0, maxAgeDays: null }, politeness: { requestsPerMinute: 60, maxConcurrency: 2 }, ...over };
  const v = validateRules(raw, (u) => egress().check(u), { browserAllowed: true }); if (!v.ok) throw new Error(JSON.stringify(v.issues)); return v.rules;
}
const run = (r: WebRules, known: ReadonlyMap<string, KnownPage> = new Map()) => crawl({ rules: r, egress: egress(), known, now: NOW, limits: { jobTimeoutMs: 30_000 } });
const knownFrom = (res: CrawlResult): Map<string, KnownPage> => new Map(res.pages.filter((p) => p.kind === "ARTICLE" || p.kind === "LISTING").map((p) => [urlKey(p.url), { url: p.url, etag: p.etag, lastModified: p.lastModified, contentSha256: p.extraction?.contentSha256 ?? null, evidenceId: p.status === "EXTRACTED" ? "00000000-0000-4000-8000-000000000001" : null, firstSeenAt: p.fetchedAt }]));

describe("LISTING crawl over HTTP (CheerioCrawler + TWINS egress client)", () => {
  it("extracts every article with provenance, respects robots and the allowlist, and identifies itself honestly", async () => {
    const res = await run(rules());
    expect(res.stop).toBeNull();
    expect(res.items.map((i) => i.extraction.fields.title?.value).sort()).toEqual(["RBI policy note number 1 for markets", "RBI policy note number 2 for markets", "RBI policy note number 3 for markets"]);
    const a1 = res.items.find((i) => i.url.endsWith("/a1.html"))!;
    expect(a1.extraction.publishedAt).toBe("2026-11-20T09:01:00.000Z");
    expect(a1.extraction.fields.summary?.value).toBe("Summary of note 1: rates unchanged.");
    expect(a1.extraction.fields.author?.value).toBe("Desk 1");
    expect(a1.extraction.fields.metadata["category"]?.value).toBe("Monetary policy");
    expect(res.items.find((i) => i.url.endsWith("/a2.html"))?.extraction.fields.title?.value).toBe("RBI policy note number 2 for markets"); // gzip-encoded response, decoded inside the byte cap
    const byStatus = (s: string) => res.pages.filter((p) => p.status === s).map((p) => new URL(p.url).pathname + (p.reason ? `:${p.reason}` : ""));
    expect(byStatus("ROBOTS_DISALLOWED")).toEqual(["/private/secret.html:ROBOTS"]);
    expect(byStatus("POLICY_BLOCKED").sort()).toEqual(["/news/a1.html:PRIVATE_ADDRESS", "/x.html:HOST_NOT_ALLOWED"]);
    expect(byStatus("FETCH_FAILED")).toEqual(["/about.html:HTTP_404"]);
    expect(site.hits.some((h) => h.path.startsWith("/private"))).toBe(false); // never requested
    expect(site.hits.every((h) => h.ua === USER_AGENT)).toBe(true);
    expect(site.hits[0]?.path).toBe("/robots.txt");
    expect(res.feedHint).toBe(site.url("/feed.xml"));
    expect(res.stats.requests).toBeGreaterThanOrEqual(6); expect(res.stats.bytes).toBeGreaterThan(1000);
    const a = assessCrawl({ result: res, rules: rules(), ruleVersion: 1, rulesSha256: rulesSha256(rules()), baseline: null, keywords: [], now: NOW(), sourceId: "s", jobId: "j", attempt: 1, checkUrl: (u) => egress().check(u).ok });
    expect(a.outcome).toBe("SUCCEEDED"); expect(a.candidates).toHaveLength(3); expect(a.hold).toBeNull();
    expect(a.candidates[0]?.provenance).toMatchObject({ collector: "twins-web-intel", ruleVersion: 1, extractorVersion: "twins-webintel/1", fetchMode: "HTTP", publishedFrom: "rule:0" });
  });
  it("incremental: a second crawl sends conditional requests and records NOT_MODIFIED; known evidence past the recheck window is not fetched at all", async () => {
    const first = await run(rules()); site.hits.length = 0;
    const second = await run(rules(), knownFrom(first));
    expect(second.items).toHaveLength(0);
    expect(second.pages.filter((p) => p.status === "NOT_MODIFIED").map((p) => new URL(p.url).pathname).sort()).toEqual(["/news/a1.html", "/news/a2.html", "/news/a3.html"]);
    expect(site.hits.filter((h) => h.path.startsWith("/news/a")).every((h) => h.conditional)).toBe(true);
    site.hits.length = 0;
    const later = await crawl({ rules: rules(), egress: egress(), known: knownFrom(first), now: () => new Date("2026-11-23T12:00:00Z"), limits: { jobTimeoutMs: 30_000 } });
    expect(later.stats.knownSkipped).toBe(3); expect(site.hits.filter((h) => h.path.startsWith("/news/a"))).toHaveLength(0);
  });
  it("a changed page layout is detected against the approved baseline and HOLDS the source (nothing is guessed or re-mapped)", async () => {
    const r = rules(), base = baselineFrom(await run(r)); site.layout = "v2";
    const res = await run(r), a = assessCrawl({ result: res, rules: r, ruleVersion: 1, rulesSha256: rulesSha256(r), baseline: base, keywords: [], now: NOW(), sourceId: "s", jobId: "j", attempt: 1, checkUrl: () => true });
    expect(a.outcome).toBe("STRUCTURE_CHANGED"); expect(a.hold).toBe("STRUCTURE_CHANGED"); expect(a.structure.detail).toBe("LISTING_HAS_NO_LINKS"); expect(a.candidates).toHaveLength(0);
    // the same failure without a baseline is EXTRACTION_FAILING, not a structure change
    expect(assessCrawl({ result: res, rules: r, ruleVersion: 1, rulesSha256: "x", baseline: null, keywords: [], now: NOW(), sourceId: "s", jobId: "j", attempt: 1, checkUrl: () => true }).hold).toBe("EXTRACTION_FAILING");
  });
  it("article pages that lose their required fields are a structure change too (FEED discovery keeps the article pages)", async () => {
    const r = rules({}, { mode: "FEED", startUrls: [site.url("/feed.xml")], linkSelector: undefined }); const base = baselineFrom(await run(r));
    expect(base.found).toMatchObject({ title: true, publishedAt: true });
    site.layout = "v2"; const res = await run(r), a = assessCrawl({ result: res, rules: r, ruleVersion: 2, rulesSha256: "x", baseline: base, keywords: [], now: NOW(), sourceId: "s", jobId: "j", attempt: 1, checkUrl: () => true });
    // v2 pages have no og:title (title is missing); the feed's own time is a labelled fallback, never invented
    expect(a.outcome).toBe("STRUCTURE_CHANGED"); expect(a.structure.detail).toBe("REQUIRED_FIELDS_MISSING_3_OF_3");
    expect(res.pages.filter((p) => p.kind === "ARTICLE").every((p) => p.reason === "MISSING_TITLE")).toBe(true);
  });
});

describe("other discovery modes", () => {
  it("SITEMAP: newest entries first, each page extracted", async () => {
    const res = await run(rules({}, { mode: "SITEMAP", startUrls: [site.url("/sitemap.xml")], linkSelector: undefined, maxArticlesPerRun: 2 }));
    expect(res.items.map((i) => new URL(i.url).pathname)).toEqual(expect.arrayContaining(["/news/a3.html", "/news/a2.html"])); expect(res.items).toHaveLength(2);
  });
  it("LISTING_ITEMS: items extracted in place, no article page fetched", async () => {
    const r = rules({ extract: { title: [{ from: "css", selector: ".t" }], publishedAt: [{ from: "css", selector: "time", attribute: "datetime" }], url: [{ from: "css", selector: "a", attribute: "href" }] }, metadata: [{ key: "kind", rule: [{ from: "css", selector: ".cat" }] }] }, { mode: "LISTING_ITEMS", startUrls: [site.url("/items/")], itemSelector: "tr.row", linkSelector: undefined });
    const res = await run(r);
    expect(res.items.map((i) => i.extraction.fields.title?.value)).toEqual(["Circular 1 on margin rules for brokers", "Circular 2 on margin rules for brokers", "Circular 3 on margin rules for brokers"]);
    expect(res.items[0]?.url).toBe(site.url("/news/a1.html")); expect(res.items[0]?.extraction.fields.metadata["kind"]?.value).toBe("Circular");
    expect(site.hits.filter((h) => h.path.startsWith("/news/a"))).toHaveLength(0);
  });
});

describe("stops: never retried, never bypassed", () => {
  const start = (path: string) => rules({}, { startUrls: [site.url(path)] });
  it("robots.txt answering 503 disallows the whole host: nothing but robots.txt is requested", async () => {
    site.robots = 503; const res = await run(rules());
    expect(res.stop?.code).toBe("ROBOTS_DISALLOWED"); expect(site.hits.map((h) => h.path)).toEqual(["/robots.txt"]);
  });
  it("robots.txt 404 means no rules (everything allowed); Crawl-delay slows the crawl", async () => {
    site.robots = 404; expect((await run(rules())).items).toHaveLength(3);
    site.robots = "User-agent: *\nCrawl-delay: 2\n"; const res = await run(rules({ politeness: { requestsPerMinute: 60, maxConcurrency: 4 } }, { maxArticlesPerRun: 1 }));
    expect(res.stats.effectiveRpm).toBe(30); expect(res.stats.effectiveConcurrency).toBe(1);
  });
  it("a CAPTCHA / challenge page stops the crawl as BLOCKED_BY_SITE", async () => { expect((await run(start("/captcha/"))).stop?.code).toBe("BLOCKED_BY_SITE"); });
  it("403 is ACCESS_DENIED (a hold); 429 is RATE_LIMITED (retried later by the job, not now)", async () => {
    expect((await run(start("/forbidden/"))).stop?.code).toBe("ACCESS_DENIED");
    site.hits.length = 0; const r = await run(start("/limited/")); expect(r.stop?.code).toBe("RATE_LIMITED"); expect(site.hits.filter((h) => h.path === "/limited/")).toHaveLength(1);
  });
  it("a redirect to an address literal or to a host off the allowlist is refused before it is requested", async () => {
    const lit = await run(start("/to-literal/")); expect(lit.stop?.code).toBe("POLICY_BLOCKED"); expect(lit.pages.find((p) => p.status === "POLICY_BLOCKED")?.reason).toBe("PRIVATE_ADDRESS");
    const other = await run(start("/to-other/")); expect(other.pages.find((p) => p.status === "POLICY_BLOCKED")?.reason).toBe("HOST_NOT_ALLOWED"); expect(site.hits.some((h) => h.host === "other.fixture.test")).toBe(false);
  });
  it("a response larger than the cap is cut off and refused; a 5xx is retried once then recorded", async () => {
    const big = await run(start("/big/")); expect(big.pages.find((p) => p.status === "POLICY_BLOCKED")?.reason).toBe("RESPONSE_TOO_LARGE");
    site.hits.length = 0; const broken = await run(start("/broken/")); expect(broken.stop?.code).toBe("START_UNREACHABLE"); expect(site.hits.filter((h) => h.path === "/broken/")).toHaveLength(2);
  });
});
