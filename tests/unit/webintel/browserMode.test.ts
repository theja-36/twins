/**
 * BROWSER fetch mode (Crawlee PlaywrightCrawler) against the local fixture site, with the installed Google Chrome. No browser is downloaded. The first case hands the engine the Playwright launcher the
 * frontend already has (`frontend/node_modules/playwright`); the second lets the engine import its own `playwright` dependency, as the worker does. Each is skipped, and reported as skipped, where
 * what it needs is missing. Proves: a page that only renders with JavaScript is extracted in
 * browser mode and not in HTTP mode; the browser reaches nothing but the allow-listed fixture host (an image on another host, a fetch to an address literal and a fetch to another host are stopped).
 */
import { existsSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { crawl, fixtureEgress, strictEgress, validateRules, type WebRules } from "@twins/webintel";
import { loadPlaywright, startEgressProxy } from "../../../packages/webintel/src/browser";
import { startFixtureSite, type FixtureSite } from "../../support/webFixtureSite";

const PW = join(process.cwd(), "frontend/node_modules/playwright/index.mjs"), CHROME = "/Applications/Google Chrome.app";
const available = existsSync(PW) && existsSync(CHROME);
let site: FixtureSite, chromium: unknown;
beforeAll(async () => { site = await startFixtureSite(); if (available) chromium = ((await import(PW)) as { chromium: unknown }).chromium; });
afterAll(async () => { await site.close(); });
beforeEach(() => { site.hits.length = 0; site.robots = "User-agent: *\nDisallow: /private/\n"; });

const egress = () => fixtureEgress(site.hosts, { allowedDomains: ["news.fixture.test"] });
const rules = (mode: "HTTP" | "BROWSER"): WebRules => {
  const v = validateRules({ schema: 1, discovery: { mode: "LISTING_ITEMS", startUrls: [site.url("/js/")], itemSelector: "article", maxArticlesPerRun: 5, recheckHours: 24 }, fetch: { mode, ...(mode === "BROWSER" ? { waitForSelector: "article h1" } : {}) },
    extract: { title: [{ from: "css", selector: "h1" }], publishedAt: [{ from: "css", selector: "time", attribute: "datetime" }], url: [{ from: "css", selector: "a", attribute: "href" }] }, metadata: [], validation: { minTitleChars: 10, minBodyChars: 0, maxAgeDays: null }, politeness: { requestsPerMinute: 60, maxConcurrency: 1 } },
    (u) => egress().check(u), { browserAllowed: true });
  if (!v.ok) throw new Error(JSON.stringify(v.issues)); return v.rules;
};

describe.skipIf(!available)("browser mode (PlaywrightCrawler + installed Chrome)", () => {
  it("a JavaScript-rendered page is read in browser mode, not in HTTP mode; nothing off the allowlist is reached", async () => {
    const http = await crawl({ rules: rules("HTTP"), egress: egress(), known: new Map(), now: () => new Date("2026-11-20T12:00:00Z"), limits: { jobTimeoutMs: 30_000 } });
    expect(http.items).toHaveLength(0); expect(http.pages.find((p) => p.kind === "LISTING")?.reason).toBe("NO_ITEMS");
    site.hits.length = 0;
    const b = await crawl({ rules: rules("BROWSER"), egress: egress(), known: new Map(), now: () => new Date("2026-11-20T12:00:00Z"), limits: { jobTimeoutMs: 60_000 }, browser: { channel: "chrome", launcher: chromium } });
    expect(b.stop).toBeNull(); expect(b.stats.browserPages).toBe(1);
    expect(b.items.map((i) => [i.extraction.fields.title?.value, i.extraction.publishedAt, i.url])).toEqual([["Rendered headline for policy markets", "2026-11-20T09:07:00.000Z", site.url("/news/a7.html")]]);
    expect(site.hits.filter((h) => h.path === "/js/")).toHaveLength(1);
    expect(site.hits.some((h) => h.path.startsWith("/probe") || h.host !== "news.fixture.test" || h.path === "/x.png")).toBe(false); // the literal, the other host and the image never left the browser
  }, 120_000);
});

// The path the worker takes: no launcher is handed in, so the engine imports its own `playwright` dependency (packages/webintel, 1.65.0, installed with --ignore-scripts: no browser downloaded) and
// drives the installed Google Chrome. Skipped, and reported as skipped, where Chrome is missing.
describe.skipIf(!existsSync(CHROME))("browser mode with the engine's own Playwright dependency (as the worker runs it)", () => {
  it("loads playwright 1.65.0 from the webintel package and reads the JavaScript-rendered page; nothing off the allowlist is reached", async () => {
    const pw = await loadPlaywright(); expect(pw?.chromium).toBeTruthy();
    const own = createRequire(join(process.cwd(), "packages/webintel/package.json"));
    expect((own("playwright/package.json") as { version: string }).version).toBe("1.65.0");
    expect(own.resolve("playwright")).not.toContain("/frontend/"); // not the frontend's copy
    const b = await crawl({ rules: rules("BROWSER"), egress: egress(), known: new Map(), now: () => new Date("2026-11-20T12:00:00Z"), limits: { jobTimeoutMs: 60_000 }, browser: { channel: "chrome" } });
    expect(b.stop).toBeNull(); expect(b.stats.browserPages).toBe(1);
    expect(b.items.map((i) => i.extraction.fields.title?.value)).toEqual(["Rendered headline for policy markets"]);
    expect(site.hits.some((h) => h.path.startsWith("/probe") || h.host !== "news.fixture.test" || h.path === "/x.png")).toBe(false);
  }, 120_000);
});

describe("the browser's egress proxy (no browser needed)", () => {
  const auth = (p: { username: string; password: string }) => `Basic ${Buffer.from(`${p.username}:${p.password}`).toString("base64")}`;
  const connect = (p: { url: string; username: string; password: string }, target: string, withAuth = true): Promise<number> => new Promise((resolve, reject) => { const u = new URL(p.url); const r = httpRequest({ host: u.hostname, port: Number(u.port), method: "CONNECT", path: target, headers: withAuth ? { "proxy-authorization": auth(p) } : {} }); r.on("connect", (res, socket) => { socket.destroy(); resolve(res.statusCode ?? 0); }); r.on("response", (res) => { res.resume(); resolve(res.statusCode ?? 0); }); r.on("error", reject); r.end(); });
  it("refuses a tunnel to a host off the allowlist, and to an allow-listed name that resolves to a private address, before connecting anywhere", async () => {
    let lookups = 0; const p = await startEgressProxy(strictEgress(["www.example.org"], { lookup: async () => { lookups++; return [{ address: "10.0.0.5" }]; } }));
    try {
      expect(await connect(p, "www.example.org:443", false)).toBe(407); expect(lookups).toBe(0); // no credentials: refused before anything else
      expect(await connect(p, "evil.example.com:443")).toBe(403); expect(lookups).toBe(0); expect(p.refused).toEqual(["HOST_NOT_ALLOWED"]);
      expect(await connect(p, "www.example.org:8443")).toBe(403); expect(p.refused.at(-1)).toBe("BAD_PORT");
      expect(await connect(p, "www.example.org:443")).toBe(403); expect(lookups).toBe(1); expect(p.refused.at(-1)).toBe("PRIVATE_ADDRESS"); // vetted before any connection: no tunnel was opened
    } finally { await p.close(); }
  });
  it("serves plain HTTP through TWINS's egress client (the fixture), and refuses an address literal", async () => {
    const p = await startEgressProxy(fixtureEgress(site.hosts, { allowedDomains: ["news.fixture.test"] }));
    const get = (url: string): Promise<{ status: number; body: string }> => new Promise((resolve, reject) => { const u = new URL(p.url); const r = httpRequest({ host: u.hostname, port: Number(u.port), method: "GET", path: url, headers: { host: new URL(url).host, "proxy-authorization": auth(p) } }, (res) => { let b = ""; res.on("data", (c) => { b += c; }); res.on("end", () => resolve({ status: res.statusCode ?? 0, body: b })); }); r.on("error", reject); r.end(); });
    try {
      const ok = await get(site.url("/news/a1.html")); expect(ok.status).toBe(200); expect(ok.body).toContain("RBI policy note number 1");
      expect((await get(`http://127.0.0.1:${site.port}/news/`)).status).toBe(403); expect(p.refused).toEqual(["PRIVATE_ADDRESS"]);
      expect(site.hits.filter((h) => h.path === "/news/").length).toBe(0);
    } finally { await p.close(); }
  });
});
