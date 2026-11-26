import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import type { AddressInfo } from "node:net";

/**
 * A LOCAL fixture website for the web-intelligence tests (Web Intelligence, 20 Nov 2026). It listens on 127.0.0.1 only and answers for the names the test egress policy pins to it
 * (`news.fixture.test`, `other.fixture.test`). Nothing here is fetched from the internet. The site is mutable (`site.layout = "v2"`, `site.robots = …`) so tests can change it between crawls.
 */
export interface FixtureSite { url(path: string, host?: string): string; port: number; /** "https": absolute links and url() use production-shaped https://host/path (carried to this server by the fixture egress policy's test transport). */ scheme: "http" | "https"; /** Article 1 only: a later edition changes its summary (and its ETag). */ edition: number; hosts: Record<string, number>; hits: Array<{ host: string; path: string; ua: string; conditional: boolean }>; layout: "v1" | "v2"; robots: string | number; articles: number; close(): Promise<void> }

const iso = (i: number): string => new Date(Date.UTC(2026, 10, 20, 9, i, 0)).toISOString().replace(".000Z", "+00:00");
const articleHtml = (i: number, layout: "v1" | "v2", edition = 1): string => layout === "v1"
  ? `<!doctype html><html><head><title>Article ${i}</title><meta property="og:title" content="RBI policy note number ${i} for markets"><meta property="article:published_time" content="${iso(i)}"><meta name="description" content="Summary of note ${i}: rates unchanged.${edition > 1 ? ` Edition ${edition}.` : ""}"><script type="application/ld+json">{"@type":"NewsArticle","headline":"RBI policy note number ${i} for markets","datePublished":"${iso(i)}","author":{"name":"Desk ${i}"}}</script></head><body><header id="top"><nav class="main">x</nav></header><main><article class="story"><h1 class="headline">RBI policy note number ${i} for markets</h1><time datetime="${iso(i)}">20 Nov</time><div class="body"><p>Body text of article ${i}. The policy rate is unchanged.</p></div><span class="category">Monetary policy</span></article></main><footer>f</footer></body></html>`
  : `<!doctype html><html><head><title>Article ${i}</title></head><body><div id="app"><section class="wrap"><div class="t">RBI policy note number ${i} for markets</div><div class="when">20 November 2026</div><div class="txt">Body text ${i}.</div></section></div></body></html>`;
const listingHtml = (n: number, layout: "v1" | "v2", abs: (p: string, h?: string) => string): string => layout === "v1"
  ? `<!doctype html><html><head><title>News</title><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head><body><ul class="news">${Array.from({ length: n }, (_v, i) => `<li class="item"><a class="story-link" href="/news/a${i + 1}.html">RBI policy note number ${i + 1} for markets</a><time datetime="${iso(i + 1)}">20 Nov</time></li>`).join("")}</ul><a href="/private/secret.html">private</a><a href="/about.html">about</a><a href="${abs("/x.html", "elsewhere.fixture.test")}">elsewhere</a><a href="${abs("/news/a1.html", "127.0.0.1")}">literal</a><a href="javascript:alert(1)">js</a></body></html>`
  : `<!doctype html><html><body><div id="app"><div class="cards"></div></div></body></html>`;
const rss = (n: number, abs: (p: string) => string): string => `<?xml version="1.0"?><rss version="2.0"><channel><title>Fixture</title>${Array.from({ length: n }, (_v, i) => `<item><title>RBI policy note number ${i + 1} for markets</title><link>${abs(`/news/a${i + 1}.html`)}</link><pubDate>Fri, 20 Nov 2026 09:${String(i + 1).padStart(2, "0")}:00 GMT</pubDate></item>`).join("")}</channel></rss>`;

export async function startFixtureSite(o: { host?: string } = {}): Promise<FixtureSite> {
  const NEWS = o.host ?? "news.fixture.test", OTHER = "other.fixture.test";
  const hits: FixtureSite["hits"] = [];
  const state = { layout: "v1" as "v1" | "v2", robots: "User-agent: *\nDisallow: /private/\n" as string | number, articles: 3, scheme: "http" as "http" | "https", edition: 1 };
  let port = 0;
  const abs = (p: string, host = NEWS): string => (state.scheme === "https" && host !== "127.0.0.1" ? `https://${host}${p}` : `http://${host}:${port}${p}`);
  const send = (res: ServerResponse, status: number, body: string, type = "text/html; charset=utf-8", extra: Record<string, string> = {}) => { res.writeHead(status, { "content-type": type, ...extra }); res.end(body); };
  const handler = (req: IncomingMessage, res: ServerResponse): void => {
    const host = String(req.headers.host ?? "").split(":")[0] ?? "", path = (req.url ?? "/").split("?")[0] ?? "/";
    hits.push({ host, path, ua: String(req.headers["user-agent"] ?? ""), conditional: !!(req.headers["if-none-match"] || req.headers["if-modified-since"]) });
    if (host !== NEWS && host !== OTHER) return send(res, 421, "wrong host", "text/plain");
    if (path === "/robots.txt") { if (typeof state.robots === "number") return send(res, state.robots, "", "text/plain"); return send(res, 200, state.robots, "text/plain"); }
    if (path === "/news/" || path === "/news") return send(res, 200, listingHtml(state.articles, state.layout, abs));
    const m = /^\/news\/a(\d+)\.html$/.exec(path);
    if (m) {
      const i = Number(m[1]); if (i < 1 || i > 50) return send(res, 404, "not found");
      const html = articleHtml(i, state.layout, i === 1 ? state.edition : 1), etag = `"${createHash("sha1").update(html).digest("hex").slice(0, 16)}"`;
      if (req.headers["if-none-match"] === etag) { res.writeHead(304, { etag }); return void res.end(); }
      if (i === 2) { res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-encoding": "gzip", etag, "last-modified": "Fri, 20 Nov 2026 09:00:00 GMT" }); return void res.end(gzipSync(html)); } // compressed on purpose
      return send(res, 200, html, "text/html; charset=utf-8", { etag, "last-modified": "Fri, 20 Nov 2026 09:00:00 GMT" });
    }
    if (path === "/feed.xml") return send(res, 200, rss(state.articles, abs), "application/rss+xml");
    if (path === "/sitemap.xml") return send(res, 200, `<?xml version="1.0"?><urlset>${Array.from({ length: state.articles }, (_v, i) => `<url><loc>${abs(`/news/a${i + 1}.html`)}</loc><lastmod>${iso(i + 1)}</lastmod></url>`).join("")}</urlset>`, "application/xml");
    if (path === "/items/") return send(res, 200, `<html><body><table class="press">${Array.from({ length: state.articles }, (_v, i) => `<tr class="row"><td class="t">Circular ${i + 1} on margin rules for brokers</td><td><time datetime="${iso(i + 1)}">x</time></td><td><a href="/news/a${i + 1}.html">pdf</a></td><td class="cat">Circular</td></tr>`).join("")}</table></body></html>`);
    if (path === "/captcha/") return send(res, 200, `<html><head><title>Just a moment...</title></head><body><div class="g-recaptcha" data-sitekey="x"></div></body></html>`);
    if (path === "/forbidden/") return send(res, 403, "forbidden");
    if (path === "/limited/") return send(res, 429, "slow down", "text/plain", { "retry-after": "60" });
    if (path === "/broken/") return send(res, 500, "error");
    if (path === "/to-literal/") { res.writeHead(302, { location: abs("/news/", "127.0.0.1") }); return void res.end(); }
    if (path === "/to-other/") { res.writeHead(302, { location: abs("/news/", "other.fixture.test") }); return void res.end(); }
    if (path === "/big/") return send(res, 200, `<html><body>${"x".repeat(3_000_000)}</body></html>`);
    // rendered by JavaScript only; it also TRIES to reach a host off the allowlist and an address literal (a browser crawl must stop both before they leave the browser)
    if (path === "/js/") return send(res, 200, `<html><head><title>JS</title></head><body><div id="root"></div><img src="${abs("/x.png", "elsewhere.fixture.test")}" alt=""><script>document.getElementById('root').innerHTML='<article><h1>Rendered headline for policy markets</h1><time datetime="${iso(7)}">x</time><a href="/news/a7.html">read</a></article>'; fetch('http://127.0.0.1:${port}/probe-literal').catch(function(){}); fetch('${abs("/probe-other", OTHER)}').catch(function(){});</script></body></html>`);
    return send(res, 404, "not found");
  };
  const server: Server = createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  port = (server.address() as AddressInfo).port;
  return {
    get port() { return port; }, get hosts() { return { [NEWS]: port, [OTHER]: port }; }, hits,
    url: (p: string, host = NEWS) => abs(p, host),
    get scheme() { return state.scheme; }, set scheme(v) { state.scheme = v; },
    get edition() { return state.edition; }, set edition(v) { state.edition = v; },
    get layout() { return state.layout; }, set layout(v) { state.layout = v; },
    get robots() { return state.robots; }, set robots(v) { state.robots = v; },
    get articles() { return state.articles; }, set articles(v) { state.articles = v; },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
