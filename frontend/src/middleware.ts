/**
 * Edge middleware: (1) a Content-Security-Policy with a fresh nonce on every response, (2) a cheap "is there a session cookie" gate for pages.
 * (2) is a convenience redirect ONLY. It never decides authorization: the server layout verifies the session with the backend, and the backend authorises every request.
 */
import { NextResponse, type NextRequest } from "next/server";
import { buildCsp, newNonce } from "@/bff/csp";
import { cookieNames } from "@/bff/security";
import { PROVIDER_RETURN_PATH } from "@/lib/providerReturn";
import { canonicalLoopbackUrl } from "@/lib/canonicalOrigin";

const PUBLIC_PAGES = new Set(["/login", "/setup", "/register", "/forgot-password", "/reset-password", "/invite"]);
const SECRET_PAGES = new Set(["/setup", "/register", "/reset-password", "/invite"]);
export function middleware(req: NextRequest): NextResponse {
  const hostMode = (process.env["TWINS_COOKIE_MODE"] ?? "host") === "host";
  const nonce = newNonce(), csp = buildCsp(nonce, { dev: process.env["NODE_ENV"] !== "production", hostMode });
  const { pathname } = req.nextUrl;
  // Sign-in incident 22 Nov 2026: a PAGE opened at another loopback name for the same server (127.0.0.1 instead of the pinned localhost) is sent to the pinned origin before anything else, because
  // every sign-in from there is refused (Origin check) and the session cookie belongs to the pinned name. GET/HEAD pages only: an /api write is never redirected (the BFF still refuses it).
  if (!pathname.startsWith("/api/") && (req.method === "GET" || req.method === "HEAD")) {
    const to = canonicalLoopbackUrl(`${pathname}${req.nextUrl.search}`, req.headers.get("host"), process.env["TWINS_PUBLIC_ORIGIN"]);
    if (to) return harden(NextResponse.redirect(to, 307), csp, hostMode);
  }
  // The provider's return after a browser sign-in (lib/providerReturn.ts). A navigation another site started carries no SameSite=Strict cookie, so this ONE page must be reachable without one. It shows
  // nothing private and is never cached; the address that carries the one-time code is not sent on as a referrer.
  // D34-D38: the pages a person uses BEFORE they have a session (sign in, the one-time setup, registration with an invitation, password recovery; /invite only redirects the retired D30 links)
  const isApi = pathname.startsWith("/api/"), isLogin = PUBLIC_PAGES.has(pathname), isProviderReturn = pathname === PROVIDER_RETURN_PATH;
  if (!isApi && !isLogin && !isProviderReturn && !req.cookies.get(cookieNames(hostMode ? "host" : "dev").session)) {
    const to = req.nextUrl.clone(); to.pathname = "/login"; to.search = "";
    return harden(NextResponse.redirect(to), csp, hostMode);
  }
  const headers = new Headers(req.headers); headers.set("x-nonce", nonce); headers.set("content-security-policy", csp);
  const res = harden(NextResponse.next({ request: { headers } }), csp, hostMode);
  if (isProviderReturn || SECRET_PAGES.has(pathname)) { res.headers.set("Cache-Control", "no-store, max-age=0"); res.headers.set("Referrer-Policy", "no-referrer"); } // a code or token may sit in the fragment (OWASP: no-referrer on reset pages)
  return res;
}
/** CSP on every response; HSTS only in host mode (HTTPS deployment), so a plain-http development run never pins HTTPS. Read at request time, never baked into the build. */
function harden(res: NextResponse, csp: string, hostMode: boolean): NextResponse {
  res.headers.set("Content-Security-Policy", csp);
  if (hostMode) res.headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
  return res;
}
// Not run for build assets, the favicon and the artwork library (public/art: decorative SVGs, the same for everyone, no data): a sign-in page must be able to show its picture, and a
// redirect of an image to /login would be refused by the CSP and keep the page busy.
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|art/).*)"] };
