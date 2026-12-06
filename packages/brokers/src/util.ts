import { createHash } from "node:crypto";
import { BrokerOutcomeUnknown, BrokerRejection } from "@twins/execution";
import { BrokerTransportLocked, type BrokerHttp, type BrokerHttpRequest, type BrokerHttpResponse } from "./http";
import { BrokerReadFailed, BrokerSessionInvalid } from "./types";

export const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
export const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
export const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
export const parseJson = (s: string): unknown => { try { return JSON.parse(s) as unknown; } catch { return undefined; } };
export const sha256hex = (s: string): string => createHash("sha256").update(s).digest("hex");
export const code = (v: unknown, fallback: string): string => { const s = typeof v === "string" || typeof v === "number" ? String(v) : ""; const c = s.replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 60); return c || fallback; };
/** Decimal string of a positive price for a request body (exact, never exponent notation for normal prices). */
export const px = (n: number | null | undefined): string => { if (n === null || n === undefined || !Number.isFinite(n) || n <= 0) throw new BrokerRejection("INVALID_PRICE"); return String(n); };

/** IST is UTC+05:30 with no daylight saving. The next occurrence of hh:mm IST strictly after `now` (brokers expire sessions at a fixed IST time). */
export function nextIstTime(now: Date, hh: number, mm: number): Date {
  const istMs = now.getTime() + 330 * 60_000, d = new Date(istMs);
  const candidate = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hh, mm, 0) - 330 * 60_000;
  return new Date(candidate > now.getTime() ? candidate : candidate + 86_400_000);
}
const MON: Record<string, number> = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
/** "DD/MM/YYYY HH:mm:ss", "YYYY-MM-DD HH:mm:ss" or "DD-Mon-YYYY HH:mm:ss" in IST -> ISO. ISO strings and epoch milliseconds pass through. null when unreadable. */
export function istToIso(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 1e12) return new Date(v).toISOString();
  if (typeof v !== "string" || !v.trim()) return null;
  const s = v.trim();
  if (/^\d{13}$/.test(s)) return new Date(Number(s)).toISOString();
  if (/T.*(Z|[+-]\d{2}:?\d{2})$/.test(s)) { const t = Date.parse(s); return Number.isNaN(t) ? null : new Date(t).toISOString(); }
  let y: number, mo: number, d: number, rest: string;
  let m = /^(\d{2})\/(\d{2})\/(\d{4})[ T]?(.*)$/.exec(s);
  if (m) { d = Number(m[1]); mo = Number(m[2]) - 1; y = Number(m[3]); rest = m[4] ?? ""; }
  else if ((m = /^(\d{4})-(\d{2})-(\d{2})[ T]?(.*)$/.exec(s))) { y = Number(m[1]); mo = Number(m[2]) - 1; d = Number(m[3]); rest = m[4] ?? ""; }
  else if ((m = /^(\d{2})-([A-Za-z]{3})-(\d{4})[ T]?(.*)$/.exec(s))) { d = Number(m[1]); const k = MON[(m[2] ?? "").toUpperCase()]; if (k === undefined) return null; mo = k; y = Number(m[3]); rest = m[4] ?? ""; }
  else return null;
  const t = /^(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/.exec(rest.trim() || "00:00:00"); if (!t) return null;
  const ms = Date.UTC(y, mo, d, Number(t[1]), Number(t[2]), Number(t[3] ?? 0)) - 330 * 60_000;
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** What a broker's error body says, reduced to a short code and whether it means "your session is not valid". */
export interface ErrorReading { code: string; session: boolean; retryable: boolean }
export type ErrorReader = (status: number, body: unknown) => ErrorReading;

/** Sends one request and returns its parsed JSON body for a 2xx. Classifies everything else for a READ (or AUTH): session problems vs other failures. */
export async function readCall(http: BrokerHttp, r: BrokerHttpRequest, reader: ErrorReader): Promise<unknown> {
  let res: BrokerHttpResponse;
  try { res = await http.send(r); } catch (e) { if (e instanceof BrokerTransportLocked) throw new BrokerReadFailed("TRANSPORT_LOCKED"); throw new BrokerReadFailed("NETWORK"); }
  const body = parseJson(res.body);
  if (res.status >= 200 && res.status < 300 && body !== undefined) return body;
  if (res.status >= 200 && res.status < 300) throw new BrokerReadFailed("MALFORMED_RESPONSE");
  const e = reader(res.status, body);
  if (e.session || res.status === 401) throw new BrokerSessionInvalid(e.code);
  throw new BrokerReadFailed(e.code);
}

/**
 * Sends one ORDER write. The classification every adapter shares (the safety rule of the live engine):
 *   - the transport is locked (master switch off)           -> REJECTION "LIVE_ORDER_TRANSPORT_LOCKED" (nothing was sent);
 *   - a network failure or timeout                          -> OUTCOME UNKNOWN (the request may have arrived);
 *   - 5xx, or an error the broker marks as server-side      -> OUTCOME UNKNOWN;
 *   - 2xx whose body cannot be read                         -> OUTCOME UNKNOWN (the order may exist);
 *   - 429                                                   -> REJECTION "RATE_LIMITED";
 *   - 401 / session error                                   -> REJECTION "SESSION_INVALID";
 *   - any other 4xx                                         -> REJECTION with the broker's code.
 * Returns the parsed body of a 2xx; the caller still checks the broker's own success flag.
 */
export async function orderCall(http: BrokerHttp, r: BrokerHttpRequest, reader: ErrorReader): Promise<unknown> {
  let res: BrokerHttpResponse;
  try { res = await http.send(r); } catch (e) { if (e instanceof BrokerTransportLocked) throw new BrokerRejection("LIVE_ORDER_TRANSPORT_LOCKED"); throw new BrokerOutcomeUnknown("NETWORK"); }
  const body = parseJson(res.body);
  if (res.status >= 200 && res.status < 300) { if (body === undefined) throw new BrokerOutcomeUnknown("MALFORMED_SUCCESS"); return body; }
  if (res.status >= 500) throw new BrokerOutcomeUnknown(`HTTP_${res.status}`);
  const e = reader(res.status, body);
  if (e.retryable) throw new BrokerOutcomeUnknown(e.code);
  if (res.status === 429) throw new BrokerRejection("RATE_LIMITED");
  if (e.session || res.status === 401) throw new BrokerRejection("SESSION_INVALID");
  throw new BrokerRejection(e.code);
}

/** A tiny CSV reader (RFC 4180 quotes) for instrument masters. Returns header-keyed rows. */
export function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = []; let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (q) { if (ch === "\"") { if (text[i + 1] === "\"") { cell += "\""; i++; } else q = false; } else cell += ch; continue; }
    if (ch === "\"") q = true; else if (ch === ",") { row.push(cell); cell = ""; } else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift()?.map((h) => h.trim()) ?? [];
  return rows.filter((r) => r.length > 1 || (r[0] ?? "") !== "").map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? "").trim()])));
}
/** Decimal string of a tick (no exponent; trailing zeros trimmed). */
export const tickString = (n: number | null): string | null => { if (n === null || !Number.isFinite(n) || n <= 0) return null; const s = n.toFixed(6).replace(/0+$/, "").replace(/\.$/, ""); return s; };
