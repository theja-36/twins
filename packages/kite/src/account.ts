import { createHash } from "node:crypto";
import type { KiteClient } from "./client";
import { KiteError } from "./errors";

/**
 * READ-ONLY broker account snapshot (full-platform audit, 25 Nov 2026, Section 6): profile, funds and margins, holdings and positions, written against the official Kite Connect v3 pages
 * https://kite.trade/docs/connect/v3/user/ and https://kite.trade/docs/connect/v3/portfolio/ (read 2026-11-25).
 *
 * Rules:
 *  - GET only, through `KiteClient.getAccountJson`, whose allow-list accepts exactly these account paths and refuses every write verb. This module has no write path of any kind:
 *    nothing here places, modifies or cancels an order, converts a position or authorises holdings.
 *  - Personal data is dropped at the boundary: the profile's e-mail, names and avatar are never read into the result; the user id is kept only as a short SHA-256 reference so two
 *    snapshots can be compared without storing the id.
 *  - Kite returns NO timestamp for these reads. `fetchedAt` is TWINS's local clock when the answer arrived; it says nothing about when the broker computed the figures.
 *  - The documentation names no currency unit for the amounts; values are kept as the decimal text received (`String(number)`), never rounded, never converted.
 *  - A malformed row is reported in `rejected` with a fixed reason code (never response content) and is not guessed into a value.
 *  - The paper-trading engine is separate: nothing in TWINS's paper ledger reads this snapshot.
 *  - HOLDINGS AND POSITIONS: only their pure parsers live here. This package's no-order guard (tests/unit/kite/allowlist.test.ts) forbids any portfolio, order, GTT or top-level margin path
 *    string in packages/kite outside the allow-list, by design, so the portfolio READS are deliberately not wired here. Where a broker-portfolio read may live is the owner's decision; until
 *    then the snapshot carries profile and funds only.
 */
export const ACCOUNT_SNAPSHOT_NOTE = "Read-only broker account snapshot. Kite supplies no timestamp for these reads: fetchedAt is TWINS's local clock. Amounts are as reported; the documentation names no unit.";
type AccountReader = Pick<KiteClient, "getAccountJson">;

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= 200 ? v : null);
const strs = (v: unknown): string[] | null => (Array.isArray(v) && v.length <= 100 && v.every((x) => typeof x === "string" && x.length > 0 && x.length <= 40) ? [...(v as string[])] : null);
const amount = (v: unknown): string | null => (typeof v === "number" && Number.isFinite(v) ? String(v) : null);
const int = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) ? v : null);

export interface KiteProfileSummary {
  /** First 12 hex characters of SHA-256 of the Kite user id: identifies the account across snapshots without keeping the id. */
  accountRef: string;
  userType: string | null; broker: string | null; exchanges: string[]; products: string[]; orderTypes: string[];
  /** `meta.demat_consent` as documented: empty, consent or physical. */
  dematConsent: string | null;
}
/** GET /user/profile, reduced to non-personal fields. A missing or unusable user id is a malformed answer. */
export function parseProfile(data: unknown): KiteProfileSummary {
  const d = rec(data), id = str(d?.["user_id"]);
  if (!d || !id) throw new KiteError("MALFORMED_RESPONSE");
  const meta = rec(d["meta"]), consent = meta?.["demat_consent"];
  return {
    accountRef: createHash("sha256").update(id).digest("hex").slice(0, 12), userType: str(d["user_type"]), broker: str(d["broker"]),
    exchanges: strs(d["exchanges"]) ?? [], products: strs(d["products"]) ?? [], orderTypes: strs(d["order_types"]) ?? [],
    dematConsent: typeof consent === "string" && consent.length <= 20 ? consent : null,
  };
}

const AVAILABLE_FIELDS = ["cash", "opening_balance", "live_balance", "intraday_payin", "adhoc_margin", "collateral"] as const;
const UTILISED_FIELDS = ["m2m_unrealised", "m2m_realised", "debits", "span", "option_premium", "holding_sales", "exposure", "liquid_collateral", "delivery", "stock_collateral", "turnover", "payout"] as const;
export interface KiteSegmentMargins {
  enabled: boolean;
  /** Documented as the net cash available for trading. */
  net: string;
  available: Record<(typeof AVAILABLE_FIELDS)[number], string | null>;
  utilised: Record<(typeof UTILISED_FIELDS)[number], string | null>;
  /** Documented fields that were absent or not a finite number (kept null, never filled). */
  missing: string[];
}
export type MarginSegment = "equity" | "commodity";
/** One segment object of GET /user/margins. `enabled` and `net` are required; any other documented field that is absent stays null and is listed in `missing`. */
export function parseSegmentMargins(v: unknown): KiteSegmentMargins {
  const d = rec(v), net = amount(d?.["net"]);
  if (!d || typeof d["enabled"] !== "boolean" || net === null) throw new KiteError("MALFORMED_RESPONSE");
  const missing: string[] = [], av = rec(d["available"]), ut = rec(d["utilised"]);
  const pick = <K extends string>(o: Record<string, unknown> | null, keys: readonly K[], prefix: string): Record<K, string | null> => Object.fromEntries(keys.map((k) => { const x = amount(o?.[k]); if (x === null) missing.push(`${prefix}.${k}`); return [k, x]; })) as Record<K, string | null>;
  return { enabled: d["enabled"], net, available: pick(av, AVAILABLE_FIELDS, "available"), utilised: pick(ut, UTILISED_FIELDS, "utilised"), missing };
}
/** GET /user/margins (both segments) or /user/margins/:segment. A segment absent from the combined answer is null, never zero. */
export async function getMargins(client: AccountReader, segment?: MarginSegment): Promise<Partial<Record<MarginSegment, KiteSegmentMargins | null>>> {
  if (segment !== undefined) {
    if (segment !== "equity" && segment !== "commodity") throw new KiteError("INVALID_REQUEST");
    return { [segment]: parseSegmentMargins(await client.getAccountJson(`/user/margins/${segment}`)) };
  }
  const d = rec(await client.getAccountJson("/user/margins"));
  if (!d) throw new KiteError("MALFORMED_RESPONSE");
  return { equity: d["equity"] === undefined || d["equity"] === null ? null : parseSegmentMargins(d["equity"]), commodity: d["commodity"] === undefined || d["commodity"] === null ? null : parseSegmentMargins(d["commodity"]) };
}

export interface Rejected { index: number; reason: string }
export interface KiteHolding {
  tradingSymbol: string; exchange: string; instrumentToken: number; isin: string | null; product: string | null;
  quantity: number; t1Quantity: number | null; usedQuantity: number | null; authorisedQuantity: number | null; openingQuantity: number | null; collateralQuantity: number | null;
  averagePrice: string; lastPrice: string | null; closePrice: string | null; pnl: string | null; dayChange: string | null; dayChangePercentage: string | null;
  /** `authorised_date` text as received; the documentation states no time zone, so it is never converted into an instant. */
  authorisedDate: string | null;
  discrepancy: boolean | null;
}
const identity = (d: Record<string, unknown>): { tradingSymbol: string; exchange: string; instrumentToken: number } | string => {
  const tradingSymbol = str(d["tradingsymbol"]), exchange = str(d["exchange"]), token = int(d["instrument_token"]);
  if (!tradingSymbol || tradingSymbol.length > 60) return "bad_tradingsymbol";
  if (!exchange || !/^[A-Z]{2,6}$/.test(exchange)) return "bad_exchange";
  if (token === null || token <= 0 || token > 0xffffffff) return "bad_instrument_token";
  return { tradingSymbol, exchange, instrumentToken: token };
};
export function parseHoldings(data: unknown): { holdings: KiteHolding[]; rejected: Rejected[] } {
  if (!Array.isArray(data)) throw new KiteError("MALFORMED_RESPONSE");
  const holdings: KiteHolding[] = [], rejected: Rejected[] = [];
  data.forEach((row, index) => {
    const d = rec(row);
    if (!d) return void rejected.push({ index, reason: "not_an_object" });
    const id = identity(d);
    if (typeof id === "string") return void rejected.push({ index, reason: id });
    const quantity = int(d["quantity"]), averagePrice = amount(d["average_price"]);
    if (quantity === null) return void rejected.push({ index, reason: "bad_quantity" });
    if (averagePrice === null) return void rejected.push({ index, reason: "bad_average_price" });
    holdings.push({
      ...id, isin: str(d["isin"]), product: str(d["product"]), quantity, t1Quantity: int(d["t1_quantity"]), usedQuantity: int(d["used_quantity"]), authorisedQuantity: int(d["authorised_quantity"]),
      openingQuantity: int(d["opening_quantity"]), collateralQuantity: int(d["collateral_quantity"]), averagePrice, lastPrice: amount(d["last_price"]), closePrice: amount(d["close_price"]),
      pnl: amount(d["pnl"]), dayChange: amount(d["day_change"]), dayChangePercentage: amount(d["day_change_percentage"]), authorisedDate: str(d["authorised_date"]),
      discrepancy: typeof d["discrepancy"] === "boolean" ? d["discrepancy"] : null,
    });
  });
  return { holdings, rejected };
}

export interface KitePosition {
  tradingSymbol: string; exchange: string; instrumentToken: number; product: string | null;
  /** Signed net quantity (negative = short), as documented. */
  quantity: number; overnightQuantity: number | null; multiplier: number | null;
  averagePrice: string | null; lastPrice: string | null; closePrice: string | null; value: string | null; pnl: string | null; m2m: string | null; unrealised: string | null; realised: string | null;
  buyQuantity: number | null; buyPrice: string | null; buyValue: string | null; sellQuantity: number | null; sellPrice: string | null; sellValue: string | null;
  dayBuyQuantity: number | null; daySellQuantity: number | null;
}
const parsePositionRows = (rows: unknown, rejected: Rejected[], offset: number): KitePosition[] => {
  if (!Array.isArray(rows)) throw new KiteError("MALFORMED_RESPONSE");
  const out: KitePosition[] = [];
  rows.forEach((row, i) => {
    const index = offset + i, d = rec(row);
    if (!d) return void rejected.push({ index, reason: "not_an_object" });
    const id = identity(d);
    if (typeof id === "string") return void rejected.push({ index, reason: id });
    const quantity = int(d["quantity"]);
    if (quantity === null) return void rejected.push({ index, reason: "bad_quantity" });
    out.push({
      ...id, product: str(d["product"]), quantity, overnightQuantity: int(d["overnight_quantity"]), multiplier: int(d["multiplier"]),
      averagePrice: amount(d["average_price"]), lastPrice: amount(d["last_price"]), closePrice: amount(d["close_price"]), value: amount(d["value"]), pnl: amount(d["pnl"]), m2m: amount(d["m2m"]),
      unrealised: amount(d["unrealised"]), realised: amount(d["realised"]), buyQuantity: int(d["buy_quantity"]), buyPrice: amount(d["buy_price"]), buyValue: amount(d["buy_value"]),
      sellQuantity: int(d["sell_quantity"]), sellPrice: amount(d["sell_price"]), sellValue: amount(d["sell_value"]), dayBuyQuantity: int(d["day_buy_quantity"]), daySellQuantity: int(d["day_sell_quantity"]),
    });
  });
  return out;
};
/** The `data` of the documented positions read: `net` (the current net positions) and `day` (that day's buying and selling). Rejected rows are numbered across both lists (net first). */
export function parsePositions(data: unknown): { net: KitePosition[]; day: KitePosition[]; rejected: Rejected[] } {
  const d = rec(data);
  if (!d) throw new KiteError("MALFORMED_RESPONSE");
  const rejected: Rejected[] = [], net = parsePositionRows(d["net"], rejected, 0), day = parsePositionRows(d["day"], rejected, Array.isArray(d["net"]) ? d["net"].length : 0);
  return { net, day, rejected };
}

export const getProfileSummary = async (client: AccountReader): Promise<KiteProfileSummary> => parseProfile(await client.getAccountJson("/user/profile"));

export type Part<T> = { ok: true; value: T } | { ok: false; code: string };
export interface KiteAccountSnapshot {
  provenance: "BROKER_ACCOUNT_READ";
  /** TWINS's local clock when the last part answered; NOT a broker timestamp. */
  fetchedAt: string;
  note: string;
  profile: Part<KiteProfileSummary>;
  margins: Part<Partial<Record<MarginSegment, KiteSegmentMargins | null>>>;
}
const part = async <T>(f: () => Promise<T>): Promise<Part<T>> => { try { return { ok: true, value: await f() }; } catch (e) { return { ok: false, code: e instanceof KiteError ? e.code : "UNEXPECTED" }; } };
/**
 * The two account reads in sequence (the client's rate limiter spaces them). Each part succeeds or fails on its own: a failed margins read never hides the profile, and a failure is a fixed
 * code (e.g. SESSION_INVALID), never response text. Once the session is rejected the client sends nothing more, so the later part reports SESSION_INVALID or NO_SESSION.
 */
export async function getAccountSnapshot(client: AccountReader, now: () => Date = () => new Date()): Promise<KiteAccountSnapshot> {
  const profile = await part(() => getProfileSummary(client)), margins = await part(() => getMargins(client));
  return { provenance: "BROKER_ACCOUNT_READ", fetchedAt: now().toISOString(), note: ACCOUNT_SNAPSHOT_NOTE, profile, margins };
}
