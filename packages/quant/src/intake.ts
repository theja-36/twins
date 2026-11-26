/**
 * DATA INTAKE beyond the canonical bars file: CSV files, provider import interfaces, dated instrument and fee terms, and historical option-chain observations. PURE (the provider interface is
 * only a shape: this file performs no network call). Every path ends in the SAME checks as `prepareDataset`; nothing is repaired, interpolated, re-timed or assumed.
 *
 *   CSV               a header row is required. Columns (any case): a time column (`timestamp` | `datetime` | `date` [+ `time`]), `open`, `high`, `low`, `close`, optional `volume`,
 *                     `oi` | `open_interest`, and optional `instrument` | `symbol` for a file that holds several instruments. Times: ISO-8601 with an offset; Unix seconds; or a local
 *                     `YYYY-MM-DD[ T]HH:MM[:SS]` / `YYYY-MM-DD`, accepted ONLY when the importer states the file's timezone (IST or UTC). Day-first or month-first dates are refused: they are
 *                     ambiguous and are never guessed.
 *   PROVIDER IMPORT   `HistoricalCandleSource` is the one interface the Kite, Upstox and Dhan adapters are wrapped in. Their documented candle rows (`[time, open, high, low, close, volume, oi?]`)
 *                     are mapped by `providerRowsToBars`. Dhan has no historical-candle adapter in this codebase: its source reports NOT_SUPPORTED. A call happens only when the caller hands a
 *                     source in; nothing here creates one.
 *   INSTRUMENT TERMS  DATED lot size, tick size and segment (for a derivative: underlying, expiry, strike, option type), each with its source. Overlapping periods for one instrument are refused.
 *   FEE SCHEDULES     DATED transaction-charge schedules, validated by the existing `feeProblem`.
 *   OPTION SNAPSHOTS  historical option-chain observations. Each row carries its OWN observation time. A file whose rows are all one moment, taken at about the time the file was retrieved, is a
 *                     CURRENT chain, not history, and is refused: a present-day chain says nothing about the past. Greeks are stored only as PROVIDER_REPORTED or MODEL_DERIVED (with the model and
 *                     its inputs), never computed silently here.
 */
import { parseCsv } from "@twins/historical";
import { dec, feeProblem, isDec, str, type Dec, type FeeSchedule } from "@twins/planning";
import { DATASET_FORMAT } from "./dataset";
import { INTERVALS, IST_MS, QuantError, canonicalJson, sha256 } from "./types";

const fail = (code: string, detail?: string): never => { throw new QuantError(code, detail); };
const obj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const INSTRUMENT = /^[A-Z]{2,10}:[A-Z0-9 &_.-]{1,60}$/, ISO_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})$/, YMD = /^\d{4}-\d{2}-\d{2}$/;
const plain = (d: Dec): string => str(d, 8).replace(/\.?0+$/, "");
export const CSV_LIMITS = { maxRows: 200_000, maxBytes: 11_000_000 } as const;

/** One time cell to an ISO instant, or a refusal. `zone` is the importer's explicit statement for local times; without it a local time is refused. */
export function csvTime(cell: string, zone: "IST" | "UTC" | null, where: string): string {
  const c = cell.trim();
  if (ISO_OFFSET.test(c)) { const t = Date.parse(c.replace(/([+-]\d{2})(\d{2})$/, "$1:$2")); return Number.isFinite(t) ? new Date(t).toISOString() : fail("BAD_BAR_TIME", where); }
  if (/^\d{10}$/.test(c)) return new Date(Number(c) * 1000).toISOString();
  const m = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2})(?::(\d{2}))?)?$/.exec(c);
  if (m) { if (!zone) return fail("TIME_WITHOUT_OFFSET", `${where}: state the file's timezone (IST or UTC)`); const t = Date.parse(`${m[1]}T${m[2] ?? "00:00"}:${m[3] ?? "00"}${zone === "IST" ? "+05:30" : "Z"}`); return Number.isFinite(t) ? new Date(t).toISOString() : fail("BAD_BAR_TIME", where); }
  return fail("UNSUPPORTED_TIME_FORMAT", `${where}: use ISO-8601 or YYYY-MM-DD HH:MM (day-first and month-first dates are ambiguous)`);
}
/**
 * Turns a CSV file into the canonical bars document (`twins-quant-bars-v1`). The result goes through `prepareDataset` exactly like a JSON import: the session, grid, ordering, duplicate,
 * gap and price checks are the same code.
 */
export function csvToDatasetDocument(raw: unknown): Record<string, unknown> {
  const r = obj(raw); if (!r) return fail("NOT_AN_OBJECT");
  for (const k of Object.keys(r)) if (!["datasetKey", "version", "provider", "provenance", "licenceNote", "retrievedAt", "instrument", "intervalSeconds", "adjustment", "timezone", "csv"].includes(k)) fail("BAD_FIELD", k);
  const csv = typeof r["csv"] === "string" ? r["csv"] : fail("BAD_FIELD", "csv"); if (csv.length > CSV_LIMITS.maxBytes) fail("FILE_TOO_LARGE");
  const zone = r["timezone"] === undefined || r["timezone"] === null ? null : r["timezone"] === "IST" || r["timezone"] === "UTC" ? r["timezone"] : fail("BAD_FIELD", "timezone");
  const interval = typeof r["intervalSeconds"] === "number" && (INTERVALS as readonly number[]).includes(r["intervalSeconds"]) ? r["intervalSeconds"] : fail("BAD_INTERVAL");
  const only = r["instrument"] === undefined || r["instrument"] === null ? null : typeof r["instrument"] === "string" && INSTRUMENT.test(r["instrument"]) ? r["instrument"] : fail("BAD_INSTRUMENT");
  let rows: string[][]; try { rows = parseCsv(csv.charCodeAt(0) === 0xfeff ? csv.slice(1) : csv); } catch { return fail("BAD_CSV", "unterminated quote"); }
  if (rows.length < 2) fail("NO_BARS"); if (rows.length - 1 > CSV_LIMITS.maxRows) fail("TOO_MANY_BARS");
  const head = (rows[0] as string[]).map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, "_")), col = (...names: string[]): number => head.findIndex((h) => names.includes(h));
  if (new Set(head).size !== head.length) fail("BAD_CSV", "a column name appears twice");
  const iT = col("timestamp", "datetime", "date_time"), iD = col("date"), iTm = col("time"), iO = col("open", "o"), iH = col("high", "h"), iL = col("low", "l"), iC = col("close", "c"), iV = col("volume", "v", "vol"), iOi = col("oi", "open_interest"), iI = col("instrument", "symbol");
  if (iO < 0 || iH < 0 || iL < 0 || iC < 0) fail("BAD_CSV", "open, high, low and close columns are required");
  if (iT < 0 && iD < 0) fail("BAD_CSV", "a timestamp (or date) column is required");
  if (iI < 0 && !only) fail("BAD_INSTRUMENT", "name the instrument, or include an instrument column");
  const series = new Map<string, Array<Record<string, string | null>>>();
  for (let n = 1; n < rows.length; n++) {
    const row = rows[n] as string[], where = `row ${n + 1}`, cell = (i: number): string => (i >= 0 ? (row[i] ?? "").trim() : "");
    if (row.length !== head.length) fail("BAD_CSV", `${where}: ${row.length} cells, the header has ${head.length}`);
    const instrument = iI >= 0 ? cell(iI) : (only as string); if (!INSTRUMENT.test(instrument)) fail("BAD_INSTRUMENT", where); if (only && instrument !== only) fail("BAD_INSTRUMENT", `${where}: the file holds an instrument other than ${only}`);
    const t = csvTime(iT >= 0 ? cell(iT) : iTm >= 0 && cell(iTm) !== "" ? `${cell(iD)} ${cell(iTm)}` : cell(iD), zone, where);
    const price = (i: number): string => { const v = cell(i).replace(/,/g, ""); return v !== "" && isDec(v) ? v : fail("BAD_PRICE", where); }, opt = (i: number): string | null => { const v = cell(i).replace(/,/g, ""); return i < 0 || v === "" ? null : isDec(v) ? v : fail("BAD_PRICE", where); };
    (series.get(instrument) ?? series.set(instrument, []).get(instrument) as Array<Record<string, string | null>>).push({ t, o: price(iO), h: price(iH), l: price(iL), c: price(iC), v: opt(iV), oi: opt(iOi) });
  }
  return { format: DATASET_FORMAT, datasetKey: r["datasetKey"], version: r["version"], provider: r["provider"], provenance: r["provenance"], licenceNote: r["licenceNote"], ...(r["retrievedAt"] === undefined ? {} : { retrievedAt: r["retrievedAt"] }),
    series: [...series.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([instrument, bars]) => ({ instrument, intervalSeconds: interval, ...(r["adjustment"] === undefined ? {} : { adjustment: r["adjustment"] }), bars })) };
}

// ── provider import ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type CandleProvider = "kite" | "upstox" | "dhan";
export interface CandleRequest { instrument: string; providerInstrumentId: string; intervalSeconds: number; from: string; to: string }
export type CandleResult = { status: "OK"; rows: unknown[]; retrievedAt: string } | { status: "NOT_SUPPORTED" | "NOT_CONNECTED" | "ERROR"; reason: string };
/** The single shape a provider's historical-candle capability is offered in. Implemented by wrapping an AUTHENTICATED adapter the user connected; this package never constructs one. */
export interface HistoricalCandleSource { provider: CandleProvider; licenceNote: string; fetch(req: CandleRequest): Promise<CandleResult> }
export const PROVIDER_CANDLE_SUPPORT: Record<CandleProvider, { supported: boolean; intervals: readonly number[]; note: string }> = {
  kite: { supported: true, intervals: [60, 180, 300, 600, 900, 1800, 3600, 86400], note: "Kite Connect historical candles: needs the paid historical-data add-on on the user's own API app." },
  upstox: { supported: true, intervals: [60, 180, 300, 900, 1800, 3600, 86400], note: "Upstox historical-candle API (v3) through the user's own access token." },
  dhan: { supported: false, intervals: [], note: "No historical-candle adapter exists for Dhan in this codebase: import a file exported from Dhan instead." },
};
/** The Dhan source: always NOT_SUPPORTED, so the workflow can show the reason instead of failing. */
export const dhanCandleSource: HistoricalCandleSource = { provider: "dhan", licenceNote: "not applicable", fetch: async () => ({ status: "NOT_SUPPORTED", reason: PROVIDER_CANDLE_SUPPORT.dhan.note }) };
/** Wraps a function that returns a provider's documented candle rows (the Kite and Upstox adapters both return `[time, open, high, low, close, volume, oi?]`). */
export function adapterCandleSource(provider: "kite" | "upstox", licenceNote: string, rowsOf: (req: CandleRequest) => Promise<{ ok: true; rows: unknown[] } | { ok: false; code: string }>, now: () => Date = () => new Date()): HistoricalCandleSource {
  return { provider, licenceNote, fetch: async (req) => { if (!PROVIDER_CANDLE_SUPPORT[provider].intervals.includes(req.intervalSeconds)) return { status: "NOT_SUPPORTED", reason: `${provider} does not serve ${req.intervalSeconds}-second candles` }; try { const r = await rowsOf(req); return r.ok ? { status: "OK", rows: r.rows, retrievedAt: now().toISOString() } : { status: r.code === "NOT_CONNECTED" ? "NOT_CONNECTED" : "ERROR", reason: r.code.slice(0, 60) }; } catch { return { status: "ERROR", reason: "PROVIDER_CALL_FAILED" }; } } };
}
/** Maps provider candle rows to canonical bar inputs, oldest first. A malformed row refuses the whole response: a partial series is never kept. Prices keep the provider's digits (no float arithmetic). */
export function providerRowsToBars(rows: readonly unknown[]): Array<Record<string, string | null>> {
  const out = rows.map((row, i) => {
    if (!Array.isArray(row) || row.length < 6 || row.length > 7) return fail("BAD_PROVIDER_ROW", `row ${i}`);
    const t = typeof row[0] === "string" && ISO_OFFSET.test(row[0]) ? Date.parse(row[0].replace(/([+-]\d{2})(\d{2})$/, "$1:$2")) : NaN; if (!Number.isFinite(t)) return fail("TIME_WITHOUT_OFFSET", `row ${i}`);
    const num = (v: unknown, optional = false): string | null => (v === null || v === undefined ? (optional ? null : fail("BAD_PRICE", `row ${i}`)) : (typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && isDec(v)) ? String(v) : fail("BAD_PRICE", `row ${i}`));
    return { t: new Date(t).toISOString(), o: num(row[1]), h: num(row[2]), l: num(row[3]), c: num(row[4]), v: num(row[5], true), oi: num(row[6], true) };
  });
  return out.sort((a, b) => (a.t as string).localeCompare(b.t as string));
}
/** Fetches one series through a source and builds the canonical bars document from it (provenance REAL, provider and retrieval time recorded). The caller passes the result to `prepareDataset`. */
export async function providerDatasetDocument(source: HistoricalCandleSource, o: { datasetKey: string; version: string; request: CandleRequest }): Promise<{ status: "OK"; document: Record<string, unknown> } | { status: "NOT_SUPPORTED" | "NOT_CONNECTED" | "ERROR"; reason: string }> {
  if (!INSTRUMENT.test(o.request.instrument) || !YMD.test(o.request.from) || !YMD.test(o.request.to) || o.request.from > o.request.to || !/^[A-Za-z0-9|:_ .-]{1,80}$/.test(o.request.providerInstrumentId)) fail("BAD_FIELD", "request");
  const r = await source.fetch(o.request); if (r.status !== "OK") return r;
  if (r.rows.length === 0) return { status: "ERROR", reason: "NO_BARS" };
  return { status: "OK", document: { format: DATASET_FORMAT, datasetKey: o.datasetKey, version: o.version, provider: source.provider, provenance: "REAL", licenceNote: source.licenceNote, retrievedAt: r.retrievedAt, series: [{ instrument: o.request.instrument, intervalSeconds: o.request.intervalSeconds, bars: providerRowsToBars(r.rows) }] } }; // adjustment is left unstated: the provider's rows do not say whether prices are adjusted
}

// ── dated instrument terms ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const TERMS_FORMAT = "twins-quant-instruments-v1";
export interface InstrumentTermsRow { instrument: string; kind: "INDEX" | "EQUITY" | "FUTURE" | "OPTION"; underlying: string | null; expiry: string | null; strike: string | null; optionType: "CE" | "PE" | null; lotSize: number; tickSize: string; segment: string; effectiveFrom: string; effectiveTo: string | null; source: string }
export function prepareInstrumentTerms(raw: unknown): InstrumentTermsRow[] {
  const r = obj(raw); if (!r || r["format"] !== TERMS_FORMAT) return fail("UNKNOWN_FORMAT");
  const list = r["instruments"]; if (!Array.isArray(list) || list.length < 1 || list.length > 5000) return fail("BAD_FIELD", "instruments");
  const out = list.map((item, i): InstrumentTermsRow => {
    const x = obj(item), where = `instrument ${i}`; if (!x) return fail("BAD_FIELD", where);
    for (const k of Object.keys(x)) if (!["instrument", "kind", "underlying", "expiry", "strike", "optionType", "lotSize", "tickSize", "segment", "effectiveFrom", "effectiveTo", "source"].includes(k)) fail("BAD_FIELD", `${where}.${k}`);
    const id = (v: unknown, k: string): string => (typeof v === "string" && INSTRUMENT.test(v) ? v : fail("BAD_INSTRUMENT", `${where}.${k}`)), day = (v: unknown, k: string): string => (typeof v === "string" && YMD.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`)) ? v : fail("BAD_FIELD", `${where}.${k}`));
    const kind = x["kind"] === "INDEX" || x["kind"] === "EQUITY" || x["kind"] === "FUTURE" || x["kind"] === "OPTION" ? x["kind"] : fail("BAD_FIELD", `${where}.kind`), deriv = kind === "FUTURE" || kind === "OPTION";
    const lotSize = typeof x["lotSize"] === "number" && Number.isInteger(x["lotSize"]) && x["lotSize"] >= 1 && x["lotSize"] <= 1_000_000 ? x["lotSize"] : fail("BAD_FIELD", `${where}.lotSize`);
    const tickSize = typeof x["tickSize"] === "string" && isDec(x["tickSize"]) && dec(x["tickSize"]) > 0n ? plain(dec(x["tickSize"])) : fail("BAD_FIELD", `${where}.tickSize`);
    const segment = typeof x["segment"] === "string" && /^[A-Z][A-Z0-9_]{1,30}$/.test(x["segment"]) ? x["segment"] : fail("BAD_FIELD", `${where}.segment`), source = typeof x["source"] === "string" && x["source"].trim().length >= 1 && x["source"].length <= 300 ? x["source"].trim() : fail("BAD_FIELD", `${where}.source`);
    const effectiveFrom = day(x["effectiveFrom"], "effectiveFrom"), effectiveTo = x["effectiveTo"] === undefined || x["effectiveTo"] === null ? null : day(x["effectiveTo"], "effectiveTo"); if (effectiveTo !== null && effectiveTo <= effectiveFrom) fail("BAD_FIELD", `${where}.effectiveTo`);
    if (!deriv && (x["underlying"] ?? x["expiry"] ?? x["strike"] ?? x["optionType"] ?? null) !== null) fail("BAD_FIELD", `${where}: only a future or an option has an underlying, expiry, strike or option type`);
    const expiry = deriv ? day(x["expiry"], "expiry") : null, underlying = deriv ? id(x["underlying"], "underlying") : null;
    const strike = kind === "OPTION" ? (typeof x["strike"] === "string" && isDec(x["strike"]) && dec(x["strike"]) > 0n ? plain(dec(x["strike"])) : fail("BAD_FIELD", `${where}.strike`)) : (x["strike"] ?? null) === null ? null : fail("BAD_FIELD", `${where}.strike`);
    const optionType = kind === "OPTION" ? (x["optionType"] === "CE" || x["optionType"] === "PE" ? x["optionType"] : fail("BAD_FIELD", `${where}.optionType`)) : (x["optionType"] ?? null) === null ? null : fail("BAD_FIELD", `${where}.optionType`);
    if (expiry !== null && effectiveFrom > expiry) fail("BAD_FIELD", `${where}: terms cannot start after the expiry`);
    return { instrument: id(x["instrument"], "instrument"), kind, underlying, expiry, strike, optionType, lotSize, tickSize, segment, effectiveFrom, effectiveTo, source };
  });
  const by = new Map<string, InstrumentTermsRow[]>(); for (const t of out) (by.get(t.instrument) ?? by.set(t.instrument, []).get(t.instrument) as InstrumentTermsRow[]).push(t);
  for (const [k, ts] of by) { ts.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom)); for (let i = 1; i < ts.length; i++) { const p = ts[i - 1] as InstrumentTermsRow, c = ts[i] as InstrumentTermsRow; if (p.effectiveTo === null || p.effectiveTo > c.effectiveFrom) fail("OVERLAPPING_TERMS", k); } }
  return out;
}
/** The terms in force for an instrument on an IST day: the user's own row first, then the platform's. null when none covers that day. */
export function termsAt<T extends { instrument: string; effectiveFrom: string; effectiveTo: string | null; mine?: boolean }>(rows: readonly T[], instrument: string, ymd: string): T | null {
  return rows.filter((t) => t.instrument === instrument && t.effectiveFrom <= ymd && (t.effectiveTo === null || ymd < t.effectiveTo)).sort((a, b) => Number(b.mine === true) - Number(a.mine === true) || b.effectiveFrom.localeCompare(a.effectiveFrom))[0] ?? null;
}
export interface MasterCheck { instrument: string; status: "IN_MASTER" | "PARTLY_COVERED" | "NOT_IN_MASTER"; lotSize: number | null; tickSize: string | null; segment: string | null; detail: string }
/**
 * INSTRUMENT-MASTER VALIDATION of a dataset's series against the dated terms. NOT_IN_MASTER and PARTLY_COVERED are reported (the dataset is still stored: the master may simply not be loaded
 * yet); a bar AFTER a contract's expiry, or a price off the tick grid of the terms in force, REFUSES the dataset, because it contradicts the master.
 */
export function masterCheck(series: ReadonlyArray<{ instrument: string; first: string | null; last: string | null; bars?: ReadonlyArray<{ ts: string; open: string; high: string; low: string; close: string }> }>, terms: ReadonlyArray<InstrumentTermsRow & { mine?: boolean }>): MasterCheck[] {
  const ymd = (isoT: string): string => new Date(Date.parse(isoT) + IST_MS).toISOString().slice(0, 10);
  return series.map((s) => {
    const mine = terms.filter((t) => t.instrument === s.instrument); if (mine.length === 0 || !s.first || !s.last) return { instrument: s.instrument, status: "NOT_IN_MASTER", lotSize: null, tickSize: null, segment: null, detail: "no dated terms are recorded for this instrument" };
    const a = termsAt(terms, s.instrument, ymd(s.first)), b = termsAt(terms, s.instrument, ymd(s.last)), exp = mine.find((t) => t.expiry !== null)?.expiry ?? null;
    if (exp !== null && ymd(s.last) > exp) fail("BARS_AFTER_EXPIRY", `${s.instrument} expired ${exp}`);
    for (const bar of s.bars ?? []) { const t = termsAt(terms, s.instrument, ymd(bar.ts)); if (!t) continue; const tick = dec(t.tickSize); for (const p of [bar.open, bar.high, bar.low, bar.close]) if (dec(p) % tick !== 0n) fail("PRICE_OFF_TICK", `${s.instrument} at ${bar.ts}: ${p} is not a multiple of ${t.tickSize}`); }
    const last = b ?? a;
    return a && b ? { instrument: s.instrument, status: "IN_MASTER", lotSize: b.lotSize, tickSize: b.tickSize, segment: b.segment, detail: a === b ? `terms from ${b.effectiveFrom} (${b.source})` : `terms changed inside the range: lot ${a.lotSize} then ${b.lotSize}` }
      : { instrument: s.instrument, status: "PARTLY_COVERED", lotSize: last?.lotSize ?? null, tickSize: last?.tickSize ?? null, segment: last?.segment ?? null, detail: "the recorded terms do not cover the whole date range of the bars" };
  });
}

// ── sizing terms entered by an administrator (owner decision D4) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const SIZING_TERMS_FORMAT = "twins-sizing-terms-v1";
export interface SizingTermsRow { exchange: string; underlying: string; instrumentType: "equity" | "future" | "option"; segment: string; lotSize: number; tickSize: string; freezeQuantity: number | null; maxLots: number | null; sourceKind: "OFFICIAL" | "OPERATOR_FILE"; sourceRef: string | null; note: string; effectiveFrom: string; effectiveTo: string | null }
/**
 * `{ format: "twins-sizing-terms-v1", terms: [ { exchange, underlying, instrumentType, segment, lotSize, tickSize, freezeQuantity?, maxLots?, officialReference?, note, effectiveFrom, effectiveTo? } ] }`.
 * The caller does NOT state how verified a row is: a row with an `officialReference` (the exchange or regulator circular it was taken from) is OFFICIAL, a row without one is not, and there is no third way.
 * Strict: an unknown field, a malformed value, or two rows for the same instrument and start date refuse the whole document. Nothing is repaired.
 */
export function prepareSizingTerms(raw: unknown): SizingTermsRow[] {
  const r = obj(raw); if (!r || r["format"] !== SIZING_TERMS_FORMAT) return fail("UNKNOWN_FORMAT");
  for (const k of Object.keys(r)) if (k !== "format" && k !== "terms") fail("BAD_FIELD", k);
  const list = r["terms"]; if (!Array.isArray(list) || list.length < 1 || list.length > 200) return fail("BAD_FIELD", "terms");
  const seen = new Set<string>();
  return list.map((item, i): SizingTermsRow => {
    const x = obj(item), where = `terms ${i}`; if (!x) return fail("BAD_FIELD", where);
    for (const k of Object.keys(x)) if (!["exchange", "underlying", "instrumentType", "segment", "lotSize", "tickSize", "freezeQuantity", "maxLots", "officialReference", "note", "effectiveFrom", "effectiveTo"].includes(k)) fail("BAD_FIELD", `${where}.${k}`);
    const text = (k: string, re: RegExp): string => (typeof x[k] === "string" && re.test(x[k] as string) ? (x[k] as string) : fail("BAD_FIELD", `${where}.${k}`));
    const day = (k: string): string => { const v = x[k]; return typeof v === "string" && YMD.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v ? v : fail("BAD_FIELD", `${where}.${k}`); };
    const optInt = (k: string, max: number): number | null => { const v = x[k]; if (v === undefined || v === null) return null; return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= max ? v : fail("BAD_FIELD", `${where}.${k}`); };
    const exchange = text("exchange", /^[A-Z]{2,10}$/), underlying = text("underlying", /^[A-Z0-9&._-]{1,30}$/), segment = text("segment", /^[A-Z][A-Z0-9_]{1,30}$/);
    const instrumentType = x["instrumentType"] === "equity" || x["instrumentType"] === "future" || x["instrumentType"] === "option" ? x["instrumentType"] : fail("BAD_FIELD", `${where}.instrumentType`);
    const lotSize = typeof x["lotSize"] === "number" && Number.isInteger(x["lotSize"]) && x["lotSize"] >= 1 && x["lotSize"] <= 1_000_000 ? x["lotSize"] : fail("BAD_FIELD", `${where}.lotSize`);
    const tickSize = typeof x["tickSize"] === "string" && isDec(x["tickSize"]) && dec(x["tickSize"]) > 0n ? plain(dec(x["tickSize"])) : fail("BAD_FIELD", `${where}.tickSize`);
    const refRaw = x["officialReference"], sourceRef = refRaw === undefined || refRaw === null ? null : typeof refRaw === "string" && refRaw.trim().length >= 8 && refRaw.length <= 300 ? refRaw.trim() : fail("BAD_FIELD", `${where}.officialReference`);
    const note = typeof x["note"] === "string" && x["note"].trim().length >= 10 && x["note"].length <= 400 ? x["note"].trim() : fail("BAD_FIELD", `${where}.note`);
    const effectiveFrom = day("effectiveFrom"), effectiveTo = x["effectiveTo"] === undefined || x["effectiveTo"] === null ? null : day("effectiveTo"); if (effectiveTo !== null && effectiveTo <= effectiveFrom) fail("BAD_FIELD", `${where}.effectiveTo`);
    const key = `${exchange}|${underlying}|${instrumentType}|${effectiveFrom}`; if (seen.has(key)) fail("OVERLAPPING_TERMS", `${exchange}:${underlying} ${instrumentType} from ${effectiveFrom}`); seen.add(key);
    return { exchange, underlying, instrumentType, segment, lotSize, tickSize, freezeQuantity: optInt("freezeQuantity", 100_000_000), maxLots: optInt("maxLots", 1_000_000), sourceKind: sourceRef === null ? "OPERATOR_FILE" : "OFFICIAL", sourceRef, note, effectiveFrom, effectiveTo };
  });
}

// ── dated fee schedules ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const FEES_FORMAT = "twins-quant-fees-v1";
export function prepareFeeSchedules(raw: unknown): FeeSchedule[] {
  const r = obj(raw); if (!r || r["format"] !== FEES_FORMAT) return fail("UNKNOWN_FORMAT");
  const list = r["schedules"]; if (!Array.isArray(list) || list.length < 1 || list.length > 100) return fail("BAD_FIELD", "schedules");
  const out = list.map((f, i) => { const p = feeProblem(f as FeeSchedule); if (p) fail("BAD_FEES", `schedule ${i}: ${p}`); const s = f as FeeSchedule;
    if (typeof s.segment !== "string" || !/^[A-Z][A-Z0-9_]{1,30}$/.test(s.segment)) fail("BAD_FEES", `schedule ${i}: segment`); if (typeof s.feeVersion !== "string" || s.feeVersion.length > 60) fail("BAD_FEES", `schedule ${i}: feeVersion`);
    if (typeof s.effectiveFrom !== "string" || !ISO_OFFSET.test(s.effectiveFrom)) fail("BAD_FEES", `schedule ${i}: effectiveFrom needs an explicit offset`); if (s.effectiveTo !== null && (typeof s.effectiveTo !== "string" || !ISO_OFFSET.test(s.effectiveTo) || Date.parse(s.effectiveTo) <= Date.parse(s.effectiveFrom))) fail("BAD_FEES", `schedule ${i}: effectiveTo`);
    // only the fields of a fee schedule are kept (an unknown key in the file is not stored), so a saved schedule can be used in a backtest specification exactly as it is
    return { feeVersion: s.feeVersion, sourceKind: s.sourceKind, sourceRef: s.sourceRef ?? null, effectiveFrom: new Date(Date.parse(s.effectiveFrom)).toISOString(), effectiveTo: s.effectiveTo === null ? null : new Date(Date.parse(s.effectiveTo)).toISOString(), segment: s.segment, brokerage: s.brokerage, exchangeChargePct: s.exchangeChargePct, sebiPct: s.sebiPct, stampDutyBuyPct: s.stampDutyBuyPct, sttSellPct: s.sttSellPct, sttBuyPct: s.sttBuyPct, gstPctOnServices: s.gstPctOnServices, otherPerOrder: s.otherPerOrder } as FeeSchedule; });
  const seg = new Map<string, FeeSchedule[]>(); for (const f of out) (seg.get(f.segment) ?? seg.set(f.segment, []).get(f.segment) as FeeSchedule[]).push(f);
  for (const [k, fs] of seg) { fs.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom)); for (let i = 1; i < fs.length; i++) { const p = fs[i - 1] as FeeSchedule; if (p.effectiveTo === null || p.effectiveTo > (fs[i] as FeeSchedule).effectiveFrom) fail("OVERLAPPING_FEES", k); } }
  return out;
}

// ── historical option-chain observations ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const OPTIONS_FORMAT = "twins-quant-options-v1";
export const OPTION_LIMITS = { maxRows: 100_000, currentSnapshotWindowMs: 6 * 3_600_000 } as const;
export interface OptionSnapshotRow { instrument: string; ts: string; bid: string | null; ask: string | null; ltp: string | null; volume: string | null; openInterest: string | null; oiChange: string | null; impliedVolatility: string | null; delta: string | null; gamma: string | null; theta: string | null; vega: string | null; rho: string | null; underlyingPrice: string | null; greeksBasis: "PROVIDER_REPORTED" | "MODEL_DERIVED" | "NONE"; greeksModel: Record<string, unknown> | null }
export interface PreparedOptions { datasetKey: string; version: string; provider: string; provenance: "REAL" | "DELAYED" | "FIXTURE" | "SIMULATED"; licenceNote: string; retrievedAt: string; contentSha256: string; rows: OptionSnapshotRow[]; instruments: string[]; first: string; last: string; fieldCoverage: Record<string, number> }
export function prepareOptionSnapshots(raw: unknown): PreparedOptions {
  const r = obj(raw); if (!r || r["format"] !== OPTIONS_FORMAT) return fail("UNKNOWN_FORMAT");
  const text = (k: string, re: RegExp): string => { const v = r[k]; return typeof v === "string" && re.test(v) ? v : fail("BAD_FIELD", k); };
  const datasetKey = text("datasetKey", /^[a-z0-9][a-z0-9._-]{1,60}$/), version = text("version", /^[A-Za-z0-9][A-Za-z0-9._-]{0,40}$/), provider = text("provider", /^[a-z0-9][a-z0-9._-]{1,40}$/), licenceNote = text("licenceNote", /^[^\u0000-\u001f]{1,400}$/);
  const provenance = r["provenance"] === "REAL" || r["provenance"] === "DELAYED" || r["provenance"] === "FIXTURE" || r["provenance"] === "SIMULATED" ? r["provenance"] : fail("BAD_FIELD", "provenance");
  if (r["sourceType"] !== "HISTORICAL_ARCHIVE") fail("NOT_HISTORICAL", "only a historical archive is accepted: a live or current option chain is not history");
  const retrievedAt = typeof r["retrievedAt"] === "string" && ISO_OFFSET.test(r["retrievedAt"]) ? new Date(Date.parse(r["retrievedAt"])).toISOString() : fail("BAD_FIELD", "retrievedAt");
  const list = r["rows"]; if (!Array.isArray(list) || list.length < 1) return fail("NO_ROWS"); if (list.length > OPTION_LIMITS.maxRows) fail("TOO_MANY_ROWS");
  const seen = new Set<string>(), cover: Record<string, number> = {}, numeric = ["bid", "ask", "ltp", "volume", "openInterest", "oiChange", "impliedVolatility", "delta", "gamma", "theta", "vega", "rho", "underlyingPrice"] as const;
  const rows = list.map((item, i): OptionSnapshotRow => {
    const x = obj(item), where = `row ${i}`; if (!x) return fail("BAD_ROW", where);
    const instrument = typeof x["instrument"] === "string" && INSTRUMENT.test(x["instrument"]) ? x["instrument"] : fail("BAD_INSTRUMENT", where);
    const t = typeof x["ts"] === "string" && ISO_OFFSET.test(x["ts"]) ? Date.parse(x["ts"]) : NaN; if (!Number.isFinite(t)) return fail("TIME_WITHOUT_OFFSET", where);
    if (t > Date.parse(retrievedAt)) fail("OBSERVATION_AFTER_RETRIEVAL", where);
    const ist = new Date(t + IST_MS), minute = ist.getUTCHours() * 60 + ist.getUTCMinutes(); if (ist.getUTCDay() === 0 || ist.getUTCDay() === 6 || minute < 555 || minute > 930) fail("OUTSIDE_SESSION", where);
    const key = `${instrument}|${t}`; if (seen.has(key)) fail("DUPLICATE_ROW", where); seen.add(key);
    const val: Record<string, string | null> = {}; for (const k of numeric) { const v = x[k]; if (v === undefined || v === null) { val[k] = null; continue; } if ((typeof v !== "string" && typeof v !== "number") || !isDec(v)) return fail("BAD_VALUE", `${where}.${k}`); val[k] = plain(dec(v)); cover[k] = (cover[k] ?? 0) + 1; }
    const d = (k: string): Dec | null => (val[k] === null || val[k] === undefined ? null : dec(val[k] as string));
    for (const k of ["bid", "ask", "ltp", "volume", "openInterest", "impliedVolatility", "gamma", "vega", "underlyingPrice"]) { const v = d(k); if (v !== null && v < 0n) fail("NEGATIVE_VALUE", `${where}.${k}`); }
    const bid = d("bid"), ask = d("ask"), delta = d("delta"); if (bid !== null && ask !== null && ask < bid) fail("CROSSED_QUOTE", where); if (delta !== null && (delta > dec(1) || delta < dec(-1))) fail("BAD_VALUE", `${where}.delta`);
    const anyGreek = ["delta", "gamma", "theta", "vega", "rho"].some((k) => val[k] !== null), basis = x["greeksBasis"] === undefined ? "NONE" : x["greeksBasis"];
    if (basis !== "PROVIDER_REPORTED" && basis !== "MODEL_DERIVED" && basis !== "NONE") return fail("BAD_FIELD", `${where}.greeksBasis`);
    if ((basis === "NONE") === anyGreek) fail("GREEKS_BASIS_REQUIRED", `${where}: Greeks need a stated basis (PROVIDER_REPORTED or MODEL_DERIVED), and a basis needs Greeks`);
    const model = obj(x["greeksModel"]); if ((basis === "MODEL_DERIVED") !== (model !== null)) fail("GREEKS_MODEL_REQUIRED", `${where}: MODEL_DERIVED Greeks need the model and its inputs`);
    if (model && (typeof model["model"] !== "string" || JSON.stringify(model).length > 600)) fail("BAD_FIELD", `${where}.greeksModel`);
    return { instrument, ts: new Date(t).toISOString(), bid: val["bid"] ?? null, ask: val["ask"] ?? null, ltp: val["ltp"] ?? null, volume: val["volume"] ?? null, openInterest: val["openInterest"] ?? null, oiChange: val["oiChange"] ?? null, impliedVolatility: val["impliedVolatility"] ?? null, delta: val["delta"] ?? null, gamma: val["gamma"] ?? null, theta: val["theta"] ?? null, vega: val["vega"] ?? null, rho: val["rho"] ?? null, underlyingPrice: val["underlyingPrice"] ?? null, greeksBasis: basis, greeksModel: model };
  }).sort((a, b) => a.instrument.localeCompare(b.instrument) || a.ts.localeCompare(b.ts));
  const times = [...new Set(rows.map((x) => x.ts))].sort(), first = times[0] as string, last = times[times.length - 1] as string;
  if (times.length === 1 && Date.parse(retrievedAt) - Date.parse(first) <= OPTION_LIMITS.currentSnapshotWindowMs) fail("CURRENT_SNAPSHOT_NOT_HISTORY", "every row is one moment, taken when the file was retrieved: that is a current option chain, not a historical record");
  const contentSha256 = sha256(canonicalJson(rows.map((x) => [x.instrument, x.ts, x.bid, x.ask, x.ltp, x.volume, x.openInterest, x.oiChange, x.impliedVolatility, x.delta, x.gamma, x.theta, x.vega, x.rho, x.underlyingPrice, x.greeksBasis, x.greeksModel])));
  return { datasetKey, version, provider, provenance, licenceNote, retrievedAt, contentSha256, rows, instruments: [...new Set(rows.map((x) => x.instrument))], first, last, fieldCoverage: Object.fromEntries(numeric.map((k) => [k, Number(((cover[k] ?? 0) / rows.length).toFixed(4))])) };
}
/** Every option row must name a contract that is in the dated master, be observed while those terms are in force, and not after the contract's expiry. Returns the refusal, or null. */
export function optionContractProblem(p: Pick<PreparedOptions, "rows">, terms: ReadonlyArray<InstrumentTermsRow & { mine?: boolean }>): string | null {
  for (const row of p.rows) { const ymd = new Date(Date.parse(row.ts) + IST_MS).toISOString().slice(0, 10), t = termsAt(terms, row.instrument, ymd); if (!t) return `CONTRACT_NOT_IN_MASTER: ${row.instrument} on ${ymd}`; if (t.kind !== "OPTION") return `NOT_AN_OPTION: ${row.instrument}`; if (t.expiry !== null && ymd > t.expiry) return `OBSERVATION_AFTER_EXPIRY: ${row.instrument}`; }
  return null;
}
