/**
 * OPTION-QUOTE SNAPSHOTS (`option-snapshot-v1`, Phase 9 step 17, GR-12). PURE. The owner feed writes ONE option-quote snapshot (`owner-feed.option-quotes.json`) and overwrites it. Without
 * history, OI buildup (two observations of a contract) and IV rank (60 past observations) can never be calculated. This turns one feed document into the compact record the worker stores
 * append-only, once per data time:
 *   rows     per contract (MARKET:SYMBOL:EXPIRY:STRIKE:TYPE): premium, open interest, IV, bid, ask, volume, exactly as the feed gave them (no value is repaired or guessed; a bad value is null);
 *   chainIv  per chain (MARKET:SYMBOL:EXPIRY): the chain's reference implied volatility, `chainReferenceIv` (the same rule the analytics apply to the current snapshot).
 * A document without a valid data time, or with no contract, is refused with the reason: nothing is stored.
 */
export const OPTION_SNAPSHOT_VERSION = "option-snapshot-v1";
export const OPTION_SNAPSHOT_LIMITS = { maxContracts: 20_000 } as const;
export interface SnapshotContract { premium: number | null; openInterest: number | null; iv: number | null; bid: number | null; ask: number | null; volume: number | null }
export interface OptionSnapshot { version: typeof OPTION_SNAPSHOT_VERSION; dataAsOf: string; provider: string | null; contracts: number; rows: Record<string, SnapshotContract>; chainIv: Record<string, number | null> }
const CONTRACT_KEY = /^[A-Z]{2,6}:[A-Z0-9&._-]{1,30}:\d{4}-\d{2}-\d{2}:\d+(\.\d+)?:(CE|PE)$/;
const n = (v: unknown, pos = false): number | null => { const x = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN; return Number.isFinite(x) && (pos ? x > 0 : x >= 0) ? x : null; };
export const chainKeyOf = (contractKey: string): string => contractKey.split(":").slice(0, 3).join(":");
/** The chain's reference IV: the provider IV of its first contract in key order that has one (positive and finite), else null. One rule for the snapshot and the current view. */
export function chainReferenceIv(rows: ReadonlyArray<readonly [string, { iv: number | null }]>): number | null {
  for (const [, r] of [...rows].sort(([a], [b]) => a.localeCompare(b))) if (r.iv !== null && Number.isFinite(r.iv) && r.iv > 0) return r.iv;
  return null;
}
export function optionSnapshotOf(doc: unknown): { ok: true; snapshot: OptionSnapshot } | { ok: false; reason: string } {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return { ok: false, reason: "not a JSON object" };
  const d = doc as Record<string, unknown>, t = typeof d["as_of"] === "string" ? Date.parse(d["as_of"]) : NaN;
  if (!Number.isFinite(t)) return { ok: false, reason: "no valid data time (as_of)" };
  const q = d["quotes"]; if (!q || typeof q !== "object" || Array.isArray(q)) return { ok: false, reason: "no quotes object" };
  const keys = Object.keys(q).filter((k) => CONTRACT_KEY.test(k)).sort();
  if (keys.length === 0) return { ok: false, reason: "no contract with a valid key" };
  if (keys.length > OPTION_SNAPSHOT_LIMITS.maxContracts) return { ok: false, reason: `more than ${OPTION_SNAPSHOT_LIMITS.maxContracts} contracts` };
  const rows: Record<string, SnapshotContract> = {};
  for (const k of keys) { const r = (q as Record<string, Record<string, unknown> | null>)[k] ?? {}; rows[k] = { premium: n(r["premium"], true), openInterest: n(r["open_interest"]), iv: n(r["iv"], true), bid: n(r["bid"], true), ask: n(r["ask"], true), volume: n(r["volume"]) }; }
  const chains = new Map<string, Array<[string, { iv: number | null }]>>();
  for (const k of keys) { const c = chainKeyOf(k); chains.set(c, [...(chains.get(c) ?? []), [k, rows[k] as SnapshotContract]]); }
  const chainIv: Record<string, number | null> = {}; for (const [c, rs] of [...chains.entries()].sort(([a], [b]) => a.localeCompare(b))) chainIv[c] = chainReferenceIv(rs);
  return { ok: true, snapshot: { version: OPTION_SNAPSHOT_VERSION, dataAsOf: new Date(t).toISOString(), provider: typeof d["source"] === "string" ? d["source"].slice(0, 60) : null, contracts: keys.length, rows, chainIv } };
}
