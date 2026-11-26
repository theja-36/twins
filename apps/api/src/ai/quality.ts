import { CITING_TASKS, EVIDENCE_ID } from "./tasks.js";

/**
 * D49 (directive section 5): QUALITY evaluation of an answer that already passed its closed output shape. It is separate from technical fallback: a valid but weak answer may be ESCALATED to the
 * route's stronger model; a provider failure is handled by the fallback. Deterministic and explainable: a score in [0, 1] and the reasons that lowered it. Nothing here changes the answer.
 *  - EVIDENCE ASSOCIATION is a hard rule, not a score: a citing task that cites an evidence id TWINS did not supply is INVALID (never accepted), exactly like a broken shape.
 */
export interface QualityResult { score: number; passed: boolean; reasons: string[]; invalid: string | null }
const REFUSAL = /\b(as an ai|i (?:cannot|can't|am unable to|won't)|i'm (?:unable|not able)|cannot (?:help|assist) with)\b/i;
const r2 = (n: number): number => Math.round(Math.max(0, Math.min(1, n)) * 100) / 100;

export function evaluateQuality(task: string, output: Record<string, unknown>, ctx: { minScore: number; evidenceSupplied: number }): QualityResult {
  const reasons: string[] = []; let score = 1;
  // evidence association (hard): only ids that were supplied; a citing task with evidence supplied must cite at least one
  if (CITING_TASKS.has(task)) {
    const cited = Array.isArray(output["evidence"]) ? (output["evidence"] as unknown[]).filter((e): e is string => typeof e === "string") : [];
    const unknown = cited.filter((e) => !EVIDENCE_ID.test(e) || Number(e.slice(1)) > ctx.evidenceSupplied);
    if (unknown.length) return { score: 0, passed: false, reasons: [`cites evidence that was not supplied: ${unknown.slice(0, 3).join(", ")}`], invalid: "EVIDENCE_NOT_SUPPLIED" };
    if (ctx.evidenceSupplied > 0 && cited.length === 0) { score -= 0.5; reasons.push("cites none of the supplied evidence"); }
  }
  const confidence = typeof output["confidence"] === "number" ? (output["confidence"] as number) : null;
  if (confidence !== null) { score = Math.min(score, confidence); if (confidence < ctx.minScore) reasons.push(`model confidence ${confidence.toFixed(2)}`); }
  const textOf = (k: string): string => (typeof output[k] === "string" ? (output[k] as string) : "");
  const main = ["summary", "explanation", "answer", "commentary", "rationale", "diagnosis"].map(textOf).find((t) => t.length > 0) ?? "";
  if (main && REFUSAL.test(main)) { score = Math.min(score, 0.2); reasons.push("the answer is a refusal or a disclaimer"); }
  if (["RESEARCH_SUMMARY", "CHALLENGER_EXPLANATION", "OPTIONS_EXPLANATION", "LEARNING_EXPLANATION", "MARKET_COMMENTARY", "STRATEGY_EXPLANATION", "DECISION_EXPLANATION", "GENERAL_ASSISTANT"].includes(task) && main && main.trim().length < 80) { score -= 0.4; reasons.push("the explanation is too short to be useful"); }
  if (task === "NEWS_SUMMARY" && textOf("summary").trim().length < 40) { score -= 0.4; reasons.push("the summary is too short"); }
  if (task === "NEWS_CLASSIFICATION" && output["category"] === "OTHER") { score -= 0.2; reasons.push("classified as OTHER"); }
  if (task === "SIGNAL_CLASSIFICATION" && output["label"] === "AMBIGUOUS") { score -= 0.3; reasons.push("the model could not decide"); }
  if (task === "SENTIMENT" && output["label"] === "MIXED" && (confidence ?? 1) < 0.7) { score -= 0.1; reasons.push("mixed sentiment at low confidence"); }
  if (task === "TELEGRAM_EXTRACTION" && output["isSignal"] === true) {
    const missing = ["instrument", "direction", "stopLoss"].filter((k) => output[k] === null || output[k] === undefined);
    if (output["instrumentType"] === "OPTION" && (output["strike"] === null || output["optionType"] === null)) missing.push("strike or option type");
    if (missing.length) { score -= 0.15 * missing.length; reasons.push(`a signal without ${missing.join(", ")}`); }
    const d = output["direction"], e = output["entry"], sl = output["stopLoss"];
    if (typeof e === "number" && typeof sl === "number" && ((d === "BUY" && sl >= e) || (d === "SELL" && sl <= e))) { score -= 0.4; reasons.push("the stop-loss is on the wrong side of the entry"); }
  }
  const s = r2(score); return { score: s, passed: s >= ctx.minScore, reasons, invalid: null };
}
