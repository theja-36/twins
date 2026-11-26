import type { RatePolicy } from "./limiter.js";

/**
 * Route-specific rate-limit policies (R1-C). Subjects are always resolved by the SERVER: the user id of the presented session, a hash of the login e-mail in the body (the account being attacked,
 * not the attacker), or the webhook's public reference from the path. The API is reached only through the BFF / reverse proxy and deliberately does not trust forwarded-address headers, so it has
 * no per-client-IP limit: that layer belongs to the BFF (frontend/src/bff/throttle.ts) and the reverse proxy.
 *
 * onUnavailable (what happens when Redis cannot answer in time):
 *   closed = refuse with 503. Used where one request is expensive, paid or changes platform state: running without a shared count could multiply spend or load across processes.
 *   local  = enforce the SAME limit inside this process. Used where refusing would lock people out or drop inbound data (sign-in, webhooks, ordinary reads and writes).
 * Limits are sized for a private platform: far above interactive use (the UI polls a job every 1.5-2 s), far below automation abuse. A fixed window may admit up to 2x across a boundary.
 */
export type SubjectKind = "user" | "login-email" | "trader-id" | "admin-id" | "webhook-ref" | "path-id" | "global";
export interface RouteRule { policy: RatePolicy; subject: SubjectKind }
const P = (id: string, max: number, windowSeconds: number, onUnavailable: RatePolicy["onUnavailable"]): RatePolicy => ({ id, max, windowSeconds, onUnavailable });

export const POLICIES = {
  // anonymous
  loginPerAccount: P("auth.login.account", 10, 60, "local"),          // complements the database lockout (5 FAILURES / 15 min): this also bounds hashing work spent on one account
  loginGlobal: P("auth.login.global", 240, 60, "local"),               // protects the password hasher platform-wide (about what two hashing slots can serve); local fallback so sign-in survives a Redis outage
  registerGlobal: P("auth.register.global", 10, 60, "closed"),         // registration is closed by default; when open it creates rows and costs a hash
  // D34-D38 onboarding and recovery (anonymous). Each also has a database limit: 5 tries per setup code, 10 wrong details or codes per invitation, 5 codes per registration, 3 reset links an hour.
  capabilities: P("auth.capabilities.global", 600, 60, "local"),       // the sign-in page asks once per load
  setupGlobal: P("auth.setup.global", 10, 60, "local"),                // the one-time setup: one person, a handful of tries; also bounds hashing
  // D43-D45 (migration 0075): trader sign-in with three values, and account requests. The database adds its own limits (the trader lockout: 5 failures in 15 minutes per Trader ID; at most
  // 50 waiting requests per administrator; 5 codes and 10 wrong codes per administrator request).
  traderLoginPerTrader: P("auth.traderlogin.trader", 10, 60, "local"), // per Trader ID in the body (the account being attacked); complements the database lockout
  traderLoginGlobal: P("auth.traderlogin.global", 240, 60, "local"),
  requestPerEmail: P("auth.request.email", 5, 600, "local"),           // per address: each may send an e-mail
  requestPerAdmin: P("auth.request.admin", 30, 600, "local"),          // trader requests addressed to one Admin ID: an administrator's queue cannot be flooded
  requestGlobal: P("auth.request.global", 60, 60, "local"),            // an administrator request hashes a password: bounds the hasher like sign-in
  requestPerId: P("auth.request.id", 12, 600, "local"),                // e-mail code and resend per administrator request
  forgotPerEmail: P("auth.forgot.email", 5, 3600, "local"),            // reset requests per address (OWASP: do not flood an inbox)
  forgotGlobal: P("auth.forgot.global", 60, 60, "local"),
  resetGlobal: P("auth.reset.global", 30, 60, "local"),                // a reset hashes the new password
  webhookPerConnection: P("webhook.telegram.connection", 120, 60, "local"), // Telegram redelivers on 429; never drop intake because Redis is down
  webhookLegacy: P("webhook.telegram.legacy", 600, 60, "local"),
  // authenticated, sensitive
  passwordChange: P("auth.password.change", 5, 600, "local"),          // each attempt verifies the current password (a hash): bounded per user
  aiRun: P("ai.run", 20, 60, "closed"),                                // paid
  aiAdmin: P("ai.catalogue", 6, 60, "closed"),                         // provider catalogue refresh (external call)
  expertDiagnose: P("experts.diagnose", 10, 60, "closed"),             // paid (routes through the AI router)
  expertPreview: P("experts.context", 30, 60, "closed"),               // runs up to 10 read tools per call
  integrationProbe: P("integrations.probe", 20, 60, "closed"),         // connection tests and credential writes call or prepare external providers
  collection: P("collection.run", 10, 60, "closed"),                   // Apify (paid), feed, FRED and Telegram registration: external calls
  marketplace: P("marketplace.write", 30, 60, "closed"),               // queues container work
  adminWrite: P("admin.write", 30, 60, "closed"),                      // approvals, roles, routing, pricing: platform state
  tradeAction: P("trade.action", 60, 60, "local"),                     // approve / reject / paper order / exit / stop: never blocked by a Redis outage (reducing risk must stay possible)
  // authenticated, general
  userWrite: P("user.write", 120, 60, "local"),
  userRead: P("user.read", 1200, 60, "local"),
} as const;

const R = (policy: RatePolicy, subject: SubjectKind): RouteRule => ({ policy, subject });
const USER_RULES: Array<[RegExp, RatePolicy]> = [
  [/^POST \/auth\/change-password$/, POLICIES.passwordChange],
  [/^POST \/ai\/run$/, POLICIES.aiRun],
  [/^POST \/ai\/connections\/:id\/catalogue\/refresh$/, POLICIES.aiAdmin],
  [/^POST \/experts\/diagnose$/, POLICIES.expertDiagnose],
  [/^GET \/experts\/context$/, POLICIES.expertPreview],
  [/^POST \/integrations\/instances(\/:id\/(test|credentials|credentials\/revoke|enable|disable|disconnect|reconnect|configure))?$/, POLICIES.integrationProbe],
  [/^POST \/(news\/connections\/:id\/(collect|refresh|licence|actor|approvals\/:approvalId\/revoke)|fred-connections\/:id\/collect|telegram-connections\/:id\/(register|remove))$/, POLICIES.collection],
  [/^POST \/marketplace\//, POLICIES.marketplace],
  [/^(POST|PUT|PATCH|DELETE) \/admin\//, POLICIES.adminWrite],
  [/^POST \/(decisions\/:id\/(approve|reject|cancel|execute|watch|unwatch)|execution\/(positions\/:id\/(exit|stop)|orders\/:id\/cancel))$/, POLICIES.tradeAction],
];

/** The rules for an ANONYMOUS route (no session involved), or null. `routeUrl` is the registered pattern (never the raw URL). */
export function anonymousRules(method: string, routeUrl: string): RouteRule[] | null {
  const k = `${method} ${routeUrl}`;
  if (k === "POST /auth/login") return [R(POLICIES.loginPerAccount, "login-email"), R(POLICIES.loginGlobal, "global")];
  if (k === "POST /auth/register") return [R(POLICIES.registerGlobal, "global")];
  if (k === "GET /auth/capabilities") return [R(POLICIES.capabilities, "global")];
  if (k === "POST /auth/setup") return [R(POLICIES.setupGlobal, "global")];
  if (k === "POST /auth/trader-login") return [R(POLICIES.traderLoginPerTrader, "trader-id"), R(POLICIES.traderLoginGlobal, "global")];
  if (k === "POST /auth/account-requests/trader") return [R(POLICIES.requestPerEmail, "login-email"), R(POLICIES.requestPerAdmin, "admin-id"), R(POLICIES.requestGlobal, "global")];
  if (k === "POST /auth/account-requests/admin") return [R(POLICIES.requestPerEmail, "login-email"), R(POLICIES.requestGlobal, "global")];
  if (k === "POST /auth/account-requests/admin/:id/verify" || k === "POST /auth/account-requests/admin/:id/resend") return [R(POLICIES.requestPerId, "path-id"), R(POLICIES.requestGlobal, "global")];
  if (k === "POST /auth/password/forgot") return [R(POLICIES.forgotPerEmail, "login-email"), R(POLICIES.forgotGlobal, "global")];
  if (k === "POST /auth/password/reset") return [R(POLICIES.resetGlobal, "global")];
  if (k === "POST /webhooks/telegram/c/:ref") return [R(POLICIES.webhookPerConnection, "webhook-ref")];
  if (k === "POST /webhooks/telegram") return [R(POLICIES.webhookLegacy, "global")];
  return null;
}
/** The single rule applied to a request made with a valid user session. Every such request has one: the specific policy for its route, else the general read / write class. */
export function userRule(method: string, routeUrl: string): RouteRule {
  const k = `${method} ${routeUrl}`;
  for (const [re, policy] of USER_RULES) if (re.test(k)) return R(policy, "user");
  return R(method === "GET" || method === "HEAD" ? POLICIES.userRead : POLICIES.userWrite, "user");
}
