/** Web Intelligence pure rules: extraction-rule validation, the PRODUCTION egress policy (no network: lookups are injected), robots Crawl-delay parsing, extraction without invention, the adapter, worker settings, migration 0079 statically. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { crawlDelayOf, DEFAULT_RULES, EgressHttpClient, EgressRefused, extractArticle, hostAllowed, parseAllowlist, patternProblem, rulesSha256, selectorProblem, strictEgress, USER_AGENT, egressHeaders, validateRules } from "@twins/webintel";
import { loadWebCrawlConfig, recordableUrl, WEB_BULL_JOB_ID } from "../../../services/worker/src/webCrawl";
import { createWebCrawlerAdapter, WEB_CRAWLER_MANIFEST } from "../../../apps/api/src/integrations/adapters/webCrawler";
import { validateConfig } from "../../../apps/api/src/integrations/contract";
import { NEWS_SOURCES, collectable, sourceById } from "../../../apps/api/src/news/sourceCatalogue";

const pub = async () => [{ address: "93.184.216.34" }];
const strict = (lookup = pub) => strictEgress(["www.example.org", "*.example.net"], { lookup });
const check = (u: string) => strict().check(u);

describe("extraction rules", () => {
  const ok = (r: unknown) => validateRules(r, (u) => check(u), { browserAllowed: true });
  it("the default rule set for a start page validates and hashes canonically (key order does not matter)", () => {
    const d = DEFAULT_RULES("https://www.example.org/news/"), v = ok(d); expect(v.ok).toBe(true);
    const shuffled = JSON.parse(JSON.stringify({ politeness: d.politeness, validation: d.validation, metadata: d.metadata, extract: d.extract, fetch: d.fetch, discovery: d.discovery, schema: 1 }));
    if (v.ok) { const v2 = ok(shuffled); expect(v2.ok && rulesSha256(v2.rules)).toBe(rulesSha256(v.rules)); }
  });
  it("refuses start URLs off the allowlist, http, credentials, address literals; bad selectors, patterns and limits; robots cannot be switched off; unknown fields", () => {
    const base = DEFAULT_RULES("https://www.example.org/news/");
    const bad = ok({ ...base, discovery: { ...base.discovery, startUrls: ["https://evil.example.com/", "http://www.example.org/", "https://u:p@www.example.org/", "https://169.254.169.254/latest/meta-data/"], linkSelector: "a[href", articleUrlPattern: "(a+)+$", maxArticlesPerRun: 500 }, politeness: { requestsPerMinute: 61, maxConcurrency: 9, respectRobots: false }, extract: { ...base.extract, title: [], headline: [{ from: "css", selector: "h1" }] } });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.issues.map((i) => `${i.path}:${i.code}`).sort()).toEqual(["discovery.articleUrlPattern:BAD_PATTERN", "discovery.linkSelector:BAD_SELECTOR", "discovery.maxArticlesPerRun:BAD_LIMIT", "discovery.startUrls.0:URL_HOST_NOT_ALLOWED", "discovery.startUrls.1:URL_NOT_HTTPS", "discovery.startUrls.2:URL_HAS_CREDENTIALS", "discovery.startUrls.3:URL_PRIVATE_ADDRESS", "extract.headline:UNKNOWN_FIELD", "extract.title:REQUIRED", "politeness.maxConcurrency:BAD_LIMIT", "politeness.requestsPerMinute:BAD_LIMIT", "politeness.respectRobots:NOT_ALLOWED"].sort());
  });
  it("patterns: nested quantifiers, back-references and look-arounds are refused; selectors must parse", () => {
    for (const p of ["(a+)+", "(.*)*x", "(x+){2,}", "(a)\\1", "(?=a)b", "(?<!a)b"]) expect(patternProblem(p), p).not.toBeNull();
    expect(patternProblem("/news/\\d{4}/[a-z-]+\\.html$")).toBeNull();
    expect(selectorProblem("div.story > h1")).toBeNull(); expect(selectorProblem("div[")).not.toBeNull(); expect(selectorProblem("x".repeat(201))).not.toBeNull();
  });
  it("browser rendering needs exact domains (a wildcard cannot be pinned in the browser's resolver)", () => {
    const r = validateRules({ ...DEFAULT_RULES("https://www.example.org/n/"), fetch: { mode: "BROWSER" } }, (u) => check(u), { browserAllowed: false });
    expect(!r.ok && r.issues.map((i) => i.code)).toEqual(["BROWSER_NOT_ALLOWED"]);
  });
});

describe("production egress policy (no network)", () => {
  it("allowlist entries: host names or *.domain, never addresses or bare TLDs; subdomain matching is exact", () => {
    expect(parseAllowlist("www.example.org, *.example.net")).toEqual(["www.example.org", "*.example.net"]);
    for (const bad of ["127.0.0.1", "org", "*.org", "exa mple.org", "", Array.from({ length: 11 }, (_v, i) => `a${i}.com`).join(",")]) expect(parseAllowlist(bad), bad).toBeNull();
    expect(hostAllowed("news.example.net", ["*.example.net"])).toBe(true); expect(hostAllowed("example.net", ["*.example.net"])).toBe(false); expect(hostAllowed("evilexample.net", ["*.example.net"])).toBe(false);
  });
  it("https on 443 only; no credentials, local names or private literals; allow-listed hosts only", () => {
    expect(check("https://www.example.org/a").ok).toBe(true); expect(check("https://a.example.net/a").ok).toBe(true);
    const code = (u: string) => { const c = check(u); return c.ok ? "ok" : c.code; };
    expect(["http://www.example.org/", "https://www.example.org:8443/", "https://u:p@www.example.org/", "https://localhost/", "https://10.0.0.1/", "https://[::1]/", "https://other.org/"].map(code)).toEqual(["NOT_HTTPS", "BAD_PORT", "HAS_CREDENTIALS", "LOCAL_NAME", "PRIVATE_ADDRESS", "PRIVATE_ADDRESS", "HOST_NOT_ALLOWED"]);
  });
  it("a name that resolves to ANY private address is refused before a socket is opened (DNS rebinding), and so is an unresolvable one", async () => {
    for (const address of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "::1", "fd00::1", "::ffff:10.0.0.1"]) {
      const c = new EgressHttpClient(strict(async () => [{ address: "93.184.216.34" }, { address }]));
      await expect(c.stream({ url: "https://www.example.org/" })).rejects.toMatchObject({ code: "PRIVATE_ADDRESS" });
      expect(c.account.requests).toBe(0); expect(c.account.refused[0]?.code).toBe("PRIVATE_ADDRESS");
    }
    await expect(new EgressHttpClient(strict(async () => { throw new Error("NXDOMAIN"); })).stream({ url: "https://www.example.org/" })).rejects.toBeInstanceOf(EgressRefused);
    await expect(new EgressHttpClient(strict()).stream({ url: "https://www.example.org/", method: "POST" })).rejects.toMatchObject({ code: "BAD_URL" }); // GET/HEAD only
  });
  it("request headers: TWINS's own User-Agent always; only a fixed set is forwarded; no header injection", () => {
    const h = egressHeaders({ "User-Agent": "Mozilla/5.0 Chrome", "if-none-match": "\"x\"", "sec-ch-ua": "x", cookie: "a=b", "x-forwarded-for": "1.2.3.4", accept: "text/html\r\nX: y" });
    expect(h["user-agent"]).toBe(USER_AGENT); expect(h["if-none-match"]).toBe("\"x\""); expect(h["cookie"]).toBe("a=b");
    expect(Object.keys(h)).not.toEqual(expect.arrayContaining(["sec-ch-ua", "x-forwarded-for"])); expect(h["accept"]).not.toContain("X: y");
  });
});

describe("robots.txt Crawl-delay and extraction without invention", () => {
  it("Crawl-delay: our own group wins over *, capped at 60 s, nonsense ignored", () => {
    expect(crawlDelayOf("User-agent: *\nCrawl-delay: 5\n\nUser-agent: TWINS-WebIntel\nCrawl-delay: 2\n")).toBe(2);
    expect(crawlDelayOf("User-agent: *\nCrawl-delay: 500\n")).toBe(60); expect(crawlDelayOf("User-agent: *\nCrawl-delay: soon\n")).toBeNull(); expect(crawlDelayOf("User-agent: other\nCrawl-delay: 3\n")).toBeNull();
  });
  it("a date without an offset, a relative date or a future time is never turned into a publication time", () => {
    const r = DEFAULT_RULES("https://www.example.org/"), now = new Date("2026-11-20T12:00:00Z");
    const page = (t: string) => `<html><head><meta property="og:title" content="A long enough headline here"><meta property="article:published_time" content="${t}"></head><body></body></html>`;
    expect(extractArticle(page("2026-11-20T10:00:00+05:30"), "https://www.example.org/a", r, now).publishedAt).toBe("2026-11-20T04:30:00.000Z");
    for (const t of ["2026-11-20", "2026-11-20T10:00:00", "yesterday", "2026-11-21T12:00:00Z"]) { const x = extractArticle(page(t), "https://www.example.org/a", r, now); expect(x.publishedAt, t).toBeNull(); expect(x.missing, t).toContain("publishedAt"); }
  });
});

describe("the website connection (Integration Control Plane)", () => {
  it("manifest: no credential, https start page, an allowlist, at least 30 minutes; the catalogue lists it as a website source needing an administrator's approval", () => {
    expect(WEB_CRAWLER_MANIFEST).toMatchObject({ id: "web-crawler", authMethod: "NONE", hubSupport: "FULL" }); expect(WEB_CRAWLER_MANIFEST.fields.some((f) => f.secret)).toBe(false);
    expect(validateConfig(WEB_CRAWLER_MANIFEST, { start_url: "https://www.example.org/news/", allowed_domains: "www.example.org", frequency_minutes: 60 })).toMatchObject({ ok: true, complete: true });
    expect(validateConfig(WEB_CRAWLER_MANIFEST, { start_url: "http://www.example.org/", allowed_domains: "www.example.org", frequency_minutes: 10 })).toMatchObject({ ok: false });
    const s = sourceById("web-crawl")!; expect(s).toMatchObject({ collector: "CRAWLEE", integrationProviderId: "web-crawler", approvalRequired: true, paid: false, licence: { status: "UNKNOWN" } }); expect(collectable(s)).toBe(true);
    expect(NEWS_SOURCES.find((x) => x.id === "apify")?.collector).toBe("APIFY_ACTOR"); // Apify stays an optional, separate source
  });
  it("the connection test refuses a start page off the allowlist and a private address without sending anything", async () => {
    let calls = 0; const a = createWebCrawlerAdapter({ egressFor: (d) => strictEgress(d, { lookup: async () => { calls++; return [{ address: "10.0.0.5" }]; } }) });
    const ctx = (config: Record<string, string | number>) => ({ config, secret: {}, now: () => new Date(), signal: new AbortController().signal });
    expect(await a.test(ctx({ start_url: "https://evil.example.com/", allowed_domains: "www.example.org", frequency_minutes: 60 }))).toMatchObject({ ok: false, errorCode: "PERMISSION_DENIED" }); expect(calls).toBe(0);
    expect(await a.test(ctx({ start_url: "https://www.example.org/", allowed_domains: "www.example.org", frequency_minutes: 60 }))).toMatchObject({ ok: false, errorCode: "PERMISSION_DENIED" }); // robots.txt cannot be reached through a private address: nothing is fetched
  });
});

describe("worker settings and migration 0079 (static)", () => {
  it("off by default; malformed settings refuse to start; delivery ids never repeat across redelivery windows", () => {
    expect(loadWebCrawlConfig({})).toMatchObject({ enabled: false, concurrency: 1, intervalMs: 30_000, jobTimeoutMs: 600_000, browser: { channel: "chrome" } });
    for (const [k, v] of [["TWINS_WEB_CRAWL_ENABLED", "yes"], ["TWINS_WEB_CRAWL_CONCURRENCY", "9"], ["TWINS_WEB_CRAWL_INTERVAL_MS", "10"], ["TWINS_WEB_CRAWL_BROWSER_CHANNEL", "Chrome Beta;rm"]] as const) expect(() => loadWebCrawlConfig({ [k]: v }), k).toThrow();
    expect(recordableUrl("https://a.example/x y\nz")).toBe("https://a.example/x%20y%0Az"); expect(recordableUrl("x")).toBe("invalid:x"); expect(recordableUrl(`https://a.example/${"p".repeat(3000)}`)).toHaveLength(2048);
    expect(WEB_BULL_JOB_ID("j", 1, 0)).not.toBe(WEB_BULL_JOB_ID("j", 1, 130_000)); expect(WEB_BULL_JOB_ID("j", 1, 0)).toBe(WEB_BULL_JOB_ID("j", 1, 60_000));
  });
  it("0079 is additive, journaled after 0078, forces row-level security on its four tables and revokes its doors from PUBLIC", () => {
    const sql = readFileSync(join(process.cwd(), "packages/database/drizzle/0079_web_intelligence.sql"), "utf8"), body = sql.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");
    const j = JSON.parse(readFileSync(join(process.cwd(), "packages/database/drizzle/meta/_journal.json"), "utf8")) as { entries: Array<{ idx: number; tag: string; when: number }> };
    const k = j.entries.findIndex((e) => e.tag === "0079_web_intelligence"), last = j.entries[k]!, prev = j.entries[k - 1]!; expect(last).toMatchObject({ idx: 79, tag: "0079_web_intelligence" }); expect(prev.tag).toBe("0078_ai_internal_budget"); expect(last.when).toBeGreaterThan(prev.when); expect(j.entries[k + 1]?.tag).toBe("0080_web_governance");
    expect(body).not.toMatch(/\b(DROP|TRUNCATE)\s+(TABLE|COLUMN)|\bDELETE\s+FROM|ALTER\s+TABLE\s+public\.(?!web_)/i);
    for (const t of ["web_source_rule_versions", "web_crawl_jobs", "web_page_observations", "web_source_state"]) expect(body).toContain(`ALTER TABLE public.${t} FORCE ROW LEVEL SECURITY;`);
    expect(body).toContain("REVOKE ALL ON FUNCTION public.twins_web_reconcile(integer, integer), public.twins_web_due_sources(integer) FROM PUBLIC;");
    expect(body).toMatch(/CREATE TRIGGER web_page_observations_no_update_delete/);
  });
});
