/**
 * A FAKE Kite for the owner feed's option data (master roadmap WS-11). Everything here is SYNTHETIC: a hand-made instrument list in Kite's own column layout and hand-made quotes. It is not provider
 * evidence, and Kite's real naming is reconciled only by the owner's first real refresh. Shared by the unit tests (adapter, feed, route) and the database-level service test.
 */
export const KITE_INSTRUMENTS_HEADER = "instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange";
export interface SyntheticList { csv: string; tokens: Map<string, number>; /** Rows inside the supported scope (three indices and their derivatives). */ inScope: number }
/** The three indices, NIFTY and BANKNIFTY futures and option ladders (one NIFTY expiry already past on 2026-11-02), one SENSEX option and future, and two rows outside the scope. */
export function syntheticInstruments(): SyntheticList {
  const rows = ["256265,1001,NIFTY 50,NIFTY 50,0,,0,0,0,EQ,INDICES,NSE", "260105,1016,NIFTY BANK,NIFTY BANK,0,,0,0,0,EQ,INDICES,NSE", "265,1,SENSEX,SENSEX,0,,0,0,0,EQ,INDICES,BSE"], tokens = new Map<string, number>([["NSE:NIFTY 50", 256265], ["NSE:NIFTY BANK", 260105], ["BSE:SENSEX", 265]]);
  let t = 9_000_000; const add = (sym: string, name: string, expiry: string, strike: number, tick: string, lot: number, type: string, seg: string, ex: string): void => { t += 1; rows.push(`${t},${t - 8_000_000},${sym},${name},0,${expiry},${strike},${tick},${lot},${type},${seg},${ex}`); tokens.set(`${ex}:${sym}`, t); };
  const ladder = (name: string, lot: number, expiries: string[], from: number, to: number, step: number): void => { for (const e of expiries) for (let k = from; k <= to; k += step) for (const ty of ["CE", "PE"]) add(`${name}${e.replaceAll("-", "").slice(2)}${k}${ty}`, name, e, k, "0.05", lot, ty, "NFO-OPT", "NFO"); };
  add("NIFTY26NOVFUT", "NIFTY", "2026-11-26", 0, "0.1", 75, "FUT", "NFO-FUT", "NFO"); add("BANKNIFTY26NOVFUT", "BANKNIFTY", "2026-11-26", 0, "0.2", 30, "FUT", "NFO-FUT", "NFO");
  ladder("NIFTY", 75, ["2026-10-27", "2026-11-03", "2026-11-10", "2026-11-26"], 23_500, 25_200, 50); ladder("BANKNIFTY", 30, ["2026-11-26", "2026-12-31"], 50_000, 54_000, 100);
  add("SENSEX26NOV80000CE", "SENSEX", "2026-11-26", 80_000, "0.05", 20, "CE", "BFO-OPT", "BFO"); add("SENSEX26NOVFUT", "SENSEX", "2026-11-26", 0, "0.2", 20, "FUT", "BFO-FUT", "BFO");
  const inScope = rows.length;
  rows.push("9900001,40001,FINNIFTY26NOV24000CE,FINNIFTY,0,2026-11-26,24000,0.05,65,CE,NFO-OPT,NFO", "9900002,40002,RELIANCE,RELIANCE INDUSTRIES,0,,0,0.05,1,EQ,NSE,NSE");
  return { csv: [KITE_INSTRUMENTS_HEADER, ...rows].join("\n") + "\n", tokens, inScope };
}
export const SYNTHETIC_SPOT: Readonly<Record<string, number>> = { "NSE:NIFTY 50": 24_350.5, "NSE:NIFTY BANK": 52_010, "BSE:SENSEX": 80_100 };
export interface FakeKiteCall { path: string; method: string; auth: string | null; keys: string[] }
export interface FakeKiteOptions {
  list?: SyntheticList; csv?: string;
  /** The exchange time put on every quote: Kite's format, IST with no zone marker ("2026-11-02 10:29:50"). */
  stamp: () => string;
  /** Changes or removes (null) one quote. `call` is the request's order, from 0. */
  edit?: (key: string, quote: Record<string, unknown>, call: number) => Record<string, unknown> | null;
  /** Answers one request (by its order) with this response instead. */
  fail?: Record<number, Response | (() => Promise<Response>)>;
}
export function fakeKiteFetch(o: FakeKiteOptions): { fetch: typeof fetch; calls: FakeKiteCall[] } {
  const calls: FakeKiteCall[] = [], list = o.list ?? syntheticInstruments(), json = (b: unknown, status = 200): Response => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
  const f = (async (u: string | URL, init?: RequestInit) => {
    const url = new URL(String(u)), n = calls.length; calls.push({ path: url.pathname, method: init?.method ?? "GET", auth: new Headers(init?.headers).get("authorization"), keys: url.searchParams.getAll("i") });
    const failing = o.fail?.[n]; if (failing) return typeof failing === "function" ? failing() : failing;
    if (url.pathname === "/user/profile") return json({ status: "success", data: { user_id: "SYN001" } });
    if (url.pathname === "/instruments") return new Response(o.csv ?? list.csv, { status: 200, headers: { "content-type": "text/csv" } });
    if (url.pathname.startsWith("/instruments/historical/")) return json({ status: "success", data: { candles: [] } });
    const data: Record<string, unknown> = {};
    for (const key of url.searchParams.getAll("i")) {
      const index = SYNTHETIC_SPOT[key] !== undefined, base: Record<string, unknown> = index ? { instrument_token: list.tokens.get(key), timestamp: o.stamp(), last_price: SYNTHETIC_SPOT[key] }
        : { instrument_token: list.tokens.get(key), timestamp: o.stamp(), last_trade_time: o.stamp(), last_price: 120.5, volume: 4_200, oi: 61_500, depth: { buy: [{ price: 120.25, quantity: 150, orders: 3 }], sell: [{ price: 120.75, quantity: 225, orders: 4 }] } };
      const q = o.edit ? o.edit(key, base, n) : base; if (q) data[key] = q;
    }
    return json({ status: "success", data });
  }) as typeof fetch;
  return { fetch: f, calls };
}
