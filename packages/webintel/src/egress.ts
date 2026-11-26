import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";
import { PassThrough, Transform, type Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { assertSafeUrl, isNonPublicAddress, UnsafeUrlError } from "@twins/shared";

/**
 * NETWORK EGRESS for the web crawler (Web Intelligence). Every request the crawler makes — robots.txt, feeds, sitemaps, listing and article pages, every redirect hop — goes through ONE policy:
 *   - https on port 443 only, no credentials in the URL, no local names, no address literals that are not public (the shared SSRF guard, `assertSafeUrl`);
 *   - the host must be on the SOURCE's domain allowlist (exact host, or `*.example.com` for its subdomains);
 *   - the name is resolved once per request and EVERY address it resolves to must be public; the connection is then made to that vetted address (DNS pinned at connect time, so a rebinding answer cannot
 *     move the connection to a private address after the check);
 *   - redirects are followed by hand (at most 3) and every hop is checked again before it is requested;
 *   - TLS certificates are verified; responses are capped in bytes AFTER decompression; one fixed, honest User-Agent; no browser-header impersonation.
 * Tests construct a policy for local fixture sites explicitly (`fixtureEgress`): there is no setting or environment variable that loosens the production policy.
 */
export const USER_AGENT = "TWINS-WebIntel/1.0 (self-hosted research crawler; respects robots.txt)";
export const ROBOTS_TOKEN = "TWINS-WebIntel";
export type EgressCode = "BAD_URL" | "NOT_HTTPS" | "BAD_PORT" | "HAS_CREDENTIALS" | "LOCAL_NAME" | "PRIVATE_ADDRESS" | "HOST_NOT_ALLOWED" | "UNRESOLVABLE" | "TOO_MANY_REDIRECTS" | "RESPONSE_TOO_LARGE" | "BYTE_BUDGET" | "TIMEOUT" | "NETWORK";
export class EgressRefused extends Error { constructor(readonly code: EgressCode) { super(`egress refused: ${code}`); this.name = "EgressRefused"; } }

export interface EgressPolicy {
  readonly allowedDomains: readonly string[];
  /** Vetted addresses for a host (every one public in production). Throws EgressRefused / UnsafeUrlError when the name must not be reached. */
  resolve(host: string): Promise<string[]>;
  check(raw: string): { ok: true; url: URL } | { ok: false; code: EgressCode };
  readonly maxResponseBytes: number;
  readonly maxRedirects: number;
  readonly timeoutMs: number;
  /** Browser mode: the hosts that may be mapped (exact names only) and whether IP-literal URLs are refused (always true). */
  readonly exactHostsOnly: boolean;
  /** What the data is: LIVE (a real website, production policy) or FIXTURE (the test policy's local fixture site). Recorded on every run and evidence row. */
  readonly provenance: "LIVE" | "FIXTURE";
  /** TEST POLICY ONLY: how to carry a request to the fixture server (plain HTTP to its loopback port). Absent in production: https to port 443, verified TLS. */
  readonly transport?: (url: URL) => { tls: boolean; port: number };
}

const DOMAIN = /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/** A configured allowlist entry: a lower-case host name, optionally `*.` for its subdomains. Never an address, never a bare top-level domain. */
export const isAllowlistEntry = (d: string): boolean => DOMAIN.test(d) && d.length <= 253 && isIP(d) === 0;
export function parseAllowlist(raw: unknown): string[] | null {
  if (typeof raw !== "string") return null;
  const list = [...new Set(raw.split(",").map((d) => d.trim().toLowerCase()).filter(Boolean))];
  return list.length >= 1 && list.length <= 10 && list.every(isAllowlistEntry) ? list : null;
}
export const hostAllowed = (host: string, allow: readonly string[]): boolean => { const h = host.toLowerCase().replace(/\.$/, ""); return allow.some((d) => (d.startsWith("*.") ? h.endsWith(d.slice(1)) && h.length > d.length - 1 : h === d)); };

/** THE production policy. */
export function strictEgress(allowedDomains: readonly string[], o: { lookup?: (h: string) => Promise<Array<{ address: string }>>; maxResponseBytes?: number; timeoutMs?: number } = {}): EgressPolicy {
  const lookup = o.lookup ?? ((h: string) => dnsLookup(h, { all: true }));
  return {
    allowedDomains, maxRedirects: 3, maxResponseBytes: Math.min(o.maxResponseBytes ?? 2_000_000, 5_000_000), timeoutMs: Math.min(o.timeoutMs ?? 20_000, 30_000), exactHostsOnly: true, provenance: "LIVE",
    check(raw) {
      try { const u = assertSafeUrl(raw); if (!hostAllowed(u.hostname, allowedDomains)) return { ok: false, code: "HOST_NOT_ALLOWED" }; u.hash = ""; return { ok: true, url: u }; }
      catch (e) { return { ok: false, code: e instanceof UnsafeUrlError ? e.code : "BAD_URL" }; }
    },
    async resolve(host) {
      let addrs: Array<{ address: string }>; try { addrs = await lookup(host); } catch { throw new EgressRefused("UNRESOLVABLE"); }
      if (addrs.length === 0) throw new EgressRefused("UNRESOLVABLE");
      for (const a of addrs) if (isNonPublicAddress(a.address)) throw new EgressRefused("PRIVATE_ADDRESS");
      return addrs.map((a) => a.address);
    },
  };
}

/**
 * TEST-ONLY policy for local fixture sites: named fixture hosts are pinned to 127.0.0.1 on their own ports over plain http. Everything else is refused exactly as in production (allowlist, credentials, literals).
 * It is only reachable by constructing it in code; nothing in the API or the worker can select it.
 */
export function fixtureEgress(hosts: Readonly<Record<string, number>>, o: { maxResponseBytes?: number; timeoutMs?: number; allowedDomains?: readonly string[] } = {}): EgressPolicy {
  const allowedDomains = o.allowedDomains ?? Object.keys(hosts);
  return {
    allowedDomains, maxRedirects: 3, maxResponseBytes: o.maxResponseBytes ?? 2_000_000, timeoutMs: o.timeoutMs ?? 10_000, exactHostsOnly: true, provenance: "FIXTURE",
    check(raw) {
      let u: URL; try { u = new URL(raw); } catch { return { ok: false, code: "BAD_URL" }; }
      if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, code: "NOT_HTTPS" };
      if (u.username || u.password) return { ok: false, code: "HAS_CREDENTIALS" };
      if (isIP(u.hostname.replace(/^\[|\]$/g, "")) !== 0) return { ok: false, code: "PRIVATE_ADDRESS" };
      if (!hostAllowed(u.hostname, allowedDomains)) return { ok: false, code: "HOST_NOT_ALLOWED" };
      // https URLs look exactly like production ones (no port) and are carried to the fixture over plain HTTP; http URLs must name the fixture's own port
      if (u.protocol === "https:" ? u.port !== "" && u.port !== "443" : Number(u.port) !== hosts[u.hostname]) return { ok: false, code: "BAD_PORT" };
      u.hash = ""; return { ok: true, url: u };
    },
    async resolve(host) { if (hosts[host] === undefined) throw new EgressRefused("UNRESOLVABLE"); return ["127.0.0.1"]; },
    transport: (u) => ({ tls: false, port: hosts[u.hostname] ?? 0 }),
  };
}

/** Running totals for one job: the crawler's resource accounting (requests, bytes) and the refusals it met. */
export interface EgressAccount { requests: number; bytes: number; refused: Array<{ url: string; code: EgressCode }>; maxTotalBytes: number }
export const newAccount = (maxTotalBytes = 50_000_000): EgressAccount => ({ requests: 0, bytes: 0, refused: [], maxTotalBytes });

type Headers = Record<string, string | string[] | undefined>;
interface ReqLike { url: string | URL; method?: string; headers?: Headers; signal?: AbortSignal; timeout?: { request?: number }; followRedirect?: unknown; maxRedirects?: number; responseType?: "text" | "buffer" | "json" }
interface BaseData { redirectUrls: URL[]; url: string; ip?: string | undefined; statusCode: number; statusMessage?: string | undefined; headers: Headers; trailers: Headers; complete: boolean }
type OnRedirect = (redirectResponse: BaseData, updatedRequest: { url?: string | URL; headers: Headers }) => void;

const SAFE_HEADERS = new Set(["accept", "accept-language", "if-none-match", "if-modified-since", "cookie", "cache-control"]);
/** Only a fixed set of request headers is forwarded (anything a crawler library would add to look like a browser is dropped); the User-Agent is always TWINS's own. */
export function egressHeaders(h: Headers | undefined): Record<string, string> {
  const out: Record<string, string> = { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml,application/xml;q=0.9,application/rss+xml;q=0.9,application/atom+xml;q=0.9,*/*;q=0.5", "accept-encoding": "gzip, deflate, br" };
  for (const [k, v] of Object.entries(h ?? {})) { const key = k.toLowerCase(); if (SAFE_HEADERS.has(key) && typeof v === "string" && v.length <= 4096 && !/[\r\n]/.test(v)) out[key] = v; }
  return out;
}

/**
 * Crawlee `BaseHttpClient` implementation over the policy above (Crawlee's own default client ignores TLS errors and generates browser-like headers; neither is acceptable here).
 * The crawler hands it every request; it never calls a URL the policy refuses.
 */
export class EgressHttpClient {
  constructor(readonly policy: EgressPolicy, readonly account: EgressAccount = newAccount()) {}
  private refuse(url: string, code: EgressCode): never { if (this.account.refused.length < 200) this.account.refused.push({ url: url.slice(0, 300), code }); throw new EgressRefused(code); }

  /** Connects to the VETTED address itself (no second DNS lookup can happen), with the original name in the Host header and, for TLS, as the SNI name the certificate is verified against. */
  private once(url: URL, method: string, headers: Record<string, string>, address: string, timeoutMs: number, signal?: AbortSignal): Promise<IncomingMessage> {
    return new Promise((resolve, reject) => {
      const t = this.policy.transport?.(url) ?? { tls: url.protocol === "https:", port: Number(url.port) || (url.protocol === "https:" ? 443 : 80) }, tls = t.tls, fn = tls ? httpsRequest : httpRequest;
      const req = fn({ protocol: tls ? "https:" : "http:", hostname: address, port: t.port, path: `${url.pathname}${url.search}`, method, headers: { ...headers, host: url.host }, agent: false, ...(tls ? { servername: url.hostname, rejectUnauthorized: true } : {}), ...(signal ? { signal } : {}) }, resolve);
      req.setTimeout(timeoutMs, () => req.destroy(new EgressRefused("TIMEOUT")));
      req.on("error", (e) => reject(e instanceof EgressRefused ? e : (signal?.aborted ? new EgressRefused("TIMEOUT") : Object.assign(new EgressRefused("NETWORK"), { cause: e }))));
      req.end();
    });
  }

  async stream(request: ReqLike, onRedirect?: OnRedirect): Promise<BaseData & { stream: Readable; request: ReqLike; downloadProgress: { percent: number; transferred: number; total?: number }; uploadProgress: { percent: number; transferred: number } }> {
    let current = String(request.url), method = (request.method ?? "GET").toUpperCase(), headers = egressHeaders(request.headers);
    if (method !== "GET" && method !== "HEAD") this.refuse(current, "BAD_URL");
    const redirectUrls: URL[] = [], timeoutMs = Math.min(request.timeout?.request ?? this.policy.timeoutMs, this.policy.timeoutMs), follow = request.followRedirect !== false;
    for (let hop = 0; ; hop++) {
      const c = this.policy.check(current); if (!c.ok) this.refuse(current, c.code);
      const url = c.url;
      let addrs: string[]; try { addrs = await this.policy.resolve(url.hostname); } catch (e) { this.refuse(current, e instanceof EgressRefused ? e.code : e instanceof UnsafeUrlError ? (e.code as EgressCode) : "UNRESOLVABLE"); }
      if (this.account.bytes >= this.account.maxTotalBytes) this.refuse(current, "BYTE_BUDGET");
      this.account.requests += 1;
      const res = await this.once(url, method, headers, addrs[0] as string, timeoutMs, request.signal);
      const status = res.statusCode ?? 0, loc = res.headers.location;
      if (follow && [301, 302, 303, 307, 308].includes(status) && typeof loc === "string") {
        res.resume();
        if (hop >= this.policy.maxRedirects) this.refuse(current, "TOO_MANY_REDIRECTS");
        let next: URL; try { next = new URL(loc, url); } catch { this.refuse(current, "BAD_URL"); }
        const upd = { url: next, headers: { ...headers } as Headers };
        onRedirect?.({ redirectUrls: [...redirectUrls], url: url.toString(), statusCode: status, headers: res.headers as Headers, trailers: {}, complete: true }, upd);
        headers = egressHeaders(upd.headers); if (status === 303) method = "GET";
        redirectUrls.push(next); current = next.toString(); continue;
      }
      const declared = Number(res.headers["content-length"]);
      if (Number.isFinite(declared) && declared > this.policy.maxResponseBytes) { res.destroy(); this.refuse(current, "RESPONSE_TOO_LARGE"); }
      const enc = String(res.headers["content-encoding"] ?? "").toLowerCase().trim();
      const decoded: Readable = enc === "gzip" || enc === "x-gzip" ? res.pipe(createGunzip()) : enc === "deflate" ? res.pipe(createInflate()) : enc === "br" ? res.pipe(createBrotliDecompress()) : res;
      const cap = this.policy.maxResponseBytes, acct = this.account; let seen = 0;
      const progress = { percent: 0, transferred: 0 as number };
      const limiter = new Transform({ transform(chunk: Buffer, _e, cb) { seen += chunk.length; acct.bytes += chunk.length; progress.transferred = seen; if (seen > cap) cb(new EgressRefused("RESPONSE_TOO_LARGE")); else cb(null, chunk); }, flush(cb) { progress.percent = 1; cb(); } });
      decoded.on("error", (e) => limiter.destroy(e)); res.on("error", (e) => limiter.destroy(e));
      const out = decoded.pipe(limiter).pipe(new PassThrough());
      limiter.on("error", (e) => out.destroy(e));
      const h: Headers = { ...(res.headers as Headers) }; delete h["content-encoding"]; delete h["content-length"];
      return { stream: out, request, redirectUrls, url: url.toString(), ip: addrs[0], statusCode: status, statusMessage: res.statusMessage, headers: h, trailers: {}, complete: true, downloadProgress: progress, uploadProgress: { percent: 1, transferred: 0 } };
    }
  }

  async sendRequest(request: ReqLike): Promise<BaseData & { body: unknown; request: ReqLike }> {
    const r = await this.stream(request); const chunks: Buffer[] = [];
    for await (const c of r.stream) chunks.push(c as Buffer);
    const buf = Buffer.concat(chunks), body = request.responseType === "buffer" ? buf : request.responseType === "json" ? JSON.parse(buf.toString("utf8")) : buf.toString("utf8");
    const { stream: _s, ...rest } = r; void _s; return { ...rest, body };
  }
}
