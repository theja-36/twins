/**
 * OBJECTIVE VALIDATION of one backtest run for one strategy version (policy `quant-validation-v1`). It turns "is this good enough to try on paper?" into fixed, published criteria, each reported
 * with what was observed and what is required. It can only ever recommend: moving a strategy to APPROVED_FOR_PAPER always needs a person.
 *
 * Verdict:  INSUFFICIENT_EVIDENCE when the data is not real, there is no out-of-sample result, or the out-of-sample sample is too small (no amount of profit repairs missing evidence);
 *           PASS when every mandatory criterion passes;  FAIL otherwise.
 * In-sample profit is never a criterion. A fixture or simulated dataset can never produce PASS.
 */
import { createHash } from "node:crypto";
import type { Metrics } from "./metrics";
import type { RunResult } from "./run";
import { f6 } from "./types";

export const VALIDATION_POLICY_VERSION = "quant-validation-v1";
/**
 * The DEFAULT research gates. They are CONFIGURABLE (see `loadValidationPolicy`) and they are GATES, NOT GUARANTEES: a strategy that passes has cleared a fixed, published bar on past data. It can
 * still lose money. The numbers are conventions chosen to make weak evidence fail, not derived optima: 100 out-of-sample trades bounds the standard error of a mean, a profit factor of 1.2 and a
 * 25% drawdown limit are common practitioner floors, three walk-forward folds is the least that can show consistency. `thresholdSensitivity` shows how a verdict moves when they are changed.
 */
export const VALIDATION_THRESHOLDS = { minOutOfSampleTrades: 100, minProfitFactor: 1.2, maxDrawdownPct: 25, minOosToIsExpectancy: 0.5, minFolds: 3, minProfitableFoldShare: 0.6, maxAmbiguousShare: 0.1, maxSingleRegimeProfitShare: 0.8, alpha: 0.05, minVerifiableShare: 0.8 } as const;
export type ValidationThresholds = { -readonly [K in keyof typeof VALIDATION_THRESHOLDS]: number };
const BOUNDS: Record<keyof ValidationThresholds, [string, number, number, boolean]> = { minOutOfSampleTrades: ["TWINS_QUANT_MIN_OOS_TRADES", 30, 100_000, true], minProfitFactor: ["TWINS_QUANT_MIN_PROFIT_FACTOR", 1, 10, false], maxDrawdownPct: ["TWINS_QUANT_MAX_DRAWDOWN_PCT", 1, 90, false], minOosToIsExpectancy: ["TWINS_QUANT_MIN_OOS_TO_IS", 0, 2, false], minFolds: ["TWINS_QUANT_MIN_FOLDS", 2, 60, true],
  minProfitableFoldShare: ["TWINS_QUANT_MIN_PROFITABLE_FOLD_SHARE", 0.5, 1, false], maxAmbiguousShare: ["TWINS_QUANT_MAX_AMBIGUOUS_SHARE", 0, 0.5, false], maxSingleRegimeProfitShare: ["TWINS_QUANT_MAX_REGIME_PROFIT_SHARE", 0.3, 1, false], alpha: ["TWINS_QUANT_ALPHA", 0.001, 0.2, false], minVerifiableShare: ["TWINS_QUANT_MIN_VERIFIABLE_SHARE", 0.5, 1, false] };
export interface ValidationPolicy { policyVersion: string; thresholds: ValidationThresholds; isDefault: boolean }
/**
 * The validation policy in force. Each gate may be set by its environment variable inside a bounded range (a gate cannot be switched off: the minimum sample is never below 30 trades, the
 * profit factor never below 1). A non-default policy carries a different version (`quant-validation-v1+<hash>`), so every stored report states exactly which gates produced its verdict.
 */
export function loadValidationPolicy(env: Record<string, string | undefined> = process.env): ValidationPolicy {
  const t = { ...VALIDATION_THRESHOLDS } as ValidationThresholds; let changed = false;
  for (const k of Object.keys(BOUNDS) as Array<keyof ValidationThresholds>) { const [name, min, max, integer] = BOUNDS[k], v = env[name]; if (v === undefined || v === "") continue; const x = Number(v); if (!Number.isFinite(x) || x < min || x > max || (integer && !Number.isInteger(x))) throw new Error(`${name} must be ${integer ? "an integer" : "a number"} between ${min} and ${max}`); if (x !== t[k]) { t[k] = x; changed = true; } }
  return { policyVersion: changed ? `${VALIDATION_POLICY_VERSION}+${createHash("sha256").update(JSON.stringify(Object.keys(t).sort().map((k) => [k, t[k as keyof ValidationThresholds]]))).digest("hex").slice(0, 12)}` : VALIDATION_POLICY_VERSION, thresholds: t, isDefault: !changed };
}
export const DEFAULT_VALIDATION_POLICY: ValidationPolicy = { policyVersion: VALIDATION_POLICY_VERSION, thresholds: { ...VALIDATION_THRESHOLDS }, isDefault: true };
export interface Criterion { id: string; title: string; mandatory: boolean; pass: boolean | null; observed: string; required: string }
export interface ValidationContext { provenance: "REAL" | "DELAYED" | "FIXTURE" | "SIMULATED"; datasetQuality: "OK" | "WARNINGS"; feeSources: string[]; /** a SIGNAL_REPLAY run: the provenance of the signal history itself */ signalProvenance?: "REAL" | "FIXTURE" | "SIMULATED";
  /** 26 Nov 2026, SURVIVORSHIP: how many instruments the run traded, and how the universe was chosen. POINT_IN_TIME = each instrument was in the universe on the dates it was traded; CURRENT_CONSTITUENTS =
   *  chosen from today's members (survivor-biased); UNSTATED = not declared. Omitted = not reported by the caller. */
  universe?: { instruments: number; basis: "POINT_IN_TIME" | "CURRENT_CONSTITUENTS" | "UNSTATED" } }
export interface ValidationReport { policyVersion: string; verdict: "PASS" | "FAIL" | "INSUFFICIENT_EVIDENCE"; criteria: Criterion[] }

/** Inverse of the standard normal distribution (Acklam's rational approximation, relative error below 1.2e-9). */
export function normalQuantile(p: number): number {
  if (!(p > 0 && p < 1)) throw new RangeError("p must be in (0, 1)");
  const poly = (c: readonly number[], x: number): number => c.reduce((acc, k) => acc * x + k, 0); // Horner's rule, highest power first
  const A = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239], B = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572, 1];
  const C = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783], D = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416, 1], lo = 0.02425;
  if (p < lo) { const q = Math.sqrt(-2 * Math.log(p)); return poly(C, q) / poly(D, q); }
  if (p > 1 - lo) return -normalQuantile(1 - p);
  const q = p - 0.5, r = q * q;
  return (poly(A, r) * q) / poly(B, r);
}
/** One-sided critical value after a Bonferroni correction for `trials` parameter sets tried: the more sets were tried, the stronger the result must be. */
export const criticalT = (trials: number, alpha: number = VALIDATION_THRESHOLDS.alpha): number => normalQuantile(1 - alpha / Math.max(1, trials));

export function validateRun(run: Pick<RunResult, "metrics" | "summary">, ctx: ValidationContext, policy: ValidationPolicy = DEFAULT_VALIDATION_POLICY): ValidationReport {
  const T = policy.thresholds, replay = run.summary.split === "REPLAY", oos = run.metrics["OUT_OF_SAMPLE"] as Metrics | undefined, is = run.metrics["IN_SAMPLE"] as Metrics | undefined, s = run.summary, n = (x: number | null | undefined): string => (x === null || x === undefined ? "not measurable" : String(x));
  const c: Criterion[] = [], add = (id: string, title: string, mandatory: boolean, pass: boolean | null, observed: string, required: string): void => { c.push({ id, title, mandatory, pass, observed, required }); };
  add("DATA_REAL", "The dataset is real market data", true, ctx.provenance === "REAL" || ctx.provenance === "DELAYED", ctx.provenance, "REAL or DELAYED (a fixture or simulated dataset can never validate a strategy)");
  if (replay) add("SIGNALS_REAL", "The signal history is a real export", true, ctx.signalProvenance === "REAL", ctx.signalProvenance ?? "not stated", "REAL (a fixture or simulated signal history can never validate a strategy)");
  add("DATA_QUALITY", "The dataset passed its quality checks without warnings", true, ctx.datasetQuality === "OK", ctx.datasetQuality, "OK");
  add("OUT_OF_SAMPLE", "There is an out-of-sample result", true, !!oos && oos.trades > 0, oos ? `${oos.trades} out-of-sample trades (${s.split})` : `no out-of-sample segment (${s.split})`, replay ? "signals scored only on bars after their own message time" : "a chronological holdout or walk-forward test with trades");
  if (replay) { const share = s.replay?.verifiableShare ?? null; add("VERIFIABLE_SHARE", "Most of the signals could be scored", true, share === null ? null : share >= T.minVerifiableShare, share === null ? "not measurable" : `${f6(share * 100)}% of ${s.replay?.originals ?? 0} signals`, `at least ${T.minVerifiableShare * 100}% (a result built on the scoreable minority is a selected sample)`); }
  add("SAMPLE_SIZE", "Enough out-of-sample trades", true, !!oos && oos.trades >= T.minOutOfSampleTrades, n(oos?.trades), `at least ${T.minOutOfSampleTrades}`);
  const exp = oos?.expectancy === null || oos?.expectancy === undefined ? null : Number(oos.expectancy);
  add("EXPECTANCY", "Positive expectancy after all costs, out of sample", true, exp === null ? null : exp > 0, n(exp), "greater than 0 per trade, net of costs");
  add("PROFIT_FACTOR", "Profit factor out of sample", true, oos?.profitFactor === null || oos?.profitFactor === undefined ? null : oos.profitFactor >= T.minProfitFactor, n(oos?.profitFactor), `at least ${T.minProfitFactor}`);
  const crit = f6(criticalT(s.trials, T.alpha)) as number;
  add("SIGNIFICANCE", "The out-of-sample mean is distinguishable from zero, allowing for the parameter sets tried", true, oos?.tStat === null || oos?.tStat === undefined ? null : oos.tStat >= crit, `t = ${n(oos?.tStat)} with ${s.trials} trial(s)`, `t at least ${crit} (one-sided ${T.alpha}, Bonferroni over ${s.trials})`);
  add("DRAWDOWN", "Maximum drawdown out of sample", true, oos?.maxDrawdownPct === null || oos?.maxDrawdownPct === undefined ? null : oos.maxDrawdownPct <= T.maxDrawdownPct, `${n(oos?.maxDrawdownPct)}%`, `at most ${T.maxDrawdownPct}% of peak equity`);
  const trainR = s.split === "WALK_FORWARD" ? ((): number | null => { const xs = Object.entries(run.metrics).filter(([k]) => /^FOLD:\d+:TRAIN$/.test(k)).map(([, m]) => (m as Metrics).expectancyR).filter((x): x is number => x !== null); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; })() : (is?.expectancyR ?? null);
  const ratio = trainR !== null && trainR > 0 && oos?.expectancyR !== null && oos?.expectancyR !== undefined ? oos.expectancyR / trainR : null;
  if (replay) add("DEGRADATION", "Out-of-sample result holds up against in-sample", false, null, "not applicable: a replay fits nothing, so there is no in-sample result", "not applicable");
  else add("DEGRADATION", "Out-of-sample result holds up against in-sample", true, trainR === null || oos?.expectancyR === null || oos?.expectancyR === undefined ? null : trainR > 0 && (ratio as number) >= T.minOosToIsExpectancy, `in-sample mean R ${n(f6(trainR))}, out-of-sample mean R ${n(oos?.expectancyR)}`, `out-of-sample mean R at least ${T.minOosToIsExpectancy} x a positive in-sample mean R`);
  const foldMs = Object.entries(run.metrics).filter(([k]) => /^FOLD:\d+$/.test(k)).map(([, m]) => m as Metrics), profitable = foldMs.filter((m) => Number(m.netProfit) > 0).length;
  const folded = s.split === "WALK_FORWARD" || replay, tradedFolds = replay ? foldMs.filter((m) => m.trades > 0) : foldMs;
  add("WALK_FORWARD", replay ? "Consistent across consecutive periods of the signal history" : "Consistent across walk-forward folds", true, !folded ? false : tradedFolds.length >= T.minFolds && profitable / tradedFolds.length >= T.minProfitableFoldShare, !folded ? `no walk-forward test (${s.split})` : `${profitable} of ${tradedFolds.length} ${replay ? "periods with trades" : "folds"} profitable`, replay ? `at least ${T.minFolds} consecutive periods with trades, at least ${T.minProfitableFoldShare * 100}% of them profitable` : `walk-forward with at least ${T.minFolds} folds, at least ${T.minProfitableFoldShare * 100}% of them profitable`);
  const amb = oos && oos.trades > 0 ? oos.ambiguous / oos.trades : null;
  add("AMBIGUITY", "The result does not depend on trades whose stop/target order is unknown", true, amb === null || !oos ? null : amb <= T.maxAmbiguousShare && Number(oos.netProfitExcludingAmbiguous) > 0, amb === null ? "not measurable" : `${f6(amb * 100)}% ambiguous; net profit without them ${oos?.netProfitExcludingAmbiguous}`, `at most ${T.maxAmbiguousShare * 100}% ambiguous and still profitable without them`);
  add("COSTS", "Charges were applied to every trade", true, !!oos && oos.trades > 0 ? Number(oos.totalCosts) > 0 : null, oos ? `total charges ${oos.totalCosts}; fee schedule source: ${ctx.feeSources.join(", ") || "none"}` : "not measurable", "charges greater than 0 from a dated fee schedule");
  const regimes = Object.entries(run.metrics).filter(([k]) => k.startsWith("REGIME:")).map(([k, m]) => [k.slice(7), Number((m as Metrics).netProfit)] as const), pos = regimes.filter(([, v]) => v > 0), totalPos = pos.reduce((a, [, v]) => a + v, 0), top = [...pos].sort((a, b) => b[1] - a[1])[0];
  add("REGIME_DEPENDENCE", "Profit is not concentrated in one market regime", false, s.breakdownBasis !== "OUT_OF_SAMPLE" || totalPos <= 0 || !top ? null : top[1] / totalPos <= T.maxSingleRegimeProfitShare, top && totalPos > 0 ? `${f6((top[1] / totalPos) * 100)}% of winning-regime profit came from ${top[0]}` : "not measurable", `at most ${T.maxSingleRegimeProfitShare * 100}% from a single regime`);
  // SURVIVORSHIP (26 Nov 2026): one instrument's own history cannot be biased by membership; a universe chosen from today's members is (it leaves out what was delisted or dropped), so a declared
  // CURRENT_CONSTITUENTS universe fails, a POINT_IN_TIME one passes, and an undeclared multi-instrument basis is MANDATORY and unknown, so the run cannot pass (Phase 2: datasets now declare their basis, migration 0089).
  const u = ctx.universe;
  if (!u) add("SURVIVORSHIP", "The instrument universe is free of survivorship bias", false, null, "not reported", "one instrument, or a point-in-time universe");
  else if (u.instruments <= 1) add("SURVIVORSHIP", "The instrument universe is free of survivorship bias", false, true, "one instrument's own history", "one instrument, or a point-in-time universe");
  else if (u.basis === "UNSTATED") add("SURVIVORSHIP", "The instrument universe is free of survivorship bias", true, null, `${u.instruments} instruments; how they were chosen is not stated (if from today's members, the result is survivor-biased)`, "a point-in-time universe, declared with the dataset"); // Phase 2 (0089): mandatory once datasets can declare it
  else add("SURVIVORSHIP", "The instrument universe is free of survivorship bias", true, u.basis === "POINT_IN_TIME", `${u.instruments} instruments, ${u.basis === "POINT_IN_TIME" ? "point-in-time membership" : "chosen from today's members"}`, "a point-in-time universe");
  add("COST_SOURCE", "The fee schedule is from an official source", false, ctx.feeSources.length ? ctx.feeSources.every((x) => x === "OFFICIAL") : null, ctx.feeSources.join(", ") || "none", "OFFICIAL");
  const failed = (id: string): boolean => c.find((x) => x.id === id)?.pass !== true;
  const verdict = failed("DATA_REAL") || failed("OUT_OF_SAMPLE") || failed("SAMPLE_SIZE") || (replay && failed("SIGNALS_REAL")) ? "INSUFFICIENT_EVIDENCE" : c.filter((x) => x.mandatory).every((x) => x.pass === true) ? "PASS" : "FAIL";
  return { policyVersion: policy.policyVersion, verdict, criteria: c };
}

/**
 * SENSITIVITY OF THE VERDICT TO THE GATES. Re-evaluates one stored run under stricter and looser versions of each gate, one at a time, and reports the verdict each would give. It answers "does
 * this verdict hang on where a line was drawn?" A PASS that flips at a slightly stricter gate is marginal; a FAIL that would pass only at a much looser one is not close. Diagnostic only: it
 * never changes a stored report or a strategy's state.
 */
export function thresholdSensitivity(run: Pick<RunResult, "metrics" | "summary">, ctx: ValidationContext, policy: ValidationPolicy = DEFAULT_VALIDATION_POLICY): { base: { policyVersion: string; verdict: string }; rows: Array<{ gate: string; value: number; inForce: number; direction: "STRICTER" | "LOOSER"; verdict: string; changes: boolean }>; marginal: boolean; note: string } {
  const base = validateRun(run, ctx, policy), T = policy.thresholds, rows: Array<{ gate: string; value: number; inForce: number; direction: "STRICTER" | "LOOSER"; verdict: string; changes: boolean }> = [];
  const grid: Array<[keyof ValidationThresholds, number[], boolean]> = [["minOutOfSampleTrades", [0.5, 2], true], ["minProfitFactor", [1.1 / 1.2, 1.5 / 1.2], true], ["maxDrawdownPct", [15 / 25, 35 / 25], false], ["minProfitableFoldShare", [0.5 / 0.6, 0.8 / 0.6], true], ["maxAmbiguousShare", [0.5, 2], false], ["alpha", [0.2, 2], false]];
  for (const [gate, factors, higherIsStricter] of grid) for (const f of factors) {
    const [, min, max, integer] = BOUNDS[gate]; let value = T[gate] * f; value = Math.min(max, Math.max(min, integer ? Math.round(value) : Number(value.toFixed(6)))); if (value === T[gate]) continue;
    const v = validateRun(run, ctx, { policyVersion: "sensitivity", thresholds: { ...T, [gate]: value }, isDefault: false }).verdict;
    rows.push({ gate, value, inForce: T[gate], direction: value > T[gate] === higherIsStricter ? "STRICTER" : "LOOSER", verdict: v, changes: v !== base.verdict });
  }
  return { base: { policyVersion: base.policyVersion, verdict: base.verdict }, rows, marginal: rows.some((r) => r.changes && (base.verdict === "PASS" ? r.direction === "STRICTER" : r.direction === "LOOSER")), note: "Each row changes ONE gate and re-reads the stored result. It is a diagnostic: the verdict in force is the stored report's." };
}
