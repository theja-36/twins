/**
 * PB-01 (Phase 9 step 36): the PROBABILITY EVENT of a decision, defined precisely (`probability-event-v1`): the one event any probability TWINS states about this decision would be about.
 *   event       FIRST_TARGET_BEFORE_STOP: after a fill inside the decision's entry window, the price reaches the plan's FIRST target before its stop
 *   price       the candidate's own levels: the option premium for an option plan, the underlying otherwise
 *   window      the decision's entry validity, validFrom to validUntil (no fill inside it: the event did not start, and it counts as neither)
 *   deadline    the holding deadline of the position it opens (its own rules: the intraday square-off, the maximum hold or the expiry exit; CS-03): neither level by then is NOT the event
 *   resolution  first touch on completed bars; a bar that touches both the stop and the target counts as the stop (the counterfactual rules, counterfactual-plan-v1)
 *   probability NOT ESTIMATED: no recorded outcome of this event has been calibrated yet (RE-05). Nothing here is a probability, and nothing here changes a decision.
 * PURE: computed from the stored decision and candidate when they are read; it is not stored and it is never used to qualify, size or approve anything.
 */
export const PROBABILITY_EVENT_VERSION = "probability-event-v1";
export interface ProbabilityEvent {
  version: typeof PROBABILITY_EVENT_VERSION; event: "FIRST_TARGET_BEFORE_STOP"; measurable: boolean; notMeasurableReason: "NO_STOP" | "NO_TARGET" | null;
  instrument: string; priceBasis: "UNDERLYING" | "OPTION_PREMIUM"; side: "BUY" | "SELL"; stop: number | null; firstTarget: number | null;
  window: { from: string; until: string }; deadline: string; resolution: string; statement: string; probability: null; probabilityReason: string;
}
const ist = (d: Date): string => { const t = new Date(d.getTime() + 330 * 60_000); return `${t.toISOString().slice(0, 10)} ${t.toISOString().slice(11, 16)} IST`; };
export function probabilityEventOf(i: { validFrom: Date; validUntil: Date; underlying: string; exchange: string; side: "BUY" | "SELL"; stopLoss: number | null; targets: readonly number[]; strike: number | null; optionType: string | null }): ProbabilityEvent {
  const option = i.strike !== null || i.optionType !== null, instrument = option ? `${i.exchange}:${i.underlying} ${i.strike ?? "?"} ${i.optionType ?? "?"}` : `${i.exchange}:${i.underlying}`;
  const t1 = i.targets.find((x) => Number.isFinite(x)) ?? null, stop = i.stopLoss !== null && Number.isFinite(i.stopLoss) ? i.stopLoss : null;
  const notMeasurableReason = stop === null ? "NO_STOP" as const : t1 === null ? "NO_TARGET" as const : null, basis = option ? "the option premium" : "the price";
  const deadline = "the holding deadline of the position it opens (its own rules: the intraday square-off, the maximum hold or the expiry exit)";
  const statement = notMeasurableReason ? `Not a measurable event: the plan has ${notMeasurableReason === "NO_STOP" ? "no stop" : "no target"}.`
    : `${i.side === "BUY" ? "Buy" : "Sell"} ${instrument}: after a fill between ${ist(i.validFrom)} and ${ist(i.validUntil)}, ${basis} reaches the first target ${t1} before the stop ${stop}, by ${deadline}.`;
  return { version: PROBABILITY_EVENT_VERSION, event: "FIRST_TARGET_BEFORE_STOP", measurable: notMeasurableReason === null, notMeasurableReason, instrument, priceBasis: option ? "OPTION_PREMIUM" : "UNDERLYING", side: i.side, stop, firstTarget: t1,
    window: { from: i.validFrom.toISOString(), until: i.validUntil.toISOString() }, deadline, resolution: "First touch on completed bars; a bar that touches both the stop and the target counts as the stop. No fill inside the window: the event did not start.",
    statement, probability: null, probabilityReason: "Not estimated: no recorded outcome of this event has been calibrated yet." };
}
