/**
 * The persistent local instance pins its public origin to http://localhost:<port> (TWINS_PUBLIC_ORIGIN): the BFF refuses every sign-in write whose Origin differs, and the session cookie belongs to
 * that host name. The same server also answers at 127.0.0.1 (and Next prints "http://127.0.0.1:<port>" when it starts), so a person can open the right server at the wrong name and then fail every
 * sign-in with what looks like a wrong password (sign-in incident, 22 Nov 2026).
 *
 * `canonicalLoopbackUrl` answers where to send a page request instead: the same path and query on the pinned origin, ONLY when the pinned host is `localhost`, the request came in on another
 * loopback name (127.0.0.1 or [::1]) with the same scheme and port. Anything else (a deployment's real host name, a proxy, another port, an origin pinned to 127.0.0.1, an unset or malformed
 * origin) answers null, so nothing changes there. Only `localhost` can be a target because Next rewrites every loopback host in a middleware redirect to `localhost`: a redirect towards 127.0.0.1
 * would come back as localhost and loop. The target is always the configured origin, never a value from the request, so this cannot become an open redirect.
 */
const OTHER_LOOPBACK = new Set(["127.0.0.1", "[::1]"]);
const portOf = (u: URL): string => u.port || (u.protocol === "https:" ? "443" : "80");

export function canonicalLoopbackUrl(pathAndQuery: string, hostHeader: string | null, publicOrigin: string | null | undefined): string | null {
  if (!publicOrigin || !hostHeader || !/^[A-Za-z0-9.:[\]-]{1,64}$/.test(hostHeader) || !pathAndQuery.startsWith("/") || pathAndQuery.startsWith("//")) return null; // a Host header is a host and port only
  let pinned: URL, asked: URL;
  try { pinned = new URL(publicOrigin.replace(/\/+$/, "")); asked = new URL(`${pinned.protocol}//${hostHeader}`); } catch { return null; }
  if (pinned.pathname !== "/" || pinned.search || pinned.hash || asked.pathname !== "/") return null; // not an origin, or a host header with more than a host
  if (pinned.hostname !== "localhost" || !OTHER_LOOPBACK.has(asked.hostname) || portOf(asked) !== portOf(pinned)) return null;
  return `${pinned.origin}${pathAndQuery}`;
}
