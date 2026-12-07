/**
 * SIGNAL REPLAY (`signal-replay-v1`): what would have happened to each reconstructed signal, measured against market bars with the SAME execution primitives as the backtest engine
 * (`adverseFill`, `roundToTick`, `feesAt`, `legCosts`, exact decimals, `computeMetrics`). Deterministic and causal. NOTHING IS GUESSED: a signal that cannot be scored honestly is UNVERIFIABLE
 * with the reason, and is counted, never dropped silently.
 *
 * A signal is scored only from the first bar that OPENS at or after its message time (a bar already in progress when the message arrived is never used).
 *   ENTRY   `market`: that bar's open, with slippage and half the spread.
 *           `at` / `near`, BUY `below`, SELL `above` (a resting limit at the level): at the level when the bar trades through it, or at the open when the bar opens beyond it in the trader's favour.
 *           BUY `above`, SELL `below` (a stop entry): at the level, or at the open after a gap, both with slippage and half the spread.
 *           `range`: a limit at the far bound; inside the range at the open; approached from the other side it is a stop entry at the near bound.
 *           No entry within `entryValidBars` bars (or, with intraday square-off, within the first session) is EXPIRED.
 *   EXITS   targets are resting limits and the position is split equally across the stated targets in whole lots (the last target takes the remainder; with fewer lots than targets, one lot per
 *           target from the first). The stop is a market-style fill. A bar that opens beyond a level fills at the open. Time, session and channel-instructed exits fill at market.
 *   SAME BAR  when one bar holds both the stop and a target, their order is unknowable: the stop is taken for the whole remaining position and the outcome is AMBIGUOUS. On the ENTRY bar a level is
 *           credited only when the path makes its order certain (a limit entry then the stop beyond it; a stop entry then a target beyond it); otherwise the stop is taken and flagged.
 *   UPDATES  a linked follow-up takes effect from the first bar that opens at or after its own message time: stop moved (a number, or to cost), targets replaced, entry revised (before entry),
 *           exit / cancellation (cancelled before entry, closed at market after), half booked when the channel says "half" or "50%". An update without a stated value is recorded, not applied.
 *   CLAIMS   the channel's own "target hit" / "SL hit" is compared with the replayed outcome and reported; it never decides one.
 *   OUTCOME  TARGET_n_HIT (n = targets filled) · STOPLOSS_HIT · BREAKEVEN (stopped at a stop already moved to cost or better, or closed flat) · PARTIAL_PROFIT (closed on the channel's instruction
 *           in profit, no target reached) · TIME_EXIT (time, session, or instructed exit at a loss) · EXPIRED · CANCELLED · AMBIGUOUS · UNVERIFIABLE.
 * UNVERIFIABLE (no trade is recorded): needs review, edited after posting, low reconstruction confidence, contract or entry or stop not stated, option levels not on the premium, no market data
 * for the instrument or at the signal time, the data ends while the position is open, levels inconsistent, cannot be sized, short not allowed.
 * Not modelled: market impact and depth, margin and financing, interaction between overlapping signals (each is replayed alone on constant capital), adding to a position.
 */
import { dec, legCosts, str, type Dec, type FeeSchedule } from "@twins/planning";
import { viewAt } from "./indicators";
import { computeMetrics, type Metrics } from "./metrics";
import { REGIME_VERSION, regimeAt, type Regime } from "./regime";
import type { ReviewSummary } from "./review";
import type { RunHooks, RunResult, TradeRow } from "./run";
import { RECONSTRUCTION_VERSION, signalInstrument, type EntrySpec, type OriginalRecord, type SignalState } from "./signals";
import { adverseFill, feesAt, roundToTick, type SimTrade } from "./simulate";
import { ENGINE_VERSION, QuantError, canonicalJson, f6, istDay, istHour, sha256, type BacktestSpec, type InstrumentTerms, type Series } from "./types";

export const REPLAY_VERSION = "signal-replay-v1";
export const REPLAY_FAMILY = "SIGNAL_REPLAY";
export const REPLAY_PARAMS = { entryValidBars: { min: 1, max: 500, default: 12, integer: true, help: "Bars after the message within which the entry must be reached; otherwise the signal expires." }, minConfidence: { min: 0, max: 1, default: 0.6, integer: false, help: "Signals reconstructed with less confidence than this are not scored (UNVERIFIABLE)." } } as const;
export const REPLAY_FOLDS = 4;
/**
 * SV-07 / OL-06 (Phase 9 step 23): the management POLICY a replay applies to each signal's entry, stop and targets. The entry, levels, costs, fills, sizing and horizon are the same in both.
 *   SOURCE       the source's own plan (the default; exactly the replay above): the position is split equally across the stated targets, and the channel's linked follow-ups are applied.
 *   TWINS_FIXED  the management TWINS applies to a paper position today (packages/execution/src/position.ts `DEFAULT_RULES_BASE`, `position-rules-v1`, mirrored here and held equal by a test):
 *                - the exit ladder is cumulative on the INITIAL lots (0.5 at the first target, whole lots, rounded down); the last target exits what remains;
 *                - once the first rung is exited, the stop moves to the entry fill (breakeven);
 *                - once a bar CLOSES one initial risk or more in favour, the stop trails one risk behind that close. Each move only tightens, and takes effect from the next bar;
 *                - a channel follow-up that ends a call (cancellation, exit, entry, stop or target change) before the entry withdraws it (CANCELLED, `telegram-follow-up-v1`), and TWINS never
 *                  adopts the channel's new levels. After the entry the channel's instructions are not followed: the position is managed by these rules.
 *                Not modelled for this policy: the stop-loss validator's refusal of a move (moves are taken as valid), and the monitor's per-price-observation timing (bars stand in for observations).
 */
export const POLICY_VERSION = "replay-policy-v1";
/** OL-06 (step 38): the owner's management policy (management-policy-v1, packages/execution/src/management.ts), mirrored for bars. */
export interface AdaptiveRules { version: number; onReviewPass: "NONE" | "BREAKEVEN" | "LOCK_R"; lockR: string | null; onReviewFail: "HOLD_UNDER_RULES" | "EXIT_REMAINING"; onInvalidation: "ALERT_ONLY" | "EXIT_REMAINING"; minMinutesLeft: number | null }
export type ReplayPolicy = { kind: "SOURCE" } | { kind: "TWINS_FIXED"; rulesVersion: string; ladder: readonly string[]; breakevenAfterTarget: number | null; trailAfterR: string | null }
  | { kind: "TWINS_ADAPTIVE"; rulesVersion: string; ladder: readonly string[]; breakevenAfterTarget: number | null; trailAfterR: string | null; management: AdaptiveRules };
/**
 * OL-06 (step 38): TWINS_FIXED plus the owner's approved management policy, as the paper monitor applies it (EX-06): once the first rung has exited, at that bar's close, the CONTINUATION REVIEW
 *   THESIS_INTACT  NOT_RECORDED (a replayed signal carries no thesis invalidation level)
 *   TIME_LEFT      the minutes from that close to the horizon (the session's last bar close when squaring off intraday; the maximum hold) against minMinutesLeft (NOT_RECORDED when either is absent)
 * PASS -> BREAKEVEN or LOCK_R (the entry fill plus lockR initial risks), only tighter and on the safe side of the close, effective from the next bar; FAIL + EXIT_REMAINING -> what remains exits at
 * the close (leg REVIEW_EXIT). Mirrored, and held equal to the monitor's review by tests/unit/quant/policyComparison.test.ts.
 */
export const adaptivePolicy = (management: AdaptiveRules): ReplayPolicy => ({ ...(TWINS_FIXED_POLICY as Extract<ReplayPolicy, { kind: "TWINS_FIXED" }>), kind: "TWINS_ADAPTIVE", management });
export const SOURCE_POLICY: ReplayPolicy = { kind: "SOURCE" };
/** The paper monitor's management rules (`position-rules-v1`), mirrored: tests/unit/quant/policyComparison.test.ts fails if they ever differ from packages/execution/src/position.ts. */
export const TWINS_FIXED_POLICY: ReplayPolicy = { kind: "TWINS_FIXED", rulesVersion: "position-rules-v1", ladder: ["0.5"], breakevenAfterTarget: 0, trailAfterR: "1" };
const ENDING_BEFORE_ENTRY = new Set(["CANCELLATION", "EXIT", "ENTRY_UPDATE", "STOP_UPDATE", "TARGET_UPDATE"]);
export const OUTCOME_CLASSES = ["TARGET_1_HIT", "TARGET_2_HIT", "TARGET_3_HIT", "STOPLOSS_HIT", "PARTIAL_PROFIT", "BREAKEVEN", "TIME_EXIT", "EXPIRED", "CANCELLED", "UNVERIFIABLE", "AMBIGUOUS"] as const;
export type OutcomeClass = (typeof OUTCOME_CLASSES)[number];
export interface ReplaySignal { id: string; sourceRef: string; messageAt: number; state: SignalState; confidence: number; record: OriginalRecord; /** A person marked this original "not a signal" (review.ts). It stays an unverifiable original: marking cannot raise the scoreable share. */ handExcluded?: boolean }
export interface SignalOutcome { signalId: string; sourceRef: string; outcome: OutcomeClass; reason: string | null; netPnl: string | null; evidence: Record<string, unknown> }
export interface ReplayParams { entryValidBars: number; minConfidence: number }
const NOT_MODELLED = ["market impact and order-book depth", "the order of touches inside one bar (the stop is taken and the outcome is AMBIGUOUS)", "margin requirements and overnight financing", "interaction between overlapping signals (each is replayed alone on constant capital)", "adding to a position (averaging)"];
const money4 = (d: Dec): string => str(d, 4), GAP_LIMIT_MS = 4 * 86_400_000;
type EntryMode = "OPEN" | "LIMIT" | "STOP";
type Leg = { idx: number; price: Dec; qty: number; reason: "STOP" | "TARGET" | "TIME_EXIT" | "SESSION_END" | "GAP_STOP" | "GAP_TARGET" | "SIGNAL_EXIT" | "PARTIAL_BOOKING" | "REVIEW_EXIT" };

export function resolveReplayParams(p: Record<string, number>): { ok: true; params: ReplayParams } | { ok: false; problems: string[] } {
  const out: Record<string, number> = {}, problems: string[] = [];
  for (const k of Object.keys(p)) if (!(k in REPLAY_PARAMS)) problems.push(`unknown parameter: ${k}`);
  for (const [k, d] of Object.entries(REPLAY_PARAMS)) { const v = p[k] ?? d.default; if (typeof v !== "number" || !Number.isFinite(v) || v < d.min || v > d.max || (d.integer && !Number.isInteger(v))) problems.push(`${k} must be ${d.integer ? "an integer" : "a number"} between ${d.min} and ${d.max}`); out[k] = v; }
  return problems.length ? { ok: false, problems } : { ok: true, params: out as unknown as ReplayParams };
}

/**
 * Maximum favourable and adverse excursion of a scored trade, in R (one R = the distance from the fill to the INITIAL stop), over the bars from entry to exit inclusive. Measured on bar highs and
 * lows (a bar's path inside it is unknown, so this is an upper bound on what was reachable). Null when the initial risk is not positive.
 */
export function excursion(s: Series, from: number, to: number, entry: number, stop: number, long: boolean): { mfeR: number; maeR: number } | null {
  const risk = long ? entry - stop : stop - entry; if (!(risk > 0) || from > to) return null;
  let hi = -Infinity, lo = Infinity; for (let k = from; k <= to; k++) { hi = Math.max(hi, s.hn[k] as number); lo = Math.min(lo, s.ln[k] as number); }
  const fav = long ? hi - entry : entry - lo, adv = long ? entry - lo : hi - entry;
  return { mfeR: Number((Math.max(fav, 0) / risk).toFixed(4)), maeR: Number((Math.max(adv, 0) / risk).toFixed(4)) };
}
interface One { outcome: OutcomeClass; reason: string | null; trade: SimTrade | null; evidence: Record<string, unknown>; i0: number | null }
function replayOne(sig: ReplaySignal, s: Series | undefined, terms: InstrumentTerms | undefined, spec: BacktestSpec, params: ReplayParams, capital: Dec, instrument: string | null, policy: ReplayPolicy = SOURCE_POLICY): One {
  const rec = sig.record, base = { sourceRef: sig.sourceRef, instrument, side: rec.side, confidence: sig.confidence, method: REPLAY_VERSION, engine: ENGINE_VERSION, intervalSeconds: spec.intervalSeconds };
  const un = (reason: string, extra: Record<string, unknown> = {}): One => ({ outcome: "UNVERIFIABLE", reason, trade: null, evidence: { ...base, ...extra }, i0: null });
  if (sig.handExcluded) return un("HAND_MARKED_NOT_A_SIGNAL");
  if (sig.state === "NEEDS_REVIEW") return un("NEEDS_REVIEW", { ambiguous: rec.ambiguous });
  if (rec.editedLate) return un("EDITED_AFTER_POSTING");
  if (sig.confidence < params.minConfidence) return un("LOW_RECONSTRUCTION_CONFIDENCE", { minConfidence: params.minConfidence });
  if (!instrument || !rec.side) return un("INSTRUMENT_NOT_FULLY_STATED", { missing: rec.missing });
  if (rec.instrumentType === "option" && rec.levelBasis !== "premium") return un("LEVELS_NOT_ON_PREMIUM", { levelBasis: rec.levelBasis });
  if (!rec.entry) return un("ENTRY_NOT_STATED");
  if (rec.stopLoss === null) return un("STOP_NOT_STATED");
  if (rec.side === "SELL" && !spec.execution.allowShort) return un("SHORT_NOT_ALLOWED");
  if (!s || !terms) return un("NO_MARKET_DATA");
  const n = s.t.length; let i0 = -1; { let lo = 0, hi = n; while (lo < hi) { const mid = (lo + hi) >> 1; if ((s.t[mid] as number) >= sig.messageAt) hi = mid; else lo = mid + 1; } i0 = lo; }
  if (i0 >= n || (s.t[i0] as number) - sig.messageAt > GAP_LIMIT_MS) return un("NO_MARKET_DATA_AT_SIGNAL");
  const tick = dec(terms.tickSize), lot = terms.lotSize, mkt = spec.execution.slippageBps + spec.execution.spreadBps / 2, long = rec.side === "BUY", side = rec.side, exitSide = long ? "SELL" as const : "BUY" as const, intraday = s.intervalSeconds < 86400;
  const lvl = (x: number): Dec => roundToTick(dec(String(x)), tick), beyond = (a: Dec, b: Dec): boolean => (long ? a > b : a < b); // a is on the profit side of b
  let entry: EntrySpec = rec.entry, stop = lvl(rec.stopLoss), targets = rec.targets.map(lvl);
  const refLevel = entry.type === "market" ? null : entry.type === "range" ? lvl(long ? entry.high : entry.low) : lvl(entry.price);
  if (refLevel !== null && (!beyond(refLevel, stop) || targets.some((t) => !beyond(t, refLevel)))) return un("LEVELS_INCONSISTENT", { entry, stopLoss: rec.stopLoss, targets: rec.targets });
  const updates = [...rec.updates].map((u) => ({ ...u, t: Date.parse(u.at) })).sort((a, b) => a.t - b.t), applied: Array<Record<string, unknown>> = [], notApplied: Array<Record<string, unknown>> = [], claims = updates.filter((u) => u.relation === "OUTCOME_CLAIM").map((u) => ({ ref: u.ref, ...u.value }));
  let ui = 0, pos: { entryIdx: number; price: Dec; qty: number; initialStop: Dec; fee: FeeSchedule; alloc: Array<{ level: Dec; lots: number; n?: number }>; movedToCost: boolean } | null = null, ambiguous = false, targetsHit = 0; const legs: Leg[] = [], notes: string[] = [];
  const day = (j: number): string => istDay(s.t[j] as number), remaining = (): number => (pos ? pos.qty - legs.reduce((a, l) => a + l.qty, 0) : 0);
  const allocate = (lots: number, ts: Dec[]): Array<{ level: Dec; lots: number }> => { if (ts.length === 0 || lots < 1) return []; if (lots < ts.length) { notes.push("FEWER_LOTS_THAN_TARGETS"); return ts.slice(0, lots).map((level) => ({ level, lots: 1 })); } const b = Math.floor(lots / ts.length); return ts.map((level, k) => ({ level, lots: k === ts.length - 1 ? lots - b * (ts.length - 1) : b })); };
  const twins = policy.kind === "TWINS_FIXED" || policy.kind === "TWINS_ADAPTIVE" ? policy : null, adaptive = policy.kind === "TWINS_ADAPTIVE" ? policy.management : null;
  let review: Record<string, unknown> | null = null; // OL-06: the one continuation review (the first rung's checkpoint), when the adaptive policy ran it
  /** TWINS_FIXED: the ladder, cumulative on the initial lots (position.ts `cumTarget`): rung k takes floor(lots x the ladder's sum to k) less what earlier rungs took; the last target takes the rest. A rung of 0 lots is skipped. */
  const ladderAlloc = (lots: number, ts: Dec[], ladder: readonly string[]): Array<{ level: Dec; lots: number; n: number }> => { const n2 = ts.length, cum = (i: number): number => { if (i >= n2 - 1) return lots; let f = 0; for (let k = 0; k <= i; k++) f += Number(ladder[k] ?? "0"); return Math.floor(lots * f + 1e-9); }; const a: Array<{ level: Dec; lots: number; n: number }> = []; for (let i = 0; i < n2; i++) { const q = cum(i) - (i > 0 ? cum(i - 1) : 0); if (q > 0) a.push({ level: ts[i] as Dec, lots: q, n: i + 1 }); } return a; }; // n = the target's number: a skipped rung must not under-count the target reached
  let firstRungLots = 0; // TWINS_FIXED: the lots of the first rung; once exited, the stop moves to breakeven
  const out = (j: number, price: Dec, qty: number, reason: Leg["reason"]): void => { if (qty > 0) legs.push({ idx: j, price, qty, reason }); };
  const finish = (outcome: OutcomeClass, reason: string | null): One => {
    const p = pos as NonNullable<typeof pos>, q = BigInt(p.qty), last = legs[legs.length - 1] as Leg; let gross = 0n, exitValue = 0n, costs = legCosts(p.fee, side, p.price, q), total = costs.total;
    const sum = { brokerage: costs.brokerage, exchange: costs.exchange, sebi: costs.sebi, stampDuty: costs.stampDuty, stt: costs.stt, gst: costs.gst, other: costs.other };
    for (const l of legs) { const lq = BigInt(l.qty), c = legCosts(p.fee, exitSide, l.price, lq); gross += (long ? l.price - p.price : p.price - l.price) * lq; exitValue += l.price * lq; total += c.total; for (const k of Object.keys(sum) as Array<keyof typeof sum>) sum[k] += c[k]; }
    const net = gross - total, risk = (long ? p.price - p.initialStop : p.initialStop - p.price) * q, exitPrice = exitValue / q, rowReason = last.reason === "SIGNAL_EXIT" || last.reason === "PARTIAL_BOOKING" || last.reason === "REVIEW_EXIT" ? "TIME_EXIT" : last.reason;
    const regime: Regime = p.entryIdx > 0 ? regimeAt(viewAt(s, p.entryIdx - 1)).regime : "INSUFFICIENT_DATA";
    const trade: SimTrade = { instrument: s.instrument, side, signalIdx: i0, entryIdx: p.entryIdx, exitIdx: last.idx, signalAt: sig.messageAt, entryAt: s.t[p.entryIdx] as number, exitAt: s.t[last.idx] as number, entryPrice: p.price, exitPrice, stop: p.initialStop, target: targets[0] ?? null, quantity: p.qty, exitReason: rowReason, ambiguous,
      grossPnl: gross, costs: sum, totalCosts: total, netPnl: net, riskAmount: risk, feeVersion: p.fee.feeVersion, regime, reasons: [`signal:${sig.sourceRef}`, `outcome:${outcome}`, ...legs.map((l) => `exit:${l.reason}`)] };
    const claimAgreement = claims.length === 0 ? "NO_CLAIM" : claims.every((c) => { const cl = c as { claim?: string; index?: number | null }; return cl.claim === "TARGET" ? targetsHit >= (cl.index ?? 1) : cl.claim === "STOP" ? targetsHit === 0 && (last.reason === "STOP" || last.reason === "GAP_STOP") : true; }) ? (claims.some((c) => (c as { claim?: string }).claim === "RESULT") ? "NOT_COMPARABLE" : "AGREES") : "DISAGREES";
    return { outcome, reason, trade, i0, evidence: { ...base, entry: { stated: rec.entry, used: entry, fillPrice: money4(p.price), barAt: new Date(s.t[p.entryIdx] as number).toISOString() }, initialStop: money4(p.initialStop), finalStop: money4(stop), targets: targets.map(money4), targetsHit,
      legs: legs.map((l) => ({ at: new Date(s.t[l.idx] as number).toISOString(), price: money4(l.price), quantity: l.qty, reason: l.reason })), quantity: p.qty, grossPnl: money4(gross), totalCosts: money4(total), netPnl: money4(net), result: net > 0n ? "WIN" : net < 0n ? "LOSS" : "FLAT", ambiguous, updatesApplied: applied, updatesNotApplied: notApplied, claims, claimAgreement, notes, ...(review ? { review } : {}), regime, excursion: excursion(s, p.entryIdx, last.idx, Number(p.price) / 1e8, Number(p.initialStop) / 1e8, long) } }; // Dec is scaled by 10^8, exactly as the series' numeric arrays
  };
  const classify = (): One => {
    const p = pos as NonNullable<typeof pos>, last = legs[legs.length - 1] as Leg, gross = legs.reduce((a, l) => a + (long ? l.price - p.price : p.price - l.price) * BigInt(l.qty), 0n);
    if (ambiguous) return finish("AMBIGUOUS", "STOP_AND_TARGET_IN_ONE_BAR");
    if (targetsHit >= 1) return finish(`TARGET_${Math.min(targetsHit, 3)}_HIT` as OutcomeClass, null);
    if (last.reason === "STOP" || last.reason === "GAP_STOP") return finish(p.movedToCost ? "BREAKEVEN" : "STOPLOSS_HIT", p.movedToCost ? "STOPPED_AT_MOVED_STOP" : null);
    if (last.reason === "SIGNAL_EXIT" || last.reason === "PARTIAL_BOOKING") { const costs = legCosts(p.fee, side, p.price, BigInt(p.qty)).total + legs.reduce((a, l) => a + legCosts(p.fee, exitSide, l.price, BigInt(l.qty)).total, 0n), abs = gross < 0n ? -gross : gross; return gross - costs > 0n ? finish("PARTIAL_PROFIT", "CLOSED_ON_INSTRUCTION") : abs <= costs ? finish("BREAKEVEN", "CLOSED_ON_INSTRUCTION") : finish("TIME_EXIT", "SIGNAL_EXIT_AT_LOSS"); }
    return finish("TIME_EXIT", last.reason);
  };
  for (let j = i0; j < n; j++) {
    const O = s.o[j] as Dec, H = s.h[j] as Dec, L = s.l[j] as Dec, C = s.c[j] as Dec, t = s.t[j] as number; let entryBar = false, entryMode: EntryMode = "OPEN";
    // updates posted before this bar opened
    while (ui < updates.length && (updates[ui] as (typeof updates)[number]).t <= t) {
      const u = updates[ui++] as (typeof updates)[number], hand = u.method === "HAND_REVIEW" ? { linkedBy: "HAND_REVIEW" } : {}, no = (why: string): void => { notApplied.push({ ref: u.ref, relation: u.relation, why, ...hand }); }, yes = (): void => { applied.push({ ref: u.ref, relation: u.relation, value: u.value, fromBar: new Date(t).toISOString(), ...hand }); }; // a person's link says so; a machine link keeps its earlier shape, so earlier runs' checksums still reproduce
      if (u.relation === "OUTCOME_CLAIM") continue;
      if (twins) { // TWINS's own management: an ending follow-up before the entry withdraws the call; nothing the channel says is followed after it
        if (!pos && ENDING_BEFORE_ENTRY.has(u.relation)) return { outcome: "CANCELLED", reason: "WITHDRAWN_BY_FOLLOW_UP", trade: null, i0, evidence: { ...base, policy: POLICY_VERSION, withdrawnBy: u.ref, relation: u.relation, at: u.at, rule: "telegram-follow-up-v1" } };
        no(pos ? "TWINS_OWN_MANAGEMENT" : "NOT_AN_ENDING_FOLLOW_UP"); continue;
      }
      if (u.relation === "CANCELLATION" || u.relation === "EXIT") { if (!pos) return { outcome: "CANCELLED", reason: u.relation === "EXIT" ? "EXIT_BEFORE_ENTRY" : "CANCELLED_BEFORE_ENTRY", trade: null, i0, evidence: { ...base, cancelledBy: u.ref, at: u.at } }; yes(); out(j, adverseFill(O, exitSide, mkt, tick), remaining(), "SIGNAL_EXIT"); return classify(); }
      if (u.relation === "STOP_UPDATE") { const v = u.value["stop"]; if (v === "COST") { if (!pos) no("NOT_IN_POSITION"); else { stop = pos.price; pos.movedToCost = true; yes(); } } else if (typeof v === "number" && v > 0) { const ns = lvl(v); stop = ns; if (pos && !beyond(pos.price, ns)) pos.movedToCost = true; yes(); } else no("VALUE_NOT_STATED"); continue; }
      if (u.relation === "TARGET_UPDATE") { const v = u.value["targets"]; if (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "number" && x > 0)) { targets = (v as number[]).map(lvl); if (pos) pos.alloc = allocate(remaining() / lot, targets.filter((x) => beyond(x, O))); yes(); } else no("VALUE_NOT_STATED"); continue; }
      if (u.relation === "ENTRY_UPDATE") { const v = u.value["entry"]; if (pos) no("ALREADY_IN_POSITION"); else if (typeof v === "number" && v > 0) { entry = { type: "at", price: v }; yes(); } else no("VALUE_NOT_STATED"); continue; }
      if (u.relation === "PARTIAL_BOOKING") { const f = u.value["fraction"], lots = remaining() / lot; if (!pos) no("NOT_IN_POSITION"); else if (f !== 0.5) no("FRACTION_NOT_STATED"); else if (lots < 2) no("ONE_LOT_CANNOT_BE_SPLIT"); else { const book = Math.floor(lots / 2); out(j, adverseFill(O, exitSide, mkt, tick), book * lot, "PARTIAL_BOOKING"); pos.alloc = allocate(remaining() / lot, pos.alloc.map((a) => a.level)); yes(); } continue; }
    }
    if (!pos) {
      if (spec.execution.squareOffIntraday && intraday && day(j) !== day(i0)) return { outcome: "EXPIRED", reason: "ENTRY_NOT_REACHED_IN_SESSION", trade: null, i0, evidence: { ...base, entry, barsWaited: j - i0 } };
      type Fill = { price: Dec; mode: EntryMode } | null;
      const limitAt = (p: Dec): Fill => ((long ? O <= p : O >= p) ? { price: O, mode: "OPEN" } : (long ? L <= p : H >= p) ? { price: p, mode: "LIMIT" } : null);
      const stopAt = (p: Dec): Fill => ((long ? O >= p : O <= p) ? { price: adverseFill(O, side, mkt, tick), mode: "OPEN" } : (long ? H >= p : L <= p) ? { price: adverseFill(p, side, mkt, tick), mode: "STOP" } : null);
      let fill: Fill;
      if (entry.type === "market") fill = { price: adverseFill(O, side, mkt, tick), mode: "OPEN" };
      else if (entry.type === "range") { const lo = lvl(entry.low), hi = lvl(entry.high), far = long ? hi : lo, near = long ? lo : hi; fill = (long ? O < near : O > near) ? stopAt(near) : limitAt(far); }
      else if (entry.type === "at" || entry.type === "near" || (entry.type === "below") === long) fill = limitAt(lvl(entry.price));
      else fill = stopAt(lvl(entry.price));
      if (fill === null) { if (j - i0 + 1 >= params.entryValidBars) return { outcome: "EXPIRED", reason: "ENTRY_NOT_REACHED", trade: null, i0, evidence: { ...base, entry, barsWaited: j - i0 + 1 } }; continue; }
      const fp: Dec = fill.price; entryMode = fill.mode;
      if (!beyond(fp, stop)) return { outcome: "EXPIRED", reason: "PRICE_BEYOND_STOP_AT_ENTRY", trade: null, i0, evidence: { ...base, entry, fillPrice: money4(fp), stop: money4(stop) } };
      const live = targets.filter((x) => beyond(x, fp)); if (targets.length > 0 && live.length === 0) return { outcome: "EXPIRED", reason: "PRICE_BEYOND_TARGETS_AT_ENTRY", trade: null, i0, evidence: { ...base, entry, fillPrice: money4(fp) } };
      if (live.length < targets.length) notes.push("TARGETS_ALREADY_PASSED_AT_ENTRY");
      const perUnit = long ? fp - stop : stop - fp; let lots = 0;
      if (spec.sizing.kind === "FIXED_LOTS") lots = spec.sizing.lots; else { const budget = (capital * dec(spec.sizing.riskPct)) / dec(100), cap = (capital * dec(spec.sizing.maxNotionalPct)) / dec(100); lots = Number(budget / (perUnit * BigInt(lot))); const byNotional = Number(cap / (fp * BigInt(lot))); if (byNotional < lots) lots = byNotional; }
      if (!Number.isInteger(lots) || lots < 1) return un("UNSIZED");
      const fee = feesAt(spec.fees, terms.segment, t); if (!fee) throw new QuantError("FEES_NOT_IN_EFFECT", `${terms.segment} at ${new Date(t).toISOString()}`);
      pos = { entryIdx: j, price: fp, qty: lots * lot, initialStop: stop, fee, alloc: twins ? ladderAlloc(lots, live, twins.ladder) : allocate(lots, live), movedToCost: false }; entryBar = true;
      if (twins) firstRungLots = live.length > 1 && pos.alloc[0]?.n === 1 ? pos.alloc[0].lots : 0;
    }
    const p = pos, stopTouch = long ? L <= stop : H >= stop, touched = (lv: Dec): boolean => (long ? H >= lv : L <= lv);
    if (!entryBar) { // the bar opens: a gap through a level fills at the open
      if (long ? O <= stop : O >= stop) { out(j, adverseFill(O, exitSide, mkt, tick), remaining(), "GAP_STOP"); return classify(); }
      while (p.alloc.length && (long ? O >= (p.alloc[0] as { level: Dec }).level : O <= (p.alloc[0] as { level: Dec }).level)) { const a = p.alloc.shift() as { level: Dec; lots: number; n?: number }; out(j, O, a.lots * lot, "GAP_TARGET"); targetsHit = a.n ?? targetsHit + 1; }
      if (remaining() === 0) return classify();
    }
    const tgtTouch = p.alloc.length > 0 && touched((p.alloc[0] as { level: Dec }).level);
    if (stopTouch) { ambiguous = entryBar && entryMode === "STOP" ? true : tgtTouch; out(j, adverseFill(stop, exitSide, mkt, tick), remaining(), "STOP"); return classify(); }
    if (!(entryBar && entryMode === "LIMIT")) while (p.alloc.length && touched((p.alloc[0] as { level: Dec }).level)) { const a = p.alloc.shift() as { level: Dec; lots: number; n?: number }; out(j, a.level, a.lots * lot, "TARGET"); targetsHit = a.n ?? targetsHit + 1; }
    if (remaining() === 0) return classify();
    if (twins) { // at the bar's close, effective from the next bar; a move only tightens
      const tighter = (x: Dec): boolean => (long ? x > stop : x < stop), exitedLots = (p.qty - remaining()) / lot, risk = long ? p.price - p.initialStop : p.initialStop - p.price;
      if (twins.breakevenAfterTarget !== null && firstRungLots > 0 && exitedLots >= firstRungLots && tighter(p.price)) { stop = p.price; p.movedToCost = true; notes.push(`BREAKEVEN_AFTER_TARGET_1@${new Date(t).toISOString()}`); }
      if (twins.trailAfterR !== null && risk > 0n) { const fav = long ? C - p.price : p.price - C, need = (risk * dec(twins.trailAfterR)) / dec(1); if (fav >= need) { const ns = roundToTick(long ? C - risk : C + risk, tick); if (tighter(ns)) { stop = ns; if (!beyond(p.price, ns)) p.movedToCost = true; notes.push(`TRAIL@${new Date(t).toISOString()}`); } } }
      if (adaptive && review === null && firstRungLots > 0 && exitedLots >= firstRungLots) { // OL-06: the first checkpoint's continuation review, at this bar's close
        const iv = s.intervalSeconds * 1000, closeAt = t + iv; let end: number | null = null;
        if (spec.execution.squareOffIntraday && intraday) { let k = j; while (k + 1 < n && day(k + 1) === day(j)) k++; end = (s.t[k] as number) + iv; }
        if (spec.execution.maxHoldBars !== null) { const e2 = closeAt + (p.entryIdx + spec.execution.maxHoldBars - 1 - j) * iv; end = end === null ? e2 : Math.min(end, e2); }
        const left = end === null ? null : Math.floor((end - closeAt) / 60_000), min = adaptive.minMinutesLeft;
        const time = min === null ? { name: "TIME_LEFT", result: "NOT_RECORDED", detail: "the policy sets no minimum time left" } : left === null ? { name: "TIME_LEFT", result: "NOT_RECORDED", detail: "the replay has no horizon" } : left >= min ? { name: "TIME_LEFT", result: "PASS", detail: `${left} minutes to the horizon (at least ${min})` } : { name: "TIME_LEFT", result: "FAIL", detail: `${Math.max(left, 0)} minutes to the horizon, fewer than ${min}` };
        const checks = [{ name: "THESIS_INTACT", result: "NOT_RECORDED", detail: "a replayed signal carries no thesis invalidation level" }, time], failed = time.result === "FAIL", at = new Date(t).toISOString();
        if (failed && adaptive.onReviewFail === "EXIT_REMAINING") { review = { at, policyVersion: adaptive.version, checks, result: "FAIL", action: "EXIT_REMAINING" }; out(j, adverseFill(C, exitSide, mkt, tick), remaining(), "REVIEW_EXIT"); return classify(); }
        let action = failed ? "HOLD_UNDER_RULES" : "NONE";
        if (!failed && adaptive.onReviewPass !== "NONE") { const lock = adaptive.onReviewPass === "LOCK_R" ? (risk * dec(adaptive.lockR ?? "0")) / dec(1) : 0n, ns = long ? p.price + lock : p.price - lock; if (tighter(ns) && beyond(C, ns)) { stop = ns; p.movedToCost = true; action = `${adaptive.onReviewPass}:${money4(ns)}`; } else action = "NOT_TIGHTER_OR_NOT_SAFE"; }
        review = { at, policyVersion: adaptive.version, checks, result: failed ? "FAIL" : "PASS", action };
      }
    }
    const lastOfDay = intraday && (j === n - 1 || day(j + 1) !== day(j));
    if (spec.execution.maxHoldBars !== null && j - p.entryIdx + 1 >= spec.execution.maxHoldBars) { out(j, adverseFill(C, exitSide, mkt, tick), remaining(), "TIME_EXIT"); return classify(); }
    if (spec.execution.squareOffIntraday && lastOfDay) { out(j, adverseFill(C, exitSide, mkt, tick), remaining(), "SESSION_END"); return classify(); }
  }
  return pos ? un("DATA_ENDS_BEFORE_OUTCOME", { entryBarAt: new Date(s.t[(pos as { entryIdx: number }).entryIdx] as number).toISOString() }) : un("DATA_ENDS_BEFORE_ENTRY");
}

const scopeKey = (x: string): string => x.replace(/[^A-Za-z0-9_:. &-]/g, "_").slice(0, 60);
/** Replays every ORIGINAL signal of one set. Returns a result of the same shape as a rule backtest (so it is stored, listed and validated the same way) plus one outcome per signal. */
export async function replaySignals(input: { signals: readonly ReplaySignal[]; parameters: Record<string, number>; spec: BacktestSpec; series: readonly Series[]; sourceLabel: string; /** Step 23: the management policy; absent = SOURCE, the replay exactly as before (same outcomes, same checksum). */ policy?: ReplayPolicy; /** The hand reviews applied to `signals` before this call (review.ts), when any were. Stated in the summary and bound into the checksum; absent, the result is exactly what it was before reviews existed. */ review?: ReviewSummary }, hooks: RunHooks = {}): Promise<{ result: RunResult; outcomes: SignalOutcome[] }> {
  const { spec } = input, rp = resolveReplayParams(input.parameters); if (!rp.ok) throw new QuantError("BAD_PARAMETERS", rp.problems.join("; "));
  if (spec.parameterGrid.length > 0) throw new QuantError("BAD_SPEC", "a signal replay fits nothing: the parameter grid must be empty");
  const capital = dec(spec.capital); if (capital <= 0n) throw new QuantError("BAD_CAPITAL");
  const byInstrument = new Map(input.series.map((s) => [s.instrument, s] as const)), sigs = [...input.signals].sort((a, b) => a.messageAt - b.messageAt || a.sourceRef.localeCompare(b.sourceRef));
  const outcomes: SignalOutcome[] = [], done: Array<{ sig: ReplaySignal; one: One }> = [], skipped: Record<string, number> = {}; let duplicates = 0, k = 0;
  for (const sig of sigs) {
    if (hooks.cancelled && (await hooks.cancelled())) throw new QuantError("CANCELLED");
    if (sig.state === "DUPLICATE") { duplicates++; continue; }
    const instrument = signalInstrument(sig.record), inRun = instrument !== null && spec.instruments.includes(instrument);
    const one = replayOne(sig, inRun ? byInstrument.get(instrument as string) : undefined, inRun ? spec.terms[instrument as string] : undefined, spec, rp.params, capital, instrument, input.policy ?? SOURCE_POLICY);
    if (one.outcome === "UNVERIFIABLE" && one.reason) skipped[one.reason] = (skipped[one.reason] ?? 0) + 1;
    done.push({ sig, one }); outcomes.push({ signalId: sig.id, sourceRef: sig.sourceRef, outcome: one.outcome, reason: one.reason, netPnl: one.trade ? money4(one.trade.netPnl) : null, evidence: one.evidence });
    if (hooks.progress && ++k % 50 === 0) await hooks.progress(Math.min(99, Math.floor((k / sigs.length) * 100)));
  }
  if (duplicates) skipped["DUPLICATE"] = duplicates;
  const traded = done.filter((d) => d.one.trade !== null).sort((a, b) => (a.one.trade as SimTrade).entryAt - (b.one.trade as SimTrade).entryAt || a.sig.sourceRef.localeCompare(b.sig.sourceRef));
  const trades = traded.map((d) => d.one.trade as SimTrade), firstAt = sigs.length ? (sigs[0] as ReplaySignal).messageAt : 0, lastAt = sigs.length ? (sigs[sigs.length - 1] as ReplaySignal).messageAt : 0, span = Math.max(1, lastAt - firstAt + 1);
  const foldOf = (sig: ReplaySignal): number => Math.min(REPLAY_FOLDS, Math.floor(((sig.messageAt - firstAt) / span) * REPLAY_FOLDS) + 1);
  // context: every bar of the replayed instruments between the first signal and the last exit
  const until = trades.reduce((m, t) => Math.max(m, t.exitAt), lastAt), days = new Set<string>(); let bars = 0;
  for (const s of input.series) for (let j = 0; j < s.t.length; j++) { const t = s.t[j] as number; if (t >= firstAt && t <= until) { bars++; days.add(istDay(t)); } }
  const ctx = { capital, bars, barsInMarket: trades.reduce((a, t) => a + t.exitIdx - t.entryIdx + 1, 0), tradingDays: [...days].sort() }, sub = { ...ctx, bars: 0, barsInMarket: 0 };
  const metrics: Record<string, unknown> = {}, all = computeMetrics(trades, ctx);
  metrics["ALL"] = all; metrics["OUT_OF_SAMPLE"] = all; // nothing is fitted: every scored signal was published before its outcome
  for (let f = 1; f <= REPLAY_FOLDS; f++) metrics[`FOLD:${f}`] = computeMetrics(traded.filter((d) => foldOf(d.sig) === f).map((d) => d.one.trade as SimTrade), sub);
  const group = (prefix: string, key: (d: (typeof traded)[number]) => string): void => { const m = new Map<string, SimTrade[]>(); for (const d of traded) { const kk = scopeKey(key(d)); (m.get(kk) ?? m.set(kk, []).get(kk) as SimTrade[]).push(d.one.trade as SimTrade); } for (const [kk, ts] of [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))) metrics[`${prefix}:${kk}`] = computeMetrics(ts, sub); };
  group("REGIME", (d) => (d.one.trade as SimTrade).regime); group("INSTRUMENT", (d) => (d.one.trade as SimTrade).instrument); group("HOUR", (d) => String(istHour((d.one.trade as SimTrade).entryAt)).padStart(2, "0")); group("SIDE", (d) => (d.one.trade as SimTrade).side);
  group("CHANNEL", () => input.sourceLabel); group("STYLE", (d) => `${d.sig.record.instrumentType === "option" ? "OPTION" : "EQUITY"}_${d.sig.record.side}`); group("ENTRY", (d) => (d.sig.record.entry?.type ?? "none").toUpperCase());
  const counts: Record<string, number> = {}; for (const o of outcomes) counts[o.outcome] = (counts[o.outcome] ?? 0) + 1;
  const originals = outcomes.length, verifiable = originals - (counts["UNVERIFIABLE"] ?? 0), agreement: Record<string, number> = {}; for (const d of traded) { const a = String(d.one.evidence["claimAgreement"]); agreement[a] = (agreement[a] ?? 0) + 1; }
  metrics["OUTCOMES"] = { counts, originals, duplicates, verifiable, verifiableShare: originals ? f6(verifiable / originals) : null, scoredTrades: trades.length, claimAgreement: agreement, unverifiableReasons: Object.fromEntries(Object.entries(skipped).filter(([r]) => r !== "DUPLICATE")), note: "A channel's own result claims are compared with the replay and never decide an outcome." };
  const rows: TradeRow[] = traded.map((d, seq) => { const t = d.one.trade as SimTrade; return { seq, segment: `FOLD_${foldOf(d.sig)}`, instrument: t.instrument, side: t.side, signalAt: new Date(t.signalAt).toISOString(), entryAt: new Date(t.entryAt).toISOString(), exitAt: new Date(t.exitAt).toISOString(), entryPrice: money4(t.entryPrice), exitPrice: money4(t.exitPrice), quantity: t.quantity, exitReason: t.exitReason, ambiguous: t.ambiguous,
    grossPnl: money4(t.grossPnl), totalCosts: money4(t.totalCosts), netPnl: money4(t.netPnl), detail: { stop: money4(t.stop), target: t.target === null ? null : money4(t.target), riskAmount: money4(t.riskAmount), rMultiple: t.riskAmount > 0n ? f6(Number(t.netPnl) / Number(t.riskAmount)) : null, regime: t.regime, feeVersion: t.feeVersion, holdingBars: t.exitIdx - t.entryIdx + 1, reasons: t.reasons, costs: Object.fromEntries(Object.entries(t.costs).map(([kk, v]) => [kk, money4(v)])), parameters: rp.params as unknown as Record<string, number> } }; });
  const summary: RunResult["summary"] = { trades: rows.length, inSampleTrades: 0, outOfSampleTrades: rows.length, netProfit: all.netProfit, outOfSampleNetProfit: all.netProfit, ambiguousTrades: all.ambiguous, signals: originals, skipped, trials: 1, folds: REPLAY_FOLDS, split: "REPLAY", breakdownBasis: "OUT_OF_SAMPLE", chosen: [], bars, notModelled: NOT_MODELLED,
    versions: { engine: ENGINE_VERSION, replay: REPLAY_VERSION, reconstruction: RECONSTRUCTION_VERSION, regime: REGIME_VERSION }, replay: { originals, duplicates, verifiable, verifiableShare: originals ? (f6(verifiable / originals) as number) : null, outcomes: counts, sourceLabel: input.sourceLabel, ...(input.review ? { review: { ...input.review, tradesWithHandLinks: traded.filter((d) => d.sig.record.updates.some((u) => u.method === "HAND_REVIEW")).length } } : {}) } };
  const pol = input.policy && input.policy.kind !== "SOURCE" ? { policy: { version: POLICY_VERSION, ...input.policy } } : {}; // absent for SOURCE: earlier runs' checksums still reproduce
  if (pol.policy) (summary as Record<string, unknown>)["policy"] = pol.policy;
  const checksum = sha256(canonicalJson({ engine: ENGINE_VERSION, replay: REPLAY_VERSION, family: REPLAY_FAMILY, spec, parameters: rp.params, trades: rows, metrics, outcomes, ...(input.review ? { review: input.review } : {}), ...pol }));
  if (hooks.progress) await hooks.progress(100);
  return { result: { engineVersion: ENGINE_VERSION, family: REPLAY_FAMILY, ruleVersion: REPLAY_VERSION, trades: rows, metrics, summary, checksum }, outcomes };
}
export type { Metrics };

/** SV-07 / OL-06 (step 23): one policy's figures over the IDENTICAL cases of a comparison. Money is exact (4 decimals); R is net P&L over the initial risk (entry fill to initial stop, times the quantity). */
export interface PolicySide { policy: "SOURCE" | "TWINS_FIXED" | "TWINS_ADAPTIVE"; cases: number; trades: number; wins: number; winRate: number | null; ambiguous: number; outcomes: Record<string, number>; netPnl: string; meanR: number | null }
export interface PolicyComparison {
  version: string; replay: string; rules: { source: string; twins: string; /** OL-06 (step 38): the owner's management policy the adaptive side ran, or null when none is approved (the adaptive side is then not run) */ adaptive: string | null }; cases: number;
  /** Signals that one policy (or both) could not score: never compared, counted with their reasons. */
  excluded: { count: number; reasons: Record<string, number> };
  source: PolicySide; twins: PolicySide; /** OL-06 (step 38): TWINS_FIXED plus the approved management policy, on the same cases; null with no policy */ adaptive: PolicySide | null; adaptivePolicyVersion: number | null;
  /** How the outcome moved from TWINS's fixed rules to the adaptive policy, per case ("TARGET_1_HIT->TARGET_1_HIT"); empty with no policy. */
  adaptiveTransitions: Record<string, number>;
  /** How the outcome moved from the source plan to TWINS's management, per pair ("STOPLOSS_HIT->BREAKEVEN"). */
  transitions: Record<string, number>;
  differing: Array<{ signalId: string; sourceRef: string; source: OutcomeClass; twins: OutcomeClass; sourceNet: string | null; twinsNet: string | null; adaptive?: OutcomeClass; adaptiveNet?: string | null }>;
  notModelled: string[]; note: string;
}
const rOf = (o: SignalOutcome): number | null => {
  const e = o.evidence as { entry?: { fillPrice?: string }; initialStop?: string; quantity?: number }; const fill = Number(e.entry?.fillPrice), st = Number(e.initialStop), q = Number(e.quantity), net = Number(o.netPnl);
  const risk = Math.abs(fill - st) * q; return o.netPnl !== null && Number.isFinite(risk) && risk > 0 ? (f6(net / risk) as number) : null;
};
function sideOf(policy: PolicySide["policy"], outs: readonly SignalOutcome[]): PolicySide {
  const traded = outs.filter((o) => o.netPnl !== null), rs = traded.map(rOf).filter((x): x is number => x !== null), counts: Record<string, number> = {}; for (const o of outs) counts[o.outcome] = (counts[o.outcome] ?? 0) + 1;
  const net = traded.reduce((a, o) => a + dec(o.netPnl as string), 0n), wins = traded.filter((o) => dec(o.netPnl as string) > 0n).length;
  return { policy, cases: outs.length, trades: traded.length, wins, winRate: traded.length ? (f6(wins / traded.length) as number) : null, ambiguous: counts["AMBIGUOUS"] ?? 0, outcomes: counts, netPnl: money4(net), meanR: rs.length ? (f6(rs.reduce((a, b) => a + b, 0) / rs.length) as number) : null };
}
/**
 * SV-07 / OL-06 (steps 23 and 38): the source's own plan, TWINS's fixed management and (with an approved management policy) TWINS's adaptive management, on the SAME signals, the same bars, the same
 * cost model, fills, sizing and horizon (one spec). Only the cases EVERY policy run can score are compared; the rest are counted as excluded with their reasons. Ambiguous paths (a stop and a target
 * in one bar) are counted separately for each policy. No winner is declared. With no approved management policy the adaptive side is not run (null), never invented.
 */
export async function comparePolicies(input: Omit<Parameters<typeof replaySignals>[0], "policy">, hooks: RunHooks = {}, management: AdaptiveRules | null = null): Promise<PolicyComparison> {
  const a = await replaySignals({ ...input, policy: SOURCE_POLICY }, hooks), b = await replaySignals({ ...input, policy: TWINS_FIXED_POLICY }, hooks), c = management ? await replaySignals({ ...input, policy: adaptivePolicy(management) }, hooks) : null;
  const byB = new Map(b.outcomes.map((o) => [o.signalId, o] as const)), byC = c ? new Map(c.outcomes.map((o) => [o.signalId, o] as const)) : null, rows: Array<[SignalOutcome, SignalOutcome, SignalOutcome | null]> = [], excluded: Record<string, number> = {};
  for (const x of a.outcomes) {
    const y = byB.get(x.signalId), z = byC ? byC.get(x.signalId) : null; if (!y || z === undefined) continue;
    const un = [x, y, z].find((o) => o && o.outcome === "UNVERIFIABLE"); if (un) { const r = un.reason ?? "UNVERIFIABLE"; excluded[r] = (excluded[r] ?? 0) + 1; continue; }
    rows.push([x, y, z]);
  }
  const transitions: Record<string, number> = {}, adaptiveTransitions: Record<string, number> = {};
  for (const [x, y, z] of rows) { const k = `${x.outcome}->${y.outcome}`; transitions[k] = (transitions[k] ?? 0) + 1; if (z) { const k2 = `${y.outcome}->${z.outcome}`; adaptiveTransitions[k2] = (adaptiveTransitions[k2] ?? 0) + 1; } }
  const differing = rows.filter(([x, y, z]) => x.outcome !== y.outcome || x.netPnl !== y.netPnl || (z !== null && (z.outcome !== y.outcome || z.netPnl !== y.netPnl))).slice(0, 50)
    .map(([x, y, z]) => ({ signalId: x.signalId, sourceRef: x.sourceRef, source: x.outcome, twins: y.outcome, sourceNet: x.netPnl, twinsNet: y.netPnl, ...(z ? { adaptive: z.outcome, adaptiveNet: z.netPnl } : {}) }));
  const m = management, adaptiveText = m ? `management-policy-v1 version ${m.version}: on a passed review ${m.onReviewPass}${m.lockR ? ` ${m.lockR}R` : ""}, on a failed one ${m.onReviewFail}${m.minMinutesLeft !== null ? `, at least ${m.minMinutesLeft} minutes left` : ""}` : null;
  return { version: POLICY_VERSION, replay: REPLAY_VERSION, rules: { source: "the source's stated plan, its linked follow-ups applied", twins: `${(TWINS_FIXED_POLICY as { rulesVersion: string }).rulesVersion}: ladder 0.5 at the first target, breakeven after it, a 1R trail at bar closes`, adaptive: adaptiveText }, cases: rows.length,
    excluded: { count: Object.values(excluded).reduce((n2, v) => n2 + v, 0), reasons: excluded }, source: sideOf("SOURCE", rows.map((r) => r[0])), twins: sideOf("TWINS_FIXED", rows.map((r) => r[1])), adaptive: m ? sideOf("TWINS_ADAPTIVE", rows.map((r) => r[2] as SignalOutcome)) : null, adaptivePolicyVersion: m ? m.version : null,
    transitions, adaptiveTransitions, differing,
    notModelled: [...NOT_MODELLED, "TWINS_FIXED: the stop-loss validator's refusal of a move", "TWINS_FIXED: the monitor's per-observation timing (bars stand in for price observations)", ...(m ? ["TWINS_ADAPTIVE: the thesis invalidation check (a replayed signal records no level) and the stop-loss validator's refusal of a move"] : ["an adaptive policy: no management policy is approved"])],
    note: m ? "The same cases, bars, costs, fills, sizing and horizon for all three. A sample, not a verdict: no policy is declared better." : "The same cases, bars, costs, fills, sizing and horizon for both. A sample, not a verdict: no policy is declared better." };
}
