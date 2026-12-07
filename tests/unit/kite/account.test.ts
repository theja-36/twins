/**
 * Full-platform audit (25 Nov 2026), Section 6: the READ-ONLY Kite account snapshot (profile and funds/margins fetched; holdings and positions PARSERS only, because the package's
 * no-order guard forbids portfolio paths in packages/kite). Every answer here is SYNTHETIC, shaped after the official
 * Kite Connect v3 user and portfolio pages (read 2026-11-25); no request leaves the process (fake fetch + the test network guard). Nothing here can place, modify or cancel anything.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getAccountSnapshot, getMargins, KiteClient, KiteError, parseHoldings, parsePositions, parseProfile, parseSegmentMargins, RateLimiter, Session } from "../../../packages/kite/src/index";
import { ACCESS_TOKEN, API_KEY, fakeFetch, json, ok } from "./helpers";

const instantClock = () => ({ now: () => 0, sleep: async () => undefined });
const client = (responses: Parameters<typeof fakeFetch>[0]) => {
  const { fetch: f, calls } = fakeFetch(responses);
  const session = new Session();
  session.setToken(ACCESS_TOKEN);
  return { client: new KiteClient({ apiKey: API_KEY, session, fetch: f, limiter: new RateLimiter(instantClock()), maxRetries: 0 }), calls, session };
};

// SYNTHETIC answers with the documented field names
const PROFILE = { user_id: "AB1234", user_type: "individual", email: "someone@example.test", user_name: "Synthetic Person", user_shortname: "Synthetic", broker: "ZERODHA", exchanges: ["NSE", "NFO", "BSE"], products: ["CNC", "NRML", "MIS"], order_types: ["MARKET", "LIMIT"], avatar_url: null, meta: { demat_consent: "consent" } };
const SEGMENT = { enabled: true, net: 99725.05, available: { adhoc_margin: 0, cash: 245431.6, opening_balance: 245431.6, live_balance: 99725.05, collateral: 0, intraday_payin: 0 }, utilised: { debits: 145706.55, exposure: 38981.25, m2m_realised: 761.7, m2m_unrealised: 0, option_premium: 0, payout: 0, span: 101989, holding_sales: 0, turnover: 0, liquid_collateral: 0, stock_collateral: 0, delivery: 0 } };
const HOLDING = { tradingsymbol: "ABCDEF", exchange: "NSE", instrument_token: 779521, isin: "INE000A01000", product: "CNC", price: 0, quantity: 1, used_quantity: 0, t1_quantity: 0, realised_quantity: 1, authorised_quantity: 0, authorised_date: "2025-01-17 00:00:00", opening_quantity: 1, collateral_quantity: 0, collateral_type: null, discrepancy: false, average_price: 1053.42, last_price: 1104.8, close_price: 1099.95, pnl: 51.38, day_change: 4.85, day_change_percentage: 0.4409 };
const POSITION = { tradingsymbol: "NIFTY25DEC24000CE", exchange: "NFO", instrument_token: 12345678, product: "NRML", quantity: -75, overnight_quantity: 0, multiplier: 1, average_price: 101.5, close_price: 0, last_price: 98.25, value: 7612.5, pnl: 243.75, m2m: 243.75, unrealised: 243.75, realised: 0, buy_quantity: 0, buy_price: 0, buy_value: 0, buy_m2m: 0, sell_quantity: 75, sell_price: 101.5, sell_value: 7612.5, sell_m2m: 7612.5, day_buy_quantity: 0, day_buy_price: 0, day_buy_value: 0, day_sell_quantity: 75, day_sell_price: 101.5, day_sell_value: 7612.5 };

describe("profile: personal data dropped at the boundary", () => {
  it("keeps only non-personal fields and a short hash of the user id", () => {
    const p = parseProfile(PROFILE);
    expect(p).toEqual({ accountRef: expect.stringMatching(/^[0-9a-f]{12}$/), userType: "individual", broker: "ZERODHA", exchanges: ["NSE", "NFO", "BSE"], products: ["CNC", "NRML", "MIS"], orderTypes: ["MARKET", "LIMIT"], dematConsent: "consent" });
    const text = JSON.stringify(p);
    for (const personal of ["AB1234", "someone@example.test", "Synthetic Person", "Synthetic"]) expect(text).not.toContain(personal);
    expect(parseProfile({ ...PROFILE }).accountRef).toBe(p.accountRef); // stable across snapshots
  });
  it("an answer without a user id is malformed, not an anonymous profile", () => {
    for (const bad of [null, [], {}, { ...PROFILE, user_id: "" }, { ...PROFILE, user_id: 42 }]) expect(() => parseProfile(bad)).toThrow(KiteError);
  });
});

describe("margins", () => {
  it("keeps every documented figure as the decimal text received; a missing one stays null and is listed", () => {
    const m = parseSegmentMargins(SEGMENT);
    expect(m).toMatchObject({ enabled: true, net: "99725.05", available: { cash: "245431.6", live_balance: "99725.05" }, utilised: { span: "101989", debits: "145706.55" }, missing: [] });
    const partial = parseSegmentMargins({ enabled: false, net: 0, available: { cash: 10 }, utilised: {} });
    expect(partial.available.collateral).toBeNull();
    expect(partial.missing).toContain("available.collateral");
    expect(partial.missing).toContain("utilised.span");
    expect(partial.net).toBe("0");
  });
  it("refuses a segment without enabled or a finite net", () => {
    for (const bad of [{ net: 1 }, { enabled: true }, { enabled: true, net: "1" }, { enabled: true, net: Number.NaN }, null]) expect(() => parseSegmentMargins(bad)).toThrow(KiteError);
  });
  it("an absent segment is null, never zero; a single segment uses its own path", async () => {
    const a = client([ok({ equity: SEGMENT })]);
    expect(await getMargins(a.client)).toEqual({ equity: expect.objectContaining({ net: "99725.05" }), commodity: null });
    expect(new URL(a.calls[0]?.url ?? "http://x").pathname).toBe("/user/margins");
    const b = client([ok(SEGMENT)]);
    expect((await getMargins(b.client, "commodity")).commodity?.net).toBe("99725.05");
    expect(new URL(b.calls[0]?.url ?? "http://x").pathname).toBe("/user/margins/commodity");
    await expect(getMargins(b.client, "derivatives" as never)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
  });
});

describe("holdings and positions", () => {
  it("parses documented holdings and reports a malformed row by index and fixed reason, without guessing", () => {
    const r = parseHoldings([HOLDING, { ...HOLDING, instrument_token: -1 }, { ...HOLDING, quantity: 1.5 }, { ...HOLDING, average_price: "1053" }, "x"]);
    expect(r.holdings).toHaveLength(1);
    expect(r.holdings[0]).toMatchObject({ tradingSymbol: "ABCDEF", exchange: "NSE", instrumentToken: 779521, quantity: 1, averagePrice: "1053.42", pnl: "51.38", authorisedDate: "2025-01-17 00:00:00", discrepancy: false });
    expect(r.rejected).toEqual([{ index: 1, reason: "bad_instrument_token" }, { index: 2, reason: "bad_quantity" }, { index: 3, reason: "bad_average_price" }, { index: 4, reason: "not_an_object" }]);
    expect(() => parseHoldings({})).toThrow(KiteError);
  });
  it("parses net and day positions; a short position keeps its sign", () => {
    const r = parsePositions({ net: [POSITION], day: [POSITION, { ...POSITION, exchange: "nfo" }] });
    expect(r.net[0]).toMatchObject({ tradingSymbol: "NIFTY25DEC24000CE", quantity: -75, averagePrice: "101.5", pnl: "243.75", sellQuantity: 75 });
    expect(r.day).toHaveLength(1);
    expect(r.rejected).toEqual([{ index: 2, reason: "bad_exchange" }]);
    expect(() => parsePositions({ net: [] })).toThrow(KiteError);
  });
});

describe("snapshot through the real client (fake transport)", () => {
  it("makes exactly two GETs to the documented profile and margins paths and labels the result as a broker read with a LOCAL time", async () => {
    const c = client([ok(PROFILE), ok({ equity: SEGMENT, commodity: SEGMENT })]);
    const s = await getAccountSnapshot(c.client, () => new Date("2026-11-25T10:00:00.000Z"));
    expect(c.calls.map((x) => `${x.init.method ?? "GET"} ${new URL(x.url).pathname}`)).toEqual(["GET /user/profile", "GET /user/margins"]);
    expect(c.calls.every((x) => x.init.body === undefined || x.init.body === null)).toBe(true);
    expect(s).toMatchObject({ provenance: "BROKER_ACCOUNT_READ", fetchedAt: "2026-11-25T10:00:00.000Z", profile: { ok: true }, margins: { ok: true } });
    expect(Object.keys(s).sort()).toEqual(["fetchedAt", "margins", "note", "profile", "provenance"]); // no holdings or positions read is made from this package
    expect(s.note).toMatch(/no timestamp/);
    expect(JSON.stringify(s)).not.toContain(ACCESS_TOKEN);
  });
  it("one failed part does not hide the other; a rejected session stops further requests and the later part says so", async () => {
    const a = client([ok(PROFILE), json({ status: "error", error_type: "InputException", message: "x" }, 400)]);
    const s = await getAccountSnapshot(a.client);
    expect(s.margins).toEqual({ ok: false, code: "BAD_REQUEST" });
    expect(s.profile.ok).toBe(true);
    const b = client([json({ status: "error", error_type: "TokenException", message: "expired" }, 403)]);
    const t = await getAccountSnapshot(b.client);
    expect(t.profile).toEqual({ ok: false, code: "SESSION_INVALID" });
    expect(t.margins.ok).toBe(false);
    expect(b.calls).toHaveLength(1); // nothing more was sent after the server rejected the token
  });
});

describe("read-only by construction", () => {
  it("the module has no write verb, no order, GTT or portfolio path and no other HTTP access than getAccountJson (the package guard in allowlist.test.ts applies too)", () => {
    const src = readFileSync(new URL("../../../packages/kite/src/account.ts", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(src).not.toMatch(/\b(POST|PUT|DELETE|PATCH)\b/);
    expect(src).not.toMatch(/\/orders|\/gtt|\/portfolio|\/holdings\/authori|\/session\/token|convert|fetch\(/i); // no portfolio read here; a position conversion or a holdings authorisation is a write
    expect([...src.matchAll(/getAccountJson\(`?"?([^"`)]+)/g)].map((m) => m[1])).toEqual(["/user/margins/${segment}", "/user/margins", "/user/profile"]);
  });
});
