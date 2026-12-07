// Moved verbatim from apps/api/src/integrations/safeUrl.ts (Web Intelligence, 20 Nov 2026) so the worker's crawler uses the SAME guard; the old path re-exports this module.
import { isIP } from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";

/**
 * SSRF defence for any URL a user or an agent could supply (Stage 10.1). Provider adapters use FIXED hosts; this guard exists for the places that will not: it accepts only https on port 443 without credentials in the URL, refuses names
 * that are local by convention, refuses every non-public address literal (loopback, private, link-local including the cloud metadata address, CGNAT, multicast, unspecified, IPv4-mapped IPv6), and `assertPublicResolution` checks EVERY address a name resolves to
 * (a name that resolves to a private address is refused, which also defeats DNS rebinding of an allow-listed name when it is re-checked at connect time).
 */
export class UnsafeUrlError extends Error { constructor(readonly code: "BAD_URL" | "NOT_HTTPS" | "BAD_PORT" | "HAS_CREDENTIALS" | "LOCAL_NAME" | "PRIVATE_ADDRESS" | "HOST_NOT_ALLOWED" | "UNRESOLVABLE") { super(`unsafe url: ${code}`); this.name = "UnsafeUrlError"; } }

function v4(o: number[]): boolean { // true = NON-public
  const [a, b] = o as [number, number];
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 0) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}
export function isNonPublicAddress(ip: string): boolean {
  const s = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (isIP(s) === 4) return v4(s.split(".").map(Number));
  if (isIP(s) === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s); if (mapped) return v4((mapped[1] as string).split(".").map(Number));
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(s); if (hex) { const h = parseInt(hex[1] as string, 16), l = parseInt(hex[2] as string, 16); return v4([h >> 8, h & 255, l >> 8, l & 255]); }
    if (s === "::" || s === "::1") return true;
    const first = parseInt(s.split(":")[0] || "0", 16);
    return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00; // unique-local, link-local, multicast
  }
  return true; // not an address at all: treat as unsafe
}
export function assertSafeUrl(raw: string, o: { allowedHosts?: readonly string[] } = {}): URL {
  let u: URL; try { u = new URL(raw); } catch { throw new UnsafeUrlError("BAD_URL"); }
  if (u.protocol !== "https:") throw new UnsafeUrlError("NOT_HTTPS");
  if (u.username || u.password) throw new UnsafeUrlError("HAS_CREDENTIALS");
  if (u.port && u.port !== "443") throw new UnsafeUrlError("BAD_PORT");
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".lan") || host === "metadata.google.internal") throw new UnsafeUrlError("LOCAL_NAME");
  const literal = host.startsWith("[") ? host.slice(1, -1) : host;
  if (isIP(literal) !== 0 || /^[0-9.]+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) { if (isIP(literal) === 0 || isNonPublicAddress(literal)) throw new UnsafeUrlError("PRIVATE_ADDRESS"); }
  if (o.allowedHosts && !o.allowedHosts.includes(host)) throw new UnsafeUrlError("HOST_NOT_ALLOWED");
  return u;
}
export async function assertPublicResolution(host: string, lookup: (h: string) => Promise<Array<{ address: string }>> = (h) => dnsLookup(h, { all: true })): Promise<void> {
  let addrs: Array<{ address: string }>; try { addrs = await lookup(host); } catch { throw new UnsafeUrlError("UNRESOLVABLE"); }
  if (addrs.length === 0) throw new UnsafeUrlError("UNRESOLVABLE");
  for (const a of addrs) if (isNonPublicAddress(a.address)) throw new UnsafeUrlError("PRIVATE_ADDRESS");
}
