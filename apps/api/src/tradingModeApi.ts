/**
 * Trading mode selection (owner requirement, 3 Dec 2026; migration 0107). The trader's OWN session only (identity from the session, never from the request).
 *   GET  /trading-mode   the requested mode (no record = PAPER), the server-computed EFFECTIVE mode, the live activation gates (each MET / NOT_MET), the actual execution mode
 *                        (the trader's accounts, their auto-execution rule, the paper engine) and whether the selected and actual modes agree.
 *   POST /trading-mode   { mode: "PAPER" | "LIVE", expectedVersion }. PAPER records a new version against the version seen. LIVE is ALWAYS refused here (403 LIVE_MODE_LOCKED, naming the unmet
 *                        gates) while any gate is unmet, which in this build is always: no broker order path, no live credentials, no live configuration exist. The refusal is audit-logged.
 * Nothing here changes execution: paper auto-execution, risk, sizing, fees, slippage, the kill switch and approval rules are untouched, and the environment guard stays as it is.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PlatformError, authorize, ownerScope, toErrorBody, type Permission } from "@twins/types";
import type { AuthService } from "@twins/auth";
import { evaluateLiveGuard } from "@twins/config";
import { latestAutoExecutionRule, latestLiveTradingAuthorisation, latestTradingModeSelection, listUserAccounts, recordRefusedLiveRequest, selectPaperTradingMode, type Db } from "@twins/database";
import { computeTradingMode, liveSelectionRefusal, modesConsistent, NO_LIVE_GATES_MET, type LiveGateFacts, type TradingModeState } from "@twins/shared";
import { requireSession } from "./authApi.js";
import { body, query } from "./userApi.js";

type Env = Record<string, string | undefined>;
/** The data the routes read and write, each call scoped to the session's user (row-level security in the database). Injected so the route rules are testable without a database. */
export interface TradingModeStore {
  selection(userId: string): Promise<{ version: number; requestedMode: "PAPER" | "LIVE"; createdAt: string } | null>;
  /** the platform owner's latest live-trading authorisation (read-only here) */
  ownerAuthorisation(): Promise<{ authorised: boolean } | null>;
  accounts(userId: string): Promise<Array<{ name: string; tradingMode: string }>>;
  autoExecution(userId: string): Promise<{ enabled: boolean; mode: "PAPER" } | null>;
  selectPaper(userId: string, o: { expectedLatest: number; effectiveMode: "PAPER" }): Promise<{ version: number; createdAt: string }>;
  recordRefusedLive(userId: string, o: { unmetGates: readonly string[]; currentVersion: number }): Promise<void>;
}
export const tradingModeStore = (db: Pick<Db, "execute" | "transaction">): TradingModeStore => ({
  selection: (u) => latestTradingModeSelection(db, u), ownerAuthorisation: () => latestLiveTradingAuthorisation(db), accounts: (u) => listUserAccounts(db, u), autoExecution: (u) => latestAutoExecutionRule(db, u),
  selectPaper: (u, o) => selectPaperTradingMode(db, u, o), recordRefusedLive: (u, o) => recordRefusedLiveRequest(db, u, o),
});
/** The server facts of the live gates. Only the owner's authorisation record is read; every capability this build lacks is NOT_MET by construction. */
export async function liveGateFacts(store: Pick<TradingModeStore, "ownerAuthorisation">): Promise<LiveGateFacts> {
  const auth = await store.ownerAuthorisation();
  return { ...NO_LIVE_GATES_MET, OWNER_AUTHORISATION: auth?.authorised === true };
}

/**
 * Owner decision 5 Dec 2026 (per-trader live trading): when the broker module is wired, `liveFacts` supplies the gate facts from the per-trader activation computation
 * (packages/brokers/src/activation.ts, mapped by `legacyGateFacts`), so this read shows the same effective mode as /brokers/mode. LIVE is selected through POST /brokers/mode
 * (password re-authentication and a typed confirmation); POST /trading-mode keeps refusing LIVE. Without `liveFacts` the behaviour is exactly the 0107 one.
 */
export interface TradingModeDeps { auth: AuthService; store: TradingModeStore; env?: Env; liveFacts?: (userId: string) => Promise<Partial<LiveGateFacts>> }
export function registerTradingModeRoutes(app: FastifyInstance, d: TradingModeDeps): void {
  const env = (): Env => d.env ?? process.env;
  const send = (reply: FastifyReply, e: unknown): FastifyReply => { const { status, body: b } = toErrorBody(e); return reply.code(status).send(b); };
  const who = async (req: FastifyRequest, perm: Permission): Promise<string> => { const a = await requireSession(d.auth, req); const u = ownerScope(a.principal); authorize(a.principal, perm, u); return u; };
  const state = async (u: string): Promise<{ state: TradingModeState; version: number; selectedAt: string | null }> => {
    const [sel, facts] = await Promise.all([d.store.selection(u), d.liveFacts ? d.liveFacts(u) : liveGateFacts(d.store)]);
    return { state: computeTradingMode({ requested: sel?.requestedMode ?? "PAPER", facts }), version: sel?.version ?? 0, selectedAt: sel?.createdAt ?? null };
  };

  /** Each route names its permission at registration (the catalogue parity test reads it from here); identity is the verified session's user. */
  const route = (method: "GET" | "POST") => (path: string, perm: Permission, h: (u: string, req: FastifyRequest, reply: FastifyReply) => Promise<unknown>): void => {
    app.route({ method, url: path, handler: async (req, reply) => { try { return await h(await who(req, perm), req, reply); } catch (e) { return send(reply, e); } } });
  };
  const get = route("GET"), post = route("POST");

  get("/trading-mode", "capital:read", async (u, req, reply) => {
    query(req as never, []);
    const [{ state: s, version, selectedAt }, accounts, rule] = await Promise.all([state(u), d.store.accounts(u), d.store.autoExecution(u)]);
    const guard = evaluateLiveGuard(env());
    const execution = { engine: "PAPER" as const, accounts: accounts.map((a) => ({ name: a.name, tradingMode: a.tradingMode })), autoExecution: { enabled: rule?.enabled ?? false, mode: rule ? rule.mode : null }, environmentPaperOnly: guard.ok && !guard.liveAllowed, brokerOrders: s.effective === "LIVE" };
    const consistent = guard.ok && !guard.liveAllowed && modesConsistent(s, { engine: "PAPER", accountModes: accounts.map((a) => a.tradingMode), autoExecutionMode: rule ? rule.mode : null });
    reply.header("cache-control", "no-store");
    return { version: s.version, requested: s.requested, effective: s.effective, selection: { version, selectedAt }, live: s.live, execution, consistent,
      notes: ["Paper Trading is the only mode TWINS runs today: orders are simulated with paper fills; no order ever reaches a broker and no real money is used.", "Live Trading stays locked until every activation gate is met; selecting it here is refused and recorded.", "Your automatic paper trading rule, risk policy, limits and the kill switch are unchanged by this choice."] };
  });

  post("/trading-mode", "settings:write", async (u, req, reply) => {
    const b = body(req as never, ["mode", "expectedVersion"], ["mode", "expectedVersion"]);
    const mode = b["mode"], ev = b["expectedVersion"];
    if (mode !== "PAPER" && mode !== "LIVE") throw new PlatformError("VALIDATION", "invalid field", ["mode: PAPER or LIVE"]);
    if (typeof ev !== "number" || !Number.isInteger(ev) || ev < 0 || ev > 1_000_000) throw new PlatformError("VALIDATION", "invalid field", ["expectedVersion: the version you saw (0 when none)"]);
    const { state: s, version } = await state(u);
    if (mode === "LIVE") {
      const r = liveSelectionRefusal(s);
      // Defence in depth: even if every gate were met, this build has no live order path and the table accepts PAPER only, so LIVE is refused here unconditionally.
      const unmet = r.refused ? r.unmet : [];
      await d.store.recordRefusedLive(u, { unmetGates: unmet, currentVersion: version });
      return reply.code(403).header("cache-control", "no-store").send({ error: "LIVE_MODE_LOCKED", message: "Live trading is not authorised: your mode stays Paper Trading. Every live activation gate must be met first.", reasons: unmet, effective: "PAPER" });
    }
    try {
      const row = await d.store.selectPaper(u, { expectedLatest: ev, effectiveMode: "PAPER" });
      return reply.code(200).header("cache-control", "no-store").send({ requested: "PAPER", effective: "PAPER", selection: { version: row.version, selectedAt: row.createdAt } });
    } catch (e) { if ((e as { code?: unknown }).code === "CONCURRENT_CHANGE") throw new PlatformError("CONFLICT", "your selection changed since you read it: nothing was written", ["concurrent_change"]); throw e; }
  });
}
