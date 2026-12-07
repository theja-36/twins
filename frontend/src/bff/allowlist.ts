/**
 * The relay allow-list: the ONLY backend routes a browser request can reach, generated from the browser-safe route catalogue (packages/api-contracts).
 * There is no generic proxy: method, path shape, query keys and query values are all matched against a catalogue entry, and anything else is refused here without contacting the backend.
 *
 * Two separate lists (corrected 2 Dec 2026, FE-15; the Stage 09.2 note "GET reads only" is long out of date):
 * - READS: `matchRoute` matches GET only. WRITES_ENABLED stays false, which means only that this read matcher never matches a POST; it does not mean there are no writes.
 * - WRITES: `matchWriteRoute` matches only the POST routes named in WRITE_ROUTE_IDS below (relayed by handlers.relayWrite). Each has a strict body schema (WRITE_BODY_SCHEMAS,
 *   one per id, enforced by the type checker), a response schema, the same-origin and double-submit CSRF checks and the write throttle. Every other write in the catalogue stays unrelayed.
 * Platform (shared service key) routes are not in the catalogue and can never match. ADMIN_ROLE GET reads (Stage 09.5: user list, platform status) are relayed with the SESSION token only; the backend refuses everyone but an administrator.
 */
import { BROWSER_ROUTES, UUID_PATTERN, type RouteEntry } from "@twins/api-contracts";

export const WRITES_ENABLED = false;
const RELAYED: readonly RouteEntry[] = BROWSER_ROUTES.filter((e) => (e.scope === "PRIVATE" || e.scope === "SHARED" || e.scope === "ADMIN_ROLE") && (e.method === "GET" || WRITES_ENABLED));
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const patterns = RELAYED.map((entry) => ({ entry, re: new RegExp(`^${entry.path.split("/").map((seg) => (seg.startsWith(":") ? "([0-9a-fA-F-]{36})" : escape(seg))).join("/")}$`) }));

export interface Match { entry: RouteEntry; params: string[] }
export function matchRoute(method: string, path: string): Match | null {
  if (method !== "GET" && !(WRITES_ENABLED && method === "POST")) return null;
  for (const { entry, re } of patterns) {
    if (entry.method !== method) continue;
    const m = re.exec(path); if (!m) continue;
    const params = m.slice(1); if (!params.every((p) => UUID_PATTERN.test(p))) return null;
    return { entry, params };
  }
  return null;
}
const VALUE = /^[A-Za-z0-9_.:-]{1,64}$/;
/** The catalogue search text: letters, digits, spaces and a few separators only, 2-100 characters (never markup or control characters). */
const QTEXT = /^[A-Za-z0-9 _.,:-]{2,100}$/;
/** R2-E: a keyset cursor is accepted only in its list's exact form (packages/database/src/stores/keyset.ts), so a malformed or foreign cursor is refused here and never reaches the backend. */
const CURSOR_KIND: Readonly<Record<string, string>> = { "positions.list": "p", "orders.list": "o", "decisions.list": "d" };
const cursorPattern = (routeId: string): RegExp | null => { const k = CURSOR_KIND[routeId]; return k ? new RegExp(`^${k}1\\.(0|[1-9]\\d{0,17})\\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`) : null; };
const NEVER = /(?!)/;
/** D49: an OpenRouter model id ("deepseek/deepseek-v4-flash"), as the AI analytics filter takes it; never two slashes in a row. */
const MODEL_Q = /^(?!.*\/\/)[A-Za-z0-9][A-Za-z0-9._:/@-]{0,159}$/;
/** Query keys must be exactly the entry's (required present, none unknown, none repeated) and values safe characters. Returns the rebuilt query string. */
export function checkQuery(entry: RouteEntry, search: URLSearchParams): { ok: true; query: string } | { ok: false } {
  const allowed = new Set([...entry.query.required, ...entry.query.optional]), seen = new Set<string>(), out = new URLSearchParams();
  for (const [k, v] of search) { if (!allowed.has(k) || seen.has(k) || !(k === "q" ? QTEXT : k === "cursor" ? (cursorPattern(entry.id) ?? NEVER) : k === "model" && entry.id === "admin.ai.analytics" ? MODEL_Q : VALUE).test(v)) return { ok: false }; seen.add(k); out.set(k, v); }
  for (const r of entry.query.required) if (!seen.has(r)) return { ok: false };
  const q = out.toString(); return { ok: true, query: q ? `?${q}` : "" };
}
export const relayedRoutes = (): readonly RouteEntry[] => RELAYED;

/**
 * The ONLY write routes a browser request can reach (Stage 09.7 started with approve, reject and cancel of one decision; the list below is the current one, each id with its strict
 * body schema in WRITE_BODY_SCHEMAS). Every other write in the catalogue stays unrelayed. A path id must be a UUID.
 */
export const WRITE_ROUTE_IDS = ["brokers.connect", "brokers.signIn", "brokers.session", "brokers.verify", "brokers.disconnect", "brokers.mode", "live.limits.set", "live.orders.preview", "live.orders.confirm", "live.orders.cancel", "live.orders.cancelAll", /* 5 Dec 2026: the trader's OWN broker connections and live trading; credentials go in and never come back; a live order is preview then confirm */ "trader.tradingMode.set", /* 0107: the trader's OWN Paper / Live selection; LIVE reaches the API only to be refused there and audit-logged */ "trader.telegram.linkCode", "trader.telegram.unlink", /* Phase 10 step 43 (0101): a one-time Telegram link code and unlinking, the trader's own (empty bodies) */ "admin.autoRelease.approve", "trader.autoExecution.set", "admin.signalHistory.importStart", "admin.signalHistory.importCancel", "admin.signalHistory.evaluate", "admin.signalHistory.marketDataFetch", "admin.signalHistory.marketDataUpload", "admin.signalHistory.learn", "admin.signalHistory.ruleSetActivate", "admin.signalHistory.ruleSetRetire", "admin.signalHistory.trackRecordRebuild", "admin.signalHistory.playbookActivate", /* 5 Dec 2026: signal history and learned rules (administrators; activating or retiring a rule set is the platform owner's, checked by the server) */ /* Phase 10 step 42 (0100): a new auto-release rule version (administrator) and the trader's OWN auto-execution rule (paper only); each server checks the version the person saw */ "admin.managementPolicy.approve", /* Phase 9 step 38 (EX-06): approving a new management policy version; the server checks the version the administrator saw */ "admin.emergencyPolicy.approve", /* Phase 9 step 37 (EX-12): approving a new emergency-position policy version; the server checks the version the administrator saw */ "admin.messageLabels.create", "admin.messageLabels.label", /* Phase 9 step 32 (TG-10): drawing a label sample and one blind label; the database keeps both append-only */ "admin.opportunities.ideaCreate", /* Phase 7 step 9 (GR-04): an administrator's own idea; every rule is the backend's */ "admin.opportunities.review", /* Phase 8 step 10 (GR-05): one final review per candidate; the database door decides */ "admin.reassign", /* Phase 2 (0088): an administrator reassigns a recommendation; the database door decides */ "inbox.viewed", "inbox.acknowledged", "inbox.approve", "inbox.reject", "inbox.redeemLink", /* 26 Nov 2026 approval inbox (0086): the trader's own requests; the backend re-checks everything */ "decisions.approve", "decisions.reject", "decisions.cancel", "decisions.execute", "positions.exit", "positions.stop", "orders.cancel", "alerts.markRead", "accounts.openPaper", "capital.profileSet", "risk.policySet", "opportunities.scanNow", "opportunities.chooseContract", "admin.administrators.invite", "admin.users.sessionsRevoke", "admin.traders.active", "admin.traders.policySet", "admin.traderGroups.create", "admin.traderGroups.member", "admin.traderGroups.policy", "admin.invitations.revoke", "admin.accountRequests.approve", "admin.accountRequests.reject", "admin.traders.accessCode", "admin.traders.create", "admin.traders.accessCodeRevoke", "admin.traders.disable", "admin.traders.profile", "integrations.marketDataSourceSet", "integrations.marketFeedRefresh", "integrations.optionDataRefresh", "integrations.create", "integrations.configure", "integrations.credentials", "integrations.credentialsRevoke", "integrations.test", "integrations.enable", "integrations.disable", "integrations.disconnect", "integrations.reconnect", "news.collect", "news.refresh", "news.licenceRequest", "news.actorRequest", "news.approvalRevoke", "web.preview", "web.propose", "web.decide", "admin.webGovernance.set", "admin.webRules.decide", "web.crawl", "web.resume", "web.retry", "web.cancel", "web.replay", "telegram.add", "telegram.verify", "telegram.state", "telegram.backfill", "admin.newsApprovals.decide", "telegram.register", "telegram.remove", "fred.collect", "ai.catalogueRefresh", "ai.run", "admin.ai.approval", "admin.ai.price", "admin.ai.routeSet", "admin.ai.policySet", "admin.ai.catalogueRefresh", "admin.ai.checkKey", "admin.ai.applyRecommended", "admin.ai.agentRun", "experts.diagnose", "admin.experts.settings", "marketplace.install", "marketplace.state", "marketplace.jobs", "marketplace.cancel", "admin.marketplace.decide", "admin.operations.reconcile", "integrations.marketDataCheck", "integrations.loginStart", "integrations.loginComplete", "quant.datasetImport", "quant.strategyCreate", "quant.strategyVersion", "quant.strategyTransition", "quant.runCreate", "quant.runCancel", "quant.signalSetImport", "quant.signalReplay", "quant.knowledgeBuild", "quant.knowledgePublish", "quant.knowledgeWithdraw", "quant.signalReview", "quant.datasetCsvImport", "quant.datasetProviderImport", "quant.instrumentsSave", "quant.feesSave", "quant.optionsImport", "quant.findingReview", "quant.strategyRollback", "admin.quant.platformIngest", "admin.ai.pause", "admin.ai.override", "admin.ai.agentBudgetSet", "admin.ai.reconcile"] as const;
const WRITES: readonly RouteEntry[] = BROWSER_ROUTES.filter((e) => (WRITE_ROUTE_IDS as readonly string[]).includes(e.id) && e.method === "POST");
const writePatterns = WRITES.map((entry) => ({ entry, re: new RegExp(`^${entry.path.split("/").map((seg) => (seg.startsWith(":") ? "([0-9a-fA-F-]{36})" : escape(seg))).join("/")}$`) }));
export function matchWriteRoute(path: string): Match | null {
  for (const { entry, re } of writePatterns) { const m = re.exec(path); if (!m) continue; const params = m.slice(1); return params.every((p) => UUID_PATTERN.test(p)) ? { entry, params } : null; }
  return null;
}
export const writeRoutes = (): readonly RouteEntry[] => WRITES;
