import { validateStopLoss } from "@twins/stop-loss";
import { deriveFeatures } from "@twins/historical";
import type { ContextInputKey } from "../contract";
import type { SignalContext } from "../record";

/**
 * The common research subject (Stage 04). BOTH pipelines - a Telegram-originated candidate and an independently generated market candidate - are described by this one shape (it mirrors
 * `opportunity_candidates`) and are researched by the SAME agents, synthesis and package builder. Neither pipeline reads the other. The shape carries parsed fields only: never message text.
 */
export interface ResearchCandidate {
  id: string; source: "TELEGRAM" | "INDEPENDENT" | "ADMIN_IDEA"; underlying: string; exchange: string;
  strike: number | null; optionType: "CE" | "PE" | null; expiry: string | null; side: "BUY" | "SELL";
  entryKind: "above" | "below" | "at" | "range" | "market"; entryLow: number | null; entryHigh: number | null;
  stopLoss: number | null; targets: readonly number[]; dataSource: "FIXTURE" | "LIVE" | "HISTORICAL";
  /** When the candidate was produced (the signal time for TELEGRAM, the scan time for INDEPENDENT). */
  createdAt: Date;
}
const mid = (c: ResearchCandidate): number | null =>
  c.entryLow !== null && c.entryHigh !== null ? (c.entryLow + c.entryHigh) / 2 : c.entryLow ?? c.entryHigh;

/**
 * Maps a candidate to the closed set of agent inputs. The shapes equal those built for a stored risk decision, so every existing agent runs unchanged.
 * The stop-loss validation is the MANDATORY STOP-LOSS RULE applied to the candidate's own levels, with exactly the arguments the decision engine uses (`validateCandidateStop`),
 * so research and decision can never disagree about it. Found on 19 November 2026: it used to be null here, so Signal Integrity was skipped for EVERY candidate and every
 * Telegram candidate's research stayed incomplete for ever. An invalid stop is reported as such (Signal Integrity then blocks); nothing is assumed valid.
 */
export function candidateToAgentInputs(c: ResearchCandidate, o: {
  sourceIntelligence?: Record<string, unknown> | null; version?: number;
  /** E2E-01: the stored message's revision state and send time for a Telegram candidate (research/telegramContext.ts). Absent: revision unknown, as before. */
  signalContext?: Pick<SignalContext, "messageLinked" | "revision" | "signalTimestamp"> | null;
} = {}): Record<ContextInputKey, unknown> {
  const isOption = c.strike !== null && c.optionType !== null;
  const entry = mid(c);
  const targets = [...c.targets];
  const signalContext: SignalContext = {
    subject: "options_claim", signalTimestamp: c.createdAt.toISOString(), messageLinked: c.source === "TELEGRAM",
    revision: { known: false, otherVersions: 0, state: "unknown", anyAmbiguous: false, levelsChanged: null }, entryType: c.entryKind, parserVersion: null,
    ...(o.signalContext ?? {}),
  };
  return {
    risk_decision: {
      id: c.id, version: o.version ?? 1, status: "PENDING", instrumentType: isOption ? "option" : "equity", market: c.exchange, symbol: c.underlying, side: c.side, entryPrice: entry, stopLoss: c.stopLoss,
      stopLossBasis: isOption ? "premium" : "price", targets, expiry: c.expiry, strike: c.strike, optionType: c.optionType, createdAt: c.createdAt.toISOString(),
    },
    source_intelligence: o.sourceIntelligence ?? null,
    stop_loss_validation: (() => {
      const v = validateStopLoss({ instrumentType: isOption ? "option" : "equity", side: c.side === "BUY" ? "buy" : "sell", optionType: c.optionType, stopLoss: c.stopLoss, entryPrice: entry, levelBasis: isOption ? "premium" : "price" });
      return { id: `candidate-stop:${c.id}:${v.ruleVersion}`, result: v.result, reasonCode: v.reasonCode, ruleVersion: v.ruleVersion };
    })(),
    signal_context: signalContext,
    signal_features: deriveFeatures({
      market: c.exchange, instrumentType: isOption ? "option" : "equity", underlying: c.underlying, optionType: c.optionType, side: c.side,
      entry: entry === null ? null : { type: "at", price: entry }, stopLoss: c.stopLoss, targets, expiryDate: c.expiry, timestamp: c.createdAt,
    }),
  };
}
