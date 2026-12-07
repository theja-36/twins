import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { AuthService, memoryAuthStore } from "@twins/auth";
import { computeTradingMode, LIVE_GATES, liveSelectionRefusal, modesConsistent, NO_LIVE_GATES_MET, type LiveGateFacts } from "../../../packages/shared/src/index";
import { registerTradingModeRoutes, type TradingModeStore } from "../../../apps/api/src/tradingModeApi";
import { traderSession } from "../../support/traderSession";

/**
 * 0107 (owner requirement, 3 Dec 2026): a trader chooses "Paper Trading" or "Live Trading", and a selection can NEVER enable live trading.
 * 1. The pure computation: the effective mode is PAPER whenever any gate is unmet (fail closed on missing facts); only "every gate met AND LIVE requested" could ever be LIVE.
 * 2. The API: GET shows PAPER as effective with every gate NOT_MET; POST LIVE is refused (403 LIVE_MODE_LOCKED), audit-logged, and writes no selection, even with the owner's authorisation.
 */
const ALL_MET = Object.fromEntries(LIVE_GATES.map((g) => [g.id, true])) as LiveGateFacts;

describe("computeTradingMode (pure)", () => {
  it("defaults to PAPER with every gate NOT_MET and live LOCKED", () => {
    const s = computeTradingMode({ requested: null, facts: NO_LIVE_GATES_MET });
    expect(s).toMatchObject({ requested: "PAPER", effective: "PAPER", live: { status: "LOCKED" } });
    expect(s.live.gates.map((g) => g.status)).toEqual(LIVE_GATES.map(() => "NOT_MET"));
    expect(s.live.unmet).toHaveLength(11);
  });
  it("lists the eleven activation gates the owner named", () => {
    expect(LIVE_GATES.map((g) => g.id)).toEqual(["OWNER_AUTHORISATION", "BROKER_WRITE_INTEGRATION", "SECURE_CREDENTIALS", "INDEPENDENT_LIVE_CONFIGURATION", "ACCOUNT_VERIFICATION", "TRADER_CONFIRMATION", "RISK_POLICY_APPROVAL", "AUDIT_LOGGING", "ORDER_PREVIEW", "KILL_SWITCH_VERIFICATION", "ACTIVATION_PROCEDURE"]);
  });
  it("a LIVE request is PAPER while ANY single gate is unmet (each gate checked alone)", () => {
    for (const g of LIVE_GATES) {
      const s = computeTradingMode({ requested: "LIVE", facts: { ...ALL_MET, [g.id]: false } });
      expect(s.effective, g.id).toBe("PAPER");
      expect(s.live.status, g.id).toBe("LOCKED");
      expect(s.live.unmet, g.id).toEqual([g.id]);
      expect(liveSelectionRefusal(s), g.id).toMatchObject({ refused: true, unmet: [g.id] });
    }
  });
  it("fails closed: a missing or non-boolean fact is NOT_MET", () => {
    const { ACTIVATION_PROCEDURE: _gone, ...partial } = ALL_MET; void _gone;
    expect(computeTradingMode({ requested: "LIVE", facts: partial }).effective).toBe("PAPER");
    expect(computeTradingMode({ requested: "LIVE", facts: { ...ALL_MET, OWNER_AUTHORISATION: "true" as unknown as boolean } }).effective).toBe("PAPER");
  });
  it("the owner's authorisation alone changes nothing", () => {
    const s = computeTradingMode({ requested: "LIVE", facts: { ...NO_LIVE_GATES_MET, OWNER_AUTHORISATION: true } });
    expect(s.effective).toBe("PAPER");
    expect(s.live.gates.find((g) => g.id === "OWNER_AUTHORISATION")?.status).toBe("MET");
    expect(s.live.unmet).toHaveLength(10);
  });
  it("PAPER requested stays PAPER even with every gate met (the computation never upgrades a request)", () => {
    expect(computeTradingMode({ requested: "PAPER", facts: ALL_MET }).effective).toBe("PAPER");
  });
  it("an unknown requested value is treated as PAPER", () => {
    expect(computeTradingMode({ requested: "live" as never, facts: ALL_MET }).requested).toBe("PAPER");
  });
  it("selected and actual modes agree only when everything is paper", () => {
    const s = computeTradingMode({ requested: "PAPER", facts: NO_LIVE_GATES_MET });
    expect(modesConsistent(s, { engine: "PAPER", accountModes: ["paper"], autoExecutionMode: "PAPER" })).toBe(true);
    expect(modesConsistent(s, { engine: "PAPER", accountModes: [], autoExecutionMode: null })).toBe(true);
    expect(modesConsistent(s, { engine: "PAPER", accountModes: ["paper", "live"], autoExecutionMode: null })).toBe(false);
    expect(modesConsistent(computeTradingMode({ requested: "LIVE", facts: ALL_MET }), { engine: "PAPER", accountModes: [], autoExecutionMode: null })).toBe(false);
  });
});

function recordingStore(o: { ownerAuthorised?: boolean } = {}) {
  const calls: Array<{ op: string; userId?: string; arg?: unknown }> = []; let version = 0;
  const store: TradingModeStore = {
    selection: async (u) => { calls.push({ op: "selection", userId: u }); return version ? { version, requestedMode: "PAPER", createdAt: "2031-01-06T05:00:00.000Z" } : null; },
    ownerAuthorisation: async () => (o.ownerAuthorised ? { authorised: true } : null),
    accounts: async (u) => { calls.push({ op: "accounts", userId: u }); return [{ name: "Paper account", tradingMode: "paper" }]; },
    autoExecution: async () => ({ enabled: true, mode: "PAPER" }),
    selectPaper: async (u, a) => { calls.push({ op: "selectPaper", userId: u, arg: a }); if (a.expectedLatest !== version) throw Object.assign(new Error("x"), { name: "TradingModeError", code: "CONCURRENT_CHANGE" }); version++; return { version, createdAt: "2031-01-06T05:00:00.000Z" }; },
    recordRefusedLive: async (u, a) => { calls.push({ op: "recordRefusedLive", userId: u, arg: a }); },
  };
  return { store, calls };
}
async function harness(o: { ownerAuthorised?: boolean; env?: Record<string, string | undefined> } = {}) {
  const authStore = memoryAuthStore();
  const auth = new AuthService({ store: authStore, audit: async () => undefined, config: { scrypt: { N: 2 ** 10, r: 8, p: 1 }, sessionIdleSeconds: 3600 } });
  const app = Fastify(), rec = recordingStore(o);
  registerTradingModeRoutes(app, { auth, store: rec.store, env: o.env ?? { TRADING_MODE: "paper" } });
  const t = await traderSession(authStore, "trader@example.com");
  const call = (method: "GET" | "POST", payload?: unknown, token: string | null = t.token) => app.inject({ method, url: "/trading-mode", headers: token ? { authorization: `Bearer ${token}` } : {}, ...(payload !== undefined ? { payload: payload as object } : {}) });
  return { call, t, ...rec };
}

describe("GET /trading-mode", () => {
  it("answers PAPER effective, live LOCKED with eleven NOT_MET gates, and consistent with the paper execution", async () => {
    const h = await harness(), r = await h.call("GET");
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b).toMatchObject({ version: "trading-mode-v1", requested: "PAPER", effective: "PAPER", selection: { version: 0, selectedAt: null }, live: { status: "LOCKED" }, consistent: true, execution: { engine: "PAPER", brokerOrders: false, environmentPaperOnly: true, autoExecution: { enabled: true, mode: "PAPER" } } });
    expect(b.live.gates).toHaveLength(11);
    expect(b.live.gates.every((g: { status: string }) => g.status === "NOT_MET")).toBe(true);
    expect(JSON.stringify(b)).not.toMatch(/"effective":"LIVE"/);
  });
  it("is never consistent (and never LIVE) when the environment is not provably paper", async () => {
    const h = await harness({ env: { TRADING_MODE: "live" } }), b = (await h.call("GET")).json();
    expect(b).toMatchObject({ effective: "PAPER", consistent: false, execution: { environmentPaperOnly: false } });
  });
  it("needs a session", async () => {
    const h = await harness();
    expect((await h.call("GET", undefined, null)).statusCode).toBe(401);
  });
});

describe("POST /trading-mode", () => {
  it("refuses LIVE with 403 LIVE_MODE_LOCKED naming every unmet gate, audit-logs the refusal and writes no selection", async () => {
    const h = await harness(), r = await h.call("POST", { mode: "LIVE", expectedVersion: 0 });
    expect(r.statusCode).toBe(403);
    expect(r.json()).toMatchObject({ error: "LIVE_MODE_LOCKED", effective: "PAPER" });
    expect(r.json().reasons).toHaveLength(11);
    expect(h.calls.filter((c) => c.op === "selectPaper")).toEqual([]);
    expect(h.calls.filter((c) => c.op === "recordRefusedLive")).toEqual([{ op: "recordRefusedLive", userId: h.t.id, arg: { unmetGates: LIVE_GATES.map((g) => g.id), currentVersion: 0 } }]);
    expect((await h.call("GET")).json()).toMatchObject({ requested: "PAPER", effective: "PAPER" });
  });
  it("refuses LIVE even when the owner's authorisation is recorded (ten gates still unmet)", async () => {
    const h = await harness({ ownerAuthorised: true }), r = await h.call("POST", { mode: "LIVE", expectedVersion: 0 });
    expect(r.statusCode).toBe(403);
    expect(r.json().reasons).not.toContain("OWNER_AUTHORISATION");
    expect(r.json().reasons).toHaveLength(10);
  });
  it("records PAPER as a new version against the version seen; a stale version is a 409", async () => {
    const h = await harness();
    const r = await h.call("POST", { mode: "PAPER", expectedVersion: 0 });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ requested: "PAPER", effective: "PAPER", selection: { version: 1 } });
    expect((await h.call("POST", { mode: "PAPER", expectedVersion: 0 })).statusCode).toBe(409);
    expect(h.calls.filter((c) => c.op === "recordRefusedLive")).toEqual([]);
  });
  it("refuses anything else: another mode, a spoofed identity, unknown or missing fields", async () => {
    const h = await harness();
    for (const p of [{ mode: "live", expectedVersion: 0 }, { mode: "SHADOW", expectedVersion: 0 }, { mode: "PAPER" }, { mode: "PAPER", expectedVersion: -1 }, { mode: "PAPER", expectedVersion: 0, userId: h.t.id }, { mode: "PAPER", expectedVersion: 0, force: true }])
      expect((await h.call("POST", p)).statusCode, JSON.stringify(p)).toBe(422);
    expect(h.calls.filter((c) => c.op === "selectPaper" || c.op === "recordRefusedLive")).toEqual([]);
  });
});
