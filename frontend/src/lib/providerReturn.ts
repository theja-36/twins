/**
 * The provider's return to TWINS after a browser sign-in (Kite Connect login, Upstox OAuth).
 *
 * WHY A SEPARATE LANDING ADDRESS. The session cookie is `SameSite=Strict`. A browser withholds such a cookie on a navigation that another site started, and the provider sending the person back
 * IS such a navigation. Returned straight to a signed-in page, the person would look signed out, be sent to the sign-in screen, and the one-time code would be dropped. So the provider returns to this
 * landing address, which needs no session and shows nothing. It immediately moves the browser on to the hub ITSELF; that second move is started by TWINS' own page, so the cookie is sent and the hub
 * completes the sign-in exactly as before. The cookie rule is not relaxed anywhere.
 *
 * WHAT THE LANDING PAGE MAY DO, AND NOTHING ELSE:
 *   - carry forward ONLY the one-time code (`request_token` or `code`) and the `state`, each only when well formed; every other parameter is dropped;
 *   - go ONLY to the hub's own fixed path, or (when it was reached on another host name of the same machine, e.g. 127.0.0.1 instead of localhost) to this same landing path on the ONE configured public
 *     origin, once. It never follows an address taken from the request.
 * It decides nothing about the sign-in: the state TWINS issued is verified by the server when the hub submits it, exactly as before.
 */
export const PROVIDER_RETURN_PATH = "/provider-return";
export const HUB_PATH = "/integrations";
const CODE = /^[A-Za-z0-9_-]{4,128}$/, STATE = /^[A-Za-z0-9._-]{8,200}$/, ORIGIN = /^https?:\/\/[A-Za-z0-9.-]{1,253}(:\d{2,5})?$/;

/** The query to carry forward: at most the code parameter and the state, in that order, or "" when there is no well-formed code. */
export function forwardQuery(search: string): string {
  let q: URLSearchParams; try { q = new URLSearchParams(search.replace(/^\?/, "")); } catch { return ""; }
  const name = q.has("request_token") ? "request_token" : q.has("code") ? "code" : null, code = name ? q.get(name) : null, state = q.get("state");
  if (!name || !code || !CODE.test(code)) return "";
  const out = new URLSearchParams(); out.set(name, code); if (state && STATE.test(state)) out.set("state", state);
  return `?${out.toString()}`;
}
export type ReturnTarget = { kind: "hub"; url: string } | { kind: "public-origin"; url: string } | { kind: "stop" };
/**
 * Where the landing page sends the browser. `origin` is the page's own origin; `publicOrigin` is the one origin TWINS is configured to be used on (null: not pinned).
 * On the public origin (or with none pinned): the hub, on this same origin. On another origin: the landing path on the public origin, ONCE (marked `hop=1`); arriving a second time without being on
 * the public origin stops, instead of looping.
 */
export function providerReturnTarget(o: { search: string; origin: string; publicOrigin: string | null }): ReturnTarget {
  const fwd = forwardQuery(o.search), pub = o.publicOrigin && ORIGIN.test(o.publicOrigin) ? o.publicOrigin : null;
  if (pub === null || o.origin === pub) return { kind: "hub", url: `${HUB_PATH}${fwd}` };
  if (new URLSearchParams(o.search.replace(/^\?/, "")).get("hop") === "1") return { kind: "stop" };
  return { kind: "public-origin", url: `${pub}${PROVIDER_RETURN_PATH}${fwd ? `${fwd}&hop=1` : "?hop=1"}` };
}
