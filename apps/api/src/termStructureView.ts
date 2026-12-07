import { lstatSync, readFileSync } from "node:fs";
import { parseOptionChainFile } from "@twins/agents";
import { analyseChain, analyseTermStructure, TERM_STRUCTURE_VERSION, type ExpiryChain } from "@twins/shared";

/**
 * IV TERM STRUCTURE for the Market Intelligence screen (owner directive "TWINS — Phase 2", 26 Nov 2026, priority 3). Read-only, no network: the owner feed's own option-chain snapshot, grouped
 * by underlying, each expiry read through the shared chain analysis and the term-structure function. Time to expiry is measured from the SNAPSHOT's own time, never from now, so an old snapshot
 * is described as it was, and its age is reported separately. NSE index options expire at 15:30 IST (10:00 UTC) on the expiry date.
 * Nothing is estimated: an expiry whose rows carry no implied volatility says so with its coverage. Kite's chain carries no IV at all, and TWINS's own IV model waits on a risk-free rate (D9),
 * so on the persistent instance today every expiry is "no implied volatility" and no curve is drawn.
 */
export interface TermExpiryView { expiry: string; days: number | null; rows: number; rowsWithIv: number; atmIv: number | null; usable: boolean; reason: string | null }
export interface TermUnderlyingView { underlying: string; underlyingPrice: number | null; shape: string | null; frontMinusBackPoints: number | null; slopesPer30Days: number[]; notes: string[]; expiries: TermExpiryView[] }
export interface TermStructureView { status: "OK" | "NO_SNAPSHOT" | "UNREADABLE"; version: string; source: string | null; asOf: string | null; ageSeconds: number | null; underlyings: TermUnderlyingView[]; ivModel: "PROVIDER_IV_ONLY" }

const read = (p: string): unknown | "MISSING" | "BAD" => { try { const st = lstatSync(p); if (!st.isFile() || st.isSymbolicLink() || st.size > 64 * 1024 * 1024) return "BAD"; return JSON.parse(readFileSync(p, "utf8")); } catch (e) { return (e as { code?: string }).code === "ENOENT" ? "MISSING" : "BAD"; } };
const r2 = (x: number): number => Math.round(x * 100) / 100;

export async function termStructureView(paths: readonly string[], now: Date): Promise<TermStructureView> {
  const base = { version: TERM_STRUCTURE_VERSION, source: null, asOf: null, ageSeconds: null, underlyings: [], ivModel: "PROVIDER_IV_ONLY" as const };
  let raw: unknown = "MISSING"; for (const p of paths) { raw = read(p); if (raw !== "MISSING") break; }
  if (raw === "MISSING") return { status: "NO_SNAPSHOT", ...base };
  if (raw === "BAD") return { status: "UNREADABLE", ...base };
  let provider; try { provider = parseOptionChainFile(raw); } catch { return { status: "UNREADABLE", ...base }; }
  const doc = raw as { as_of: string; chains: Record<string, unknown> }, groups = new Map<string, Array<{ market: string; expiry: string }>>();
  for (const key of Object.keys(doc.chains).sort().slice(0, 200)) { const [market, symbol, expiry] = key.split(":") as [string, string, string]; const k = `${market}:${symbol}`; groups.set(k, [...(groups.get(k) ?? []), { market, expiry }]); }
  const out: TermUnderlyingView[] = [];
  for (const [underlying, list] of groups) {
    const chains: ExpiryChain[] = [], exp: TermExpiryView[] = []; let spot: number | null = null;
    for (const { market, expiry } of list) {
      const c = await provider.chain({ market, underlying: underlying.split(":")[1] as string, expiry }); if (!c) continue;
      spot ??= c.underlyingPrice;
      const end = Date.parse(`${expiry}T10:00:00Z`), years = Number.isFinite(end) ? (end - Date.parse(c.asOf)) / (365 * 86_400_000) : null;
      const input = { underlyingPrice: c.underlyingPrice, years: years !== null && years > 0 ? years : null, rows: c.rows.map((r) => ({ strike: r.strike, kind: r.optionType, openInterest: r.openInterest, volume: r.volume, iv: r.iv })) };
      chains.push({ expiry, observedAt: c.asOf, chain: input });
      const a = analyseChain(input), withIv = c.rows.filter((r) => r.iv !== null).length;
      const reason = years === null || years <= 0 ? "EXPIRED_AT_SNAPSHOT" : withIv === 0 ? "NO_IMPLIED_VOLATILITY" : a.atmIv === null ? "NO_ATM_IV" : null;
      exp.push({ expiry, days: years === null ? null : r2(years * 365), rows: c.rows.length, rowsWithIv: withIv, atmIv: a.atmIv, usable: reason === null, reason });
    }
    const t = analyseTermStructure(chains);
    out.push({ underlying, underlyingPrice: spot, shape: t.shape, frontMinusBackPoints: t.frontMinusBackPoints, slopesPer30Days: t.slopesPer30Days, notes: t.notes, expiries: exp.sort((a, b) => (a.days ?? 0) - (b.days ?? 0)) });
  }
  const asOf = new Date(Date.parse(doc.as_of)).toISOString();
  return { status: "OK", version: TERM_STRUCTURE_VERSION, source: provider.name, asOf, ageSeconds: Math.max(0, Math.round((now.getTime() - Date.parse(asOf)) / 1000)), underlyings: out, ivModel: "PROVIDER_IV_ONLY" };
}

/**
 * OPTION CHAIN for the Market Intelligence screen (Phase 3, 26 Nov 2026). One expiry of the owner feed's chain snapshot, strike by strike (calls on the left, puts on the right), with the shared
 * chain analysis (put-call ratios, max pain, the call and put walls, the at-the-money strike and volatility, the skew and the expected move) and each strike's share of its side's open
 * interest (for the bar the screen draws). Read-only, no network; a missing value is null, never estimated. The list of available chains comes with it, so the screen can offer each one.
 */
export interface ChainSide { openInterest: number | null; volume: number | null; iv: number | null; oiSharePct: number | null }
export interface OptionChainView {
  status: "OK" | "NO_SNAPSHOT" | "UNREADABLE" | "NOT_FOUND"; source: string | null; asOf: string | null; ageSeconds: number | null; available: string[]; key: string | null;
  underlyingPrice: number | null; analytics: ReturnType<typeof analyseChain> | null; rows: Array<{ strike: number; ce: ChainSide | null; pe: ChainSide | null }>;
}
export async function optionChainView(paths: readonly string[], now: Date, want: string | null): Promise<OptionChainView> {
  const base = { source: null, asOf: null, ageSeconds: null, available: [], key: null, underlyingPrice: null, analytics: null, rows: [] };
  let raw: unknown = "MISSING"; for (const p of paths) { raw = read(p); if (raw !== "MISSING") break; }
  if (raw === "MISSING") return { status: "NO_SNAPSHOT", ...base };
  if (raw === "BAD") return { status: "UNREADABLE", ...base };
  let provider; try { provider = parseOptionChainFile(raw); } catch { return { status: "UNREADABLE", ...base }; }
  const doc = raw as { as_of: string; chains: Record<string, unknown> }, available = Object.keys(doc.chains).sort().slice(0, 200), asOf = new Date(Date.parse(doc.as_of)).toISOString();
  const head = { source: provider.name, asOf, ageSeconds: Math.max(0, Math.round((now.getTime() - Date.parse(asOf)) / 1000)), available };
  const key = want ?? available[0] ?? null;
  if (!key || !available.includes(key)) return { status: "NOT_FOUND", ...base, ...head, key };
  const [market, symbol, expiry] = key.split(":") as [string, string, string];
  const c = await provider.chain({ market, underlying: symbol, expiry });
  if (!c) return { status: "NOT_FOUND", ...base, ...head, key };
  const end = Date.parse(`${expiry}T10:00:00Z`), years = Number.isFinite(end) ? (end - Date.parse(c.asOf)) / (365 * 86_400_000) : null;
  const analytics = analyseChain({ underlyingPrice: c.underlyingPrice, years: years !== null && years > 0 ? years : null, rows: c.rows.map((r) => ({ strike: r.strike, kind: r.optionType, openInterest: r.openInterest, volume: r.volume, iv: r.iv })) });
  const total = (k: "CE" | "PE") => c.rows.filter((r) => r.optionType === k && r.openInterest !== null).reduce((a, r) => a + (r.openInterest as number), 0);
  const tot = { CE: total("CE"), PE: total("PE") }, side = (k: "CE" | "PE", strike: number): ChainSide | null => {
    const r = c.rows.find((x) => x.strike === strike && x.optionType === k); if (!r) return null;
    return { openInterest: r.openInterest, volume: r.volume, iv: r.iv, oiSharePct: r.openInterest !== null && tot[k] > 0 ? Math.round((r.openInterest / tot[k]) * 10_000) / 100 : null };
  };
  const strikes = [...new Set(c.rows.map((r) => r.strike))].sort((a, b) => a - b);
  return { status: "OK", ...head, key, underlyingPrice: c.underlyingPrice, analytics, rows: strikes.map((strike) => ({ strike, ce: side("CE", strike), pe: side("PE", strike) })) };
}
