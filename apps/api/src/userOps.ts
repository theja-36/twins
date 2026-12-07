import {
  getCandidate, getExecutionRequest, getAccountPortfolioFacts, getApproval, getResearchPackageById, isDecisionWatched, recordDecisionWatch, getAlertReadMarker, recordAlertReadMarker, getDecision, getEffectiveCapitalProfile, getEffectiveRiskPolicy, openPaperAccount, recordOwnCapitalProfile, recordOwnRiskPolicy, latestAttributions, listActiveControls, listCapitalProfileVersions, listDecisionEvents, listDecisions, pageDecisions, pagePaperOrders, pagePaperPositions, listInsights, dailyNetPnl, listPaperFills, listPaperOrders, listPaperPositions, listUserAccounts, listPositionEvents,
  type Db, type KeysetCursor, type Page, autoApprovalsSince, getConfidenceAssessment, latestAutoExecutionRule, setAutoExecutionRule, issueTelegramLinkCode, revokeTelegramLink, telegramLinkOf, getManagementPolicy, getPositionForDecision, latestEmergencyPolicy, latestManagementPolicy, getOwnTraderPolicy, listCounterfactuals, platformDailyBars, type PlatformDailyBars } from "@twins/database";
import { CONFIDENCE_MODEL_VERSION } from "@twins/confidence";
import { ApprovalError, approveDecision, cancelDecision, comparablePatterns, probabilityEventOf, rejectDecision, type ComparablePatterns, type ProbabilityEvent } from "@twins/decision";
import { fileEconomicCalendar, fileLastPriceProvider, fileOptionsQuoteProvider, reloadingLastPriceProvider, reloadingOptionsQuoteProvider } from "@twins/agents";
import type { EventRecord } from "@twins/planning";
import { priceLabelForSource } from "./providerRegistry.js";
import { createInboxOps, type InboxOps } from "./inboxOps.js";
import { traderBotStatus } from "./traderBot.js";
import { readSource } from "./providerStatus.js";
import { DEFAULT_RULES_BASE, twinsPlanOf, type TwinsPlan, holdingDeadline, freshPrice, priceQueryFor, loadExecutionConfig, paperPortfolioProvider, unrealizedPnl as openPnl, priceProviderFrom, requestPaperExecution, requestPositionExit, requestStopMove, cancelOpenEntryOrder, type ExecutionOutcome, type ExitResult, type StopResult, type CancelResult, type ManualResult, type PriceProvider } from "@twins/execution";
import { currentAnalytics, loadOutcomeLearningConfig, type AnalyticsView } from "@twins/outcomes";
import { channelPlaybookStrategyProvider, successScoreOf, type SuccessScore } from "@twins/planning";
import { checkCapitalChange, checkPolicyChange, databaseSpecProvider, dec, fileSpecProvider, platformRiskCeilingsFromEnv, str, type CapitalChange, type PlatformRiskCeilings, type PolicyChange, type SettingProblem } from "@twins/planning";

/**
 * The data operations behind the session-protected user routes. EVERY function takes the userId of the VERIFIED SESSION as its first argument and passes it to a store that filters on it and runs under row-level security
 * (withUser). No function reads a user id from a request. The interface exists so the routes can be tested with fakes and so the SQL-backed implementation is one small, auditable file.
 */
type Decisions = Awaited<ReturnType<typeof listDecisions>>;
export interface ExecutionPreview {
  decisionId: string; mode: "PAPER"; simulated: true; approved: boolean; invalidated: boolean; expired: boolean; executionEnabled: boolean;
  instrument: string; exchange: string; side: "BUY" | "SELL"; quantity: string | null; lots: number | null; orderType: "MARKET"; maxLossAtStop: string | null;
  slippageBps: number; maxPriceAgeSeconds: number; fillFraction: number; priceSource: { name: string; dataSource: "FIXTURE" | "LIVE" | "HISTORICAL" } | null;
  requestState: string | null;
}
export interface UserOps extends InboxOps {
  accounts(userId: string): Promise<Awaited<ReturnType<typeof listUserAccounts>>>;
  listDecisions(userId: string, o: { accountId?: string; states?: readonly string[]; limit: number }): Promise<Decisions>;
  /** R2-E: one keyset page of the decision list (newest first); `after` is the previous page's cursor. */
  decisionsPage(userId: string, o: { accountId?: string; states?: readonly string[]; limit: number; after?: KeysetCursor | null }): Promise<Page<Decisions[number]>>;
  getDecision(userId: string, id: string): Promise<Awaited<ReturnType<typeof getDecision>>>;
  decisionEvents(userId: string, id: string): Promise<Awaited<ReturnType<typeof listDecisionEvents>>>;
  approvalOf(userId: string, id: string): Promise<Awaited<ReturnType<typeof getApproval>>>;
  approve(userId: string, o: { decisionId: string; idempotencyKey: string; reason?: string }): Promise<unknown>;
  reject(userId: string, o: { decisionId: string; idempotencyKey: string; reason?: string }): Promise<unknown>;
  cancel(userId: string, o: { decisionId: string; reason: string }): Promise<string>;
  /** Explicit PAPER execution request for an approved decision: the existing engine re-checks everything and is idempotent per decision. Never called by approval. */
  execute(userId: string, o: { decisionId: string; idempotencyKey: string; limitPrice?: string; /** step 45: a STOP entry trigger */ stopPrice?: string }): Promise<ExecutionOutcome>;
  /** Stage 09.9: trader-initiated paper trade management, composed from the engine's primitives (see packages/execution/src/manual.ts). */
  exitPosition(userId: string, o: { positionId: string; quantity: string | null; idempotencyKey: string }): Promise<ManualResult<ExitResult>>;
  moveStop(userId: string, o: { positionId: string; stopLoss: string }): Promise<ManualResult<StopResult>>;
  cancelEntryOrder(userId: string, o: { orderId: string; reason: string }): Promise<ManualResult<CancelResult>>;
  /** What an execution request would do, for display only: the authoritative checks run in `execute`. */
  executionPreview(userId: string, decisionId: string): Promise<ExecutionPreview | null>;
  /** PB-01 (step 36): the precise event any probability about this decision would be about (probability-event-v1); not estimated, never used to decide. null when not found. */
  probabilityEvent(userId: string, decisionId: string): Promise<ProbabilityEvent | null>;
  /** PL-02 (step 39): the case's TWINS_PLAN (twins-plan-v1), separate from the source's plan; null when the decision or its candidate is not found */
  /** Phase 10 step 43 (0101): the trader's own Telegram link (never the chat id), the bot's state, a one-time link code, and unlinking */
  telegramLink(userId: string): Promise<{ link: { username: string | null; linkedAt: string } | null; bot: { enabled: boolean; username: string | null } }>;
  telegramLinkCode(userId: string): Promise<{ code: string; expiresAt: string } | "TOO_MANY" | "BOT_OFF">;
  telegramUnlink(userId: string): Promise<boolean>;
  telegramBot(): { enabled: boolean; username: string | null };
  /** Phase 10 step 42: the candidate's strength (confidence strength, 0-100) for a decision; null when none is recorded */
  strength(userId: string, decisionId: string): Promise<{ score: number; model: string; calibrationStatus: string; successScore: SuccessScore } | null>;
  /** Phase 10 step 42: the trader's own auto-execution rule (PAPER only) and how many automatic approvals today (IST) */
  autoExecution(userId: string, now: Date): Promise<{ current: Awaited<ReturnType<typeof latestAutoExecutionRule>>; usedToday: number }>;
  setAutoExecution(userId: string, o: { enabled: boolean; minStrength: number; maxTradesPerDay: number; expectedLatest: number }): Promise<Awaited<ReturnType<typeof setAutoExecutionRule>>>;
  twinsPlan(userId: string, decisionId: string): Promise<TwinsPlan | null>;
  watch(userId: string, o: { decisionId: string; action: "WATCH" | "UNWATCH"; idempotencyKey: string; reason: string | null }): Promise<{ status: "RECORDED" | "DUPLICATE" | "NOT_FOUND"; watching: boolean }>;
  watched(userId: string, decisionId: string): Promise<boolean>;
  /** WS-5: the user's own "alerts read up to" marker. Moving it never touches a decision, an order or an alert source. */
  alertReadMarker(userId: string): Promise<Date | null>;
  markAlertsRead(userId: string, seenThrough: Date): Promise<{ status: "RECORDED" | "UNCHANGED"; seenThrough: Date }>;
  comparables(userId: string, decisionId: string): Promise<ComparablePatterns | null>;
  capital(userId: string, accountId: string, now: Date): Promise<{ effective: Awaited<ReturnType<typeof getEffectiveCapitalProfile>>; versions: Awaited<ReturnType<typeof listCapitalProfileVersions>> }>;
  riskPolicy(userId: string, accountId: string, now: Date): Promise<Awaited<ReturnType<typeof getEffectiveRiskPolicy>>>;
  /** A trader opens their own paper account (one per trader; a repeat returns it). */
  openPaperAccount(userId: string, name: string): Promise<{ accountId: string; created: boolean }>;
  /** D5: the platform's ceilings a trader's policy must stay within (from the operator's settings and the platform defaults). */
  riskCeilings(): PlatformRiskCeilings;
  /** D5: the owner's own capital profile, as a new audited version effective now. Refused with the problems found. */
  setCapital(userId: string, accountId: string, c: CapitalChange, now: Date): Promise<{ ok: true; version: number } | { ok: false; problems: SettingProblem[] }>;
  /** D5: the owner's own risk policy, as a new audited version effective now. The first within the platform's ceilings; later ones may only tighten. */
  setRiskPolicy(userId: string, accountId: string, p: PolicyChange, now: Date): Promise<{ ok: true; version: number } | { ok: false; problems: SettingProblem[] } | { ok: false; conflict: true }>;
  controls(userId: string, now: Date): Promise<Awaited<ReturnType<typeof listActiveControls>>>;
  orders(userId: string, o: { decisionId?: string; statuses?: readonly string[]; limit: number; after?: KeysetCursor | null }): Promise<Page<Awaited<ReturnType<typeof listPaperOrders>>[number]>>;
  fills(userId: string, orderId: string): Promise<Awaited<ReturnType<typeof listPaperFills>>>;
  positions(userId: string, o: { status?: "OPEN" | "CLOSED"; decisionId?: string; limit: number; after?: KeysetCursor | null }): Promise<Page<Awaited<ReturnType<typeof listPaperPositions>>[number] & { mark: { price: string; asOf: string; source: string } | null; unrealizedPnl: string | null }>>;
  positionEvents(userId: string, positionId: string): Promise<Awaited<ReturnType<typeof listPositionEvents>>>;
  portfolio(userId: string, accountId: string): Promise<Awaited<ReturnType<typeof getAccountPortfolioFacts>>>;
  /** The stored analytics snapshot for the user's CURRENT evidence (rebuilt first when it is not current), with explicit freshness metadata. */
  analytics(userId: string, now: Date): Promise<AnalyticsView>;
  /** The user's attribution history (latest version of each position), newest first. */
  outcomes(userId: string, o: { finality?: "FINAL" | "PARTIAL"; limit: number }): Promise<Awaited<ReturnType<typeof latestAttributions>>>;
  /** v8 P&L calendar: net P&L per IST day, summed exactly by the database (latest outcome version per position, paper only). */
  dailyPnl(userId: string, o: { from: string; to: string; accountId?: string }): Promise<Awaited<ReturnType<typeof dailyNetPnl>>>;
  insights(userId: string, o: { kind?: string; limit: number }): Promise<Awaited<ReturnType<typeof listInsights>>>;
  /** step 30 (OL-02): the HYPOTHETICAL results of the user's own decisions not taken (counterfactual_reviews), newest first. Never part of analytics or performance. */
  counterfactuals(userId: string, limit: number): Promise<Awaited<ReturnType<typeof listCounterfactuals>>>;
  /** step 31 (RA-07): the PAST events of the configured economic calendar (TWINS_AGENT_ECONOMIC_CALENDAR=file:<path> or reload:<path>, twins-economic-calendar-v1) and the daily bars of the reference instrument from a platform dataset. Nothing is fetched from any provider. */
  eventHistory(userId: string, instrument: string, now: Date): Promise<EventHistory>;
}
export interface EventHistory { calendar: { source: string; asOf: string | null; events: EventRecord[] } | { missing: "NO_EVENT_CALENDAR" | "EVENT_CALENDAR_UNREADABLE" }; prices: PlatformDailyBars | null }

/**
 * The option-quote snapshot the research agents read (`TWINS_AGENT_OPTION_QUOTE_PROVIDER=file:<path>` or `reload:<path>`), used to price option positions on their own premium. None configured: an option has no price.
 * `reload:` is a file that is replaced while the server runs (the owner feed's option data): it is looked at on every call, a missing file prices nothing, and a replaced file that does not parse is an error, never the old copy.
 */
function optionPremiums(env: NodeJS.ProcessEnv): ReturnType<typeof fileOptionsQuoteProvider> | null {
  const v = env["TWINS_AGENT_OPTION_QUOTE_PROVIDER"];
  return v && v.startsWith("file:") ? fileOptionsQuoteProvider(v.slice(5)) : v && v.startsWith("reload:") ? reloadingOptionsQuoteProvider(v.slice(7)) : null;
}
/**
 * The price source for paper execution from the API (unrealised marks, manual exits, stop moves). Two forms, the first wins:
 *   - `TWINS_AGENT_LAST_PRICE_FILE=<path>`: read ONCE at start (unchanged). Its label comes from the source the file declares.
 *   - `TWINS_AGENT_LAST_PRICE_PROVIDER=reload:<path>`: the same setting the worker uses for a snapshot that is replaced while it runs (the owner feed). The file need not exist yet. The label is read from the file's
 *     declared source EACH time it is asked for, so it always describes the snapshot being served: LIVE only for a registered real price source, FIXTURE for anything else, and for no file at all.
 * Neither set: no price source, so nothing is filled, marked or exited on a guess. Age is judged per price, by the execution engine, as before.
 */
export function apiPriceSource(env: NodeJS.ProcessEnv): PriceProvider | null {
  const once = env["TWINS_AGENT_LAST_PRICE_FILE"], again = env["TWINS_AGENT_LAST_PRICE_PROVIDER"];
  if (once) return priceProviderFrom(fileLastPriceProvider(once), priceLabelForSource(readSource(once)), optionPremiums(env));
  if (!again || !again.startsWith("reload:")) return null;
  const path = again.slice(7), inner = priceProviderFrom(reloadingLastPriceProvider(path), "FIXTURE", optionPremiums(env));
  return { get name() { return inner.name; }, get dataSource() { return priceLabelForSource(readSource(path)); }, price: (q) => inner.price(q) };
}
export function buildUserOps(db: Db, env: NodeJS.ProcessEnv = process.env, clock: () => Date = () => new Date(), priceSource?: PriceProvider | null): UserOps {
  const learning = loadOutcomeLearningConfig(env);
  const ceilings = platformRiskCeilingsFromEnv(env); // the operator's sizing ceiling (strict: a bad value stops the API at start-up, as for the worker) // the ONE authoritative configuration (strictly validated: an invalid value stops the API at start-up); the worker loads the same function, so both reach identical sufficiency verdicts
  // D4: with no specification file on the server, sizing reads what an administrator entered (quant_sizing_terms and the platform fee schedules). A configured file still wins, unchanged.
  const specs = env["TWINS_SPECS_FILE"] ? fileSpecProvider(env["TWINS_SPECS_FILE"]) : databaseSpecProvider(db);
  const evalDeps = { db, specs, regime: null, portfolio: paperPortfolioProvider(db), quotes: null, strategy: channelPlaybookStrategyProvider(db) }; // E2E-01: the same strategy evidence the worker scores with, so an approval re-check computes the same strength
  const manualDeps = { eval: { ...evalDeps, now: clock }, prices: null as PriceProvider | null, config: loadExecutionConfig(env) };
  // Paper execution: DISABLED unless TWINS_EXECUTION_ENABLED=true (strict parse). The only price source is the explicitly configured snapshot file, declared FIXTURE: with none, no order can fill and nothing is invented.
  // the price label comes from the file's own declared source: LIVE only for a registered real price source, FIXTURE for anything else
  const execConfig = loadExecutionConfig(env), prices: PriceProvider | null = priceSource !== undefined ? priceSource : apiPriceSource(env);
  manualDeps.prices = prices; manualDeps.config = execConfig;
  return {
    accounts: (u) => listUserAccounts(db, u),
    listDecisions: (u, o) => listDecisions(db, u, o),
    decisionsPage: (u, o) => pageDecisions(db, u, o),
    getDecision: (u, id) => getDecision(db, u, id),
    decisionEvents: (u, id) => listDecisionEvents(db, u, id),
    approvalOf: (u, id) => getApproval(db, u, id),
    approve: (u, o) => approveDecision(evalDeps, { userId: u, ...o }),
    reject: (u, o) => rejectDecision(evalDeps, { userId: u, ...o }),
    cancel: (u, o) => cancelDecision(evalDeps, { userId: u, decisionId: o.decisionId, reason: o.reason, actor: "user" }),
    execute: (u, o) => requestPaperExecution({ eval: evalDeps, prices, config: execConfig }, { userId: u, decisionId: o.decisionId, mode: "PAPER", idempotencyKey: o.idempotencyKey, ...(o.limitPrice ? { limitPrice: o.limitPrice } : {}), ...(o.stopPrice ? { stopPrice: o.stopPrice } : {}) }),
    probabilityEvent: async (u, id) => {
      const d = await getDecision(db, u, id); if (!d) return null;
      const c = await getCandidate(db, d.candidateId); if (!c) return null;
      return probabilityEventOf({ validFrom: d.validFrom, validUntil: d.validUntil, underlying: c.underlying, exchange: c.exchange, side: c.side, stopLoss: c.stopLoss, targets: c.targets, strike: c.strike, optionType: c.optionType });
    },
    telegramLink: async (u) => { const l = await telegramLinkOf(db, u); return { link: l && { username: l.username, linkedAt: l.linkedAt }, bot: traderBotStatus() }; },
    telegramLinkCode: async (u) => (traderBotStatus().enabled ? issueTelegramLinkCode(db, u) : "BOT_OFF"),
    telegramUnlink: (u) => revokeTelegramLink(db, u, "TRADER_UNLINKED"),
    telegramBot: () => traderBotStatus(),
    strength: async (u, id) => {
      const d = await getDecision(db, u, id); if (!d) return null;
      const c = await getConfidenceAssessment(db, d.candidateId, CONFIDENCE_MODEL_VERSION);
      return c ? { score: c.score, model: CONFIDENCE_MODEL_VERSION, calibrationStatus: c.calibrationStatus, successScore: successScoreOf(c.score, CONFIDENCE_MODEL_VERSION) } : null; // owner decision 5 Dec 2026: the one score per candidate, labelled a strength (uncalibrated)
    },
    autoExecution: async (u, now) => {
      const ist = new Date(now.getTime() + 330 * 60_000), dayStart = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 330 * 60_000);
      return { current: await latestAutoExecutionRule(db, u), usedToday: await autoApprovalsSince(db, u, dayStart) };
    },
    setAutoExecution: (u, o) => setAutoExecutionRule(db, u, o),
    twinsPlan: async (u, id) => {
      const d = await getDecision(db, u, id); if (!d) return null;
      const c = await getCandidate(db, d.candidateId); if (!c) return null;
      const pos = await getPositionForDecision(db, u, d.id), isOption = c.strike !== null && c.optionType !== null;
      const rules = pos ? (pos.rules as unknown as Parameters<typeof twinsPlanOf>[0]["rules"] & { managementPolicyVersion?: number | null }) : { ...DEFAULT_RULES_BASE, ladder: execConfig.ladder, trailAfterR: execConfig.trailAfterR, sessionCloseExitMinutes: execConfig.sessionCloseExitMinutes, instrumentKind: isOption ? "option" as const : "equity" as const };
      const mv = pos ? (typeof rules.managementPolicyVersion === "number" ? rules.managementPolicyVersion : null) : undefined;
      const mp = mv === undefined ? await latestManagementPolicy(db) : mv === null ? null : await getManagementPolicy(db, mv), ep = await latestEmergencyPolicy(db);
      return twinsPlanOf({ candidate: { id: c.id, origin: c.source, side: c.side, entryKind: c.entryKind, entryLow: c.entryLow, entryHigh: c.entryHigh, stopLoss: c.stopLoss, targets: c.targets, invalidation: c.invalidation, expiry: c.expiry },
        decision: { id: d.id, validFrom: d.validFrom, validUntil: d.validUntil, permittedSize: d.permittedSize, stopLossValidation: d.stopLossValidation }, rules, rulesSource: pos ? "POSITION" : "DEFAULTS",
        management: mp ? { status: pos ? "BOUND" : "WOULD_BIND", version: mp.version, rules: { onReviewPass: mp.onReviewPass, lockR: mp.lockR, onReviewFail: mp.onReviewFail, onInvalidation: mp.onInvalidation, minMinutesLeft: mp.minMinutesLeft } } : null,
        emergency: ep ? { version: ep.version, actions: ep.actions } : null });
    },
    executionPreview: async (u, id) => {
      const d = await getDecision(db, u, id); if (!d) return null;
      const c = await getCandidate(db, d.candidateId); if (!c) return null;
      const rq = await getExecutionRequest(db, u, d.id, "PAPER");
      return { decisionId: d.id, mode: "PAPER", simulated: true, approved: d.workflowState === "APPROVED", invalidated: d.invalidated !== null, expired: d.validUntil.getTime() <= Date.now(), executionEnabled: execConfig.enabled,
        instrument: c.underlying, exchange: c.exchange, side: c.side, quantity: d.permittedSize ? String(d.permittedSize.quantity) : null, lots: d.permittedSize ? d.permittedSize.lots : null, orderType: "MARKET", maxLossAtStop: d.permittedSize ? d.permittedSize.maxLossAtStop : null,
        slippageBps: execConfig.slippageBps.entry, maxPriceAgeSeconds: execConfig.maxPriceAgeSeconds, fillFraction: execConfig.fillFraction, priceSource: prices ? { name: prices.name, dataSource: prices.dataSource } : null, requestState: rq ? rq.state : null };
    },
    exitPosition: (u, o) => requestPositionExit(manualDeps, { userId: u, ...o }),
    moveStop: (u, o) => requestStopMove(manualDeps, { userId: u, ...o }),
    cancelEntryOrder: (u, o) => cancelOpenEntryOrder(manualDeps, { userId: u, ...o }),
    watch: (u, o) => recordDecisionWatch(db, u, o),
    watched: (u, id) => isDecisionWatched(db, u, id),
    alertReadMarker: (u) => getAlertReadMarker(db, u, "TRADER_ALERTS"),
    markAlertsRead: (u, seenThrough) => recordAlertReadMarker(db, u, { scope: "TRADER_ALERTS", seenThrough }),
    comparables: async (u, id) => { const d = await getDecision(db, u, id); if (!d) return null; const p = d.researchPackageId ? await getResearchPackageById(db, d.researchPackageId) : null; return comparablePatterns(p ? p.agentResults : null); },
    capital: async (u, accountId, now) => ({ effective: await getEffectiveCapitalProfile(db, u, accountId, now), versions: await listCapitalProfileVersions(db, u, accountId) }),
    riskPolicy: (u, accountId, now) => getEffectiveRiskPolicy(db, u, accountId, now),
    openPaperAccount: (u, name) => openPaperAccount(db, u, name),
    riskCeilings: () => ceilings,
    setCapital: async (u, accountId, c, now) => { const problems = checkCapitalChange(c); if (problems.length) return { ok: false, problems }; const r = await recordOwnCapitalProfile(db, u, { accountId, ...c }, now); return { ok: true, version: r.version }; },
    setRiskPolicy: async (u, accountId, p, now) => {
      const tp = await getOwnTraderPolicy(db, u); // D27: the administrator's ceilings for this trader, if any
      const cur = await getEffectiveRiskPolicy(db, u, accountId, now), problems = checkPolicyChange(p, cur, ceilings, tp ? { maxRiskPct: tp.maxRiskPct, maxDailyLoss: tp.maxDailyLoss, maxLots: tp.maxLots } : null);
      if (problems.length) return { ok: false, problems };
      try { const r = await recordOwnRiskPolicy(db, u, { accountId, ...p }, now, { expectedVersion: cur?.version ?? null }); return { ok: true, version: r.version }; }
      catch (e) { if (e instanceof Error && e.message === "RISK_POLICY_CHANGED") return { ok: false, conflict: true }; throw e; }
    },
    controls: (u, now) => listActiveControls(db, u, now),
    orders: (u, o) => pagePaperOrders(db, u, { ...o, newestFirst: true }), // R2-D03: the trader list is the LATEST rows first, as the browser contract states; older rows follow by cursor
    fills: (u, orderId) => listPaperFills(db, u, orderId),
    // OPEN positions carry a MARK and the UNREALISED P&L derived from it, read-time only: the mark is the latest price from the explicitly configured source (declared FIXTURE), with its time and age limit. No fresh price -> no mark and
    // no unrealised figure (null), never a guess. Realised P&L (stored, from fills) stays a separate field; the two are never added here.
    // R2-E: one price read per INSTRUMENT per request (several positions on one instrument share it) at ONE clock instant, instead of one read per position.
    positions: async (u, o) => {
      const page = await pagePaperPositions(db, u, { ...o, newestFirst: true }), at = clock(), marks = new Map<string, ReturnType<typeof freshPrice>>();
      // an option position is marked on ITS contract's premium (never the underlying's price); a contract that is not fully on record has no mark
      const markOf = (p: { exchange: string; instrument: string; rules: unknown }) => { const q = priceQueryFor(p.exchange, p.instrument, p.rules as Parameters<typeof priceQueryFor>[2]), k = q === null ? "\u0000unknown" : `${q.exchange}\u0000${q.symbol}\u0000${q.contract ? `${q.contract.expiry}:${q.contract.strike}:${q.contract.optionType}` : ""}`; let m = marks.get(k); if (!m) { m = freshPrice(prices, q, at, execConfig.maxPriceAgeSeconds); marks.set(k, m); } return m; };
      const rows = await Promise.all(page.rows.map(async (p0) => {
        const mv = (p0.rules as { managementPolicyVersion?: unknown } | null)?.managementPolicyVersion;
        const p = { ...p0, holdUntil: holdingDeadline(new Date(p0.openedAt), (p0.rules ?? {}) as Parameters<typeof holdingDeadline>[1]), /** EX-06 (step 38): the management policy it is bound to (null: the fixed rules only) */ managementPolicyVersion: typeof mv === "number" && Number.isInteger(mv) && mv > 0 ? mv : null }; // CS-03 (step 34): the deadline its own rules set
        if (p.status !== "OPEN") return { ...p, mark: null, unrealizedPnl: null };
        const f = await markOf(p);
        return f.ok ? { ...p, mark: { price: String(f.price), asOf: f.asOf.toISOString(), source: f.source }, unrealizedPnl: str(openPnl(p.side, dec(p.avgEntryPrice), dec(p.quantity), dec(f.price)), 2) } : { ...p, mark: null, unrealizedPnl: null };
      }));
      return { rows, next: page.next } as never;
    },
    positionEvents: (u, id) => listPositionEvents(db, u, id),
    portfolio: (u, accountId) => getAccountPortfolioFacts(db, u, accountId),
    analytics: (u, now) => currentAnalytics({ db, config: learning, now: () => now }, u, "API"),
    outcomes: (u, o) => latestAttributions(db, u, { mode: "PAPER", ...(o.finality ? { finality: o.finality } : {}), limit: o.limit }),
    dailyPnl: (u, o) => dailyNetPnl(db, u, o),
    insights: (u, o) => listInsights(db, u, o),
    counterfactuals: (u, limit) => listCounterfactuals(db, u, limit),
    eventHistory: async (u, instrument, at) => {
      const ref = env["TWINS_AGENT_ECONOMIC_CALENDAR"] ?? "";
      let calendar: EventHistory["calendar"] = { missing: "NO_EVENT_CALENDAR" };
      if (/^(file|reload):/.test(ref)) { // reload: = the provider exporter's file (FRED world data, 7 Dec 2026); it is read on every call either way, and a missing file is "unreadable"
        try { const p = fileEconomicCalendar(ref.replace(/^(file|reload):/, "")); calendar = { source: p.name, asOf: p.asOf, events: (await p.events({ from: new Date(at.getTime() - 20 * 365 * 86_400_000).toISOString(), to: at.toISOString() })).map((e) => ({ id: e.id, name: e.name, at: e.at, impact: e.impact, category: e.category ?? null })) }; }
        catch { calendar = { missing: "EVENT_CALENDAR_UNREADABLE" }; } // never a guess: an unreadable calendar is said to be unreadable
      }
      return { calendar, prices: await platformDailyBars(db, u, instrument) };
    },
    ...createInboxOps(db, (u, o) => approveDecision(evalDeps, { userId: u, ...o }), (u, o) => rejectDecision(evalDeps, { userId: u, ...o }), clock),
  };
}
export { ApprovalError };
