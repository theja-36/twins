/** The per-trader activation rule, the live limit checks, instrument parsing, IST times, and the engine's broker gate (pure; no database, no network). */
import { describe, expect, it } from "vitest";
import { LiveExecutionEngine, liveAdapterGate, memoryLiveLedger, mockBroker, liveTermsHash } from "../../../packages/execution/src/index";
import { InstrumentIndex, checkLiveLimits, computeLiveActivation, dailyLossReached, istToIso, legacyGateFacts, nextIstTime, parseAngelInstruments, parseGrowwInstruments, parseKiteInstruments, parseUpstoxInstruments, parseDhanInstruments, KiteTraderAdapter, LOCKED_BROKER_HTTP } from "../../../packages/brokers/src/index";
import { NOW, OPTION } from "./fakeHttp";

const base = { masterSwitch: true, requested: "LIVE" as const, connection: { status: "VERIFIED", sessionExpiresAt: "2026-12-08T00:30:00.000Z", hasSession: true }, killSwitchActive: false, limitsConfigured: true, vaultConfigured: true, now: NOW };
describe("live activation: LIVE only when every condition holds", () => {
  it("all met -> LIVE", () => { expect(computeLiveActivation(base)).toMatchObject({ effective: "LIVE", unmet: [] }); });
  it.each([
    ["master switch off", { masterSwitch: false }, "MASTER_SWITCH"], ["trader selected PAPER", { requested: "PAPER" as const }, "TRADER_SELECTED"], ["broker not verified", { connection: { ...base.connection, status: "CONNECTED" } }, "BROKER_VERIFIED"],
    ["session expired", { connection: { ...base.connection, sessionExpiresAt: "2026-12-07T04:00:00.000Z" } }, "SESSION_VALID"], ["no session", { connection: { ...base.connection, hasSession: false } }, "SESSION_VALID"], ["no connection", { connection: null }, "BROKER_VERIFIED"],
    ["kill switch on", { killSwitchActive: true }, "KILL_SWITCH_OFF"], ["no limits", { limitsConfigured: false }, "LIMITS_CONFIGURED"], ["no vault", { vaultConfigured: false }, "VAULT_CONFIGURED"],
  ])("%s -> PAPER", (_n, o, unmet) => { const a = computeLiveActivation({ ...base, ...o }); expect(a.effective).toBe("PAPER"); expect(a.unmet).toContain(unmet); });
  it("the 0107 gate view agrees with the activation", () => {
    expect(Object.values(legacyGateFacts(computeLiveActivation(base))).every(Boolean)).toBe(true);
    expect(legacyGateFacts(computeLiveActivation({ ...base, masterSwitch: false }))["OWNER_AUTHORISATION"]).toBe(false);
  });
});

describe("live limits", () => {
  const L = { dailyLossLimit: 5000, maxOrderValue: 100000, maxOpenPositions: 2, marketOrdersAllowed: false, liveAutoExecute: false, defaultLots: 1 };
  const pos = (sym: string, q: number, pnl: number) => ({ exchange: "NFO", tradingSymbol: sym, product: "NRML", quantity: q, averagePrice: 100, lastPrice: null, pnl, realised: null, unrealised: null });
  const ok = (c: ReturnType<typeof checkLiveLimits>) => Object.fromEntries(c.map((x) => [x.name, x.ok]));
  it("passes a limit order within every limit", () => { expect(ok(checkLiveLimits(L, { orderType: "LIMIT", notional: 7500, tradingSymbol: "A", exchange: "NFO", positions: [pos("B", 75, -100)] }))).toEqual({ order_type_allowed: true, max_order_value: true, max_open_positions: true, daily_loss: true }); });
  it("market orders are off by default", () => { expect(ok(checkLiveLimits(L, { orderType: "MARKET", notional: 1, tradingSymbol: "A", exchange: "NFO", positions: [] })).order_type_allowed).toBe(false); expect(ok(checkLiveLimits({ ...L, marketOrdersAllowed: true }, { orderType: "SL-M", notional: 1, tradingSymbol: "A", exchange: "NFO", positions: [] })).order_type_allowed).toBe(true); });
  it("refuses: order value over the limit or unknown, a new position at the limit, the daily loss reached or unreadable", () => {
    expect(ok(checkLiveLimits(L, { orderType: "LIMIT", notional: 100001, tradingSymbol: "A", exchange: "NFO", positions: [] })).max_order_value).toBe(false);
    expect(ok(checkLiveLimits(L, { orderType: "LIMIT", notional: null, tradingSymbol: "A", exchange: "NFO", positions: [] })).max_order_value).toBe(false);
    expect(ok(checkLiveLimits(L, { orderType: "LIMIT", notional: 1, tradingSymbol: "C", exchange: "NFO", positions: [pos("A", 1, 0), pos("B", 1, 0)] })).max_open_positions).toBe(false);
    expect(ok(checkLiveLimits(L, { orderType: "LIMIT", notional: 1, tradingSymbol: "A", exchange: "NFO", positions: [pos("A", 1, 0), pos("B", 1, 0)] })).max_open_positions).toBe(true); // adding to an open one
    expect(ok(checkLiveLimits(L, { orderType: "LIMIT", notional: 1, tradingSymbol: "A", exchange: "NFO", positions: [pos("A", 0, -5000)] })).daily_loss).toBe(false);
    expect(ok(checkLiveLimits(L, { orderType: "LIMIT", notional: 1, tradingSymbol: "A", exchange: "NFO", positions: null })).daily_loss).toBe(false);
    expect(dailyLossReached(L, [pos("A", 0, -3000), pos("B", 0, -2500)])).toBe(true); expect(dailyLossReached(L, [pos("A", 0, -100)])).toBe(false);
  });
});

describe("instrument masters (normalised)", () => {
  const want = { exchange: "NFO", underlying: "NIFTY", instrumentType: "option", expiry: "2026-12-29", strike: 24000, optionType: "CE", lotSize: 75, tickSize: "0.05" };
  it("Kite CSV", () => expect(parseKiteInstruments("instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange\n123,1,NIFTY26D2924000CE,\"NIFTY\",0,2026-12-29,24000,0.05,75,CE,NFO-OPT,NFO\n")[0]).toMatchObject({ ...want, token: "123" }));
  it("Upstox JSON", () => expect(parseUpstoxInstruments([{ segment: "NSE_FO", instrument_type: "CE", trading_symbol: "NIFTY 24000 CE 29 DEC 26", instrument_key: "NSE_FO|43919", underlying_symbol: "NIFTY", expiry: Date.UTC(2026, 11, 29, 10), strike_price: 24000, lot_size: 75, tick_size: 0.05, freeze_quantity: 1800 }])[0]).toMatchObject({ ...want, token: "NSE_FO|43919", freezeQuantity: 1800 }));
  it("Dhan CSV", () => expect(parseDhanInstruments("EXCH_ID,SEGMENT,SECURITY_ID,INSTRUMENT,UNDERLYING_SYMBOL,SYMBOL_NAME,DISPLAY_NAME,LOT_SIZE,SM_EXPIRY_DATE,STRIKE_PRICE,OPTION_TYPE,TICK_SIZE\nNSE,D,43919,OPTIDX,NIFTY,NIFTY-Dec2026-24000-CE,NIFTY 29 DEC 24000 CALL,75,2026-12-29 14:30:00,24000,CE,0.05\n")[0]).toMatchObject({ ...want, token: "43919" }));
  it("Angel One JSON (strike x100, tick in paise)", () => expect(parseAngelInstruments([{ token: "35403", symbol: "NIFTY29DEC2624000CE", name: "NIFTY", expiry: "29DEC2026", strike: "2400000.000000", lotsize: "75", instrumenttype: "OPTIDX", exch_seg: "NFO", tick_size: "5.000000" }])[0]).toMatchObject({ ...want, token: "35403" }));
  it("Groww CSV", () => expect(parseGrowwInstruments("exchange,exchange_token,trading_symbol,groww_symbol,name,instrument_type,segment,series,isin,underlying_symbol,underlying_exchange_token,lot_size,expiry_date,strike_price,tick_size,freeze_quantity,is_reserved,buy_allowed,sell_allowed\nNSE,43919,NIFTY26D2924000CE,NSE-NIFTY-29Dec26-24000-CE,NIFTY,CE,FNO,,,NIFTY,26000,75,2026-12-29,24000,0.05,1800,0,1,1\n")[0]).toMatchObject({ ...want, token: "43919" }));
  it("the index finds a contract by its terms when the symbol is not given", () => { const i = new InstrumentIndex("kite", [OPTION], NOW); expect(i.find({ exchange: "NFO", tradingSymbol: "", underlying: "nifty", instrumentType: "option", expiry: "2026-12-29", strike: 24000, optionType: "CE" })?.tradingSymbol).toBe(OPTION.tradingSymbol); });
});

describe("IST times", () => {
  it("next 6:00 and 3:30 IST; IST strings to ISO", () => {
    expect(nextIstTime(NOW, 6, 0).toISOString()).toBe("2026-12-08T00:30:00.000Z"); expect(nextIstTime(new Date("2026-12-06T21:00:00Z"), 3, 30).toISOString()).toBe("2026-12-06T22:00:00.000Z");
    expect(istToIso("07/12/2026 10:30:00")).toBe("2026-12-07T05:00:00.000Z"); expect(istToIso("07-Dec-2026 10:30:00")).toBe("2026-12-07T05:00:00.000Z"); expect(istToIso("2026-12-07 10:30:00")).toBe("2026-12-07T05:00:00.000Z"); expect(istToIso("garbage")).toBeNull();
  });
});

describe("the engine's broker gate (owner decision 5 Dec 2026)", () => {
  const terms = { contract: { exchange: "NFO", tradingSymbol: OPTION.tradingSymbol, underlying: "NIFTY", instrumentType: "option" as const, expiry: "2026-12-29", strike: 24000, optionType: "CE" as const }, side: "BUY" as const, quantity: 75, orderType: "LIMIT" as const, limitPrice: 100, triggerPrice: null, product: "NRML" as const };
  const real = () => new KiteTraderAdapter({ http: LOCKED_BROKER_HTTP, session: { accessToken: "x".repeat(20), expiresAt: "2026-12-08T00:30:00.000Z", accountRef: null }, app: { apiKey: "k" }, instruments: async () => OPTION });
  it("a MOCK passes; a BROKER without a gate, with a refusing gate, or with a throwing gate is refused", async () => {
    expect(liveAdapterGate(mockBroker())).toEqual({ allowed: true, reasons: [] });
    expect(liveAdapterGate(real()).allowed).toBe(false); expect(liveAdapterGate(real(), { allowed: false, reasons: ["master_switch"] }).reasons).toContain("master_switch");
    const deps = { adapter: real(), ledger: memoryLiveLedger(), assertOrderAllowed: async () => undefined, revalidate: async () => ({ ok: true, reasons: [] }) };
    for (const brokerGate of [undefined, async () => ({ allowed: false, reasons: ["kill_switch_off"] }), async (): Promise<never> => { throw new Error("x"); }]) {
      const e = new LiveExecutionEngine({ ...deps, ...(brokerGate ? { brokerGate } : {}) });
      expect(await e.submit({ userId: "u", decisionId: "d", approvalId: "a", terms, confirmedTermsHash: liveTermsHash(terms) })).toMatchObject({ status: "REFUSED", reasons: expect.arrayContaining(["real_broker_execution_not_authorised"]) });
    }
  });
  it("an allowing gate lets the order reach the adapter (here a LOCKED transport: a REJECTION, nothing sent)", async () => {
    const ledger = memoryLiveLedger();
    const e = new LiveExecutionEngine({ adapter: real(), ledger, brokerGate: async () => ({ allowed: true, reasons: [] }), assertOrderAllowed: async () => undefined, revalidate: async () => ({ ok: true, reasons: [] }) });
    const p = await e.preview(terms); expect(p.checks.find((c) => c.name === "broker")?.ok).toBe(true); expect(p.ok).toBe(false); // quote/funds/margin unreadable through the locked transport
  });
});
