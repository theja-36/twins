import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { isNonPublicAddress, UnsafeUrlError } from "../integrations/safeUrl.js";

/**
 * T4 (5 Dec 2026, gap SA-06): the feed fetch is DNS-PINNED. Before, the host was checked by one DNS lookup and `fetch` then resolved it AGAIN, so a hostile name could answer a public
 * address to the check and a private one to the connection (DNS rebinding, TOCTOU). Now the name is resolved ONCE, every answer must be public, and the connection is made to that
 * vetted address (the original name stays the Host header and the TLS server name the certificate is verified against), exactly as Web Intelligence does (packages/webintel egress).
 * The body is read up to `maxBytes + 1` (the caller refuses anything larger). Redirects are never followed (the caller reads them as answers).
 */
export type Lookup = (host: string) => Promise<Array<{ address: string; family?: number }>>;
export async function resolvePinned(host: string, lookup: Lookup = (h) => dnsLookup(h, { all: true })): Promise<{ address: string; family: 4 | 6 }> {
  if (isIP(host)) { if (isNonPublicAddress(host)) throw new UnsafeUrlError("PRIVATE_ADDRESS"); return { address: host, family: isIP(host) === 6 ? 6 : 4 }; }
  let addrs: Array<{ address: string; family?: number }>; try { addrs = await lookup(host); } catch { throw new UnsafeUrlError("UNRESOLVABLE"); }
  if (addrs.length === 0) throw new UnsafeUrlError("UNRESOLVABLE");
  for (const a of addrs) if (isNonPublicAddress(a.address)) throw new UnsafeUrlError("PRIVATE_ADDRESS");
  const first = addrs[0] as { address: string };
  return { address: first.address, family: isIP(first.address) === 6 ? 6 : 4 };
}

export interface PinnedFetchOptions { lookup?: Lookup; maxBytes?: number; /** tests only: the plain-http loopback test server (never used with a real feed, which is https only) */ allowHttpLoopbackForTest?: boolean }
/** A `fetch`-shaped GET that connects only to the vetted address. */
export function pinnedFetch(o: PinnedFetchOptions = {}): typeof fetch {
  return (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input)), plain = url.protocol === "http:";
    if (plain && !(o.allowHttpLoopbackForTest && url.hostname !== "")) throw new UnsafeUrlError("NOT_HTTPS");
    const pin = o.allowHttpLoopbackForTest && plain ? { address: (await (o.lookup ?? ((h: string) => dnsLookup(h, { all: true })))(url.hostname))[0]?.address ?? "", family: 4 as const } : await resolvePinned(url.hostname, o.lookup);
    const max = (o.maxBytes ?? 2_000_000) + 1, headers = { ...(init.headers as Record<string, string> | undefined) };
    return await new Promise<Response>((resolve, reject) => {
      const req = (plain ? http : https).request({ protocol: url.protocol, hostname: url.hostname, port: url.port || undefined, path: `${url.pathname}${url.search}`, method: "GET", headers,
        servername: isIP(url.hostname) ? undefined : url.hostname, // SNI + certificate check against the NAME
        lookup: ((_h: string, opts: { all?: boolean }, cb: (err: Error | null, address: unknown, family?: number) => void) => (opts?.all ? cb(null, [{ address: pin.address, family: pin.family }]) : cb(null, pin.address, pin.family))) as never }, (res) => {
        const chunks: Buffer[] = []; let size = 0;
        res.on("data", (c: Buffer) => { size += c.length; if (size <= max) chunks.push(c); else res.destroy(); });
        res.on("close", () => {
          const status = res.statusCode ?? 0, h = new Headers();
          for (const [k, v] of Object.entries(res.headers)) if (typeof v === "string") h.set(k, v); else if (Array.isArray(v)) h.set(k, v.join(", "));
          resolve(new Response(status === 304 || status === 204 || (status >= 300 && status < 400) ? null : Buffer.concat(chunks), { status, headers: h }));
        });
        res.on("error", () => undefined);
      });
      req.on("error", reject);
      if (init.signal) { if (init.signal.aborted) req.destroy(Object.assign(new Error("aborted"), { name: "AbortError" })); else init.signal.addEventListener("abort", () => req.destroy(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true }); }
      req.end();
    });
  }) as typeof fetch;
}
