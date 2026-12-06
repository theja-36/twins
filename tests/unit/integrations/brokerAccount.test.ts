/**
 * 26 Nov 2026: read-only Kite holdings and positions in the API's integrations layer (outside packages/kite, whose no-order guard forbids portfolio paths).
 * SYNTHETIC answers shaped after the official Kite v3 portfolio page; a fake transport behind the REAL KiteClient; no request leaves the process.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { KiteClient, RateLimiter, Session } from "../../../packages/kite/src/index";
import { KITE_PORTFOLIO_PATHS, readKitePortfolio } from "../../../apps/api/src/integrations/brokerAccount";
import { ACCESS_TOKEN, API_KEY, fakeFetch, json, ok } from "../kite/helpers";

const HOLDING = { tradingsymbol: "ABCDEF", exchange: "NSE", instrument_token: 779521, isin: "INE000A01000", product: "CNC", quantity: 1, t1_quantity: 0, used_quantity: 0, authorised_quantity: 0, opening_quantity: 1, collateral_quantity: 0, average_price: 1053.42, last_price: 1104.8, close_price: 1099.95, pnl: 51.38, day_change: 4.85, day_change_percentage: 0.4409, authorised_date: "2025-01-17 00:00:00", discrepancy: false };
const POSITION = { tradingsymbol: "NIFTY25DEC24000CE", exchange: "NFO", instrument_token: 12345678, product: "NRML", quantity: -75, overnight_quantity: 0, multiplier: 1, average_price: 101.5, last_price: 98.25, close_price: 0, value: 7612.5, pnl: 243.75, m2m: 243.75, unrealised: 243.75, realised: 0, buy_quantity: 0, buy_price: 0, buy_value: 0, sell_quantity: 75, sell_price: 101.5, sell_value: 7612.5, day_buy_quantity: 0, day_sell_quantity: 75 };
const client = (responses: Parameters<typeof fakeFetch>[0]) => {
  const { fetch: f, calls } = fakeFetch(responses);
  const session = new Session(); session.setToken(ACCESS_TOKEN);
  return { c: new KiteClient({ apiKey: API_KEY, session, fetch: f, limiter: new RateLimiter({ now: () => 0, sleep: async () => undefined }), maxRetries: 0 }), calls };
};

describe("read-only Kite portfolio (API integrations layer)", () => {
  it("makes exactly the two documented GETs through the real client and parses them; the time is the local clock", async () => {
    const k = client([ok([HOLDING]), ok({ net: [POSITION], day: [] })]);
    const s = await readKitePortfolio(k.c, () => new Date("2026-11-26T04:00:00.000Z"));
    expect(k.calls.map((x) => `${x.init.method ?? "GET"} ${new URL(x.url).pathname}`)).toEqual(["GET /portfolio/holdings", "GET /portfolio/positions"]);
    expect(s).toMatchObject({ provenance: "BROKER_ACCOUNT_READ", fetchedAt: "2026-11-26T04:00:00.000Z", holdings: { ok: true, value: { holdings: [{ tradingSymbol: "ABCDEF", averagePrice: "1053.42" }] } }, positions: { ok: true, value: { net: [{ quantity: -75 }] } } });
    expect(JSON.stringify(s)).not.toContain(ACCESS_TOKEN);
  });
  it("a rejected session stops the second request; each part reports its own fixed code", async () => {
    const k = client([json({ status: "error", error_type: "TokenException", message: "expired" }, 403)]);
    const s = await readKitePortfolio(k.c);
    expect(s.holdings).toEqual({ ok: false, code: "SESSION_INVALID" });
    expect(s.positions.ok).toBe(false);
    expect(k.calls).toHaveLength(1);
  });
  it("the module has no write verb and names exactly the two read paths", () => {
    const src = readFileSync("apps/api/src/integrations/brokerAccount.ts", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(src).not.toMatch(/\b(POST|PUT|DELETE|PATCH)\b|fetch\(|\/orders|\/gtt|convert|authorise/i);
    expect(Object.values(KITE_PORTFOLIO_PATHS)).toEqual(["/portfolio/holdings", "/portfolio/positions"]);
  });
});

describe("repository guard: where broker portfolio paths may be named", () => {
  it("only this module names a Kite portfolio path in production source (packages/kite, the login script and the gated live adapter stay as their own guards require)", () => {
    const roots = ["apps", "packages", "services", "scripts", "adapters"], hits: string[] = [];
    const walk = (d: string): void => { for (const e of readdirSync(d)) { if (e === "node_modules" || e === "dist" || e === ".next") continue; const p = join(d, e); const st = statSync(p); if (st.isDirectory()) walk(p); else if (/\.(ts|tsx|mjs|js)$/.test(e) && !/\.test\./.test(e) && /["'`]\/portfolio\/(holdings|positions)/.test(readFileSync(p, "utf8"))) hits.push(p); } };
    for (const r of roots) walk(r);
    expect(hits.sort()).toEqual(["apps/api/src/integrations/brokerAccount.ts", "packages/brokers/src/kite.ts" /* 5 Dec 2026: a TRADER's own Kite account (their own session; never the administrator's market-data connection) */]);
  });
});
