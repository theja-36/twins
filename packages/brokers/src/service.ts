import { createHash, randomBytes } from "node:crypto";
import { evaluateLiveGuard } from "@twins/config";
import {
  appendLiveRiskSettings, appendModeSelection, clearBrokerSession, consumeOAuthState, createBrokerConnection, createLiveTicket, createOAuthState, decideLiveTicket, disconnectBrokerConnection, getApproval, getBrokerConnection,
  getCandidate, getDecision, getLiveTicket, listDecisions, latestLiveRiskSettings, latestModeSelection, listBrokerConnections, listLiveOrderRows, listLiveTickets, readBrokerSecrets, recordLiveAudit, storeBrokerSecret, updateBrokerConnection,
  type BrokerConnectionRow, type Db, type LiveRiskSettingsRow, type LiveTicketRow,
} from "@twins/database";
import { LiveExecutionEngine, liveTermsHash, sqlLiveLedger, type LiveAlert, type LiveContract, type LiveOrderIntent, type LivePreview, type SubmitOutcome } from "@twins/execution";
import { ACTION_APPROVE, isQualifiedOutcome } from "@twins/types";
import { computeLiveActivation, type Activation } from "./activation";
import { brokerHttpForEnv, type BrokerHttp } from "./http";
import type { InstrumentIndex } from "./instruments";
import { checkLiveLimits, dailyLossReached, type LimitCheck } from "./limits";
import { BROKER_REGISTRY, completeSignIn, createTraderAdapter, startSignIn } from "./registry";
import { BrokerReadFailed, BrokerSessionInvalid, isBrokerId, type AppCredentials, type BrokerId, type BrokerPosition, type BrokerSession, type TraderBrokerAdapter } from "./types";

/**
 * PER-TRADER LIVE TRADING (owner decision, 5 Dec 2026): the one service the API and the worker use. Everything is the trader's own: their broker connection, their sealed credentials,
 * their mode, their limits, their orders. Rules this service enforces:
 *   - credentials and sessions are sealed with the server's envelope cipher (AAD bound to trader, connection, version, broker and kind), opened only here, never returned or logged;
 *   - the effective mode is computed at every use (activation.ts); a BROKER adapter reaches the engine only through `brokerGate`, which re-computes it;
 *   - order transport: ORDER calls are locked unless the master switch is on (http.ts), in addition to the activation gate;
 *   - every new live order: preview -> the trader confirms the exact terms (hash) -> submit, with the trader's limits checked at preview AND at submit; live auto-execution only when the
 *     trader turned it on and every limit passes; market orders only when the trader allowed them (default off); cancelling is never blocked (not by the kill switch, not by limits);
 *   - every action is audit-logged by the store in the same transaction.
 * Position management for live positions (stop / target), the documented choice of this build: MONITOR AND EXIT WITH CONFIRMATION. All five adapters can carry a broker stop order (SL), but
 * the engine refuses any limit more than 2% from the touch (a guard against fat-finger prices), which a resting protective stop always is; TWINS therefore does NOT auto-place stops or targets.
 * The Live Orders screen shows each live position with its decision's stop and targets, and an EXIT is a normal live ticket (preview -> confirm) that may only REDUCE an existing position
 * (`exit:` tickets, checked against the broker's positions at preview and again at submit). Placing broker-side stops is the next step once the owner approves a separate stop policy.
 */
export interface Sealer { readonly configured: boolean; seal(secret: Readonly<Record<string, string>>, aad: string): { envelope: string; keyId: string }; open(envelope: string, aad: string): Record<string, string> }
export interface LiveServiceDeps {
  db: Pick<Db, "transaction" | "execute">;
  cipher: Sealer;
  env?: Record<string, string | undefined>;
  /** The real network transport (production) or a fake (tests). null = everything locked. Wrapped so ORDER calls are locked while the master switch is off. */
  http: BrokerHttp | null;
  /** The broker's instrument master (cached by the caller; it is a public file). */
  instruments: (broker: BrokerId) => Promise<InstrumentIndex>;
  /** Fail closed: an unreadable state must answer true. */
  killSwitchActive: () => Promise<boolean>;
  /** The redirect URL registered with the broker app (the TWINS Brokers page). */
  redirectUri: string;
  now?: () => Date;
  alert?: (userId: string, a: LiveAlert) => void;
  /** Optional extra re-authentication (for example a password check) before LIVE is selected. */
  reauthenticate?: (userId: string, secret: string) => Promise<boolean>;
}
export class LiveTradingError extends Error { constructor(readonly code: string, readonly status: number, m: string, readonly reasons: string[] = []) { super(m); this.name = "LiveTradingError"; } }
export const LIVE_CONFIRMATION_PHRASE = "I UNDERSTAND LIVE ORDERS USE REAL MONEY";
/** The broker sign-in that counts as re-authentication for selecting LIVE must be this recent. */
export const LIVE_REAUTH_WINDOW_MS = 30 * 60_000;
const TICKET_TTL_SECONDS = 120;
const aad = (u: string, c: string, v: number, b: BrokerId, kind: "APP" | "SESSION"): string => `twins-broker-secret|${u}|${c}|v${v}|${b}|${kind}`;
const sha = (s: string): string => createHash("sha256").update(s).digest("hex");

export interface ConnectionView extends Omit<BrokerConnectionRow, "userId"> { name: string; supportsStopOrders: boolean; marketOrdersAllowedByBroker: boolean }
export interface LiveStatus {
  masterSwitch: boolean; vaultConfigured: boolean; killSwitchActive: boolean; mode: { version: number; requested: "PAPER" | "LIVE"; connectionId: string | null; selectedAt: string | null };
  activation: Activation; connections: ConnectionView[]; limits: LiveRiskSettingsRow | null; confirmationPhrase: string;
}

export class LiveTradingService {
  constructor(private readonly d: LiveServiceDeps) {}
  private now(): Date { return (this.d.now ?? (() => new Date()))(); }
  private env(): Record<string, string | undefined> { return this.d.env ?? process.env; }
  private http(): BrokerHttp { return brokerHttpForEnv(this.env(), this.d.http); }
  private masterSwitch(): boolean { return evaluateLiveGuard(this.env()).liveAllowed; }
  private async kill(): Promise<boolean> { try { return await this.d.killSwitchActive(); } catch { return true; } }
  private view(c: BrokerConnectionRow): ConnectionView { const { userId: _u, ...rest } = c, m = BROKER_REGISTRY[c.broker]; return { ...rest, name: m.name, supportsStopOrders: m.supportsStopOrders, marketOrdersAllowedByBroker: m.marketOrdersAllowedByBroker }; }
  private async conn(u: string, id: string): Promise<BrokerConnectionRow> { const c = await getBrokerConnection(this.d.db, u, id); if (!c || c.status === "DISCONNECTED") throw new LiveTradingError("NOT_FOUND", 404, "no such broker connection"); return c; }

  // ── vault ──────────────────────────────────────────────────────────────────────────────────
  private async openApp(u: string, c: BrokerConnectionRow): Promise<AppCredentials> {
    const s = await readBrokerSecrets(this.d.db, u, c.id); if (!s?.appEnvelope) return {};
    return this.d.cipher.open(s.appEnvelope, aad(u, c.id, s.appVersion, c.broker, "APP"));
  }
  private async openSession(u: string, c: BrokerConnectionRow): Promise<(BrokerSession & { issuedAt: string }) | null> {
    const s = await readBrokerSecrets(this.d.db, u, c.id); if (!s?.sessionEnvelope) return null;
    const o = this.d.cipher.open(s.sessionEnvelope, aad(u, c.id, s.sessionVersion, c.broker, "SESSION"));
    if (!o["accessToken"] || !o["expiresAt"]) return null;
    return { accessToken: o["accessToken"], expiresAt: o["expiresAt"], accountRef: o["accountRef"] || null, issuedAt: o["issuedAt"] ?? new Date(0).toISOString(), ...(o["refreshToken"] ? { refreshToken: o["refreshToken"] } : {}), ...(o["feedToken"] ? { feedToken: o["feedToken"] } : {}) };
  }
  private requireVault(): void { if (!this.d.cipher.configured) throw new LiveTradingError("VAULT_NOT_CONFIGURED", 503, "the credential vault is not configured on this server (TWINS_SECRET_KEYS)"); }

  // ── status ─────────────────────────────────────────────────────────────────────────────────
  async activation(u: string): Promise<{ activation: Activation; connection: BrokerConnectionRow | null; limits: LiveRiskSettingsRow | null; requested: "PAPER" | "LIVE"; version: number; selectedAt: string | null }> {
    const [sel, limits] = await Promise.all([latestModeSelection(this.d.db, u), latestLiveRiskSettings(this.d.db, u)]);
    const connection = sel?.brokerConnectionId ? await getBrokerConnection(this.d.db, u, sel.brokerConnectionId) : null;
    const activation = computeLiveActivation({ masterSwitch: this.masterSwitch(), requested: sel?.requestedMode ?? "PAPER", connection: connection ? { status: connection.status, sessionExpiresAt: connection.sessionExpiresAt, hasSession: connection.hasSession } : null,
      killSwitchActive: await this.kill(), limitsConfigured: limits !== null, vaultConfigured: this.d.cipher.configured, now: this.now() });
    return { activation, connection, limits, requested: sel?.requestedMode ?? "PAPER", version: sel?.version ?? 0, selectedAt: sel?.createdAt ?? null };
  }
  async status(u: string): Promise<LiveStatus> {
    const [a, conns] = await Promise.all([this.activation(u), listBrokerConnections(this.d.db, u)]);
    return { masterSwitch: this.masterSwitch(), vaultConfigured: this.d.cipher.configured, killSwitchActive: !a.activation.conditions.find((c) => c.id === "KILL_SWITCH_OFF")?.met,
      mode: { version: a.version, requested: a.requested, connectionId: a.connection?.id ?? null, selectedAt: a.selectedAt }, activation: a.activation, connections: conns.map((c) => this.view(c)), limits: a.limits, confirmationPhrase: LIVE_CONFIRMATION_PHRASE };
  }

  // ── connections ────────────────────────────────────────────────────────────────────────────
  async connect(u: string, o: { broker: string; label: string; app: Record<string, string> }): Promise<ConnectionView> {
    if (!isBrokerId(o.broker)) throw new LiveTradingError("VALIDATION", 422, "unknown broker", ["broker"]);
    this.requireVault();
    const meta = BROKER_REGISTRY[o.broker], app: Record<string, string> = {};
    for (const f of meta.appFields) { const v = o.app[f.key]; if (v === undefined || v === "") continue; if (!new RegExp(f.pattern).test(v)) throw new LiveTradingError("VALIDATION", 422, "invalid field", [f.key]); app[f.key] = v; }
    for (const k of Object.keys(o.app)) if (!meta.appFields.some((f) => f.key === k)) throw new LiveTradingError("VALIDATION", 422, "unknown field", [k.slice(0, 40)]);
    const c = await createBrokerConnection(this.d.db, u, { broker: o.broker, label: o.label });
    if (Object.keys(app).length) await storeBrokerSecret(this.d.db, u, c.id, "APP", (v) => this.d.cipher.seal(app, aad(u, c.id, v, c.broker, "APP")));
    return this.view(await this.conn(u, c.id));
  }
  async startSignIn(u: string, id: string): Promise<{ loginUrl: string }> {
    const c = await this.conn(u, id); this.requireVault();
    if (!BROKER_REGISTRY[c.broker].signIn.includes("REDIRECT")) throw new LiveTradingError("SIGN_IN_NOT_REDIRECT", 409, "this broker signs in with a pasted token or the stored key");
    const state = randomBytes(24).toString("hex");
    const out = await startSignIn(c.broker, { http: this.http(), app: await this.openApp(u, c), state, redirectUri: this.d.redirectUri }).catch((e: unknown) => { throw this.brokerError(e); });
    await createOAuthState(this.d.db, u, c.id, sha(state), 900);
    return out;
  }
  /** Completes a sign-in (redirect parameters, a pasted token, or the stored key) and verifies the session against the broker at once. */
  async completeSignIn(u: string, id: string, o: { state?: string | null; params: Record<string, string> }): Promise<ConnectionView> {
    const c = await this.conn(u, id); this.requireVault();
    const meta = BROKER_REGISTRY[c.broker], redirect = ["requestToken", "code", "tokenId", "authToken"].some((k) => o.params[k]);
    if (redirect && c.broker !== "dhan") { const sid = o.state ? await consumeOAuthState(this.d.db, u, sha(o.state)) : null; if (sid !== c.id) throw new LiveTradingError("SIGN_IN_STATE_INVALID", 409, "this sign-in was not started here, was already used, or expired: start it again"); }
    for (const k of Object.keys(o.params)) if (!meta.sessionFields.some((f) => f.key === k)) throw new LiveTradingError("VALIDATION", 422, "unknown field", [k.slice(0, 40)]);
    const session = await completeSignIn(c.broker, { http: this.http(), app: await this.openApp(u, c), params: o.params, redirectUri: this.d.redirectUri, now: this.now() }).catch((e: unknown) => { throw this.brokerError(e); });
    const plain: Record<string, string> = { accessToken: session.accessToken, expiresAt: session.expiresAt, accountRef: session.accountRef ?? "", issuedAt: this.now().toISOString(), ...(session.refreshToken ? { refreshToken: session.refreshToken } : {}), ...(session.feedToken ? { feedToken: session.feedToken } : {}) };
    await storeBrokerSecret(this.d.db, u, c.id, "SESSION", (v) => this.d.cipher.seal(plain, aad(u, c.id, v, c.broker, "SESSION")));
    await updateBrokerConnection(this.d.db, u, c.id, { status: "CONNECTED", sessionExpiresAt: new Date(session.expiresAt), accountRef: session.accountRef, lastErrorCode: null }, "broker.signed_in", { broker: c.broker });
    return this.verify(u, c.id);
  }
  /** One authenticated read at the broker. VERIFIED on success; EXPIRED (session erased) when the broker says the session is not valid. */
  async verify(u: string, id: string): Promise<ConnectionView> {
    const c = await this.conn(u, id), x = await this.adapterFor(u, c);
    if (!x) throw new LiveTradingError("SESSION_MISSING", 409, "sign in to the broker first");
    try {
      const r = await x.verify();
      return this.view(await updateBrokerConnection(this.d.db, u, c.id, { status: "VERIFIED", verifiedAt: this.now(), lastErrorCode: null, ...(r.accountRef ? { accountRef: r.accountRef } : {}) }, "broker.verified", { broker: c.broker }));
    } catch (e) {
      if (e instanceof BrokerSessionInvalid) { await clearBrokerSession(this.d.db, u, c.id, "EXPIRED", e.code); throw new LiveTradingError("SESSION_INVALID", 409, "the broker says this session is not valid: sign in again"); }
      await updateBrokerConnection(this.d.db, u, c.id, { status: "ERROR", lastErrorCode: e instanceof BrokerReadFailed ? e.code : "ERROR" }, "broker.verify_failed", { broker: c.broker });
      throw new LiveTradingError("BROKER_UNAVAILABLE", 502, "the broker could not be reached or answered unexpectedly");
    }
  }
  /** Cancels every open live order of the connection (never blocked), returns the trader to PAPER if this connection was their live one, then erases the credentials. */
  async disconnect(u: string, id: string): Promise<{ disconnected: boolean; cancel: { attempted: number; cancelled: number; failed: string[] } | null }> {
    const c = await this.conn(u, id); let cancel: { attempted: number; cancelled: number; failed: string[] } | null = null;
    if ((await listLiveOrderRows(this.d.db, u, { openOnly: true, connectionId: c.id })).length) cancel = await this.cancelAll(u, "disconnect").catch(() => ({ attempted: 0, cancelled: 0, failed: ["cancel_all_failed"] }));
    const sel = await latestModeSelection(this.d.db, u);
    if (sel?.requestedMode === "LIVE" && sel.brokerConnectionId === c.id) await appendModeSelection(this.d.db, u, { mode: "PAPER", expectedLatest: sel.version, brokerConnectionId: null, confirmation: null, effectiveMode: "PAPER", unmet: ["BROKER_DISCONNECTED"] });
    return { disconnected: await disconnectBrokerConnection(this.d.db, u, c.id), cancel };
  }

  // ── mode ───────────────────────────────────────────────────────────────────────────────────
  /** PAPER is always allowed and immediate. LIVE needs: a VERIFIED connection with a valid session, a broker sign-in within the last 30 minutes (the re-authentication), and the typed phrase. */
  async selectMode(u: string, o: { mode: "PAPER" | "LIVE"; expectedVersion: number; connectionId?: string | null; confirmation?: string | null; secret?: string | null }): Promise<{ requested: "PAPER" | "LIVE"; version: number; activation: Activation }> {
    if (o.mode === "PAPER") {
      const row = await appendModeSelection(this.d.db, u, { mode: "PAPER", expectedLatest: o.expectedVersion, brokerConnectionId: null, confirmation: null, effectiveMode: "PAPER", unmet: [] });
      return { requested: "PAPER", version: row.version, activation: (await this.activation(u)).activation };
    }
    const reasons: string[] = [];
    if (o.confirmation !== LIVE_CONFIRMATION_PHRASE) reasons.push("confirmation_phrase");
    const c = o.connectionId ? await getBrokerConnection(this.d.db, u, o.connectionId) : null;
    if (!c || c.status !== "VERIFIED") reasons.push("broker_not_verified");
    const s = c ? await this.openSession(u, c).catch(() => null) : null, t = this.now().getTime();
    if (!s || Date.parse(s.expiresAt) <= t) reasons.push("broker_session_invalid");
    else if (t - Date.parse(s.issuedAt) > LIVE_REAUTH_WINDOW_MS) reasons.push("reauthentication_required");
    if (this.d.reauthenticate && !(o.secret && (await this.d.reauthenticate(u, o.secret).catch(() => false)))) reasons.push("reauthentication_failed");
    if (reasons.length || !c) { await recordLiveAudit(this.d.db, u, "trading_mode.live_refused", "trader_trading_mode_selection", u, { requestedMode: "LIVE", outcome: "REFUSED", reasons }); throw new LiveTradingError("LIVE_SELECTION_REFUSED", 409, "Live was not selected", reasons); }
    const pre = await this.activation(u), after = computeLiveActivation({ ...{ masterSwitch: this.masterSwitch(), killSwitchActive: await this.kill(), limitsConfigured: pre.limits !== null, vaultConfigured: this.d.cipher.configured, now: this.now() }, requested: "LIVE", connection: { status: c.status, sessionExpiresAt: c.sessionExpiresAt, hasSession: c.hasSession } });
    const row = await appendModeSelection(this.d.db, u, { mode: "LIVE", expectedLatest: o.expectedVersion, brokerConnectionId: c.id, confirmation: LIVE_CONFIRMATION_PHRASE, effectiveMode: after.effective, unmet: after.unmet });
    return { requested: "LIVE", version: row.version, activation: (await this.activation(u)).activation };
  }

  // ── limits ─────────────────────────────────────────────────────────────────────────────────
  limits(u: string): Promise<LiveRiskSettingsRow | null> { return latestLiveRiskSettings(this.d.db, u); }
  setLimits(u: string, o: Omit<LiveRiskSettingsRow, "version" | "createdAt"> & { expectedLatest: number }): Promise<LiveRiskSettingsRow> { return appendLiveRiskSettings(this.d.db, u, o); }

  // ── orders ─────────────────────────────────────────────────────────────────────────────────
  private async adapterFor(u: string, c: BrokerConnectionRow): Promise<TraderBrokerAdapter | null> {
    const session = await this.openSession(u, c); if (!session) return null;
    const app = await this.openApp(u, c), index = await this.d.instruments(c.broker).catch(() => null);
    return createTraderAdapter(c.broker, { http: this.http(), session, app, instruments: async (k) => index?.find(k) ?? null, now: () => this.now() });
  }
  /** The live engine for the trader's selected connection, with the activation gate re-computed at every call. null when no live connection is selected. */
  private async engineFor(u: string): Promise<{ engine: LiveExecutionEngine; adapter: TraderBrokerAdapter; conn: BrokerConnectionRow; limits: LiveRiskSettingsRow | null } | null> {
    const a = await this.activation(u); if (!a.connection || a.connection.status === "DISCONNECTED") return null;
    const adapter = await this.adapterFor(u, a.connection); if (!adapter) return null;
    const engine = new LiveExecutionEngine({ adapter, ledger: sqlLiveLedger(this.d.db, a.connection.id), now: () => this.now(),
      policy: { allowMarketOrders: a.limits?.marketOrdersAllowed === true && BROKER_REGISTRY[a.connection.broker].marketOrdersAllowedByBroker },
      assertOrderAllowed: async () => { if (await this.kill()) throw new Error("kill_switch_active"); if (!this.masterSwitch()) throw new Error("master_switch_off"); },
      revalidate: (x) => this.revalidate(x.userId, x.decisionId, x.terms),
      brokerGate: async () => { const n = await this.activation(u); return { allowed: n.activation.effective === "LIVE" && n.connection?.id === a.connection?.id, reasons: n.activation.unmet.map((x) => x.toLowerCase()) }; },
      alert: (x) => { try { this.d.alert?.(u, x); } catch { /* never breaks execution */ } } });
    return { engine, adapter, conn: a.connection, limits: a.limits };
  }
  /** The server's own check of the decision at the moment of sending: the trader's own, APPROVED by them, qualified, not invalidated, unexpired, and the order is on the decision's underlying and side. */
  private async revalidate(u: string, decisionId: string, terms: LiveOrderIntent): Promise<{ ok: boolean; reasons: string[] }> {
    if (decisionId.startsWith("exit:")) return (await this.reducesPosition(u, terms)) ? { ok: true, reasons: [] } : { ok: false, reasons: ["exit_must_reduce_an_open_position"] };
    const d = await getDecision(this.d.db, u, decisionId); if (!d || d.userId !== u) return { ok: false, reasons: ["decision_not_found"] };
    const reasons: string[] = [], ap = await getApproval(this.d.db, u, decisionId), cand = await getCandidate(this.d.db as Pick<Db, "execute">, d.candidateId);
    if (!ap || ap.action !== ACTION_APPROVE || ap.approverUserId !== u) reasons.push("not_approved_by_you");
    if (d.workflowState !== "APPROVED" || !isQualifiedOutcome(d.outcome)) reasons.push("decision_not_approved");
    if (d.invalidated) reasons.push("decision_invalidated");
    if (d.validUntil.getTime() <= this.now().getTime()) reasons.push("decision_expired");
    if (!cand || cand.underlying.toUpperCase() !== terms.contract.underlying.toUpperCase()) reasons.push("underlying_mismatch");
    return { ok: reasons.length === 0, reasons };
  }
  /** An exit is allowed only when it REDUCES an open position at the broker: opposite side, same contract, quantity <= the open quantity. */
  private async reducesPosition(u: string, t: LiveOrderIntent): Promise<boolean> {
    const ad = await this.readAdapter(u).catch(() => null), pos = ad ? await ad.positions().catch(() => null) : null;
    const p = pos?.find((x) => x.tradingSymbol === t.contract.tradingSymbol && x.exchange === t.contract.exchange && x.quantity !== 0); if (!p) return false;
    return (p.quantity > 0 ? t.side === "SELL" : t.side === "BUY") && t.quantity <= Math.abs(p.quantity);
  }
  /** The contract an approved decision names (its candidate's exchange, underlying, expiry, strike, option type), resolved in the trader's broker's own symbols. */
  async contractForDecision(u: string, decisionId: string): Promise<{ contract: LiveContract; side: "BUY" | "SELL"; limitPrice: number | null; stopLoss: number | null; approvalId: string } | null> {
    const d = await getDecision(this.d.db, u, decisionId), ap = d ? await getApproval(this.d.db, u, decisionId) : null; if (!d || !ap) return null;
    const c = await getCandidate(this.d.db as Pick<Db, "execute">, d.candidateId); if (!c) return null;
    const option = c.strike !== null && c.optionType !== null, contract: LiveContract = { exchange: option ? (c.exchange === "BSE" ? "BFO" : "NFO") : c.exchange, tradingSymbol: "", underlying: c.underlying, instrumentType: option ? "option" : "equity", expiry: c.expiry, strike: c.strike, optionType: c.optionType };
    return { contract, side: c.side, limitPrice: c.side === "BUY" ? (c.entryHigh ?? c.entryLow) : (c.entryLow ?? c.entryHigh), stopLoss: c.stopLoss, approvalId: ap.idempotencyKey };
  }
  private async limitChecks(adapter: TraderBrokerAdapter, limits: LiveRiskSettingsRow | null, t: LiveOrderIntent, notional: number | null): Promise<LimitCheck[]> {
    if (!limits) return [{ name: "limits_configured", ok: false, detail: "set your live limits first" }];
    const positions = await adapter.positions().catch(() => null);
    return checkLiveLimits(limits, { orderType: t.orderType, notional, tradingSymbol: t.contract.tradingSymbol, exchange: t.contract.exchange, positions });
  }
  /** Step 1: preview. Resolves the contract in the broker's symbols, runs the engine's checks and the trader's limits, and stores a ticket (120 s) with the terms hash to confirm. */
  async preview(u: string, o: { decisionId: string | null; exit?: boolean; terms: LiveOrderIntent; origin?: "TRADER" | "AUTO" }): Promise<{ ticket: LiveTicketRow; preview: LivePreview; limits: LimitCheck[]; ok: boolean }> {
    const e = await this.engineFor(u); if (!e) throw new LiveTradingError("LIVE_NOT_CONNECTED", 409, "select Live with a connected broker first");
    const index = await this.d.instruments(e.conn.broker).catch(() => null), inst = index?.find(o.terms.contract) ?? null;
    if (!inst) throw new LiveTradingError("INSTRUMENT_NOT_FOUND", 422, "the contract is not in your broker's instrument list");
    const terms: LiveOrderIntent = { ...o.terms, contract: { ...o.terms.contract, tradingSymbol: inst.tradingSymbol, exchange: inst.exchange } };
    if (!o.decisionId && !o.exit) throw new LiveTradingError("VALIDATION", 422, "a live order is either for one of your approved decisions or an exit of an open position", ["decisionId"]);
    if (o.exit && !(await this.reducesPosition(u, terms))) throw new LiveTradingError("EXIT_INVALID", 409, "an exit must reduce an open position at your broker (opposite side, at most the open quantity)");
    let approvalRef = "exit";
    if (o.decisionId) { const ap = await getApproval(this.d.db, u, o.decisionId); if (!ap) throw new LiveTradingError("NOT_APPROVED", 409, "this decision has no approval of yours"); approvalRef = ap.idempotencyKey.slice(0, 80) || "approval"; }
    const p = await e.engine.preview(terms), limits = await this.limitChecks(e.adapter, e.limits, terms, p.notional), ok = p.ok && limits.every((c) => c.ok);
    const ticket = await createLiveTicket(this.d.db, u, { connectionId: e.conn.id, decisionId: o.decisionId, approvalRef, origin: o.origin ?? "TRADER", terms, termsSha256: p.termsHash, preview: { ok: p.ok, reasons: p.reasons, checks: p.checks, quote: p.quote, funds: p.funds, requiredMargin: p.requiredMargin, notional: p.notional, limits }, ttlSeconds: TICKET_TTL_SECONDS });
    return { ticket, preview: p, limits, ok };
  }
  /** Steps 2-3: the trader confirms the EXACT terms they saw (the hash) on an unexpired ticket; the limits are checked again; then the engine submits (gate, kill switch, revalidation, preview again). */
  async confirm(u: string, ticketId: string, termsHash: string): Promise<SubmitOutcome & { ticketId: string }> {
    const t = await getLiveTicket(this.d.db, u, ticketId); if (!t) throw new LiveTradingError("NOT_FOUND", 404, "no such ticket");
    if (t.state !== "PREVIEWED") throw new LiveTradingError("TICKET_DECIDED", 409, `this ticket is already ${t.state.toLowerCase()}`);
    if (Date.parse(t.expiresAt) <= this.now().getTime()) { await decideLiveTicket(this.d.db, u, t.id, "EXPIRED", null); throw new LiveTradingError("TICKET_EXPIRED", 409, "the preview expired: preview again"); }
    if (termsHash !== t.termsSha256) throw new LiveTradingError("TERMS_CHANGED", 409, "the terms you confirmed are not the terms previewed");
    const e = await this.engineFor(u); if (!e || e.conn.id !== t.connectionId) throw new LiveTradingError("LIVE_NOT_CONNECTED", 409, "your live broker connection changed: preview again");
    const terms = t.terms as LiveOrderIntent; if (liveTermsHash(terms) !== termsHash) throw new LiveTradingError("TERMS_CHANGED", 409, "the stored terms do not match");
    const p = await e.engine.preview(terms), limits = await this.limitChecks(e.adapter, e.limits, terms, p.notional);
    if (!limits.every((c) => c.ok)) { await decideLiveTicket(this.d.db, u, t.id, "REFUSED", null, { reasons: limits.filter((c) => !c.ok).map((c) => c.name) }); return { status: "REFUSED", reasons: limits.filter((c) => !c.ok).map((c) => `limit:${c.name}`), checks: p.checks, ticketId: t.id }; }
    const out = await e.engine.submit({ userId: u, decisionId: t.decisionId ?? `exit:${t.id}`, approvalId: t.approvalRef, terms, confirmedTermsHash: termsHash });
    await decideLiveTicket(this.d.db, u, t.id, out.status === "REFUSED" ? "REFUSED" : "SUBMITTED", out.status === "REFUSED" ? null : out.order.id, out.status === "REFUSED" ? { reasons: out.reasons.slice(0, 20) } : { status: out.status });
    return { ...out, ticketId: t.id };
  }
  /** Live auto-execution for one approved decision: only when the trader turned it on, the trader is effectively LIVE, and the preview and every limit pass. Otherwise a ticket is left for the trader. */
  async autoExecute(u: string, decisionId: string): Promise<{ status: "SKIPPED" | "PREVIEWED" | "SUBMITTED" | "REFUSED"; reasons: string[] }> {
    const a = await this.activation(u); if (a.activation.effective !== "LIVE") return { status: "SKIPPED", reasons: ["not_live"] };
    const x = await this.contractForDecision(u, decisionId); if (!x || x.limitPrice === null) return { status: "SKIPPED", reasons: ["no_contract_or_price"] };
    const conn = a.connection, idx = conn ? await this.d.instruments(conn.broker).catch(() => null) : null, inst = idx?.find(x.contract) ?? null; if (!inst || !a.limits) return { status: "SKIPPED", reasons: ["instrument_or_limits_missing"] };
    const r = await this.preview(u, { decisionId, origin: "AUTO", terms: { contract: x.contract, side: x.side, quantity: inst.lotSize * a.limits.defaultLots, orderType: "LIMIT", limitPrice: x.limitPrice, triggerPrice: null, product: "NRML" } });
    if (!a.limits.liveAutoExecute || !r.ok) return { status: "PREVIEWED", reasons: r.ok ? ["auto_execute_off"] : [...r.preview.reasons, ...r.limits.filter((c) => !c.ok).map((c) => c.name)] };
    const out = await this.confirm(u, r.ticket.id, r.ticket.termsSha256);
    return out.status === "REFUSED" ? { status: "REFUSED", reasons: out.reasons } : { status: "SUBMITTED", reasons: [] };
  }
  /**
   * The worker's automatic step for one effective-LIVE trader: every decision APPROVED by the trader AFTER they selected LIVE that has no live ticket yet gets one (origin AUTO).
   * It is submitted only when the trader turned live auto-execution on and the preview and every limit pass; otherwise it waits for the trader's confirmation (and expires in 120 s).
   */
  async autoExecuteDue(u: string, max = 5): Promise<Array<{ decisionId: string; status: string; reasons: string[] }>> {
    const a = await this.activation(u); if (a.activation.effective !== "LIVE" || !a.selectedAt) return [];
    const since = Date.parse(a.selectedAt), tickets = await listLiveTickets(this.d.db, u, 200), seen = new Set(tickets.map((t) => t.decisionId).filter(Boolean));
    const out: Array<{ decisionId: string; status: string; reasons: string[] }> = [];
    for (const d of await listDecisions(this.d.db, u, { states: ["APPROVED"], limit: 50 })) {
      if (out.length >= max || seen.has(d.id)) continue;
      const ap = await getApproval(this.d.db, u, d.id); if (!ap || ap.createdAt.getTime() <= since) continue;
      const r = await this.autoExecute(u, d.id).catch((e: unknown) => ({ status: "REFUSED" as const, reasons: [e instanceof LiveTradingError ? e.code : "ERROR"] }));
      out.push({ decisionId: d.id, ...r });
    }
    return out;
  }
  /** Cancels one live order. Never blocked by the kill switch, the master switch or any limit. */
  async cancel(u: string, liveOrderId: string): Promise<{ ok: boolean; reason: string | null }> {
    const e = await this.engineFor(u); if (!e) throw new LiveTradingError("LIVE_NOT_CONNECTED", 409, "no live broker connection to cancel through");
    const r = await e.engine.cancel(u, liveOrderId); return { ok: r.ok, reason: r.reason };
  }
  /** Cancels every open live order of the trader (the trader's own panic button, a disconnect, the kill switch, the daily loss limit). Never blocked. */
  async cancelAll(u: string, why: "trader" | "kill_switch" | "daily_loss" | "disconnect"): Promise<{ attempted: number; cancelled: number; failed: string[] }> {
    const e = await this.engineFor(u); if (!e) return { attempted: 0, cancelled: 0, failed: [] };
    const r = await e.engine.cancelAll(u); await recordLiveAudit(this.d.db, u, "live.cancel_all", "live_order", u, { why, ...r, failed: r.failed.length });
    return r;
  }
  async orders(u: string): Promise<{ orders: Awaited<ReturnType<typeof listLiveOrderRows>>; tickets: LiveTicketRow[] }> {
    const [orders, tickets] = await Promise.all([listLiveOrderRows(this.d.db, u, { limit: 200 }), listLiveTickets(this.d.db, u, 50)]); return { orders, tickets };
  }
  private async readAdapter(u: string): Promise<TraderBrokerAdapter> {
    const a = await this.activation(u), c = a.connection ?? (await listBrokerConnections(this.d.db, u)).find((x) => x.status === "VERIFIED") ?? null;
    const ad = c ? await this.adapterFor(u, c) : null; if (!ad) throw new LiveTradingError("LIVE_NOT_CONNECTED", 409, "connect and sign in to a broker first"); return ad;
  }
  async positions(u: string): Promise<BrokerPosition[]> { return (await this.readAdapter(u)).positions().catch((e: unknown) => { throw this.brokerError(e); }); }
  async funds(u: string): Promise<{ available: number; asOf: string }> { return (await this.readAdapter(u)).funds().catch((e: unknown) => { throw this.brokerError(e); }); }

  // ── the worker's cycle for one trader ──────────────────────────────────────────────────────
  /** Reconciles the trader's open live orders with the broker's book (UNKNOWN resolved, orphans alerted), cancels everything when the kill switch is on, and halts on the daily loss limit. */
  async reconcileTrader(u: string): Promise<{ reconciled: boolean; changed: number; orphans: number; killSwitchCancel: boolean; dailyLossHalt: boolean }> {
    const e = await this.engineFor(u); if (!e) return { reconciled: false, changed: 0, orphans: 0, killSwitchCancel: false, dailyLossHalt: false };
    let changed = 0, orphans = 0;
    try { const r = await e.engine.reconcile(u); changed = r.changed; orphans = r.orphans.length; }
    catch (x) { if (x instanceof BrokerSessionInvalid) await clearBrokerSession(this.d.db, u, e.conn.id, "EXPIRED", x.code); return { reconciled: false, changed, orphans, killSwitchCancel: false, dailyLossHalt: false }; }
    const kill = await this.kill(); if (kill) await this.cancelAll(u, "kill_switch");
    let halt = false;
    if (e.limits) { const pos = await e.adapter.positions().catch(() => null); if (pos && dailyLossReached(e.limits, pos)) { halt = true; await this.cancelAll(u, "daily_loss"); await recordLiveAudit(this.d.db, u, "live.daily_loss_halt", "live_order", u, { limit: e.limits.dailyLossLimit }); } }
    return { reconciled: true, changed, orphans, killSwitchCancel: kill, dailyLossHalt: halt };
  }
  private brokerError(e: unknown): LiveTradingError {
    if (e instanceof LiveTradingError) return e;
    if (e instanceof BrokerSessionInvalid) return new LiveTradingError("SESSION_INVALID", 409, "the broker says your session is not valid: sign in again");
    const code = typeof (e as { code?: unknown })?.code === "string" ? String((e as { code: string }).code).slice(0, 60) : "ERROR";
    if (e instanceof BrokerReadFailed) return new LiveTradingError("BROKER_UNAVAILABLE", 502, "the broker could not be reached or answered unexpectedly", [code]);
    return new LiveTradingError("BROKER_REFUSED", 409, "the broker refused the request", [code]);
  }
}
