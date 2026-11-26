import { randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import type { Configuration, Request } from "@crawlee/core";
import { RequestError, Server as ProxyServer } from "proxy-chain";
import { EgressHttpClient, USER_AGENT, type EgressPolicy } from "./egress";

/**
 * BROWSER fetch mode (Crawlee PlaywrightCrawler) for pages that only render with JavaScript. The browser is the installed Google Chrome by default (`channel: "chrome"`; no browser is downloaded), headless,
 * one incognito context per page, no fingerprint spoofing, TWINS's own User-Agent, service workers and downloads blocked, images / media / fonts not loaded.
 * Network containment, in four layers:
 *   1. ALL of Chrome's traffic goes through an EGRESS PROXY that this module runs for the crawl (proxy-chain, on 127.0.0.1, loopback included via `--proxy-bypass-list=<-loopback>`). Every request it is asked to
 *      make (plain HTTP, an HTTPS CONNECT tunnel, a WebSocket) is checked against the egress policy, and the proxy connects only to the address the policy vetted (pinned DNS lookup): an allow-listed name
 *      that resolves to a private address is refused at connect time. (Crawlee's browser pool otherwise starts its own pass-through proxy that resolves names itself, which would bypass the pinning.)
 *   2. every request the page makes (document, script, XHR, fetch) is ALSO checked by `page.route` before it leaves the browser (this stops address literals early);
 *   3. WebSockets are intercepted the same way (`page.routeWebSocket`); WebRTC is restricted to proxied UDP (none);
 *   4. Chrome's own resolver resolves nothing but the proxy's loopback address (`--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`), so anything that would not use the proxy cannot reach a name.
 * `playwright` is an optional peer dependency of Crawlee: when it is not installed the mode reports BROWSER_ENGINE_UNAVAILABLE and nothing runs.
 */
export interface BrowserOptions { channel?: string; executablePath?: string; /** A Playwright BrowserType (e.g. `chromium`) supplied by the caller. Absent: the optional `playwright` package is imported. */ launcher?: unknown }
type DocHandler = (req: Request, status: number, headers: Record<string, unknown>, html: string, durationMs: number) => Promise<Array<{ url: string; uniqueKey: string; label: string; headers: Record<string, string>; userData: Record<string, unknown> }>>;
interface Args { common: Record<string, unknown>; config: Configuration; egress: EgressPolicy; client: EgressHttpClient; waitForSelector: string | null; options: BrowserOptions; onPage: () => void; onDocument: DocHandler; stopped: () => boolean }
type Crawler = { run(reqs: unknown[]): Promise<unknown>; stop(reason?: string): void; addRequests(reqs: unknown[]): Promise<unknown> };

export async function loadPlaywright(): Promise<{ chromium: unknown } | null> {
  try { const name = "playwright"; return (await import(/* optional peer */ name)) as { chromium: unknown }; } catch { return null; }
}

/** The per-crawl egress proxy (layer 1 above). `refused` records the policy codes of the requests it turned away. */
export async function startEgressProxy(egress: EgressPolicy, client: EgressHttpClient = new EgressHttpClient(egress), o: { requireAuth?: boolean } = {}): Promise<{ url: string; username: string; password: string; refused: string[]; close: () => Promise<void> }> {
  const refused: string[] = [], username = "twins", password = randomBytes(24).toString("base64url"), want = Buffer.from(password);
  // per-crawl credentials (given only to this crawl's browser), so no other local process can use the proxy while it runs
  const authOk = (u: string, p: string): boolean => { const got = Buffer.from(p ?? ""); return u === username && got.length === want.length && timingSafeEqual(got, want); };
  const server = new ProxyServer({ port: 0, host: "127.0.0.1", verbose: false, prepareRequestFunction: async ({ request, hostname, port, isHttp, username: u, password: pw }) => {
    if (o.requireAuth !== false && !authOk(u, pw)) return { requestAuthentication: true, failMsg: "proxy credentials required" };
    const target = isHttp ? String(request.url ?? "") : `https://${hostname}${port === 443 ? "" : `:${port}`}/`, c = egress.check(target);
    if (!c.ok) { if (refused.length < 200) refused.push(c.code); throw new RequestError(`refused by the TWINS egress policy (${c.code})`, 403); }
    // plain HTTP: answered through TWINS's own egress client (the same policy, pinning, byte caps and accounting as HTTP mode); redirects go back to the browser, which asks again
    if (isHttp) return { customResponseFunction: async () => {
      const h = request.headers as Record<string, string | string[] | undefined>, r = await client.sendRequest({ url: c.url.toString(), method: request.method ?? "GET", headers: h, followRedirect: false, responseType: "buffer" });
      const headers: Record<string, string> = {}; for (const [k, v] of Object.entries(r.headers)) if (typeof v === "string" && !["connection", "transfer-encoding", "keep-alive"].includes(k)) headers[k] = v;
      return { statusCode: r.statusCode, headers, body: r.body as Buffer };
    } };
    // HTTPS / WebSocket tunnels: the name is resolved and vetted HERE (a private or unresolvable answer is refused before any connection), and the tunnel is opened to exactly that address
    // (pinned lookup: no second resolution can move it); TLS stays end to end between Chrome and the site
    let address: string; try { address = (await egress.resolve(hostname))[0] as string; } catch (e) { const code = (e as { code?: string }).code ?? "UNRESOLVABLE"; if (refused.length < 200) refused.push(code); throw new RequestError(`refused by the TWINS egress policy (${code})`, 403); }
    const family = isIP(address) === 6 ? 6 : 4, lookup = (_h: string, opts: { all?: boolean } | undefined, cb: (...x: unknown[]) => void): void => { if (opts?.all) cb(null, [{ address, family }]); else cb(null, address, family); };
    return { dnsLookup: lookup as never };
  } });
  await server.listen();
  return { url: `http://127.0.0.1:${server.port}`, username, password, refused, close: () => server.close(true) };
}

export async function browserCrawler(a: Args): Promise<{ ok: true; crawler: Crawler; close: () => Promise<void> } | { ok: false }> {
  const launcher = a.options.launcher ?? (await loadPlaywright())?.chromium; if (!launcher) return { ok: false };
  const { PlaywrightCrawler } = await import("@crawlee/playwright");
  // Chrome itself resolves NOTHING except the proxy's own loopback address: every name is resolved (and pinned) by the egress proxy
  const map = ["MAP * ~NOTFOUND", "EXCLUDE 127.0.0.1"];
  const allowed = (u: string): boolean => /^(data|blob|about):/.test(u) || a.egress.check(u).ok;
  const proxy = await startEgressProxy(a.egress, a.client);
  let crawler: Crawler | null = null;
  const options = {
    ...a.common,
    headless: true,
    launchContext: {
      launcher, useIncognitoPages: true,
      launchOptions: {
        headless: true, ...(a.options.executablePath ? { executablePath: a.options.executablePath } : { channel: a.options.channel ?? "chrome" }), proxy: { server: proxy.url, username: proxy.username, password: proxy.password },
        args: ["--proxy-bypass-list=<-loopback>", `--host-resolver-rules=${map.join(", ")}`, "--disable-background-networking", "--disable-component-update", "--disable-default-apps", "--disable-domain-reliability", "--disable-sync", "--no-first-run", "--disable-features=DnsOverHttps", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--webrtc-ip-handling-policy=disable_non_proxied_udp"],
      },
    },
    browserPoolOptions: { useFingerprints: false, retireBrowserAfterPageCount: 100, prePageCreateHooks: [(_id: string, _c: unknown, pageOptions?: Record<string, unknown>) => { if (pageOptions) Object.assign(pageOptions, { userAgent: USER_AGENT, serviceWorkers: "block", acceptDownloads: false, ignoreHTTPSErrors: false, bypassCSP: false }); }] },
    preNavigationHooks: [async ({ page }: { page: { route: (m: string, h: (r: { request(): { url(): string; resourceType(): string }; abort(c?: string): Promise<void>; continue(): Promise<void> }) => unknown) => Promise<void>; routeWebSocket?: (m: RegExp, h: (ws: { url(): string; connectToServer(): unknown; close(): unknown }) => unknown) => Promise<void> } }) => {
      await page.route("**/*", (route) => { const r = route.request(); return allowed(r.url()) && !["image", "media", "font"].includes(r.resourceType()) ? route.continue() : route.abort("blockedbyclient"); });
      if (typeof page.routeWebSocket === "function") await page.routeWebSocket(/.*/, (ws) => { if (allowed(ws.url().replace(/^ws/, "http"))) ws.connectToServer(); else ws.close(); });
    }],
    requestHandler: async (ctx: { page: { waitForSelector(s: string, o: { timeout: number }): Promise<unknown>; content(): Promise<string> }; request: Request; response?: { status(): number; headers(): Record<string, string> } | null }) => {
      a.onPage(); const t = Date.now();
      if (a.waitForSelector) await ctx.page.waitForSelector(a.waitForSelector, { timeout: 10_000 }).catch(() => undefined);
      const html = await ctx.page.content();
      const add = await a.onDocument(ctx.request, ctx.response?.status() ?? 0, (ctx.response?.headers() ?? {}) as Record<string, unknown>, html, Date.now() - t);
      if (a.stopped()) { crawler?.stop("stopped"); return; }
      if (add.length) await crawler?.addRequests(add);
    },
  };
  try { crawler = new (PlaywrightCrawler as unknown as new (o: unknown, c: Configuration) => Crawler)(options, a.config); } catch (e) { await proxy.close(); throw e; }
  return { ok: true, crawler, close: proxy.close };
}
