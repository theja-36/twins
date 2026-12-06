import { gunzipSync } from "node:zlib";
import type { BrokerInstrument, LiveContract } from "@twins/execution";
import type { BrokerHttp } from "./http";
import type { BrokerId, InstrumentRecord } from "./types";
import { num, parseCsv, tickString } from "./util";

/**
 * Each broker's PUBLIC instrument master, read into one normalised shape so a contract (exchange, underlying, expiry, strike, option type) can be found in any broker's own symbols.
 * Exchanges are normalised to NSE / BSE (cash) and NFO / BFO (derivatives). Sources (read 5 Dec 2026):
 *   kite      https://api.kite.trade/instruments (CSV; https://kite.trade/docs/connect/v3/market-quotes/#instruments)
 *   upstox    https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz (https://upstox.com/developer/api-documentation/instruments/)
 *   dhan      https://images.dhan.co/api-data/api-scrip-master-detailed.csv (https://docs.dhanhq.co/api/v2/instruments, export of 25 Nov 2026)
 *   angelone  https://margincalculator.angelbroking.com/OpenAPI_File/files/OpenAPIScripMaster.json (strike is x100 and tick_size is in paise in this file)
 *   groww     https://growwapi-assets.groww.in/instruments/instrument.csv (https://groww.in/trade-api/docs/curl/instruments)
 * A row that cannot be read is skipped; nothing is guessed (a missing lot or tick leaves the instrument out, so an order for it is refused at preview).
 */
export const INSTRUMENT_MASTER_URL: Record<BrokerId, string> = {
  kite: "https://api.kite.trade/instruments",
  upstox: "https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz",
  dhan: "https://images.dhan.co/api-data/api-scrip-master-detailed.csv",
  angelone: "https://margincalculator.angelbroking.com/OpenAPI_File/files/OpenAPIScripMaster.json",
  groww: "https://growwapi-assets.groww.in/instruments/instrument.csv",
};
const MONTHS: Record<string, string> = { JAN: "01", FEB: "02", MAR: "03", APR: "04", MAY: "05", JUN: "06", JUL: "07", AUG: "08", SEP: "09", OCT: "10", NOV: "11", DEC: "12" };
/** "2026-12-24", "24-12-2026", "24DEC2026", "2026-12-24 14:30:00", epoch ms -> "2026-12-24". */
export function normDate(v: unknown): string | null {
  if (typeof v === "number" && v > 1e11) return new Date(v + 330 * 60_000).toISOString().slice(0, 10);
  if (typeof v !== "string" || !v.trim()) return null;
  const s = v.trim(); let m: RegExpExecArray | null;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) return `${m[1]}-${m[2]}-${m[3]}`;
  if ((m = /^(\d{2})-(\d{2})-(\d{4})/.exec(s))) return `${m[3]}-${m[2]}-${m[1]}`;
  if ((m = /^(\d{2})([A-Za-z]{3})(\d{4})$/.exec(s))) { const mo = MONTHS[(m[2] ?? "").toUpperCase()]; return mo ? `${m[3]}-${mo}-${m[1]}` : null; }
  if (/^\d{12,13}$/.test(s)) return normDate(Number(s));
  return null;
}
const optType = (v: unknown): "CE" | "PE" | null => { const s = String(v ?? "").toUpperCase(); return s === "CE" || s === "CALL" ? "CE" : s === "PE" || s === "PUT" ? "PE" : null; };
const kindOf = (instrumentType: string, opt: "CE" | "PE" | null): InstrumentRecord["instrumentType"] => (opt ? "option" : /FUT/i.test(instrumentType) ? "future" : "equity");
const derivEx = (cash: string, deriv: boolean): string => (cash === "BSE" ? (deriv ? "BFO" : "BSE") : deriv ? "NFO" : "NSE");
function rec(x: Omit<InstrumentRecord, "tickSize"> & { tick: number | null }): InstrumentRecord | null {
  const t = tickString(x.tick); if (!t || !Number.isInteger(x.lotSize) || x.lotSize <= 0 || !x.tradingSymbol || !x.token) return null;
  const { tick: _t, ...rest } = x; return { ...rest, tickSize: t };
}

export function parseKiteInstruments(csv: string): InstrumentRecord[] {
  return parseCsv(csv).map((r) => { const o = optType(r["instrument_type"]), ex = r["exchange"] ?? "";
    if (!["NSE", "BSE", "NFO", "BFO"].includes(ex)) return null;
    return rec({ exchange: ex, tradingSymbol: r["tradingsymbol"] ?? "", token: r["instrument_token"] ?? "", segment: r["segment"] ?? ex, underlying: (r["name"] ?? "").toUpperCase(), instrumentType: kindOf(r["instrument_type"] ?? "", o),
      expiry: normDate(r["expiry"]), strike: o ? num(r["strike"]) : null, optionType: o, lotSize: num(r["lot_size"]) ?? 0, tick: num(r["tick_size"]), freezeQuantity: null }); }).filter((x): x is InstrumentRecord => x !== null);
}
export function parseUpstoxInstruments(rows: unknown): InstrumentRecord[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((x) => { const r = (x ?? {}) as Record<string, unknown>, seg = String(r["segment"] ?? ""), o = optType(r["instrument_type"]);
    const ex = seg === "NSE_EQ" ? "NSE" : seg === "BSE_EQ" ? "BSE" : seg === "NSE_FO" ? "NFO" : seg === "BSE_FO" ? "BFO" : null; if (!ex) return null;
    return rec({ exchange: ex, tradingSymbol: String(r["trading_symbol"] ?? ""), token: String(r["instrument_key"] ?? ""), segment: seg, underlying: String(r["underlying_symbol"] ?? r["name"] ?? "").toUpperCase(), instrumentType: kindOf(String(r["instrument_type"] ?? ""), o),
      expiry: normDate(r["expiry"]), strike: o ? num(r["strike_price"]) : null, optionType: o, lotSize: num(r["lot_size"]) ?? 0, tick: num(r["tick_size"]), freezeQuantity: num(r["freeze_quantity"]) }); }).filter((x): x is InstrumentRecord => x !== null);
}
export function parseDhanInstruments(csv: string): InstrumentRecord[] {
  return parseCsv(csv).map((r) => { const exch = (r["EXCH_ID"] ?? r["SEM_EXM_EXCH_ID"] ?? "").toUpperCase(), seg = (r["SEGMENT"] ?? r["SEM_SEGMENT"] ?? "").toUpperCase(), inst = r["INSTRUMENT"] ?? r["SEM_INSTRUMENT_NAME"] ?? "";
    const o = optType(r["OPTION_TYPE"] ?? r["SEM_OPTION_TYPE"]), deriv = seg === "D" || /FUT|OPT/.test(inst); if (exch !== "NSE" && exch !== "BSE") return null;
    return rec({ exchange: derivEx(exch, deriv), tradingSymbol: r["SYMBOL_NAME"] ?? r["SEM_TRADING_SYMBOL"] ?? r["DISPLAY_NAME"] ?? "", token: r["SECURITY_ID"] ?? r["SEM_SMST_SECURITY_ID"] ?? "", segment: `${exch}_${deriv ? "FNO" : "EQ"}`,
      underlying: (r["UNDERLYING_SYMBOL"] ?? "").toUpperCase() || (r["SYMBOL_NAME"] ?? "").split(/[- ]/)[0]?.toUpperCase() || "", instrumentType: kindOf(inst, o), expiry: normDate(r["SM_EXPIRY_DATE"] ?? r["SEM_EXPIRY_DATE"]),
      strike: o ? num(r["STRIKE_PRICE"] ?? r["SEM_STRIKE_PRICE"]) : null, optionType: o, lotSize: num(r["LOT_SIZE"] ?? r["SEM_LOT_UNITS"]) ?? 0, tick: num(r["TICK_SIZE"] ?? r["SEM_TICK_SIZE"]), freezeQuantity: null }); }).filter((x): x is InstrumentRecord => x !== null);
}
export function parseAngelInstruments(rows: unknown): InstrumentRecord[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((x) => { const r = (x ?? {}) as Record<string, unknown>, ex = String(r["exch_seg"] ?? "").toUpperCase(); if (!["NSE", "BSE", "NFO", "BFO"].includes(ex)) return null;
    const sym = String(r["symbol"] ?? ""), it = String(r["instrumenttype"] ?? ""), o = /^OPT/.test(it) ? optType(sym.slice(-2)) : null, strikeRaw = num(r["strike"]), tickPaise = num(r["tick_size"]);
    return rec({ exchange: ex, tradingSymbol: sym, token: String(r["token"] ?? ""), segment: ex, underlying: String(r["name"] ?? "").toUpperCase(), instrumentType: kindOf(it, o), expiry: normDate(r["expiry"]),
      strike: o && strikeRaw !== null && strikeRaw > 0 ? strikeRaw / 100 : null, optionType: o, lotSize: num(r["lotsize"]) ?? 0, tick: tickPaise !== null ? tickPaise / 100 : null, freezeQuantity: num(r["freeze_qty"]) }); }).filter((x): x is InstrumentRecord => x !== null);
}
export function parseGrowwInstruments(csv: string): InstrumentRecord[] {
  return parseCsv(csv).map((r) => { const exch = (r["exchange"] ?? "").toUpperCase(), seg = (r["segment"] ?? "").toUpperCase(), o = optType(r["instrument_type"]); if ((exch !== "NSE" && exch !== "BSE") || (seg !== "CASH" && seg !== "FNO")) return null;
    if (r["buy_allowed"] === "0" && r["sell_allowed"] === "0") return null;
    return rec({ exchange: derivEx(exch, seg === "FNO"), tradingSymbol: r["trading_symbol"] ?? "", token: r["exchange_token"] ?? "", segment: seg, underlying: (r["underlying_symbol"] ?? r["name"] ?? "").toUpperCase(), instrumentType: kindOf(r["instrument_type"] ?? "", o),
      expiry: normDate(r["expiry_date"]), strike: o ? num(r["strike_price"]) : null, optionType: o, lotSize: num(r["lot_size"]) ?? 0, tick: num(r["tick_size"]), freezeQuantity: num(r["freeze_quantity"]) }); }).filter((x): x is InstrumentRecord => x !== null);
}

/** An in-memory index of one broker's instruments. */
export class InstrumentIndex {
  private readonly bySymbol = new Map<string, InstrumentRecord>();
  private readonly byContract = new Map<string, InstrumentRecord>();
  constructor(readonly broker: BrokerId, records: readonly InstrumentRecord[], readonly loadedAt: Date) {
    for (const r of records) { this.bySymbol.set(`${r.exchange}:${r.tradingSymbol}`, r); this.byContract.set(InstrumentIndex.contractKey(r), r); }
  }
  static contractKey(c: { exchange: string; underlying: string; instrumentType: string; expiry: string | null; strike: number | null; optionType: string | null }): string {
    return [c.exchange, c.underlying.toUpperCase(), c.instrumentType, c.expiry ?? "", c.strike ?? "", c.optionType ?? ""].join("|");
  }
  get size(): number { return this.bySymbol.size; }
  /** By the broker's own symbol first; else by the contract's terms (exchange, underlying, type, expiry, strike, option type). */
  find(c: LiveContract): InstrumentRecord | null {
    return (c.tradingSymbol ? this.bySymbol.get(`${c.exchange}:${c.tradingSymbol}`) : undefined) ?? this.byContract.get(InstrumentIndex.contractKey(c)) ?? null;
  }
  /** The engine's view of an instrument. */
  static toBroker(r: InstrumentRecord): BrokerInstrument { return { tradable: true, lotSize: r.lotSize, tickSize: r.tickSize, freezeQuantity: r.freezeQuantity }; }
}

/** Downloads and parses a broker's public instrument master through the READ transport (no credential is sent for the public files; Kite's file is public too). */
export async function loadInstrumentMaster(broker: BrokerId, http: BrokerHttp, now: Date = new Date()): Promise<InstrumentIndex> {
  const res = await http.send({ kind: "READ", method: "GET", url: INSTRUMENT_MASTER_URL[broker], ...(broker === "upstox" ? { binary: true } : {}) });
  if (res.status !== 200) throw new Error(`instrument_master_http_${res.status}`);
  const text = broker === "upstox" ? gunzipSync(Buffer.from(res.body, "base64")).toString("utf8") : res.body;
  const parsed = broker === "kite" ? parseKiteInstruments(text) : broker === "upstox" ? parseUpstoxInstruments(JSON.parse(text)) : broker === "dhan" ? parseDhanInstruments(text) : broker === "angelone" ? parseAngelInstruments(JSON.parse(text)) : parseGrowwInstruments(text);
  return new InstrumentIndex(broker, parsed, now);
}

/** One cached instrument master per broker, reloaded after `ttlMs` (default 6 hours; brokers publish once a day). Concurrent callers share one download. */
export function cachedInstrumentMasters(http: BrokerHttp, ttlMs = 6 * 3600_000, now: () => Date = () => new Date()): (broker: BrokerId) => Promise<InstrumentIndex> {
  const cache = new Map<BrokerId, { at: number; p: Promise<InstrumentIndex> }>();
  return (broker) => {
    const t = now().getTime(), hit = cache.get(broker);
    if (hit && t - hit.at < ttlMs) return hit.p;
    const p = loadInstrumentMaster(broker, http, now()); cache.set(broker, { at: t, p }); p.catch(() => cache.delete(broker)); return p;
  };
}
