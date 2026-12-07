/**
 * BFF request handlers. Route files only forward to these, so every behaviour here is unit-tested without a running server.
 *
 * What the BFF is and is not: it holds the session token server-side (the browser never sees it), refuses cross-origin writes, throttles sign-in per source,
 * validates what crosses it, and relays only allow-listed reads. It is NOT a security boundary for private data: the backend authorises every request
 * (permission, role, ownership, RLS). A BFF check is never described, or relied on, as equivalent to backend authorization.
 */
import { ConfigError, loadConfig, type BffConfig } from "./config";
import { checkQuery, matchRoute, matchWriteRoute } from "./allowlist";
import { QUANT_BODY_LIMITS as QUANT_BASE_LIMITS } from "./schemas.quant";
import { QUANT_INTEL_BODY_LIMITS } from "./schemas.quantIntel";
import { NEWS_BODY_LIMITS } from "./schemas.news";
import { SIGNAL_HISTORY_BODY_LIMITS } from "./schemas.signalHistory";
const QUANT_BODY_LIMITS: Readonly<Record<string, number>> = { ...QUANT_BASE_LIMITS, ...QUANT_INTEL_BODY_LIMITS, ...NEWS_BODY_LIMITS, ...SIGNAL_HISTORY_BODY_LIMITS };
import { clearSession, json, neutral, noContent } from "./respond";
import { cookieNames, csrfCookieOptions, csrfOk, isCsrfToken, newCsrfToken, parseCookies, readSession, sameOrigin, sessionCookieOptions } from "./security";
import { LoginBody, MeResponse, PublicUser, UpstreamError, UpstreamLogin, relaySchemaFor } from "./schemas";
import { clientKey, loginAttempts, loginFailures, onboardingAttempts, writeAttempts, type WindowCounter } from "./throttle";
import { ApprovalErrorRelay, WRITE_BODY_SCHEMAS, WRITE_RESPONSE_SCHEMAS } from "./schemas.approval";
import { AdminRequestBody, AdminRequestStartRelay, AdminRequestVerifiedRelay, CapabilitiesRelay, EmptyBody, ForgotBody, ForgotRelay, ResendRelay, ResetBody, RevokeOthersRelay, SetupBody, SetupRelay, TraderLoginBody, TraderRequestBody, TraderRequestRelay, VerifyBody } from "./schemas.onboarding";
import { callUpstream, type Fetcher } from "./upstream";
import type { NextResponse } from "next/server";
import { z } from "zod";

export interface Deps { cfg?: BffConfig; fetcher?: Fetcher; attempts?: WindowCounter; failures?: WindowCounter; writes?: WindowCounter }
function config(d: Deps): BffConfig | NextResponse { if (d.cfg) return d.cfg; try { return loadConfig(); } catch (e) { if (e instanceof ConfigError) return neutral.config(); throw e; } }
const isResponse = (v: BffConfig | NextResponse): v is NextResponse => "status" in v && "headers" in v;
const MAX_BODY = 4096;

/**
 * SE-37: reads at most `maxBytes` of the request body as UTF-8 text. The body is streamed and the read stops (and the stream is cancelled) as soon as the
 * cap is passed, so a client that omits Content-Length (chunked transfer) cannot make the BFF buffer an unbounded body. Returns undefined when over the cap.
 */
export async function readBodyBounded(req: Request, maxBytes: number): Promise<string | undefined> {
  if (!req.body) return "";
  const reader = req.body.getReader(), chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      total += value.byteLength;
      if (total > maxBytes) { await reader.cancel().catch(() => undefined); return undefined; }
      chunks.push(value);
    }
  } catch { return undefined; } finally { reader.releaseLock(); }
  const buf = new Uint8Array(total); let at = 0; for (const c of chunks) { buf.set(c, at); at += c.byteLength; }
  return new TextDecoder("utf-8").decode(buf);
}

/** Exported for tests. A JSON body of at most `max` characters (and at most `max * 4` bytes, read with a streaming cap); anything else is undefined (the caller answers 422). */
export async function readJson(req: Request, max = MAX_BODY): Promise<unknown | undefined> {
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return undefined;
  const declared = Number(req.headers.get("content-length") ?? "0"); if (Number.isFinite(declared) && declared > max * 4) return undefined; // refuse an oversized declared body before reading it
  const text = await readBodyBounded(req, max * 4); if (text === undefined || text.length > max) return undefined; // the cap holds even when Content-Length is absent or false
  try { return JSON.parse(text); } catch { return undefined; }
}

/** POST /api/auth/login */
export async function login(req: Request, d: Deps = {}): Promise<NextResponse> {
  const cfg = config(d); if (isResponse(cfg)) return cfg;
  if (!sameOrigin(req, cfg)) return neutral.forbidden();
  const parsed = LoginBody.safeParse(await readJson(req)); if (!parsed.success) return neutral.validation();
  const ip = clientKey(req, cfg.trustProxyHeader), email = parsed.data.email.trim().toLowerCase(), pair = `${ip}|${email}`, attempts = d.attempts ?? loginAttempts, failures = d.failures ?? loginFailures;
  if (!attempts.hit(ip) || failures.blocked(pair)) return neutral.tooMany();
  const up = await callUpstream(cfg, "/auth/login", { method: "POST", body: { email, password: parsed.data.password }, ...(d.fetcher ? { fetcher: d.fetcher } : {}) });
  if (up.networkError) return neutral.unavailable();
  if (up.status === 429) return neutral.tooMany(); // R1-C: the API's shared rate limit; not a wrong password, so it is not counted as a failure
  if (up.status === 401 || up.status === 403) { failures.hit(pair); return json(401, { error: "UNAUTHENTICATED", message: "sign-in failed" }); } // wrong credentials and lockout look identical to the browser
  if (up.status === 422) return neutral.validation();
  const ok = up.status === 200 ? UpstreamLogin.safeParse(up.json) : null;
  if (!ok || !ok.success) return neutral.internal();
  failures.reset(pair);
  const expires = new Date(Date.parse(ok.data.expiresAt)), n = cookieNames(cfg.cookieMode), res = json(200, { user: ok.data.user });
  res.cookies.set(n.session, ok.data.token, sessionCookieOptions(cfg, expires));
  res.cookies.set(n.csrf, newCsrfToken(), csrfCookieOptions(cfg, expires)); // rotated on every sign-in
  return res;
}
/**
 * POST /api/auth/trader-login (D43): a trader signs in with Admin ID, Trader ID and Access Code. Same protections as e-mail sign-in: same origin, per-source throttle, failures counted per
 * source and Trader ID, every refusal the same answer. The session token stays in the HttpOnly cookie; the browser never sees it or the Access Code again.
 */
export async function traderLogin(req: Request, d: Deps = {}): Promise<NextResponse> {
  const cfg = config(d); if (isResponse(cfg)) return cfg;
  if (!sameOrigin(req, cfg)) return neutral.forbidden();
  const parsed = TraderLoginBody.safeParse(await readJson(req)); if (!parsed.success) return neutral.validation();
  const ip = clientKey(req, cfg.trustProxyHeader), traderKey = parsed.data.traderId.replace(/[\s-]/g, "").toUpperCase(), pair = `${ip}|trader:${traderKey}`, attempts = d.attempts ?? loginAttempts, failures = d.failures ?? loginFailures;
  if (!attempts.hit(ip) || failures.blocked(pair)) return neutral.tooMany();
  const up = await callUpstream(cfg, "/auth/trader-login", { method: "POST", body: parsed.data, ...(d.fetcher ? { fetcher: d.fetcher } : {}) });
  if (up.networkError) return neutral.unavailable();
  if (up.status === 429) return neutral.tooMany();
  if (up.status === 401 || up.status === 403) { failures.hit(pair); return json(401, { error: "UNAUTHENTICATED", message: "sign-in failed" }); } // wrong values and lockout look identical
  if (up.status === 422) return neutral.validation();
  const ok = up.status === 200 ? UpstreamLogin.safeParse(up.json) : null;
  if (!ok || !ok.success) return neutral.internal();
  failures.reset(pair);
  const expires = new Date(Date.parse(ok.data.expiresAt)), n = cookieNames(cfg.cookieMode), res = json(200, { user: ok.data.user });
  res.cookies.set(n.session, ok.data.token, sessionCookieOptions(cfg, expires));
  res.cookies.set(n.csrf, newCsrfToken(), csrfCookieOptions(cfg, expires));
  return res;
}

/**
 * D34-D38: the public onboarding and recovery calls (no session). Each is same-origin only, throttled per source (like sign-in), and its body is checked against a strict schema before the backend is
 * contacted; the backend's answer is checked again before it reaches the browser. Refusals pass through as bounded, fixed fields (the backend already makes every refusal of a secret look the same).
 */
type Schema<T> = { safeParse(v: unknown): { success: true; data: T } | { success: false } };
async function publicAuthCall<B, R>(req: Request, d: Deps, o: { body: Schema<B>; path: string; ok: number[]; relay: Schema<R> | null; method?: "POST" | "GET"; needsBody?: boolean }): Promise<NextResponse> {
  const cfg = config(d); if (isResponse(cfg)) return cfg;
  const method = o.method ?? "POST";
  if (method === "POST" && !sameOrigin(req, cfg)) return neutral.forbidden();
  let payload: B | undefined;
  if (method === "POST") { const raw = await readJson(req); const parsed = o.body.safeParse(raw === undefined && o.needsBody === false ? {} : raw); if (!parsed.success) return neutral.validation(); payload = parsed.data; }
  if (!(d.attempts ?? onboardingAttempts).hit(clientKey(req, cfg.trustProxyHeader))) return neutral.tooMany();
  const up = await callUpstream(cfg, o.path, { method, ...(payload !== undefined ? { body: payload } : {}), ...(d.fetcher ? { fetcher: d.fetcher } : {}) });
  if (up.networkError) return neutral.unavailable();
  if (o.ok.includes(up.status)) {
    if (up.status === 204 || o.relay === null) return noContent();
    const ok = o.relay.safeParse(up.json); return ok.success ? json(up.status, ok.data) : neutral.internal();
  }
  if (up.status === 429) return neutral.tooMany();
  if ([403, 404, 409, 422, 503].includes(up.status)) { const e = UpstreamError.safeParse(up.json); if (e.success) return json(up.status, { error: e.data.error, message: e.data.message.slice(0, 300), reasons: e.data.reasons.slice(0, 10).map((r) => String(r).slice(0, 120)) }); }
  return up.status === 503 ? neutral.unavailable() : up.status === 404 ? neutral.notFound() : up.status === 422 ? neutral.validation() : neutral.internal();
}
const idOk = (id: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
/** GET /api/auth/capabilities: whether the one-time setup is open and whether e-mail (registration, recovery) is available. Names no account. */
export const authCapabilities = (req: Request, d: Deps = {}): Promise<NextResponse> => publicAuthCall(req, d, { method: "GET", body: EmptyBody, path: "/auth/capabilities", ok: [200], relay: CapabilitiesRelay });
/** POST /api/auth/setup: the one-time first administrator (the operator's setup code, then the person's own e-mail and password). */
export const authSetup = (req: Request, d: Deps = {}): Promise<NextResponse> => publicAuthCall(req, d, { body: SetupBody, path: "/auth/setup", ok: [201], relay: SetupRelay });
/** POST /api/auth/account-requests/trader (D44): Admin ID, name, e-mail. The request waits for that administrator; nothing is activated and no credential exists yet. */
export const authTraderRequest = (req: Request, d: Deps = {}): Promise<NextResponse> => publicAuthCall(req, d, { body: TraderRequestBody, path: "/auth/account-requests/trader", ok: [202], relay: TraderRequestRelay });
/** POST /api/auth/account-requests/admin (D45): name, e-mail and own password; a 6-digit code is e-mailed. */
export const authAdminRequest = (req: Request, d: Deps = {}): Promise<NextResponse> => publicAuthCall(req, d, { body: AdminRequestBody, path: "/auth/account-requests/admin", ok: [202], relay: AdminRequestStartRelay });
/** POST /api/auth/account-requests/admin/:id/verify: the e-mail code; the request then waits for the platform owner (or is active at once, by the owner's pre-authorization). */
export const authAdminRequestVerify = (req: Request, id: string, d: Deps = {}): Promise<NextResponse> => (idOk(id) ? publicAuthCall(req, d, { body: VerifyBody, path: `/auth/account-requests/admin/${id.toLowerCase()}/verify`, ok: [200], relay: AdminRequestVerifiedRelay }) : Promise.resolve(neutral.notFound()));
/** POST /api/auth/account-requests/admin/:id/resend: a new e-mail code (the backend limits how many and how often). */
export const authAdminRequestResend = (req: Request, id: string, d: Deps = {}): Promise<NextResponse> => (idOk(id) ? publicAuthCall(req, d, { body: EmptyBody, needsBody: false, path: `/auth/account-requests/admin/${id.toLowerCase()}/resend`, ok: [202], relay: ResendRelay }) : Promise.resolve(neutral.notFound()));
/** POST /api/auth/password/forgot: always the same answer, whether or not an account exists. */
export const authForgot = (req: Request, d: Deps = {}): Promise<NextResponse> => publicAuthCall(req, d, { body: ForgotBody, path: "/auth/password/forgot", ok: [202], relay: ForgotRelay });
/** POST /api/auth/password/reset: spends a reset link (every session of the account ends). */
export const authReset = (req: Request, d: Deps = {}): Promise<NextResponse> => publicAuthCall(req, d, { body: ResetBody, path: "/auth/password/reset", ok: [204], relay: null });

/** POST /api/auth/sessions/revoke-others: same-origin, CSRF and a session; every OTHER session of this person ends, this one stays. */
export async function revokeOtherSessions(req: Request, d: Deps = {}): Promise<NextResponse> {
  const cfg = config(d); if (isResponse(cfg)) return cfg;
  if (!sameOrigin(req, cfg) || !csrfOk(req, cfg)) return neutral.forbidden();
  const token = readSession(req, cfg); if (!token) return neutral.unauthenticated();
  if (!(d.writes ?? writeAttempts).hit(clientKey(req, cfg.trustProxyHeader))) return neutral.tooMany();
  const up = await callUpstream(cfg, "/auth/sessions/revoke-others", { method: "POST", token, body: {}, ...(d.fetcher ? { fetcher: d.fetcher } : {}) });
  if (up.networkError) return neutral.unavailable();
  if (up.status === 401) return clearSession(neutral.unauthenticated(), cfg);
  if (up.status === 429) return neutral.tooMany();
  const ok = up.status === 200 ? RevokeOthersRelay.safeParse(up.json) : null; return ok && ok.success ? json(200, ok.data) : neutral.internal();
}

/**
 * POST /api/auth/change-password: same-origin, CSRF and a session required; throttled per source like sign-in; the body is checked before the backend is contacted. The backend signs every OTHER
 * device out and keeps this one. A 401 from the backend is ambiguous (wrong current password, or a session that just ended), so the session is probed: if it is still valid the answer is
 * "the current password is not correct" and the session stays; otherwise the session ends here too.
 */
const ChangePasswordBody = z.object({ currentPassword: z.string().min(1).max(1024), newPassword: z.string().min(1).max(1024) }).strict();
export async function changePassword(req: Request, d: Deps = {}): Promise<NextResponse> {
  const cfg = config(d); if (isResponse(cfg)) return cfg;
  if (!sameOrigin(req, cfg) || !csrfOk(req, cfg)) return neutral.forbidden();
  const token = readSession(req, cfg); if (!token) return neutral.unauthenticated();
  const parsed = ChangePasswordBody.safeParse(await readJson(req)); if (!parsed.success) return neutral.validation();
  if (!(d.attempts ?? loginAttempts).hit(clientKey(req, cfg.trustProxyHeader))) return neutral.tooMany();
  const f = d.fetcher ? { fetcher: d.fetcher } : {}, up = await callUpstream(cfg, "/auth/change-password", { method: "POST", token, body: parsed.data, ...f });
  if (up.networkError) return neutral.unavailable();
  if (up.status === 204) return noContent();
  if (up.status === 429) return neutral.tooMany();
  if (up.status === 422) { const e = UpstreamError.safeParse(up.json); return json(422, { error: "VALIDATION", message: "password does not meet the policy", reasons: e.success ? e.data.reasons.slice(0, 10).map((r) => String(r).slice(0, 120)) : [] }); }
  if (up.status === 401) {
    const probe = await callUpstream(cfg, "/auth/me", { token, ...f });
    if (!probe.networkError && probe.status === 200) return json(400, { error: "WRONG_CURRENT_PASSWORD", message: "the current password is not correct" });
    return clearSession(neutral.unauthenticated(), cfg);
  }
  return neutral.internal();
}

/** POST /api/auth/logout: same-origin and CSRF required; the cookies are cleared even if the backend cannot be reached. */
export async function logout(req: Request, d: Deps = {}): Promise<NextResponse> {
  const cfg = config(d); if (isResponse(cfg)) return cfg;
  if (!sameOrigin(req, cfg) || !csrfOk(req, cfg)) return neutral.forbidden();
  const token = readSession(req, cfg);
  if (token) await callUpstream(cfg, "/auth/logout", { method: "POST", token, ...(d.fetcher ? { fetcher: d.fetcher } : {}) });
  return clearSession(noContent(), cfg);
}

/** GET /api/auth/me: the session probe. A 401 from the backend ends the session here (cookies cleared). */
export async function me(req: Request, d: Deps = {}): Promise<NextResponse> {
  const cfg = config(d); if (isResponse(cfg)) return cfg;
  const token = readSession(req, cfg); if (!token) return neutral.unauthenticated();
  const up = await callUpstream(cfg, "/auth/me", { token, ...(d.fetcher ? { fetcher: d.fetcher } : {}) });
  if (up.networkError) return neutral.unavailable();
  if (up.status === 401) return clearSession(neutral.unauthenticated(), cfg);
  const ok = up.status === 200 ? MeResponse.safeParse(up.json) : null; if (!ok || !ok.success) return neutral.internal();
  const res = json(200, { user: ok.data.user, ...(ok.data.profile ? { profile: ok.data.profile } : {}) }), n = cookieNames(cfg.cookieMode);
  if (!isCsrfToken(parseCookies(req.headers.get("cookie")).get(n.csrf))) res.cookies.set(n.csrf, newCsrfToken(), csrfCookieOptions(cfg, new Date(Date.now() + 8 * 3600_000)));
  return res;
}

/** GET /api/session/<path>: relays ONE allow-listed backend read. No other method, path, query key or query value gets through. */
export async function relay(req: Request, segments: string[], d: Deps = {}): Promise<NextResponse> {
  const cfg = config(d); if (isResponse(cfg)) return cfg;
  if (req.method !== "GET") return json(405, { error: "FORBIDDEN", message: "method not allowed" }, { headers: { allow: "GET" } });
  const url = new URL(req.url), match = matchRoute("GET", `/${segments.join("/")}`);
  if (!match) return neutral.notFound();
  const q = checkQuery(match.entry, url.searchParams); if (!q.ok) return neutral.validation();
  const token = readSession(req, cfg); if (!token) return neutral.unauthenticated();
  const up = await callUpstream(cfg, `/${segments.join("/")}${q.query}`, { token, ...(d.fetcher ? { fetcher: d.fetcher } : {}) });
  if (up.networkError) return neutral.unavailable();
  if (up.status === 401) return clearSession(neutral.unauthenticated(), cfg);
  if (up.status === 429) return neutral.tooMany(); // R1-C: the API's shared rate limit, as a fixed neutral body
  if (up.status === 200) { const ok = relaySchemaFor(match.entry.id).safeParse(up.json); return ok.success ? json(200, ok.data) : neutral.internal(); }
  const err = UpstreamError.safeParse(up.json);
  if (err.success && up.status >= 400 && up.status < 600) return json(up.status, err.data);
  return up.status === 503 ? neutral.unavailable() : neutral.internal();
}

/**
 * POST /api/session/decisions/:id/(approve|reject|cancel): the only browser writes. In order: the path must be one of the three allow-listed actions with a UUID; the request must be same-origin AND carry the double-submit CSRF
 * token; a session must exist; the source must be within the write throttle; the body must be JSON and match the strict schema for that action. The BFF then sends a body it rebuilt from the parsed values, with the session token only.
 * The backend decides everything that matters (ownership, state, risk revalidation, idempotency) and its refusals pass through as fixed, bounded fields. The BFF never retries (a retry with the same idempotency key is the browser's choice).
 */
export async function relayWrite(req: Request, segments: string[], d: Deps = {}): Promise<NextResponse> {
  const cfg = config(d); if (isResponse(cfg)) return cfg;
  if (req.method !== "POST") return json(405, { error: "FORBIDDEN", message: "method not allowed" }, { headers: { allow: "POST" } });
  const path = `/${segments.join("/")}`, match = matchWriteRoute(path);
  if (!match) return matchRoute("GET", path) ? json(405, { error: "FORBIDDEN", message: "method not allowed" }, { headers: { allow: "GET" } }) : neutral.notFound(); // a read-only route stays 405 for POST; anything else does not exist
  if (!sameOrigin(req, cfg) || !csrfOk(req, cfg)) return neutral.forbidden();
  const token = readSession(req, cfg); if (!token) return neutral.unauthenticated();
  if (!(d.writes ?? writeAttempts).hit(clientKey(req, cfg.trustProxyHeader))) return neutral.tooMany();
  const id = match.entry.id as keyof typeof WRITE_BODY_SCHEMAS, parsed = WRITE_BODY_SCHEMAS[id].safeParse(await readJson(req, QUANT_BODY_LIMITS[id] ?? MAX_BODY)) /* R5: three Quant Lab routes carry larger, strictly validated bodies; every other write keeps the 4 096 default */; if (!parsed.success) return neutral.validation();
  const up = await callUpstream(cfg, path, { method: "POST", token, body: parsed.data, ...(d.fetcher ? { fetcher: d.fetcher } : {}) });
  if (up.networkError) return neutral.unavailable();
  if (up.status === 401) return clearSession(neutral.unauthenticated(), cfg);
  if (up.status === 200 || up.status === 201 || up.status === 202) { const ok = WRITE_RESPONSE_SCHEMAS[id].safeParse(up.json); return ok.success ? json(up.status, ok.data) : neutral.internal(); } // 201 = created (a new integration instance); 202 = accepted (a queued marketplace job)
  if (up.status === 429) return neutral.tooMany(); // R1-C: the API's shared rate limit, as a fixed neutral body
  if ([403, 404, 409, 422, 503].includes(up.status)) { const err = ApprovalErrorRelay.safeParse(up.json); return err.success ? json(up.status, err.data) : up.status === 404 ? neutral.notFound() : up.status === 422 ? neutral.validation() : up.status === 503 ? neutral.unavailable() : neutral.forbidden(); }
  return up.status === 503 ? neutral.unavailable() : neutral.internal();
}

/** For server components: the signed-in user, or why there is none. Never returns the token. */
export async function serverSession(cookieHeader: string | null, d: Deps = {}): Promise<{ user: PublicUser } | { error: "UNAUTHENTICATED" | "UNAVAILABLE" }> {
  let cfg: BffConfig; try { cfg = d.cfg ?? loadConfig(); } catch { return { error: "UNAVAILABLE" }; }
  const token = readSession(new Request("http://internal.invalid/", { headers: cookieHeader ? { cookie: cookieHeader } : {} }), cfg); if (!token) return { error: "UNAUTHENTICATED" };
  const up = await callUpstream(cfg, "/auth/me", { token, ...(d.fetcher ? { fetcher: d.fetcher } : {}) });
  if (up.networkError || up.status >= 500) return { error: "UNAVAILABLE" };
  const ok = up.status === 200 ? MeResponse.safeParse(up.json) : null;
  return ok && ok.success ? { user: ok.data.user } : { error: "UNAUTHENTICATED" };
}

/** For server components (the sign-in and setup pages): what the server offers someone who is not signed in. Fails closed: no setup offered, no e-mail. */
export async function serverCapabilities(d: Deps = {}): Promise<{ setupOpen: boolean; emailDelivery: boolean; emailOutbox: boolean; available: boolean }> {
  let cfg: BffConfig; try { cfg = d.cfg ?? loadConfig(); } catch { return { setupOpen: false, emailDelivery: false, emailOutbox: false, available: false }; }
  const up = await callUpstream(cfg, "/auth/capabilities", { ...(d.fetcher ? { fetcher: d.fetcher } : {}) });
  const ok = !up.networkError && up.status === 200 ? CapabilitiesRelay.safeParse(up.json) : null;
  return ok && ok.success ? { ...ok.data, available: true } : { setupOpen: false, emailDelivery: false, emailOutbox: false, available: false };
}
