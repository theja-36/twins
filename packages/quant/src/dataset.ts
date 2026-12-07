/**
 * DATASET INTAKE: turns a supplied file of historical bars into one immutable, content-hashed dataset version, or refuses it. NOTHING IS REPAIRED: no bar is interpolated, re-timed, de-duplicated
 * or clipped. A structural defect refuses the whole dataset; a defect that leaves the data usable but incomplete is recorded as a WARNING on the series and makes the dataset's quality WARNINGS
 * (which blocks strategy validation until a clean version is supplied).
 *
 * REFUSED: a time without an explicit UTC offset; bars not strictly ascending (which includes any duplicate time); a non-decimal, non-positive or over-precise price; high < low or open/close
 *          outside the range; a negative volume or open interest; an intraday bar outside the NSE regular session (09:15-15:30 IST) or off the interval grid; a weekend bar; an unsupported
 *          exchange or interval.
 * WARNED:  missing intraday slots inside a session day; weekdays between the first and last bar with no bars at all (a holiday or a gap: the file cannot say which, so it is reported);
 *          a close more than 20% away from the previous close (possible bad tick, split or bonus: prices are NOT adjusted here).
 * Corporate actions: bars are stored exactly as supplied. The supplier states whether prices are raw or already adjusted; that statement is kept with the series.
 */
import { dec, str, type Dec } from "@twins/planning";
import { INTERVALS, IST_MS, QuantError, canonicalJson, sha256 } from "./types";

export const DATASET_FORMAT = "twins-quant-bars-v1";
export const DATASET_LIMITS = { maxSeries: 16, maxBars: 200_000 } as const;
const EXCHANGES = ["NSE", "BSE", "NFO", "BFO"], INSTRUMENT = /^([A-Z]{2,10}):[A-Z0-9 &_.-]{1,60}$/, ISO_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
export interface NormalBar { ts: string; open: string; high: string; low: string; close: string; volume: string | null; openInterest: string | null }
export interface SeriesDescriptor { instrument: string; intervalSeconds: number; bars: number; first: string | null; last: string | null; adjustment: "RAW" | "ADJUSTED_BY_SUPPLIER" | "NOT_STATED"; warnings: Array<{ code: string; count: number; sample: string[] }> }
/** Phase 2 (0089): how the instrument universe was chosen (survivorship). One series is SINGLE_SERIES; several default to UNSTATED unless the file declares the basis. */
export type UniverseBasis = "SINGLE_SERIES" | "POINT_IN_TIME" | "CURRENT_CONSTITUENTS" | "UNSTATED";
export interface PreparedDataset { universe: { basis: UniverseBasis; note: string | null; asOf: string | null }; datasetKey: string; version: string; provider: string; provenance: "REAL" | "DELAYED" | "FIXTURE" | "SIMULATED"; licenceNote: string; retrievedAt: string | null; contentSha256: string; barCount: number; quality: "OK" | "WARNINGS"; series: Array<{ descriptor: SeriesDescriptor; bars: NormalBar[] }> }
const obj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const fail = (code: string, detail?: string): never => { throw new QuantError(code, detail); };
const price = (v: unknown, where: string): Dec => { if (typeof v !== "string" && typeof v !== "number") return fail("BAD_PRICE", where); let d: Dec; try { d = dec(v); } catch { return fail("BAD_PRICE", where); } return d; };
const optional = (v: unknown, where: string): Dec | null => { if (v === undefined || v === null) return null; const d = price(v, where); return d < 0n ? fail("NEGATIVE_QUANTITY", where) : d; };
const plain = (d: Dec): string => str(d, 8).replace(/\.?0+$/, "");

export function prepareDataset(raw: unknown): PreparedDataset {
  const r = obj(raw); if (!r) return fail("NOT_AN_OBJECT");
  if (r["format"] !== DATASET_FORMAT) fail("UNKNOWN_FORMAT");
  const text = (k: string, re: RegExp): string => { const v = r[k]; return typeof v === "string" && re.test(v) ? v : fail("BAD_FIELD", k); };
  const datasetKey = text("datasetKey", /^[a-z0-9][a-z0-9._-]{1,60}$/), version = text("version", /^[A-Za-z0-9][A-Za-z0-9._-]{0,40}$/), provider = text("provider", /^[a-z0-9][a-z0-9._-]{1,40}$/), licenceNote = text("licenceNote", /^[^\u0000-\u001f]{1,400}$/);
  const provenance = r["provenance"]; if (provenance !== "REAL" && provenance !== "DELAYED" && provenance !== "FIXTURE" && provenance !== "SIMULATED") return fail("BAD_FIELD", "provenance");
  const retrievedAt = r["retrievedAt"] === undefined || r["retrievedAt"] === null ? null : typeof r["retrievedAt"] === "string" && ISO_OFFSET.test(r["retrievedAt"]) ? new Date(r["retrievedAt"]).toISOString() : fail("BAD_FIELD", "retrievedAt");
  const list = r["series"]; if (!Array.isArray(list) || list.length < 1 || list.length > DATASET_LIMITS.maxSeries) return fail("BAD_SERIES_COUNT");
  const out: PreparedDataset["series"] = [], seen = new Set<string>(); let total = 0;
  for (const item of list) {
    const s = obj(item); if (!s) return fail("BAD_SERIES");
    const instrument = typeof s["instrument"] === "string" ? s["instrument"] : fail("BAD_INSTRUMENT"), m = INSTRUMENT.exec(instrument); if (!m || !EXCHANGES.includes(m[1] as string)) fail("BAD_INSTRUMENT", instrument.slice(0, 40));
    const interval = s["intervalSeconds"]; if (typeof interval !== "number" || !(INTERVALS as readonly number[]).includes(interval)) return fail("BAD_INTERVAL");
    const key = `${instrument}|${interval}`; if (seen.has(key)) fail("DUPLICATE_SERIES", key); seen.add(key);
    const adj = s["adjustment"] === undefined ? "NOT_STATED" : s["adjustment"] === "RAW" || s["adjustment"] === "ADJUSTED_BY_SUPPLIER" ? s["adjustment"] : fail("BAD_FIELD", "adjustment");
    const bars = s["bars"]; if (!Array.isArray(bars) || bars.length < 1) return fail("NO_BARS", key);
    total += bars.length; if (total > DATASET_LIMITS.maxBars) fail("TOO_MANY_BARS");
    const norm: NormalBar[] = [], gaps: string[] = [], jumps: string[] = [], days = new Set<string>(), intraday = interval < 86400; let prevT = -Infinity, prevC: Dec | null = null, gapCount = 0, jumpCount = 0;
    for (let i = 0; i < bars.length; i++) {
      const b = obj(bars[i]), where = `${key} bar ${i}`; if (!b) return fail("BAD_BAR", where);
      const tRaw = b["t"]; if (typeof tRaw !== "string" || !ISO_OFFSET.test(tRaw)) return fail("TIME_WITHOUT_OFFSET", where);
      const t = Date.parse(tRaw); if (!Number.isFinite(t)) return fail("BAD_BAR_TIME", where);
      if (t <= prevT) fail(t === prevT ? "DUPLICATE_BAR" : "BARS_NOT_ASCENDING", where);
      const ist = new Date(t + IST_MS), dow = ist.getUTCDay(), minute = ist.getUTCHours() * 60 + ist.getUTCMinutes(), ymd = ist.toISOString().slice(0, 10);
      if (dow === 0 || dow === 6) fail("WEEKEND_BAR", where);
      if (intraday) { if (minute < 555 || minute >= 930 || ist.getUTCSeconds() !== 0) fail("OUTSIDE_SESSION", where); if (((minute - 555) * 60) % interval !== 0) fail("OFF_GRID", where); }
      else if (minute !== 0 && minute !== 555) fail("OFF_GRID", where); // a daily bar is stamped at the IST midnight or at the session open
      const O = price(b["o"], where), H = price(b["h"], where), L = price(b["l"], where), C = price(b["c"], where);
      if (L <= 0n || H < L || O < L || O > H || C < L || C > H) fail("BAD_BAR_VALUES", where);
      const V = optional(b["v"], where), OI = optional(b["oi"], where);
      if (intraday && prevT > -Infinity && new Date(prevT + IST_MS).toISOString().slice(0, 10) === ymd && t - prevT > interval * 1000) { gapCount += Math.round((t - prevT) / (interval * 1000)) - 1; if (gaps.length < 5) gaps.push(new Date(prevT).toISOString()); }
      if (prevC !== null) { const diff = C > prevC ? C - prevC : prevC - C; if (diff * 5n > prevC) { jumpCount++; if (jumps.length < 5) jumps.push(new Date(t).toISOString()); } }
      days.add(ymd); prevT = t; prevC = C;
      norm.push({ ts: new Date(t).toISOString(), open: plain(O), high: plain(H), low: plain(L), close: plain(C), volume: V === null ? null : plain(V), openInterest: OI === null ? null : plain(OI) });
    }
    const first = (norm[0] as NormalBar).ts, last = (norm[norm.length - 1] as NormalBar).ts, missingDays: string[] = []; let missing = 0;
    for (let d = Date.parse(`${new Date(Date.parse(first) + IST_MS).toISOString().slice(0, 10)}T00:00:00Z`); d <= Date.parse(last) + IST_MS; d += 86_400_000) { const day = new Date(d), w = day.getUTCDay(), ymd = day.toISOString().slice(0, 10); if (w !== 0 && w !== 6 && !days.has(ymd)) { missing++; if (missingDays.length < 5) missingDays.push(ymd); } }
    const warnings: SeriesDescriptor["warnings"] = [];
    if (gapCount) warnings.push({ code: "MISSING_INTRADAY_BARS", count: gapCount, sample: gaps });
    if (missing) warnings.push({ code: "WEEKDAY_WITHOUT_BARS", count: missing, sample: missingDays });
    if (jumpCount) warnings.push({ code: "LARGE_PRICE_JUMP", count: jumpCount, sample: jumps });
    out.push({ descriptor: { instrument, intervalSeconds: interval, bars: norm.length, first, last, adjustment: adj, warnings }, bars: norm });
  }
  const contentSha256 = sha256(canonicalJson(out.map((s) => ({ instrument: s.descriptor.instrument, intervalSeconds: s.descriptor.intervalSeconds, bars: s.bars.map((b) => [b.ts, b.open, b.high, b.low, b.close, b.volume, b.openInterest]) }))));
  const u = r["universe"] === undefined || r["universe"] === null ? null : obj(r["universe"]) ?? fail("BAD_FIELD", "universe");
  const declared = u?.["basis"]; if (declared !== undefined && declared !== "POINT_IN_TIME" && declared !== "CURRENT_CONSTITUENTS" && declared !== "UNSTATED" && declared !== "SINGLE_SERIES") fail("BAD_FIELD", "universe.basis");
  if (declared === "SINGLE_SERIES" && out.length > 1) fail("BAD_FIELD", "universe.basis");
  const note = u?.["note"] === undefined || u?.["note"] === null ? null : typeof u["note"] === "string" && /^[^\u0000-\u001f]{1,400}$/.test(u["note"]) ? u["note"] : fail("BAD_FIELD", "universe.note");
  const asOf = u?.["asOf"] === undefined || u?.["asOf"] === null ? null : typeof u["asOf"] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(u["asOf"]) ? u["asOf"] : fail("BAD_FIELD", "universe.asOf");
  const universe = { basis: (out.length === 1 && (declared === undefined || declared === "UNSTATED") ? "SINGLE_SERIES" : declared ?? "UNSTATED") as UniverseBasis, note, asOf };
  return { universe, datasetKey, version, provider, provenance, licenceNote, retrievedAt, contentSha256, barCount: total, quality: out.some((s) => s.descriptor.warnings.length) ? "WARNINGS" : "OK", series: out };
}
