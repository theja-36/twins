import { readBoundedText } from "@twins/shared";
import type { ErrorCode, ProviderAdapter, ProviderManifest, TestContext, TestResult } from "../contract.js";

/**
 * FRED adapter (Stage 10.5), written against the official FRED API pages fetched for this stage (https://fred.stlouisfed.org/docs/api/fred/): `series/observations` (api_key = 32 lowercase letters/digits, file_type=json, series_id,
 * limit 1..100000, offset, sort_order asc|desc, observation_start/end, units, output_type 1..4, realtime_start/realtime_end defaulting to today; each observation is `{realtime_start, realtime_end, date, value}` with `value` a STRING),
 * `series/search` (search_text, search_type full_text|series_id, limit 1..1000, offset, order_by; `seriess[]` with id, title, frequency, units, seasonal_adjustment, observation_start, observation_end, last_updated, popularity),
 * errors `{error_code, error_message}` with HTTP 400/404/423/429/500 (a bad key is 400 "not registered"; 429 above 120 requests per minute). The fetched observation page does NOT say how a missing value is written; FRED's long-standing
 * convention is "." and the repo's existing client already treats it that way, so ANY value that is not a finite number is treated as MISSING and is never invented, interpolated or defaulted.
 * The host is fixed; the key travels only in the query string of requests this file builds and is never placed in an error, a result or a log.
 */
export const FRED_MANIFEST: ProviderManifest = {
  id: "fred-macro", version: "1", name: "FRED economic data (St. Louis Fed)", category: "ECONOMIC_DATA", classification: "OFFICIAL_API", hubSupport: "FULL", authMethod: "API_KEY", docUrl: "https://fred.stlouisfed.org/docs/api/fred/",
  summary: "Macro and market series from the Federal Reserve Bank of St. Louis. Observations enter the existing macro evidence table with their own reference date, never TWINS's clock; values FRED marks missing are never filled in.",
  fields: [
    { key: "label", label: "Connection label", type: "string", required: true, secret: false, pattern: "[A-Za-z0-9 _.-]{1,60}", maxLength: 60, help: "A name for this connection." },
    { key: "series", label: "Tracked series (comma-separated ids)", type: "string", required: true, secret: false, pattern: "[A-Z0-9_]{2,30}(,[A-Z0-9_]{2,30}){0,9}", maxLength: 340, help: "Up to 10 FRED series ids, for example DEXINUS,DGS10. Use the catalogue search to find ids." },
    { key: "region", label: "Region tag", type: "string", required: true, secret: false, pattern: "[A-Z]{2,4}", maxLength: 4, help: "Stored with each observation, for example US or IN." },
    { key: "api_key", label: "FRED API key", type: "string", required: true, secret: true, maxLength: 32, pattern: "[a-z0-9]{32}", hint: "LAST4", help: "Request a free key in your FRED account. Stored encrypted; never shown again." },
  ],
  capabilities: ["API_KEY", "TEST_CONNECTION", "DISCONNECT", "CREDENTIAL_ROTATION", "POLLING"],
  licensingNote: "Free with an API key. FRED series carry their own source copyright notices (see each series' notes); cite FRED and the original source.",
};

const HOST = "https://api.stlouisfed.org/fred";
export const FRED_KEY = /^[a-z0-9]{32}$/;
export const SERIES_ID = /^[A-Z0-9_]{2,30}$/;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
export type FredFailure = { ok: false; code: ErrorCode; status: number | null };
export type FredOk<T> = { ok: true; value: T };
export interface FredSeriesMeta { id: string; title: string; frequency: string; units: string; seasonalAdjustment: string | null; observationStart: string | null; observationEnd: string | null; lastUpdated: string | null; popularity: number | null }
export interface FredObs { date: string; value: number | null; /** the vintage window FRED reports for this value: NOT a publication date */ realtimeStart: string | null; realtimeEnd: string | null }
export interface FredOptions { apiKey: string; signal?: AbortSignal; fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>; maxAttempts?: number }
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const day = (v: unknown): string | null => (typeof v === "string" && YMD.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`)) ? v : null);
const stamp = (v: unknown): string | null => { if (typeof v !== "string") return null; const t = Date.parse(v.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00")); return Number.isFinite(t) ? new Date(t).toISOString() : null; };

export function createFredApi(o: FredOptions) {
  if (!FRED_KEY.test(o.apiKey)) throw new Error("FRED API key has an unexpected shape");
  const doFetch = o.fetch ?? fetch, sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))), attempts = Math.min(Math.max(o.maxAttempts ?? 2, 1), 3);
  async function get(path: string, q: Record<string, string | number>): Promise<FredOk<Record<string, unknown>> | FredFailure> {
    const url = `${HOST}/${path}?${new URLSearchParams([...Object.entries(q).map(([k, v]): [string, string] => [k, String(v)]), ["api_key", o.apiKey], ["file_type", "json"]]).toString()}`;
    let last: FredFailure = { ok: false, code: "NETWORK", status: null };
    for (let a = 1; a <= attempts; a++) {
      let res: Response;
      try { res = await doFetch(url, { method: "GET", headers: { accept: "application/json" }, redirect: "error", ...(o.signal ? { signal: o.signal } : {}) }); }
      catch (e) { last = { ok: false, code: o.signal?.aborted || (e as { name?: string })?.name === "AbortError" ? "TIMEOUT" : "NETWORK", status: null }; if (last.code === "TIMEOUT" || a === attempts) return last; await sleep(250 * 2 ** (a - 1)); continue; }
      const s = res.status;
      if (s === 429 || s >= 500 || s === 423) { last = { ok: false, code: s === 429 ? "RATE_LIMITED" : "SERVER_ERROR", status: s }; if (a === attempts) return last; const ra = Number(res.headers.get("retry-after")); await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 5000) : 500 * 2 ** (a - 1)); continue; }
      const b = await readBoundedText(res, 8_000_000); if (!b.ok) return { ok: false, code: b.reason === "too_large" ? "BAD_RESPONSE" : "NETWORK", status: s }; // R4: bounded while reading
      const text = b.text;
      let j: Record<string, unknown> | null; try { j = rec(JSON.parse(text)); } catch { return { ok: false, code: "BAD_RESPONSE", status: s }; }
      if (s === 400 || s === 404) { const m = String(j?.["error_message"] ?? "").toLowerCase(); return { ok: false, code: s === 400 && /api_key/.test(m) ? "AUTH_FAILED" : s === 404 ? "NOT_SUPPORTED" : "BAD_RESPONSE", status: s }; }
      if (s < 200 || s >= 300 || !j || j["error_code"] !== undefined) return { ok: false, code: "BAD_RESPONSE", status: s };
      return { ok: true, value: j };
    }
    return last;
  }
  const meta = (x: unknown): FredSeriesMeta | null => { const r = rec(x), id = str(r?.["id"]); if (!r || !id || !SERIES_ID.test(id)) return null; return { id, title: (str(r["title"]) ?? id).slice(0, 300), frequency: (str(r["frequency"]) ?? "").slice(0, 60), units: (str(r["units"]) ?? "").slice(0, 120), seasonalAdjustment: str(r["seasonal_adjustment"]), observationStart: day(r["observation_start"]), observationEnd: day(r["observation_end"]), lastUpdated: stamp(r["last_updated"]), popularity: typeof r["popularity"] === "number" ? r["popularity"] : null }; };
  return {
    async series(id: string): Promise<FredOk<FredSeriesMeta> | FredFailure> {
      if (!SERIES_ID.test(id)) return { ok: false, code: "BAD_RESPONSE", status: null };
      const r = await get("series", { series_id: id }); if (!r.ok) return r; const list = r.value["seriess"]; const m = Array.isArray(list) ? meta(list[0]) : null;
      return m && m.id === id ? { ok: true, value: m } : { ok: false, code: "BAD_RESPONSE", status: null };
    },
    async search(text: string, limit: number, offset = 0): Promise<FredOk<{ total: number | null; series: FredSeriesMeta[] }> | FredFailure> {
      if (text.trim().length < 2 || text.length > 100 || /[\u0000-\u001f]/.test(text) || limit < 1 || limit > 50 || offset < 0 || offset > 10_000) return { ok: false, code: "BAD_RESPONSE", status: null };
      const r = await get("series/search", { search_text: text.trim(), search_type: "full_text", limit, offset, order_by: "popularity", sort_order: "desc" }); if (!r.ok) return r;
      const list = r.value["seriess"]; if (!Array.isArray(list)) return { ok: false, code: "BAD_RESPONSE", status: null };
      return { ok: true, value: { total: typeof r.value["count"] === "number" ? r.value["count"] : null, series: list.flatMap((x) => { const m = meta(x); return m ? [m] : []; }) } };
    },
    /** Latest observations first. Values that are not finite numbers (FRED's "." included) are returned as `value: null` (MISSING): the caller keeps the gap visible and never fills it. `vintage: true` requests output_type 4 (initial release only). */
    async observations(id: string, opts: { limit: number; observationStart?: string; vintage?: boolean }): Promise<FredOk<{ observations: FredObs[]; total: number | null }> | FredFailure> {
      if (!SERIES_ID.test(id) || opts.limit < 1 || opts.limit > 1000 || (opts.observationStart !== undefined && !day(opts.observationStart))) return { ok: false, code: "BAD_RESPONSE", status: null };
      const r = await get("series/observations", { series_id: id, sort_order: "desc", limit: opts.limit, ...(opts.observationStart ? { observation_start: opts.observationStart } : {}), ...(opts.vintage ? { output_type: 4 } : {}) }); if (!r.ok) return r;
      const list = r.value["observations"]; if (!Array.isArray(list)) return { ok: false, code: "BAD_RESPONSE", status: null };
      const out: FredObs[] = [];
      for (const x of list) { const q = rec(x), d = day(q?.["date"]); if (!q || !d) continue; const v = typeof q["value"] === "string" && /^-?\d+(\.\d+)?$/.test(q["value"].trim()) ? Number(q["value"]) : null; out.push({ date: d, value: v !== null && Number.isFinite(v) ? v : null, realtimeStart: day(q["realtime_start"]), realtimeEnd: day(q["realtime_end"]) }); }
      return { ok: true, value: { observations: out, total: typeof r.value["count"] === "number" ? r.value["count"] : null } };
    },
  };
}

/** Freshness is judged on the OBSERVATION date (the reference period), not on a release date FRED did not supply here. A value for the latest period normally appears after its period ends, so each frequency gets a tolerance. */
export type Freshness = "FRESH" | "DELAYED" | "STALE" | "UNKNOWN";
const TOL: Array<[RegExp, number]> = [[/^daily/i, 5], [/^weekly/i, 12], [/^biweekly/i, 24], [/^monthly/i, 50], [/^quarterly/i, 130], [/^semiannual/i, 210], [/^annual/i, 420]];
export function classifyFreshness(frequency: string, latestObservation: string | null, now: Date): { state: Freshness; ageDays: number | null; toleranceDays: number | null } {
  const tol = TOL.find(([re]) => re.test(frequency.trim()))?.[1] ?? null;
  if (!latestObservation || !YMD.test(latestObservation)) return { state: "UNKNOWN", ageDays: null, toleranceDays: tol };
  const age = Math.floor((now.getTime() - Date.parse(`${latestObservation}T00:00:00Z`)) / 86_400_000);
  if (age < -1) return { state: "UNKNOWN", ageDays: age, toleranceDays: tol }; // an observation dated in the future is not trusted
  if (tol === null) return { state: "UNKNOWN", ageDays: age, toleranceDays: null };
  return { state: age <= tol ? "FRESH" : age <= tol * 2 ? "DELAYED" : "STALE", ageDays: age, toleranceDays: tol };
}

export function createFredAdapter(opts: { fetch?: typeof fetch } = {}): ProviderAdapter {
  return {
    manifest: FRED_MANIFEST,
    async test(ctx: TestContext): Promise<TestResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0, key = ctx.secret["api_key"];
      if (!key || !FRED_KEY.test(key)) return { ok: false, errorCode: "AUTH_FAILED", latencyMs: ms(), authenticated: false, receivingData: null };
      const ids = String(ctx.config["series"] ?? "").split(",").map((s) => s.trim()).filter((s) => SERIES_ID.test(s)), id = ids[0] ?? "GDP";
      const api = createFredApi({ apiKey: key, signal: ctx.signal, maxAttempts: 1, ...(opts.fetch ? { fetch: opts.fetch } : {}) }), r = await api.observations(id, { limit: 1 });
      if (!r.ok) return { ok: false, errorCode: r.code, latencyMs: ms(), authenticated: false, receivingData: null };
      return { ok: true, errorCode: null, latencyMs: ms(), authenticated: true, receivingData: r.value.observations.some((o) => o.value !== null) };
    },
  };
}
