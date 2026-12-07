import { chmodSync, closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { KITE_ENV } from "./config";
import { loadKitePlan } from "./plans";
import type { TokenStatus } from "./tokenStore";

/**
 * The Kite provider's RUNTIME STATUS (Stage 10.1): what the connection is doing, in fixed codes. Two parts, both free of secrets:
 *  - `assessKiteReadiness`: a pure, OFFLINE check of exactly what is missing before a connection can even be attempted (credentials by variable NAME, daily token, plan). It makes no request.
 *  - `KiteRuntimeRecorder`: folds the feed's own log events (the same events the ticker script already emits) into one small status document, written atomically. It records connection state, the last error CODE, rate-limit
 *    sightings, the instrument-master load and the last published generation. It never records a price, a token, a header or any server text: quotes are read from the published snapshots, which carry their own timestamps.
 */
export const RUNTIME_FORMAT = "twins-provider-runtime-v1";
export const READINESS_STATES = ["CREDENTIALS_MISSING", "TOKEN_MISSING", "TOKEN_UNSAFE", "TOKEN_EXPIRED", "PLAN_RESTRICTED", "READY_UNVERIFIED"] as const;
export type ReadinessState = (typeof READINESS_STATES)[number];
export const CONNECTION_STATES = [...READINESS_STATES, "AUTH_FAILED", "CONNECTED", "DEGRADED", "STOPPED"] as const;
export type ConnectionState = (typeof CONNECTION_STATES)[number];

export interface KiteReadiness { state: ReadinessState; /** true only when nothing is missing; it says NOTHING about whether the provider accepts the credentials. */ ready: boolean; missing: string[]; plan: "personal" | "connect" | "invalid" }
export function assessKiteReadiness(i: { env: Record<string, string | undefined>; token: TokenStatus }): KiteReadiness {
  const env = i.env, missing: string[] = [];
  const key = !!env[KITE_ENV.apiKey] && /^[A-Za-z0-9]{8,40}$/.test(env[KITE_ENV.apiKey] as string), secret = !!env[KITE_ENV.apiSecret] && /^[A-Za-z0-9]{8,40}$/.test(env[KITE_ENV.apiSecret] as string);
  let plan: KiteReadiness["plan"];
  try { plan = loadKitePlan(env); } catch { plan = "invalid"; }
  if (!key) missing.push(`${KITE_ENV.apiKey} (the Kite Connect app's API key)`);
  if (!secret) missing.push(`${KITE_ENV.apiSecret} (needed for the daily token exchange)`);
  let state: ReadinessState = key && secret ? "READY_UNVERIFIED" : "CREDENTIALS_MISSING";
  if (!i.token.present) {
    missing.push(i.token.reason === "unsafe_permissions" ? "token file permissions (the token file must be mode 0600 and owned by this user)" : "a daily access token (complete the Kite login with scripts/ops/kite-login.ts; the owner does this in a browser)");
    if (state === "READY_UNVERIFIED") state = i.token.reason === "unsafe_permissions" ? "TOKEN_UNSAFE" : "TOKEN_MISSING";
  } else if (i.token.advisoryExpired) {
    missing.push("a new daily access token (the stored one is past its advisory expiry, around 06:00 IST)");
    if (state === "READY_UNVERIFIED") state = "TOKEN_EXPIRED";
  }
  if (plan !== "connect") {
    missing.push(plan === "invalid" ? "TWINS_KITE_PLAN must be personal or connect" : "TWINS_KITE_PLAN=connect with a Kite Connect subscription (market data, streaming and historical candles are not part of the free Personal plan, per the vendor page read 2026-10-31)");
    if (state === "READY_UNVERIFIED") state = "PLAN_RESTRICTED";
  }
  return { state, ready: missing.length === 0, missing, plan };
}

export interface RuntimeDoc {
  format: typeof RUNTIME_FORMAT; provider: "kite"; updatedAt: string; state: ConnectionState; missing: string[]; plan: "personal" | "connect" | "invalid" | null;
  lastSuccessAt: string | null; lastErrorCode: string | null; lastErrorAt: string | null; consecutiveFailures: number;
  rateLimit: { lastSeenAt: string | null; count: number };
  instrumentMaster: { loadedAt: string | null; instruments: number | null; indices: number | null };
  ticker: { state: string | null; ticksAccepted: number | null };
  generation: { lastPublished: string | null; lastPublishedAt: string | null; kinds: string[]; lastNotPublishedReason: string | null };
}
const CODE = /^[A-Za-z0-9_.:-]{1,60}$/;
const fixed = (v: unknown, d: string | null = null): string | null => (typeof v === "string" && CODE.test(v) ? v : d);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
export const emptyRuntime = (now: Date, r: KiteReadiness | null = null): RuntimeDoc => ({
  format: RUNTIME_FORMAT, provider: "kite", updatedAt: now.toISOString(), state: r ? r.state : "STOPPED", missing: r ? r.missing : [], plan: r ? r.plan : null,
  lastSuccessAt: null, lastErrorCode: null, lastErrorAt: null, consecutiveFailures: 0, rateLimit: { lastSeenAt: null, count: 0 },
  instrumentMaster: { loadedAt: null, instruments: null, indices: null }, ticker: { state: null, ticksAccepted: null }, generation: { lastPublished: null, lastPublishedAt: null, kinds: [], lastNotPublishedReason: null },
});

export class KiteRuntimeRecorder {
  private doc: RuntimeDoc;
  constructor(private readonly now: () => Date, private readonly write: (d: RuntimeDoc) => void, initial?: RuntimeDoc) { this.doc = initial ?? emptyRuntime(now()); }
  get current(): RuntimeDoc { return this.doc; }
  private fail(code: string): void { const t = this.now().toISOString(); this.doc.lastErrorCode = code; this.doc.lastErrorAt = t; this.doc.consecutiveFailures += 1; if (code === "RATE_LIMITED") { this.doc.rateLimit.lastSeenAt = t; this.doc.rateLimit.count += 1; } if (this.doc.state !== "AUTH_FAILED" && this.doc.state !== "PLAN_RESTRICTED") this.doc.state = "DEGRADED"; }
  /** Folds one feed log event into the status. Unknown events are ignored; field values are accepted only as fixed codes or small integers. */
  handle(event: string, f: Record<string, unknown> = {}): void {
    const t = this.now().toISOString(); const d = this.doc;
    switch (event) {
      case "kite.feed.day_prepared": d.instrumentMaster = { loadedAt: t, instruments: num(f["instruments"]), indices: num(f["indices"]) }; d.state = d.state === "AUTH_FAILED" ? d.state : "CONNECTED"; break;
      case "kite.feed.published": d.state = "CONNECTED"; d.lastSuccessAt = t; d.consecutiveFailures = 0; d.generation = { lastPublished: fixed(f["generation"]), lastPublishedAt: t, kinds: Array.isArray(f["kinds"]) ? (f["kinds"] as unknown[]).map((k) => fixed(k)).filter((k): k is string => k !== null).slice(0, 20) : [], lastNotPublishedReason: null }; break;
      case "kite.feed.not_published": d.generation.lastNotPublishedReason = fixed(f["reason"], "unknown"); this.fail(`NOT_PUBLISHED_${(fixed(f["reason"], "UNKNOWN") as string).toUpperCase()}`.slice(0, 60)); break;
      case "kite.feed.cycle_failed": this.fail(fixed(f["code"], "ERROR") as string); break;
      case "kite.session.invalidated": { // a reason that is a LOCAL token problem is not the server rejecting the session
        const local: Record<string, ConnectionState> = { missing: "TOKEN_MISSING", unreadable: "TOKEN_MISSING", token_for_another_key: "TOKEN_MISSING", unsafe_permissions: "TOKEN_UNSAFE", token_expired: "TOKEN_EXPIRED" }, r = fixed(f["reason"], "") as string;
        d.state = local[r] ?? "AUTH_FAILED"; d.lastErrorCode = local[r] ? `TOKEN_${r.toUpperCase()}`.slice(0, 60) : "SESSION_INVALID"; d.lastErrorAt = t; d.consecutiveFailures += 1; break; }
      case "kite.feed.plan_restricted": d.state = "PLAN_RESTRICTED"; d.lastErrorCode = "PLAN_RESTRICTED"; d.lastErrorAt = t; break;
      case "ticker.state": d.ticker.state = fixed(f["state"]); if (f["state"] === "auth_failed") { d.state = "AUTH_FAILED"; d.lastErrorCode = "AUTH_FAILED"; d.lastErrorAt = t; } break;
      case "ticker.connect_failed": this.fail("TICKER_CONNECT_FAILED"); break;
      case "ticker.server_error": this.fail("TICKER_SERVER_ERROR"); break;
      case "ticker.ticks_accepted": d.ticker.ticksAccepted = num(f["count"]); break;
      case "kite.feed.window_closed": case "ticker.stopped": if (d.state === "CONNECTED") d.state = "STOPPED"; break;
      default: return;
    }
    d.updatedAt = t; this.write(d);
  }
}

// ── file io ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Atomic (temp file, fsync, rename), mode 0600, regular files only: a reader sees the old or the new document, never a partial one. */
export function writeRuntimeStatus(path: string, doc: RuntimeDoc): void {
  if (!path.startsWith("/")) throw new Error("runtime status path must be absolute");
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`, fd = openSync(tmp, "w", 0o600);
  try { const buf = Buffer.from(`${JSON.stringify(doc, null, 2)}\n`); let off = 0; while (off < buf.length) off += writeSync(fd, buf, off, buf.length - off); fsyncSync(fd); } catch (e) { closeSync(fd); rmSync(tmp, { force: true }); throw e; }
  closeSync(fd); chmodSync(tmp, 0o600); renameSync(tmp, path);
}
/** Strict, bounded read: anything that is not a well-formed document is null (the status then says so; nothing is guessed). */
export function readRuntimeStatus(path: string): RuntimeDoc | null {
  try {
    const st = lstatSync(path); if (!st.isFile() || st.size === 0 || st.size > 100_000) return null;
    const o = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    if (o["format"] !== RUNTIME_FORMAT || o["provider"] !== "kite" || !(CONNECTION_STATES as readonly unknown[]).includes(o["state"]) || typeof o["updatedAt"] !== "string" || Number.isNaN(Date.parse(o["updatedAt"] as string))) return null;
    const base = emptyRuntime(new Date(o["updatedAt"] as string)), r = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
    const iso = (v: unknown): string | null => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
    return { ...base, state: o["state"] as ConnectionState, missing: Array.isArray(o["missing"]) ? (o["missing"] as unknown[]).filter((m): m is string => typeof m === "string").map((m) => m.slice(0, 240)).slice(0, 10) : [], plan: o["plan"] === "personal" || o["plan"] === "connect" || o["plan"] === "invalid" ? o["plan"] : null,
      lastSuccessAt: iso(o["lastSuccessAt"]), lastErrorCode: fixed(o["lastErrorCode"]), lastErrorAt: iso(o["lastErrorAt"]), consecutiveFailures: num(o["consecutiveFailures"]) ?? 0,
      rateLimit: { lastSeenAt: iso(r(o["rateLimit"])["lastSeenAt"]), count: num(r(o["rateLimit"])["count"]) ?? 0 }, instrumentMaster: { loadedAt: iso(r(o["instrumentMaster"])["loadedAt"]), instruments: num(r(o["instrumentMaster"])["instruments"]), indices: num(r(o["instrumentMaster"])["indices"]) },
      ticker: { state: fixed(r(o["ticker"])["state"]), ticksAccepted: num(r(o["ticker"])["ticksAccepted"]) }, generation: { lastPublished: fixed(r(o["generation"])["lastPublished"]), lastPublishedAt: iso(r(o["generation"])["lastPublishedAt"]), kinds: Array.isArray(r(o["generation"])["kinds"]) ? (r(o["generation"])["kinds"] as unknown[]).map((k) => fixed(k)).filter((k): k is string => k !== null).slice(0, 20) : [], lastNotPublishedReason: fixed(r(o["generation"])["lastNotPublishedReason"]) } };
  } catch { return null; }
}
