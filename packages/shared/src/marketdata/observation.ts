import { compareDecimal, isNegativeDecimal, isZeroDecimal, toDecimal } from "./decimal";

/**
 * R4-E: THE CANONICAL MARKET-DATA OBSERVATION. Every provider observation that TWINS keeps or compares is expressed in this one shape, so identity, timestamps, provenance and quality are
 * never lost between an adapter and a consumer. Rules that hold for every observation:
 *  - values are exact decimal strings (decimal.ts); a value the provider did not supply is `null`, never 0;
 *  - the EXCHANGE timestamp is only what the provider documents as exchange time; a provider-side time with other or undocumented semantics goes to `providerTimestamp`; the local clock is only
 *    ever `ingestedAt` and is never substituted for either;
 *  - `provenance` is what the producing adapter states (LIVE / DELAYED / HISTORICAL / FIXTURE / SIMULATED); nothing is assumed LIVE;
 *  - `quality` is DERIVED here from the issues found: VALID, STALE (too old), UNVERIFIED (no exchange time, so freshness cannot be proven), INVALID (unusable). Only VALID may be served as current.
 * This module is pure: no I/O, no clock other than the `now` passed in.
 */
export const OBSERVATION_TYPES = ["QUOTE", "CANDLE", "OPTION_SNAPSHOT"] as const;
export type ObservationType = (typeof OBSERVATION_TYPES)[number];
export const MD_PROVENANCE = ["LIVE", "DELAYED", "HISTORICAL", "FIXTURE", "SIMULATED"] as const;
export type MdProvenance = (typeof MD_PROVENANCE)[number];
export const MD_QUALITY = ["VALID", "STALE", "UNVERIFIED", "INVALID"] as const;
export type MdQuality = (typeof MD_QUALITY)[number];

export const ISSUE_CODES = [
  "MISSING_FIELD", "INVALID_DECIMAL", "NEGATIVE_PRICE", "ZERO_PRICE", "INVALID_OHLC", "INVALID_TIMESTAMP", "FUTURE_TIMESTAMP", "STALE", "NO_EXCHANGE_TIMESTAMP",
  "INSTRUMENT_MISMATCH", "EXCHANGE_MISMATCH", "UNEXPECTED_CURRENCY", "PARTIAL_RESPONSE", "UNKNOWN_PROVENANCE",
  "DUPLICATE_CANDLE", "CONFLICTING_DUPLICATE", "OUT_OF_ORDER", "MISSING_INTERVAL", "UNALIGNED_CANDLE",
  "OPTION_IDENTITY", "EXPIRED_CONTRACT", "GREEKS_UNLABELLED", "GREEKS_MODEL_INCOMPLETE",
] as const;
export type IssueCode = (typeof ISSUE_CODES)[number];
export interface Issue { code: IssueCode; field?: string; detail?: string }
/** Issues that make an observation unusable. STALE and NO_EXCHANGE_TIMESTAMP downgrade quality but leave the observation intact for reporting. */
const FATAL: ReadonlySet<IssueCode> = new Set<IssueCode>(["MISSING_FIELD", "INVALID_DECIMAL", "NEGATIVE_PRICE", "ZERO_PRICE", "INVALID_OHLC", "INVALID_TIMESTAMP", "FUTURE_TIMESTAMP", "INSTRUMENT_MISMATCH", "EXCHANGE_MISMATCH", "UNEXPECTED_CURRENCY", "UNKNOWN_PROVENANCE", "CONFLICTING_DUPLICATE", "OPTION_IDENTITY", "EXPIRED_CONTRACT", "GREEKS_UNLABELLED", "GREEKS_MODEL_INCOMPLETE"]);

export interface ObservationIdentity {
  provider: string;
  /** The provider's own key for the instrument, exactly as sent and echoed (e.g. Kite "NSE:NIFTY 50", Upstox "NSE_INDEX|Nifty 50"). */
  providerInstrumentId: string;
  /** TWINS's canonical "EXCHANGE:SYMBOL" (upper case). */
  canonicalInstrumentId: string;
  exchange: string; segment: string; symbol: string;
}
export interface ObservationValues { last: string | null; open: string | null; high: string | null; low: string | null; close: string | null; volume: string | null; openInterest: string | null; bid: string | null; ask: string | null }
export interface GreeksBlock {
  /** PROVIDER_REPORTED = supplied by the provider as is; MODEL_DERIVED = computed by a model whose metadata MUST be present; NONE = no Greeks. */
  basis: "PROVIDER_REPORTED" | "MODEL_DERIVED" | "NONE";
  delta: string | null; gamma: string | null; theta: string | null; vega: string | null; iv: string | null;
  model: { name: string; version: string; calculatedAt: string; inputs: Record<string, string | null>; assumptions: string[]; missingInputs: string[] } | null;
}
export interface OptionIdentity { underlying: string; expiry: string; strike: string; optionType: "CE" | "PE"; lotSize: number; instrumentToken: string; exchangeSegment: string }
export interface CanonicalObservation extends ObservationIdentity {
  type: ObservationType;
  values: ObservationValues;
  /** ISO-4217 code; Indian exchange prices are INR. A provider stating anything else is refused (UNEXPECTED_CURRENCY). */
  currency: string;
  /** Candles only: the interval label as requested ("1m", "1d"…). */
  interval: string | null;
  exchangeTimestamp: string | null; providerTimestamp: string | null; ingestedAt: string;
  provenance: MdProvenance; quality: MdQuality; issues: Issue[];
  /** A SAFE reference to the provider response (a request id or a hash), never the response body and never a credential. */
  responseRef: string | null;
  option?: OptionIdentity & { greeks: GreeksBlock };
}

/** What a provider mapper hands in: identity, raw (unvalidated) values, and timestamps ALREADY parsed by that provider's documented rules (ISO string, null = not supplied, "INVALID" = supplied but unparsable). */
export interface RawObservationInput {
  identity: ObservationIdentity;
  type: ObservationType;
  values: Partial<Record<keyof ObservationValues, unknown>>;
  currency: string | null;
  interval?: string | null;
  exchangeTimestamp: string | null | "INVALID";
  providerTimestamp?: string | null | "INVALID";
  provenance: string | undefined;
  responseRef?: string | null;
  /** The identity TWINS ASKED for; the observation must match it. */
  expected: { canonicalInstrumentId: string; exchange: string; providerInstrumentId: string };
  option?: { underlying: unknown; expiry: unknown; strike: unknown; optionType: unknown; lotSize: unknown; instrumentToken: unknown; exchangeSegment: unknown; greeks?: Partial<Omit<GreeksBlock, "basis" | "model">> & { basis?: unknown; model?: GreeksBlock["model"] } };
}
export interface ObservationPolicy { now: Date; maxAgeMs: number; futureSkewMs?: number; requiredValues?: ReadonlyArray<keyof ObservationValues>; currency?: string }

export const CANONICAL_ID = /^[A-Z]{2,10}:[A-Z0-9 &_-]{1,40}$/;
const PRICE_FIELDS: ReadonlyArray<keyof ObservationValues> = ["last", "open", "high", "low", "close", "bid", "ask"];
const COUNT_FIELDS: ReadonlyArray<keyof ObservationValues> = ["volume", "openInterest"];
const isMdProvenance = (v: unknown): v is MdProvenance => typeof v === "string" && (MD_PROVENANCE as readonly string[]).includes(v);
const YMD = /^\d{4}-\d{2}-\d{2}$/;

export function deriveQuality(issues: readonly Issue[]): MdQuality {
  if (issues.some((i) => FATAL.has(i.code))) return "INVALID";
  if (issues.some((i) => i.code === "STALE")) return "STALE";
  if (issues.some((i) => i.code === "NO_EXCHANGE_TIMESTAMP")) return "UNVERIFIED";
  return "VALID";
}

function checkTime(field: "exchangeTimestamp" | "providerTimestamp", v: string | null | "INVALID" | undefined, p: ObservationPolicy, issues: Issue[]): string | null {
  if (v === undefined || v === null) return null;
  if (v === "INVALID") { issues.push({ code: "INVALID_TIMESTAMP", field }); return null; }
  const t = Date.parse(v);
  if (!Number.isFinite(t)) { issues.push({ code: "INVALID_TIMESTAMP", field }); return null; }
  if (t - p.now.getTime() > (p.futureSkewMs ?? 120_000)) issues.push({ code: "FUTURE_TIMESTAMP", field });
  return new Date(t).toISOString();
}

/** Builds and validates ONE observation. Always returns an observation (an invalid one is returned for reporting with quality INVALID and its issues); never throws on provider content. */
export function buildObservation(raw: RawObservationInput, p: ObservationPolicy): CanonicalObservation {
  const issues: Issue[] = [], id = raw.identity;
  if (!CANONICAL_ID.test(id.canonicalInstrumentId) || id.canonicalInstrumentId !== raw.expected.canonicalInstrumentId || id.providerInstrumentId !== raw.expected.providerInstrumentId) issues.push({ code: "INSTRUMENT_MISMATCH", field: "instrument" });
  if (id.exchange !== raw.expected.exchange || !id.canonicalInstrumentId.startsWith(`${raw.expected.exchange}:`)) issues.push({ code: "EXCHANGE_MISMATCH", field: "exchange" });
  const provenance = isMdProvenance(raw.provenance) ? raw.provenance : null;
  if (!provenance) issues.push({ code: "UNKNOWN_PROVENANCE", field: "provenance" });
  const wantCcy = p.currency ?? "INR";
  if (raw.currency !== null && raw.currency !== wantCcy) issues.push({ code: "UNEXPECTED_CURRENCY", field: "currency", detail: String(raw.currency).slice(0, 8) });

  const values: ObservationValues = { last: null, open: null, high: null, low: null, close: null, volume: null, openInterest: null, bid: null, ask: null };
  for (const k of Object.keys(values) as Array<keyof ObservationValues>) {
    const v = raw.values[k];
    if (v === undefined || v === null) continue;
    const d = toDecimal(v);
    if (!d.ok) { issues.push({ code: "INVALID_DECIMAL", field: k, detail: d.reason }); continue; }
    if (isNegativeDecimal(d.value)) { issues.push({ code: "NEGATIVE_PRICE", field: k }); continue; }
    if (PRICE_FIELDS.includes(k) && isZeroDecimal(d.value)) { issues.push({ code: "ZERO_PRICE", field: k }); continue; }
    values[k] = d.value;
  }
  for (const k of p.requiredValues ?? (raw.type === "CANDLE" ? ["open", "high", "low", "close"] : ["last"])) if (raw.values[k] === undefined || raw.values[k] === null) issues.push({ code: "MISSING_FIELD", field: k });
  const { open, high, low, close } = values;
  if (high !== null && low !== null && compareDecimal(high, low) < 0) issues.push({ code: "INVALID_OHLC", detail: "high<low" });
  for (const [k, v] of [["open", open], ["close", close]] as const) if (v !== null && ((high !== null && compareDecimal(v, high) > 0) || (low !== null && compareDecimal(v, low) < 0))) issues.push({ code: "INVALID_OHLC", detail: `${k} outside high/low` });
  void COUNT_FIELDS;

  const exchangeTimestamp = checkTime("exchangeTimestamp", raw.exchangeTimestamp, p, issues);
  const providerTimestamp = checkTime("providerTimestamp", raw.providerTimestamp, p, issues);
  if (raw.exchangeTimestamp === null) issues.push({ code: "NO_EXCHANGE_TIMESTAMP", field: "exchangeTimestamp" });
  else if (exchangeTimestamp !== null && raw.type !== "CANDLE" && p.now.getTime() - Date.parse(exchangeTimestamp) > p.maxAgeMs) issues.push({ code: "STALE", field: "exchangeTimestamp", detail: `${Math.floor((p.now.getTime() - Date.parse(exchangeTimestamp)) / 1000)}s` });

  let option: CanonicalObservation["option"];
  if (raw.type === "OPTION_SNAPSHOT") option = checkOption(raw, p, issues);

  return { ...id, type: raw.type, values, currency: raw.currency ?? wantCcy, interval: raw.interval ?? null, exchangeTimestamp, providerTimestamp, ingestedAt: p.now.toISOString(), provenance: provenance ?? "SIMULATED", quality: deriveQuality(issues), issues, responseRef: raw.responseRef ?? null, ...(option ? { option } : {}) };
}

/** Option contract identity and Greeks labelling (R4-F). A contract must name its underlying, a valid expiry not in the past, a positive strike, CE/PE, a positive integer lot size, a token and a segment. Greeks are
 * either PROVIDER_REPORTED, NONE, or MODEL_DERIVED WITH complete model metadata: unlabelled Greeks, or model Greeks without their model, inputs, version and calculation time, make the snapshot INVALID. */
function checkOption(raw: RawObservationInput, p: ObservationPolicy, issues: Issue[]): CanonicalObservation["option"] {
  const o = raw.option;
  if (!o) { issues.push({ code: "OPTION_IDENTITY", detail: "no contract identity" }); return undefined; }
  const bad = (field: string) => issues.push({ code: "OPTION_IDENTITY", field });
  const underlying = typeof o.underlying === "string" && /^[A-Z0-9 &_-]{1,40}$/.test(o.underlying) ? o.underlying : (bad("underlying"), "");
  const expiry = typeof o.expiry === "string" && YMD.test(o.expiry) && Number.isFinite(Date.parse(`${o.expiry}T00:00:00Z`)) ? o.expiry : (bad("expiry"), "");
  if (expiry && expiry < new Date(p.now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10)) issues.push({ code: "EXPIRED_CONTRACT", field: "expiry" });
  const s = toDecimal(o.strike), strike = s.ok && !isNegativeDecimal(s.value) && !isZeroDecimal(s.value) ? s.value : (bad("strike"), "");
  const optionType = o.optionType === "CE" || o.optionType === "PE" ? o.optionType : (bad("optionType"), "CE");
  const lotSize = typeof o.lotSize === "number" && Number.isInteger(o.lotSize) && o.lotSize > 0 ? o.lotSize : (bad("lotSize"), 0);
  const instrumentToken = typeof o.instrumentToken === "string" && /^[A-Za-z0-9_|:-]{1,40}$/.test(o.instrumentToken) ? o.instrumentToken : (bad("instrumentToken"), "");
  const exchangeSegment = typeof o.exchangeSegment === "string" && /^[A-Z_]{2,12}$/.test(o.exchangeSegment) ? o.exchangeSegment : (bad("exchangeSegment"), "");
  const g = o.greeks ?? {}, greekVal = (v: unknown): string | null => { if (v === undefined || v === null) return null; const d = toDecimal(v); return d.ok ? d.value : null; };
  const numbers = { delta: greekVal(g.delta), gamma: greekVal(g.gamma), theta: greekVal(g.theta), vega: greekVal(g.vega), iv: greekVal(g.iv) };
  const anyGreek = Object.values(numbers).some((v) => v !== null);
  let basis: GreeksBlock["basis"] = "NONE", model: GreeksBlock["model"] = null;
  if (g.basis === "PROVIDER_REPORTED") basis = "PROVIDER_REPORTED";
  else if (g.basis === "MODEL_DERIVED") {
    basis = "MODEL_DERIVED"; model = g.model ?? null;
    const complete = !!model && /^[A-Za-z0-9 ._-]{1,60}$/.test(model.name) && /^[A-Za-z0-9._-]{1,30}$/.test(model.version) && Number.isFinite(Date.parse(model.calculatedAt)) && Object.keys(model.inputs).length > 0 && Array.isArray(model.assumptions) && Array.isArray(model.missingInputs);
    if (!complete) issues.push({ code: "GREEKS_MODEL_INCOMPLETE", field: "greeks.model" });
    else if (model && model.missingInputs.length > 0) issues.push({ code: "GREEKS_MODEL_INCOMPLETE", field: "greeks.model", detail: "computed from incomplete inputs" });
  } else if (anyGreek) issues.push({ code: "GREEKS_UNLABELLED", field: "greeks" });
  return { underlying, expiry, strike, optionType, lotSize, instrumentToken, exchangeSegment, greeks: { basis, ...numbers, model } };
}

/** A batch response is PARTIAL when any requested key is absent: reported as an issue on the batch, never filled in. */
export function batchCompleteness(requested: readonly string[], returned: readonly string[]): { complete: boolean; missing: string[]; unexpected: string[] } {
  const got = new Set(returned), want = new Set(requested);
  const missing = requested.filter((k) => !got.has(k)), unexpected = returned.filter((k) => !want.has(k));
  return { complete: missing.length === 0, missing, unexpected };
}
