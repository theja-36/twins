/** A recorded/fake broker transport for unit tests. NOTHING here opens a socket: answers are scripted per method + path prefix, and every request is recorded for assertions. */
import type { BrokerHttp, BrokerHttpRequest, BrokerHttpResponse } from "../../../packages/brokers/src/index";
import type { InstrumentRecord } from "../../../packages/brokers/src/index";

export type Answer = BrokerHttpResponse | (() => BrokerHttpResponse) | "NETWORK";
export function fakeHttp(routes: Record<string, Answer>): BrokerHttp & { seen: BrokerHttpRequest[] } {
  const seen: BrokerHttpRequest[] = [];
  return {
    seen,
    async send(r) {
      seen.push(structuredClone(r));
      const u = new URL(r.url), key = Object.keys(routes).filter((k) => { const [m, p] = k.split(" "); return m === r.method && `${u.host}${u.pathname}`.startsWith(p ?? ""); }).sort((a, b) => b.length - a.length)[0];
      if (!key) return { status: 404, body: JSON.stringify({ message: "no fake route" }) };
      const a = routes[key] as Answer; if (a === "NETWORK") throw new Error("socket hang up");
      return typeof a === "function" ? a() : a;
    },
  };
}
export const ok = (body: unknown): BrokerHttpResponse => ({ status: 200, body: JSON.stringify(body) });
export const err = (status: number, body: unknown): BrokerHttpResponse => ({ status, body: JSON.stringify(body) });
export const NOW = new Date("2026-12-07T05:00:00.000Z"); // Monday 10:30 IST
export const OPTION: InstrumentRecord = { exchange: "NFO", tradingSymbol: "NIFTY26D2924000CE", token: "43919", segment: "NFO-OPT", underlying: "NIFTY", instrumentType: "option", expiry: "2026-12-29", strike: 24000, optionType: "CE", lotSize: 75, tickSize: "0.05", freezeQuantity: 1800 };
export const CONTRACT = { exchange: "NFO", tradingSymbol: "", underlying: "NIFTY", instrumentType: "option" as const, expiry: "2026-12-29", strike: 24000, optionType: "CE" as const };
export const ORDER = { contract: CONTRACT, side: "BUY" as const, quantity: 75, orderType: "LIMIT" as const, limitPrice: 100.5, triggerPrice: null, product: "NRML" as const, tag: "a1b2c3d4e5f6a7b8c9d0" };
