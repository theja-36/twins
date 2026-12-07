import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ACTION_APPROVE, ACTION_REJECT, PlatformError, authorize, isQualifiedOutcome, ownerScope, toErrorBody, type ApprovalAction, type Permission } from "@twins/types";
import type { AuthService } from "@twins/auth";
import { ANALYTICS_ENDPOINTS, envelope, parseListQuery, sectionOf, type AnalyticsSection } from "@twins/outcomes";
import { bearerSessionToken } from "./authApi.js";
import type { UserOps } from "./userOps.js";
import { EVENT_SCENARIO_VERSION, dec, measureEventScenarios, portfolioStress, str, type OpenPositionForStress } from "@twins/planning";
import { COUNTERFACTUAL_MIN_SAMPLE, COUNTERFACTUAL_VERSION, summariseCounterfactuals } from "@twins/quant";
import { decodeCursor, encodeCursor, InvalidCursorError, type CursorKind, type KeysetCursor } from "@twins/database";

/**
 * Session-protected, owner-scoped routes (Stage 01 completion). The single rule for all of them:
 *   identity = the VERIFIED SESSION. No route reads a user id from the query, path or body: a `userId`, `user_id`, `ownerId`, `owner` or `accountOwner` field is REFUSED (422), never ignored.
 *   permission = `authorize(principal, perm, ownerScope(principal))` (the pure ADR-003 model): a role without the permission gets NOT_FOUND for private data, so existence is never leaked.
 *   data = `UserOps`, whose every function takes the session's user id and runs under row-level security.
 * The shared service API key is not a session and is never accepted here. Reads never write; the only writes are the approval actions, which are one-time, expiry-checked, freshly revalidated and append-only (the database door twins_record_decision_approval).
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SPOOF = ["userId", "user_id", "ownerId", "owner_id", "owner", "accountOwner", "approverUserId", "approver_user_id", "actorId", "actor_id"];
const DECISION_STATES = ["PENDING", "APPROVED", "REJECTED", "EXPIRED", "SUPERSEDED", "CANCELLED"];
/** RA-07 (step 31): the instrument whose measured event-day moves stand for the market (each position moves with it, beta 1, as in the standard scenarios). */
export const EVENT_REFERENCE_INSTRUMENT = "NSE:NIFTY";

function rec(v: unknown): Record<string, unknown> { return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {}; }
export function refuseSpoof(...sources: unknown[]): void { for (const s of sources) for (const k of Object.keys(rec(s))) if (SPOOF.includes(k)) throw new PlatformError("VALIDATION", "identity comes from the session; this field is not accepted", [`not allowed: ${k}`]); }
export function query(req: FastifyRequest, allowed: readonly string[]): Record<string, string> {
  const q = rec(req.query); refuseSpoof(q);
  for (const k of Object.keys(q)) if (!allowed.includes(k)) throw new PlatformError("VALIDATION", "unknown parameter", [`not allowed: ${k.slice(0, 30)}`]);
  const out: Record<string, string> = {}; for (const [k, v] of Object.entries(q)) { if (typeof v !== "string") throw new PlatformError("VALIDATION", "invalid parameter", [`invalid: ${k}`]); out[k] = v; }
  return out;
}
export function uuid(v: string | undefined, name: string): string { if (!v || !UUID.test(v)) throw new PlatformError("VALIDATION", "invalid id", [`invalid: ${name}`]); return v; }
/** R2-E: an absent cursor is the first page; anything present must be exactly a cursor of this list (keyset.ts), or the request is refused - never silently treated as "first page". */
export function cursorOf(kind: CursorKind, v: string | undefined): KeysetCursor | null {
  if (v === undefined) return null;
  try { return decodeCursor(kind, v); } catch (e) { if (e instanceof InvalidCursorError) throw new PlatformError("VALIDATION", "invalid cursor", ["invalid: cursor"]); throw e; }
}
export function limit(v: string | undefined, def = 50): number { const n = v === undefined ? def : Number(v); if (!Number.isInteger(n) || n < 1 || n > 200) throw new PlatformError("VALIDATION", "limit must be an integer between 1 and 200"); return n; }
export function body(req: FastifyRequest, allowed: readonly string[], required: readonly string[] = []): Record<string, unknown> {
  const b = req.body === undefined || req.body === null ? {} : rec(req.body);
  if (req.body !== undefined && req.body !== null && (typeof req.body !== "object" || Array.isArray(req.body))) throw new PlatformError("VALIDATION", "a JSON object is required");
  refuseSpoof(b);
  for (const k of Object.keys(b)) if (!allowed.includes(k)) throw new PlatformError("VALIDATION", "unknown field", [`not allowed: ${k.slice(0, 30)}`]);
  for (const k of required) if (b[k] === undefined) throw new PlatformError("VALIDATION", "missing field", [`required: ${k}`]);
  return b;
}
const KEY = /^[A-Za-z0-9_.:-]{8,128}$/;
function key(v: unknown): string { if (typeof v !== "string" || !KEY.test(v)) throw new PlatformError("VALIDATION", "idempotencyKey must be 8-128 characters (letters, digits, _ . : -)"); return v; }
function reason(v: unknown, required = false): string | undefined { if (v === undefined) { if (required) throw new PlatformError("VALIDATION", "a reason is required"); return undefined; } if (typeof v !== "string" || v.trim().length < (required ? 5 : 1) || v.length > 300) throw new PlatformError("VALIDATION", "invalid reason"); return v.trim(); }

const APPROVAL_HTTP: Record<string, { status: number; state: string }> = {
  NOT_FOUND: { status: 404, state: "NOT_FOUND" }, NOT_PENDING: { status: 409, state: "NOT_PENDING" }, NOT_QUALIFIED: { status: 422, state: "NOT_QUALIFIED" }, EXPIRED: { status: 409, state: "EXPIRED" },
  REVALIDATION_FAILED: { status: 409, state: "INVALIDATED" }, ALREADY_ACTIONED: { status: 409, state: "ALREADY_ACTIONED" }, NOT_PERMITTED: { status: 403, state: "NOT_PERMITTED" },
};
const decisionView = (d: NonNullable<Awaited<ReturnType<UserOps["getDecision"]>>>) => ({
  id: d.id, accountId: d.accountId, candidateId: d.candidateId, outcome: d.outcome, workflowState: d.workflowState, explanation: d.explanation, stopLossValidation: d.stopLossValidation, permittedSize: d.permittedSize,
  evidenceRefs: d.evidenceRefs, versions: d.versions, validFrom: d.validFrom.toISOString(), validUntil: d.validUntil.toISOString(), supersedesId: d.supersedesId, createdAt: d.createdAt.toISOString(),
  invalidated: d.invalidated ? { reasonCode: d.invalidated.reasonCode, at: d.invalidated.at.toISOString() } : null, simulationId: d.simulationId, riskAssessmentId: d.riskAssessmentId,
});

/** `/analytics/strategies?dimension=` -> the view of the report it selects. */
const STRATEGY_DIMENSIONS: Record<string, string> = { strategy: "byStrategy", version: "byVersion", instrument: "byInstrument", timeframe: "byTimeframe", regime: "byRegime", exit: "byExitReason", stop: "byStopBehaviour", target: "byTargetBehaviour", confidence: "byConfidenceBand", risk: "byRiskVerdict", plannedrr: "byPlannedRewardToRisk", decision: "byDecisionOutcome", pattern: "bySignalPattern" };
/** `/analytics/overview?dataset=` -> the metrics set it selects. */
const OVERVIEW_DATASETS: Record<string, string> = { ALL: "all", VALIDATED: "validatedOnly", FIXTURE: "fixtureOnly" };
type OpenRow = { accountId: string; mark: { asOf: string; source: string } | null; unrealizedPnl: string | null };
/** The portfolio's open-position valuation: only MARKED positions of the account are summed (exact decimals); unmarked ones are counted, never valued. */
export function summariseOpenMarks(rows: readonly OpenRow[], accountId: string): { positions: number; marked: number; unmarked: number; unrealizedPnl: string | null; oldestMarkAt: string | null; sources: string[] } {
  let positions = 0, marked = 0, total = 0n, oldest: string | null = null; const sources = new Set<string>();
  for (const p of rows) { if (p.accountId !== accountId) continue; positions++; if (p.mark && p.unrealizedPnl !== null) { marked++; total += dec(p.unrealizedPnl); sources.add(p.mark.source); if (oldest === null || p.mark.asOf < oldest) oldest = p.mark.asOf; } }
  return { positions, marked, unmarked: positions - marked, unrealizedPnl: marked > 0 ? str(total, 2) : null, oldestMarkAt: oldest, sources: [...sources].sort() };
}

export function registerUserRoutes(app: FastifyInstance, deps: { auth: AuthService; ops: UserOps; now?: () => Date }): void {
  const { auth, ops } = deps, now = deps.now ?? (() => new Date());
  const send = (reply: FastifyReply, e: unknown): FastifyReply => { const { status, body: b } = toErrorBody(e); return reply.code(status).send(b); };
  /** Verified session -> user id, after the permission check. The ONLY place a route learns who is calling. */
  async function who(req: FastifyRequest, perm: Permission): Promise<string> {
    const a = await auth.authenticate(bearerSessionToken(req.headers.authorization));
    const userId = ownerScope(a.principal);
    authorize(a.principal, perm, userId);
    return userId;
  }
  type Req<P = Record<string, string>> = FastifyRequest<{ Params: P; Querystring: Record<string, string>; Body: unknown }>;
  const get = <P = Record<string, string>>(path: string, perm: Permission, h: (userId: string, req: Req<P>) => Promise<unknown>): void => {
    app.get<{ Params: P; Querystring: Record<string, string> }>(path, async (req, reply) => { try { return await h(await who(req as never, perm), req as unknown as Req<P>); } catch (e) { return send(reply, e); } });
  };
  const post = <P = Record<string, string>>(path: string, perm: Permission, h: (userId: string, req: Req<P>, reply: FastifyReply) => Promise<unknown>): void => {
    app.post<{ Params: P; Body: unknown }>(path, async (req, reply) => { try { return await h(await who(req as never, perm), req as unknown as Req<P>, reply); } catch (e) { return send(reply, e); } });
  };
  const approvalError = (reply: FastifyReply, e: unknown): FastifyReply | null => {
    const code = e && typeof e === "object" && "code" in e ? String((e as { code: unknown }).code) : "", m = APPROVAL_HTTP[code];
    if (!m || !(e instanceof Error) || e.name !== "ApprovalError") return null;
    const rv = (e as { revalidation?: { checks?: Array<{ name: string; ok: boolean }> } }).revalidation;
    return reply.code(m.status).send({ error: code, state: m.state, message: e.message.slice(0, 200), reasons: (rv?.checks ?? []).filter((c) => !c.ok).map((c) => c.name) });
  };

  // ── accounts, capital, risk ───────────────────────────────────────────────
  get("/accounts", "capital:read", async (u, req) => { query(req, []); return { accounts: await ops.accounts(u) }; });
  // The trader's own PAPER account (found 19 November 2026: nothing created one). One per trader; a repeat returns the existing account. Paper only: no broker, no live mode.
  post("/accounts", "capital:write", async (u, req, reply) => {
    const b = body(req as never, ["name"], []), raw = b["name"] === undefined ? "Paper account" : b["name"];
    if (typeof raw !== "string" || !/^[\p{L}\p{N} ._-]{2,40}$/u.test(raw.trim())) throw new PlatformError("VALIDATION", "invalid field", ["name:INVALID"]);
    const r = await ops.openPaperAccount(u, raw.trim());
    return reply.code(200).send({ accountId: r.accountId, created: r.created, tradingMode: "paper" });
  });
  get("/capital/profile", "capital:read", async (u, req) => {
    const q = query(req, ["accountId"]), accountId = uuid(q["accountId"], "accountId");
    if (!(await ops.accounts(u)).some((a) => a.id === accountId)) throw new PlatformError("NOT_FOUND", "not found");
    const c = await ops.capital(u, accountId, now());
    return { accountId, isolation: "PER_USER_ACCOUNT", effective: c.effective, versions: c.versions };
  });
  get("/risk/policy", "risk:read", async (u, req) => {
    const q = query(req, ["accountId"]), accountId = uuid(q["accountId"], "accountId");
    if (!(await ops.accounts(u)).some((a) => a.id === accountId)) throw new PlatformError("NOT_FOUND", "not found");
    return { accountId, policy: await ops.riskPolicy(u, accountId, now()), ceilings: ops.riskCeilings() };
  });
  // D5: the owner's OWN capital profile and risk policy, from the screen. Each save is a new audited version effective now; nothing is back-dated or automatic.
  const ownAccount = async (u: string, raw: unknown): Promise<string> => { const accountId = uuid(typeof raw === "string" ? raw : undefined, "accountId"); if (!(await ops.accounts(u)).some((a) => a.id === accountId)) throw new PlatformError("NOT_FOUND", "not found"); return accountId; };
  const decStr = (v: unknown, f: string): string => { if (typeof v !== "string" || v.length > 20) throw new PlatformError("VALIDATION", "invalid field", [`${f}:INVALID`]); return v; };
  const decOrNull = (v: unknown, f: string): string | null => (v === null || v === undefined ? null : decStr(v, f));
  const intOf = (v: unknown, f: string): number => { if (typeof v !== "number" || !Number.isInteger(v)) throw new PlatformError("VALIDATION", "invalid field", [`${f}:INVALID`]); return v; };
  const refused = (problems: Array<{ field: string; code: string; limit?: string }>): never => { throw new PlatformError("VALIDATION", "the change was refused", problems.map((x) => `${x.field}:${x.code}${x.limit !== undefined ? `:${x.limit.slice(0, 40)}` : ""}`)); };
  post("/capital/profile", "capital:write", async (u, req, reply) => {
    const b = body(req as never, ["accountId", "totalCapital", "availableCapital", "maxPositionNotionalPct"], ["accountId", "totalCapital", "availableCapital"]), accountId = await ownAccount(u, b["accountId"]);
    const r = await ops.setCapital(u, accountId, { totalCapital: decStr(b["totalCapital"], "totalCapital"), availableCapital: decStr(b["availableCapital"], "availableCapital"), maxPositionNotionalPct: decOrNull(b["maxPositionNotionalPct"], "maxPositionNotionalPct") }, now());
    if (!r.ok) return refused(r.problems);
    return reply.code(200).send({ accountId, version: r.version });
  });
  const POLICY_FIELDS = ["riskPercent", "maxRiskPerTrade", "maxDailyLoss", "maxConcurrentPositions", "maxLots", "minRewardToRisk", "allowedUnderlyings", "maxDrawdownPct", "maxPortfolioExposurePct", "maxCorrelatedRiskPct"] as const;
  post("/risk/policy", "risk-policy:write", async (u, req, reply) => {
    const b = body(req as never, ["accountId", ...POLICY_FIELDS], ["accountId", "riskPercent", "maxDailyLoss", "maxConcurrentPositions", "maxLots", "minRewardToRisk"]), accountId = await ownAccount(u, b["accountId"]);
    const und = b["allowedUnderlyings"] ?? [];
    if (!Array.isArray(und) || und.length > 50 || !und.every((x) => typeof x === "string" && x.length <= 30)) throw new PlatformError("VALIDATION", "invalid field", ["allowedUnderlyings:INVALID"]);
    const r = await ops.setRiskPolicy(u, accountId, {
      riskPercent: decStr(b["riskPercent"], "riskPercent"), maxRiskPerTrade: decOrNull(b["maxRiskPerTrade"], "maxRiskPerTrade"), maxDailyLoss: decStr(b["maxDailyLoss"], "maxDailyLoss"),
      maxConcurrentPositions: intOf(b["maxConcurrentPositions"], "maxConcurrentPositions"), maxLots: intOf(b["maxLots"], "maxLots"), minRewardToRisk: decStr(b["minRewardToRisk"], "minRewardToRisk"), allowedUnderlyings: und as string[],
      maxDrawdownPct: decOrNull(b["maxDrawdownPct"], "maxDrawdownPct"), maxPortfolioExposurePct: decOrNull(b["maxPortfolioExposurePct"], "maxPortfolioExposurePct"), maxCorrelatedRiskPct: decOrNull(b["maxCorrelatedRiskPct"], "maxCorrelatedRiskPct"),
    }, now());
    if (!r.ok && "conflict" in r) throw new PlatformError("CONFLICT", "the policy changed since it was read; load it again");
    if (!r.ok) return refused(r.problems);
    return reply.code(200).send({ accountId, version: r.version });
  });
  get("/portfolio", "positions:read", async (u, req) => {
    const q = query(req, ["accountId"]), accountId = uuid(q["accountId"], "accountId");
    if (!(await ops.accounts(u)).some((a) => a.id === accountId)) throw new PlatformError("NOT_FOUND", "not found");
    const facts = await ops.portfolio(u, accountId);
    // Open positions of THIS account, each marked by the same fresh-price rule as the Trading screen; the total covers only the marked ones and says how many have no mark.
    let after: KeysetCursor | null = null; const rows: OpenRow[] = [];
    for (let page = 0; page < 20; page++) { const pg = await ops.positions(u, { status: "OPEN", limit: 200, after }); rows.push(...pg.rows); if (!pg.next) break; after = pg.next; }
    const open = summariseOpenMarks(rows, accountId);
    return { accountId, mode: "PAPER", isolation: "PER_USER_ACCOUNT", facts, open, notes: ["Allocated notional is paper notional at entry price; margin is not modelled and no live portfolio source is connected, so no live balance is shown.", "The unrealised result covers only open positions with a fresh price from the configured source; positions without one are counted, never valued."] };
  });
  get("/risk/controls", "risk:read", async (u, req) => { query(req, []); return { controls: await ops.controls(u, now()) }; });
  /**
   * RA-07 (Phase 9 step 31): the EVENT scenarios of `event-scenario-v1`, MEASURED from the configured economic calendar's past events and a platform dataset's daily bars of the reference
   * instrument, then run on the same positions as the standard stress. A shock is never assumed: without a calendar, without market-history bars (REAL or DELAYED: a FIXTURE or SIMULATED dataset
   * is refused), or without enough measured occurrences, there is no event scenario and the response says which input is missing.
   */
  const eventStress = async (u: string, at: Date, inputs: Parameters<typeof portfolioStress>[0]) => {
    const h = await ops.eventHistory(u, EVENT_REFERENCE_INSTRUMENT, at), missing: string[] = [];
    if ("missing" in h.calendar) missing.push(h.calendar.missing);
    if (!h.prices) missing.push("NO_PRICE_HISTORY"); else if (h.prices.dataset.provenance !== "REAL" && h.prices.dataset.provenance !== "DELAYED") missing.push("NOT_MARKET_HISTORY");
    const calendar = "events" in h.calendar ? { source: h.calendar.source, asOf: h.calendar.asOf, events: h.calendar.events.length } : null, dataset = h.prices ? { ...h.prices.dataset, bars: h.prices.bars.length } : null;
    if (missing.length || !("events" in h.calendar) || !h.prices) return { version: EVENT_SCENARIO_VERSION, state: "NOT_AVAILABLE" as const, instrument: EVENT_REFERENCE_INSTRUMENT, missing, calendar, dataset, measurement: null, stress: null };
    const m = measureEventScenarios({ instrument: EVENT_REFERENCE_INSTRUMENT, events: h.calendar.events, bars: h.prices.bars.map((b) => ({ t: b.t, open: Number(b.o), high: Number(b.h), low: Number(b.l), close: Number(b.c) })) });
    const measurement = { ...m, groups: m.groups.slice(0, 30).map((g) => ({ ...g, days: g.days.slice(-30) })) }; // the newest 30 reaction days of at most 30 kinds are relayed; the figures cover them all
    return { version: EVENT_SCENARIO_VERSION, state: m.scenarios.length ? "OK" as const : "NOT_AVAILABLE" as const, instrument: EVENT_REFERENCE_INSTRUMENT, missing: m.scenarios.length ? [] : [m.state], calendar, dataset, measurement,
      stress: m.scenarios.length ? portfolioStress({ ...inputs, scenarios: m.scenarios }) : null };
  };
  // B-11: the stress test of THIS account's own open paper positions (scenario-stress-v1 on fresh marks; options and unmarked positions are listed as left out, never valued by guesswork)
  get("/risk/stress", "risk:read", async (u, req) => {
    const q = query(req, ["accountId"]), accountId = uuid(q["accountId"], "accountId");
    if (!(await ops.accounts(u)).some((a) => a.id === accountId)) throw new PlatformError("NOT_FOUND", "not found");
    const at = now(); let after: KeysetCursor | null = null; const open: OpenPositionForStress[] = [];
    for (let page = 0; page < 20; page++) {
      const pg = await ops.positions(u, { status: "OPEN", limit: 200, after });
      for (const p of pg.rows) if (p.accountId === accountId) { const k = (p.rules as { instrumentKind?: unknown } | null)?.instrumentKind; open.push({ instrument: p.instrument, exchange: p.exchange, side: p.side, quantity: p.quantity, stopLoss: p.stopLoss, instrumentKind: k === "equity" || k === "option" ? k : "unknown", mark: p.mark }); }
      if (!pg.next) break; after = pg.next;
    }
    const capital = (await ops.capital(u, accountId, at)).effective, policy = await ops.riskPolicy(u, accountId, at), inputs = { positions: open, availableCapital: capital?.availableCapital ?? null, maxDailyLoss: policy?.maxDailyLoss ?? null };
    return { accountId, mode: "PAPER", asOf: at.toISOString(), ...portfolioStress(inputs), events: await eventStress(u, at, inputs) };
  });

  // ── decisions ─────────────────────────────────────────────────────────────
  get("/decisions", "decisions:read", async (u, req) => {
    const q = query(req, ["state", "accountId", "limit", "cursor"]);
    if (q["state"] !== undefined && !DECISION_STATES.includes(q["state"])) throw new PlatformError("VALIDATION", "unknown state");
    const page = await ops.decisionsPage(u, { ...(q["state"] ? { states: [q["state"]] } : {}), ...(q["accountId"] ? { accountId: uuid(q["accountId"], "accountId") } : {}), limit: limit(q["limit"]), after: cursorOf("d", q["cursor"]) });
    return { decisions: page.rows.map(decisionView), nextCursor: page.next ? encodeCursor("d", page.next) : null };
  });
  get<{ id: string }>("/decisions/:id", "decisions:read", async (u, req) => {
    query(req, []); const id = uuid(req.params.id, "id"), d = await ops.getDecision(u, id);
    if (!d) throw new PlatformError("NOT_FOUND", "not found");
    const approval = await ops.approvalOf(u, id);
    return { decision: decisionView(d), events: (await ops.decisionEvents(u, id)).map((e) => ({ ...e, at: e.at.toISOString() })), approval: approval ? { action: approval.action, at: approval.createdAt.toISOString() } : null, watching: await ops.watched(u, id), probabilityEvent: await ops.probabilityEvent(u, id), twinsPlan: await ops.twinsPlan(u, id), strength: await ops.strength(u, id) }; // PB-01 (step 36): a definition, never a probability; PL-02 (step 39): the case's own plan, separate from the source's
  });
  get("/approvals", "decisions:read", async (u, req) => {
    query(req, []); const t = now().getTime(), pendingAll = await ops.listDecisions(u, { states: ["PENDING"], limit: 100 });
    const pending = pendingAll.filter((d) => isQualifiedOutcome(d.outcome)).map((d) => ({ ...decisionView(d), expired: d.validUntil.getTime() <= t, action: { available: d.validUntil.getTime() > t } }));
    const history = (await ops.listDecisions(u, { states: ["APPROVED", "REJECTED", "EXPIRED", "CANCELLED", "SUPERSEDED"], limit: 50 })).map(decisionView);
    return { pending, history };
  });
  // Phase 10 step 42: the trader's OWN auto-execution rule (PAPER only): read it, and set a new version against the one they saw
  get("/auto-execution", "decisions:read", async (u, req) => {
    query(req, []); const r = await ops.autoExecution(u, now());
    return { version: "auto-execution-v1", mode: "PAPER", current: r.current && { version: r.current.version, enabled: r.current.enabled, minStrength: r.current.minStrength, maxTradesPerDay: r.current.maxTradesPerDay, createdAt: r.current.createdAt }, usedToday: r.usedToday,
      notes: ["When it is on, every signal at or above your minimum strength is approved and paper-traded for you, up to your daily limit; below it, you approve by hand as now.", "Every check of a manual approval still applies: your risk policy, the daily loss limit, the kill switch and the emergency policy. Paper only: no real money is ever traded.", "The strength (0-100) is a strength, not a probability of profit, and is not yet calibrated on real outcomes."] };
  });
  post("/auto-execution", "decisions:approve", async (u, req, reply) => {
    const b = body(req, ["enabled", "minStrength", "maxTradesPerDay", "expectedVersion"], ["enabled", "minStrength", "maxTradesPerDay", "expectedVersion"]);
    if (typeof b["enabled"] !== "boolean") throw new PlatformError("VALIDATION", "invalid field", ["enabled: true or false"]);
    const int = (k: string, lo: number, hi: number): number => { const v = b[k]; if (typeof v !== "number" || !Number.isInteger(v) || v < lo || v > hi) throw new PlatformError("VALIDATION", "invalid field", [`${k}: a whole number ${lo}-${hi}`]); return v; };
    const o = { enabled: b["enabled"], minStrength: int("minStrength", 1, 100), maxTradesPerDay: int("maxTradesPerDay", 1, 20), expectedLatest: int("expectedVersion", 0, 1_000_000) };
    try { const r = await ops.setAutoExecution(u, o); return reply.code(200).header("cache-control", "no-store").send({ rule: { version: r.version, enabled: r.enabled, minStrength: r.minStrength, maxTradesPerDay: r.maxTradesPerDay, createdAt: r.createdAt }, mode: "PAPER" }); }
    catch (e) { if ((e as { code?: string }).code === "CONCURRENT_CHANGE") throw new PlatformError("CONFLICT", "your rule changed since you read it: nothing was written", ["concurrent_change"]); throw e; }
  });
  // Phase 10 step 43 (0101): the trader's OWN Telegram link: its state (never the chat id), a one-time code to send to the platform's bot from a private chat, and unlinking
  get("/telegram-link", "decisions:read", async (u, req) => {
    query(req, []); const r = await ops.telegramLink(u);
    return { version: "trader-telegram-v1", bot: r.bot, link: r.link,
      notes: ["Your approval requests arrive in your linked chat with Approve and Reject buttons; your paper results follow. A button press goes through the same checks as the app.", "Only the chat you link with a code from this page can act for you. Send /stop in the chat, or unlink here, at any time.", "Paper only: nothing here can place a real order."] };
  });
  post("/telegram-link/code", "decisions:approve", async (u, req, reply) => {
    body(req, [], []); const r = await ops.telegramLinkCode(u);
    if (r === "BOT_OFF") throw new PlatformError("CONFLICT", "the platform's Telegram bot is not switched on", ["bot_off"]);
    if (r === "TOO_MANY") throw new PlatformError("CONFLICT", "you have 5 unused codes: use one, or wait for them to expire", ["too_many_codes"]);
    return reply.code(200).header("cache-control", "no-store").send({ code: r.code, expiresAt: r.expiresAt, bot: ops.telegramBot() });
  });
  post("/telegram-link/unlink", "decisions:approve", async (u, req) => { body(req, [], []); return { unlinked: await ops.telegramUnlink(u) }; });
  const act = (verb: "approve" | "reject") => post<{ id: string }>(`/decisions/:id/${verb}`, "decisions:approve", async (u, req, reply) => {
    const b = body(req as never, ["idempotencyKey", "reason"], ["idempotencyKey"]), id = uuid(req.params.id, "id"), r = reason(b["reason"], verb === "reject"); // a rejection always carries the owner's reason
    try {
      const o = { decisionId: id, idempotencyKey: key(b["idempotencyKey"]), ...(r ? { reason: r } : {}) };
      const out = verb === "approve" ? await ops.approve(u, o) : await ops.reject(u, o);
      return reply.code(200).send({ decisionId: id, ...(rec(out)["status"] ? { status: rec(out)["status"] } : {}) });
    } catch (e) { const handled = approvalError(reply, e); if (handled) return handled; throw e; }
  });
  act("approve"); act("reject");
  post<{ id: string }>("/decisions/:id/cancel", "decisions:approve", async (u, req, reply) => {
    const b = body(req as never, ["reason"], ["reason"]), id = uuid(req.params.id, "id"), result = await ops.cancel(u, { decisionId: id, reason: reason(b["reason"], true) as string });
    if (result === "NOT_FOUND") throw new PlatformError("NOT_FOUND", "not found");
    return reply.code(200).send({ decisionId: id, result });
  });

  // PAPER EXECUTION (Stage 09.8): an explicit request for an APPROVED decision. Approval never calls this. The engine re-checks ownership, approval, validity, risk, capital, the market session, the kill switch and the price source, then creates the
  // order and any fill from an explicitly identified price (a missing or stale price leaves the order OPEN; nothing is invented). Idempotent per decision. There is no live path: the mode is fixed to PAPER here.
  post<{ id: string }>("/decisions/:id/execute", "orders:write", async (u, req, reply) => {
    const b = body(req as never, ["idempotencyKey", "limitPrice", "stopPrice"], ["idempotencyKey"]), id = uuid(req.params.id, "id"); // Phase 2: an optional LIMIT entry price (decimal text), checked against the approved plan; step 45: an optional STOP entry trigger (with limitPrice: a stop-limit entry)
    if (b["limitPrice"] !== undefined && (typeof b["limitPrice"] !== "string" || !/^\d{1,12}(\.\d{1,8})?$/.test(b["limitPrice"]))) throw new PlatformError("VALIDATION", "limitPrice must be a positive decimal string", ["invalid: limitPrice"]);
    if (b["stopPrice"] !== undefined && (typeof b["stopPrice"] !== "string" || !/^\d{1,12}(\.\d{1,8})?$/.test(b["stopPrice"]))) throw new PlatformError("VALIDATION", "stopPrice must be a positive decimal string", ["invalid: stopPrice"]);
    const out = await ops.execute(u, { decisionId: id, idempotencyKey: key(b["idempotencyKey"]), ...(typeof b["limitPrice"] === "string" ? { limitPrice: b["limitPrice"] } : {}), ...(typeof b["stopPrice"] === "string" ? { stopPrice: b["stopPrice"] } : {}) });
    if (out.status === "REFUSED") {
      if (out.reasons.includes("decision_not_found")) throw new PlatformError("NOT_FOUND", "not found");
      const failed = out.checks.filter((c) => !c.ok).map((c) => c.name);
      if (failed.includes("execution_enabled")) throw new PlatformError("EXECUTION_DISABLED", "paper execution is disabled", failed);
      throw new PlatformError("RISK_BLOCKED", "paper execution was refused", failed.length ? failed : out.reasons.map((r) => r.slice(0, 80)));
    }
    return reply.code(200).send({ decisionId: id, mode: "PAPER", simulated: true, status: out.status, requestId: out.requestId, orderId: out.orderId, duplicate: out.duplicate, filledQuantity: out.filledQuantity, ...(out.reason ? { reason: out.reason.slice(0, 200) } : {}) });
  });
  // TRADE MANAGEMENT (Stage 09.9): trader-initiated, owner-scoped, paper only. Exit and cancel never go through a broker; every price is from the configured, labelled source and a missing price refuses rather than guesses.
  const manual = <T,>(r: { ok: true; value: T } | { ok: false; code: string; reasons: string[] }): T => {
    if (r.ok) return r.value;
    const reasons = r.reasons.map((x) => x.slice(0, 120));
    if (r.code === "NOT_FOUND") throw new PlatformError("NOT_FOUND", "not found");
    if (r.code === "VALIDATION") throw new PlatformError("VALIDATION", "the request is not valid", reasons);
    if (r.code === "CONFLICT") throw new PlatformError("CONFLICT", "the request conflicts with the current state", reasons);
    if (r.code === "NO_PRICE") throw new PlatformError("STALE_DATA", "no fresh price is available from the configured source", reasons);
    throw new PlatformError("RISK_BLOCKED", "the request was refused", reasons);
  };
  const decimalText = (v: unknown, name: string): string => { if (typeof v !== "string" || !/^\d{1,12}(\.\d{1,8})?$/.test(v)) throw new PlatformError("VALIDATION", `${name} must be a positive decimal string`); return v; };
  post<{ id: string }>("/execution/positions/:id/exit", "orders:write", async (u, req, reply) => {
    const b = body(req as never, ["idempotencyKey", "quantity"], ["idempotencyKey"]), id = uuid(req.params.id, "id");
    const v = manual(await ops.exitPosition(u, { positionId: id, quantity: b["quantity"] === undefined ? null : decimalText(b["quantity"], "quantity"), idempotencyKey: key(b["idempotencyKey"]) }));
    return reply.code(200).send({ mode: "PAPER", simulated: true, ...v });
  });
  post<{ id: string }>("/execution/positions/:id/stop", "orders:write", async (u, req, reply) => {
    const b = body(req as never, ["stopLoss"], ["stopLoss"]), id = uuid(req.params.id, "id");
    return reply.code(200).send({ mode: "PAPER", simulated: true, ...manual(await ops.moveStop(u, { positionId: id, stopLoss: decimalText(b["stopLoss"], "stopLoss") })) });
  });
  post<{ id: string }>("/execution/orders/:id/cancel", "orders:write", async (u, req, reply) => {
    const b = body(req as never, ["reason"], ["reason"]), id = uuid(req.params.id, "id");
    return reply.code(200).send({ mode: "PAPER", simulated: true, ...manual(await ops.cancelEntryOrder(u, { orderId: id, reason: reason(b["reason"], true) as string })) });
  });
  get<{ id: string }>("/decisions/:id/execution-preview", "orders:read", async (u, req) => {
    query(req, []); const p = await ops.executionPreview(u, uuid(req.params.id, "id"));
    if (!p) throw new PlatformError("NOT_FOUND", "not found");
    return p;
  });

  get<{ id: string }>("/decisions/:id/comparables", "decisions:read", async (u, req) => {
    query(req, []); const c = await ops.comparables(u, uuid(req.params.id, "id"));
    if (!c) throw new PlatformError("NOT_FOUND", "not found");
    return { decisionId: req.params.id, comparables: c };
  });
  // WATCH / UNWATCH: a private bookmark, under its own narrow write permission (`decisions:watch`; reading decisions does not allow writing a bookmark). It is not an approval: it consumes nothing and changes no decision state.
  const watchRoute = (verb: "watch" | "unwatch") => post<{ id: string }>(`/decisions/:id/${verb}`, "decisions:watch", async (u, req, reply) => {
    const b = body(req as never, ["idempotencyKey", "reason"], ["idempotencyKey"]), id = uuid(req.params.id, "id"), r = reason(b["reason"]);
    const out = await ops.watch(u, { decisionId: id, action: verb === "watch" ? "WATCH" : "UNWATCH", idempotencyKey: key(b["idempotencyKey"]), reason: r ?? null });
    if (out.status === "NOT_FOUND") throw new PlatformError("NOT_FOUND", "not found");
    return reply.code(200).send({ decisionId: id, status: out.status, watching: out.watching, grantsApproval: false });
  });
  watchRoute("watch"); watchRoute("unwatch");

  // ALERT READ MARKER (WS-5): the time up to which the user has acknowledged their alerts, kept on the server so it follows them across browsers. It is one timestamp: no alert is stored, and moving it
  // changes no decision, order or control. The marker only moves forward, and never past the server's own clock (a small tolerance covers clock skew).
  get("/alerts/read-marker", "decisions:read", async (u, req) => { query(req as never, []); return { scope: "TRADER_ALERTS", seenThrough: (await ops.alertReadMarker(u))?.toISOString() ?? null }; });
  post("/alerts/read-marker", "settings:write", async (u, req, reply) => {
    const b = body(req as never, ["seenThrough"], ["seenThrough"]), raw = b["seenThrough"];
    if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(raw) || Number.isNaN(Date.parse(raw))) throw new PlatformError("VALIDATION", "seenThrough must be a UTC timestamp", ["invalid: seenThrough"]);
    const at = new Date(raw);
    if (at.getTime() > Date.now() + 60_000) throw new PlatformError("VALIDATION", "seenThrough cannot be in the future", ["invalid: seenThrough"]);
    const out = await ops.markAlertsRead(u, at);
    return reply.code(200).send({ scope: "TRADER_ALERTS", seenThrough: out.seenThrough.toISOString() });
  });

  // ── approval inbox (migration 0086) ───────────────────────────────────────
  // The trader's own approval requests with their delivery attempts. Marking an item viewed or acknowledged is a private bookmark (decisions:watch): it approves nothing. Approve and reject need
  // decisions:approve, name the fingerprint of the card the trader saw (version binding) and go through the same approval service as /decisions/:id/approve. A link redemption also needs this
  // signed-in session: the link alone approves nothing, and it is consumed at most once.
  const FP = /^[0-9a-f]{64}$/;
  const INBOX_HTTP: Record<string, number> = { NOT_FOUND: 404, MALFORMED: 422, EXPIRED: 409, ALREADY_ACTIONED: 409, ALREADY_USED: 409, STALE_VIEW: 409, VERSION_CHANGED: 409 };
  const INBOX_MESSAGE: Record<string, string> = {
    NOT_FOUND: "There is no such approval request for you.", MALFORMED: "This approval link is not valid.", EXPIRED: "This approval request has expired. Nothing was approved.",
    ALREADY_ACTIONED: "You have already acted on this approval request.", ALREADY_USED: "This approval link has already been used.", STALE_VIEW: "This request was updated. Reload it and review it again; nothing was approved.",
    VERSION_CHANGED: "The recommendation changed or was withdrawn after it was sent to you. Nothing was approved.", APPROVAL_REFUSED: "The approval checks refused this action; nothing was approved.",
  };
  // a refusal has the relay's error shape ({ error, state, message }) so the browser can show it; error is the inbox refusal code, state the approval service's state when it refused
  const inboxReply = (reply: FastifyReply, out: Awaited<ReturnType<UserOps["inboxAct"]>>) => {
    if (out.ok) return reply.code(200).send({ notificationId: out.notificationId, decisionId: out.decisionId, status: out.status });
    const status = out.refusal === "APPROVAL_REFUSED" ? (APPROVAL_HTTP[out.approvalCode ?? ""]?.status ?? 409) : (INBOX_HTTP[out.refusal] ?? 409);
    return reply.code(status).send({ error: out.refusal, state: out.approvalCode ? (APPROVAL_HTTP[out.approvalCode]?.state ?? out.approvalCode) : out.refusal, message: INBOX_MESSAGE[out.refusal] ?? "Refused; nothing was approved.", notificationId: out.notificationId, reasons: [] });
  };
  get("/inbox", "decisions:read", async (u, req) => {
    const q = query(req, ["open", "limit"]);
    if (q["open"] !== undefined && q["open"] !== "true" && q["open"] !== "false") throw new PlatformError("VALIDATION", "open must be true or false", ["invalid: open"]);
    return { items: await ops.inbox(u, { open: q["open"] === "true", limit: Math.min(limit(q["limit"]), 100) }) };
  });
  get<{ id: string }>("/inbox/:id", "decisions:read", async (u, req) => { query(req, []); const i = await ops.inboxItem(u, uuid(req.params.id, "id")); if (!i) throw new PlatformError("NOT_FOUND", "no such inbox item"); return i; });
  const inboxMark = (to: "VIEWED" | "ACKNOWLEDGED") => async (u: string, req: Req<{ id: string }>, reply: FastifyReply) => {
    body(req as never, []); const id = uuid(req.params.id, "id"), r = await ops.inboxMark(u, id, to);
    if (r === "NOT_FOUND") throw new PlatformError("NOT_FOUND", "no such inbox item");
    return reply.code(200).send({ id, result: r });
  };
  post<{ id: string }>("/inbox/:id/viewed", "decisions:watch", inboxMark("VIEWED"));
  post<{ id: string }>("/inbox/:id/acknowledged", "decisions:watch", inboxMark("ACKNOWLEDGED"));
  const inboxAct = (action: ApprovalAction) => async (u: string, req: Req<{ id: string }>, reply: FastifyReply) => {
    const b = body(req as never, ["fingerprint", "reason"], action === ACTION_APPROVE ? ["fingerprint"] : ["fingerprint", "reason"]), id = uuid(req.params.id, "id");
    if (typeof b["fingerprint"] !== "string" || !FP.test(b["fingerprint"])) throw new PlatformError("VALIDATION", "fingerprint must be 64 lower-case hex characters", ["invalid: fingerprint"]);
    const r = reason(b["reason"], action === ACTION_REJECT);
    return inboxReply(reply, await ops.inboxAct(u, { id, action, fingerprint: b["fingerprint"], ...(r ? { reason: r } : {}) }));
  };
  post<{ id: string }>("/inbox/:id/approve", "decisions:approve", inboxAct(ACTION_APPROVE));
  post<{ id: string }>("/inbox/:id/reject", "decisions:approve", inboxAct(ACTION_REJECT));
  post("/inbox/links/redeem", "decisions:approve", async (u, req, reply) => {
    const b = body(req as never, ["token", "action", "reason"], ["token", "action"]);
    if (b["action"] !== ACTION_APPROVE && b["action"] !== ACTION_REJECT) throw new PlatformError("VALIDATION", "action must be APPROVE or REJECT", ["invalid: action"]);
    if (typeof b["token"] !== "string" || b["token"].length > 80) throw new PlatformError("VALIDATION", "invalid token", ["invalid: token"]);
    const r = reason(b["reason"], b["action"] === ACTION_REJECT);
    return inboxReply(reply, await ops.redeemLink(u, { token: b["token"], action: b["action"] as ApprovalAction, ...(r ? { reason: r } : {}) }));
  });

  // ── paper orders, fills, positions ────────────────────────────────────────
  get("/execution/orders", "orders:read", async (u, req) => {
    const q = query(req, ["decisionId", "status", "limit", "cursor"]);
    const page = await ops.orders(u, { ...(q["decisionId"] ? { decisionId: uuid(q["decisionId"], "decisionId") } : {}), ...(q["status"] ? { statuses: [q["status"]] } : {}), limit: limit(q["limit"]), after: cursorOf("o", q["cursor"]) });
    return { orders: page.rows, nextCursor: page.next ? encodeCursor("o", page.next) : null };
  });
  get<{ id: string }>("/execution/orders/:id/fills", "orders:read", async (u, req) => { query(req, []); return { fills: await ops.fills(u, uuid(req.params.id, "id")) }; });
  get("/execution/positions", "positions:read", async (u, req) => {
    const q = query(req, ["status", "limit", "cursor", "decisionId"]);
    if (q["status"] !== undefined && q["status"] !== "OPEN" && q["status"] !== "CLOSED") throw new PlatformError("VALIDATION", "status must be OPEN or CLOSED");
    const page = await ops.positions(u, { ...(q["status"] ? { status: q["status"] as "OPEN" | "CLOSED" } : {}), ...(q["decisionId"] !== undefined ? { decisionId: uuid(q["decisionId"], "decisionId") } : {}), limit: limit(q["limit"]), after: cursorOf("p", q["cursor"]) });
    return { positions: page.rows, nextCursor: page.next ? encodeCursor("p", page.next) : null };
  });
  get<{ id: string }>("/execution/positions/:id/events", "positions:read", async (u, req) => { query(req, []); return { events: await ops.positionEvents(u, uuid(req.params.id, "id")) }; });

  // ── analytics (Stage 08 contracts; analytics:read; owner-scoped; paper only) ─
  const emptyState = (records: number, partial: number): "EMPTY" | "PARTIAL" | "OK" => (records === 0 ? "EMPTY" : partial > 0 ? "PARTIAL" : "OK");
  /** Every analytics response says which stored snapshot it is and whether it is current. A stale snapshot is served only as STALE, with the reason, never as current. */
  const meta = (v: Awaited<ReturnType<UserOps["analytics"]>>) => ({ snapshot: v.snapshot, freshness: v.snapshot.freshness });
  for (const ep of ANALYTICS_ENDPOINTS) {
    if (ep.section === "outcomes" || ep.section === "insights") continue;
    get(ep.path, "analytics:read", async (u, req) => {
      const q = query(req, ["accountId", "dataset", "dimension"]);
      if (q["dataset"] !== undefined && !["ALL", "VALIDATED", "FIXTURE"].includes(q["dataset"])) throw new PlatformError("VALIDATION", "dataset must be ALL, VALIDATED or FIXTURE");
      if (q["dataset"] !== undefined && ep.section !== "overview") throw new PlatformError("VALIDATION", "dataset applies to /analytics/overview only");
      if (q["dimension"] !== undefined && !(q["dimension"] in STRATEGY_DIMENSIONS)) throw new PlatformError("VALIDATION", `dimension must be one of ${Object.keys(STRATEGY_DIMENSIONS).join(", ")}`);
      if (q["dimension"] !== undefined && ep.section !== "strategy") throw new PlatformError("VALIDATION", "dimension applies to /analytics/strategies only");
      const view = await ops.analytics(u, now()), { report } = view, full = sectionOf(report, ep.section as Exclude<AnalyticsSection, "outcomes" | "insights">);
      // an explicit dimension / dataset narrows the response to exactly that view (never silently ignored)
      const narrowed = ep.section === "strategy" && q["dimension"] ? { [STRATEGY_DIMENSIONS[q["dimension"]] as string]: (full.data as Record<string, unknown>)[STRATEGY_DIMENSIONS[q["dimension"]] as string] } : ep.section === "overview" && q["dataset"] ? { [OVERVIEW_DATASETS[q["dataset"]] as string]: (full.data as Record<string, unknown>)[OVERVIEW_DATASETS[q["dataset"]] as string] } : null;
      const env = narrowed ? { ...full, data: narrowed } : full;
      return { ...env, ...meta(view), state: emptyState(report.dataQuality.records, report.dataQuality.partial) };
    });
  }
  get("/analytics/outcomes", "analytics:read", async (u, req) => {
    const q = query(req, ["finality", "limit", "cursor"]), p = parseListQuery(q);
    if (!p.ok) throw new PlatformError("VALIDATION", p.error);
    const view = await ops.analytics(u, now()), { report } = view, records = await ops.outcomes(u, { ...(p.finality ? { finality: p.finality } : {}), limit: p.limit });
    const rows = records.filter((r) => !p.finality || r.finality === p.finality).slice(0, p.limit).map((r) => ({ id: r.id, paperPositionId: r.paperPositionId, decisionId: r.decisionId, version: r.version, finality: r.finality, mode: r.mode, dataSource: r.dataSource, candidateSource: r.candidateSource, setup: r.setup, instrument: r.instrument, side: r.side, grossPnl: r.grossPnl, costs: r.costs, netPnl: r.netPnl, rMultiple: r.rMultiple, holdingSeconds: r.holdingSeconds, exitReason: r.exitReason, closedAt: r.closedAt ? r.closedAt.toISOString() : null, dataQuality: r.dataQuality, missing: r.missing, correctionReason: r.correctionReason }));
    return { ...envelope(report, rows), ...meta(view), state: emptyState(report.dataQuality.records, report.dataQuality.partial) };
  });
  // v8 P&L calendar: net P&L per India calendar day for the trader's OWN closed paper outcomes, summed exactly by the database. `from` and `to` are IST dates (YYYY-MM-DD), at most 92 days
  // apart; days without a closed outcome are simply absent (never a zero). Real and test (FIXTURE) money are
  // never added together; partial, missing and corrected outcomes are counted per day. Optional `accountId` narrows to one paper account. Read-only, owner-scoped, paper only.
  get("/analytics/daily-pnl", "analytics:read", async (u, req) => {
    const q = query(req, ["from", "to", "accountId"]), DAY = /^\d{4}-\d{2}-\d{2}$/;
    const from = q["from"], to = q["to"];
    if (typeof from !== "string" || typeof to !== "string" || !DAY.test(from) || !DAY.test(to)) throw new PlatformError("VALIDATION", "from and to are required dates (YYYY-MM-DD)");
    const a = Date.parse(`${from}T00:00:00Z`), b = Date.parse(`${to}T00:00:00Z`);
    if (!Number.isFinite(a) || !Number.isFinite(b) || new Date(a).toISOString().slice(0, 10) !== from || new Date(b).toISOString().slice(0, 10) !== to) throw new PlatformError("VALIDATION", "from and to must be real calendar dates");
    if (b < a || (b - a) / 86_400_000 > 92) throw new PlatformError("VALIDATION", "to must be on or after from, at most 92 days later");
    const accountId = q["accountId"] === undefined ? undefined : uuid(q["accountId"], "accountId");
    const r = await ops.dailyPnl(u, { from, to, ...(accountId ? { accountId } : {}) });
    return { from, to, timeZone: "Asia/Kolkata", mode: "PAPER", accountId: accountId ?? null, days: r.days, summary: r.summary };
  });
  get("/analytics/insights", "analytics:read", async (u, req) => {
    const q = query(req, ["kind", "limit"]), p = parseListQuery(q);
    if (!p.ok) throw new PlatformError("VALIDATION", p.error);
    const view = await ops.analytics(u, now()), { report } = view, rows = await ops.insights(u, { ...(p.kind ? { kind: p.kind } : {}), limit: p.limit });
    return { ...envelope(report, rows), ...meta(view), state: rows.length === 0 ? "EMPTY" : "OK" };
  });
  // Phase 9 step 30 (OL-02): what the plans of the trader's OWN decisions NOT taken would have done. HYPOTHETICAL: a separate route, never under /analytics or /performance, never read by
  // any analytics or performance figure, and nothing here is added to one. Only the fields below are relayed (no raw stored JSON).
  get("/counterfactuals", "analytics:read", async (u, req) => {
    const q = query(req, ["limit"]), limit = q["limit"] === undefined ? 100 : Number(q["limit"]);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new PlatformError("VALIDATION", "invalid parameter", ["invalid: limit (1-200)"]);
    const rows = (await ops.counterfactuals(u, limit)).filter((r) => r.result["kind"] === "COUNTERFACTUAL" && r.result["version"] === COUNTERFACTUAL_VERSION);
    const pt = (v: unknown): { at: string; price: number } | null => { const o = rec(v); return typeof o["at"] === "string" && typeof o["price"] === "number" ? { at: o["at"], price: o["price"] } : null; };
    const items = rows.map((r) => { const x = r.result, ex = rec(x["exit"]), d = rec(x["decision"]), e = pt(x["entry"]), xo = pt(x["exit"]);
      return { id: r.id, decisionId: r.decisionId, evaluatedAt: r.createdAt, plan: r.plan, status: String(x["status"]), reason: typeof x["reason"] === "string" ? x["reason"] : null, entry: e,
        exit: xo ? { ...xo, reason: String(ex["reason"]) } : null, rGross: typeof x["rGross"] === "number" ? x["rGross"] : null, barsHeld: typeof x["barsHeld"] === "number" ? x["barsHeld"] : null,
        ambiguous: x["ambiguous"] === true, intervalSeconds: typeof x["intervalSeconds"] === "number" ? x["intervalSeconds"] : null, horizonBars: typeof x["horizonBars"] === "number" ? x["horizonBars"] : null,
        decisionState: typeof d["workflowState"] === "string" ? d["workflowState"] : null, source: typeof x["source"] === "string" ? x["source"] : null }; });
    return { kind: "HYPOTHETICAL", version: COUNTERFACTUAL_VERSION, summary: summariseCounterfactuals(items), counterfactuals: items,
      notes: ["Hypothetical: what each plan WOULD have done had you taken it, on the bars that followed. It is not your performance and is never added to it.", "R is gross, in units of the plan's risk from the would-be fill to its stop: before costs, slippage and sizing. Partial bookings are not modelled; the first target closes the whole plan.", `With fewer than ${COUNTERFACTUAL_MIN_SAMPLE} concluded plans the figures are shown, not read as evidence.`] };
  });
}
