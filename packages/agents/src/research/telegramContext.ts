import { eq, inArray } from "drizzle-orm";
import { schema, type Db } from "@twins/database";
import { getSignalIntelligence, type IntelligenceRequest, type SignalForConfidence, type SignalIntelligence } from "@twins/historical";
import { getRevisionStates, originOf } from "@twins/ingestion";
import { validateStopLoss } from "@twins/stop-loss";
import { agentSourceIntelligence, type SignalContext } from "../record";
import type { ResearchCandidate } from "./candidateInput";

/**
 * E2E-01 (5 Dec 2026): the research INPUTS of a Telegram candidate that the research stage did not pass before, so Signal Integrity always reported REVISION_STATE_UNKNOWN and
 * SOURCE_INTELLIGENCE_NOT_RECORDED and the Independent Challenger SOURCE_INTELLIGENCE_MISSING, whatever the message and the channel were. Data plumbing only: no agent rule, weight, cap or threshold changes.
 *
 *   revision state      from the STORED message, exactly as a stored risk decision gets it (agents/record.ts buildSignalContext): `getRevisionStates` over every stored version of the
 *                       candidate's message, read at research time (an edit that arrived after candidacy is seen; a superseded version still blocks). `levelsChanged` compares the parsed
 *                       levels of the other versions' option claims with this one's (no claim on the other versions: not compared).
 *   source intelligence `source-intelligence-v1` (`getSignalIntelligence`), the SAME point-in-time resolver the live risk flow records on a decision: the channel's scorecard trust tier as of the
 *                       message time and the pattern library's confidence. A channel with no measured history (not registered, no scorecard, no pattern library) gets the explicit UNAVAILABLE
 *                       result, which the agents still treat as CAUTION: the honest "unknown" is kept, never upgraded.
 *
 * Reads only; writes nothing. Message text is never read. A database error propagates (the research attempt fails and is retried: fail closed).
 * Not a Telegram candidate, or a candidate whose claim / message is not stored: null (the research input stays as before, "not linked").
 */
export type IntelligenceResolverFn = (req: IntelligenceRequest) => Promise<SignalIntelligence>;
export interface TelegramResearchContext {
  signalContext: Pick<SignalContext, "messageLinked" | "revision" | "signalTimestamp">;
  sourceIntelligence: Record<string, unknown>;
  /** What was resolved, for logs and tests: the channel identity used and the intelligence verdict (identifiers and codes only). */
  facts: { channelLabel: string; intelligenceStatus: string; reasonCode: string; trustTier: string; confidenceTier: string; revisionState: string };
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
/** The parsed levels of an option claim, for comparing versions of one message (no text). */
const levelsOf = (claim: unknown): string => {
  const c = (claim ?? {}) as { entry?: unknown; stopLoss?: unknown; targets?: unknown; strike?: unknown; optionType?: unknown; expiry?: unknown };
  return JSON.stringify([c.entry ?? null, num(c.stopLoss), Array.isArray(c.targets) ? c.targets.map(num) : null, num(c.strike), c.optionType ?? null, c.expiry ?? null]);
};

export async function telegramResearchContext(db: Db, candidate: ResearchCandidate, o: { resolve?: IntelligenceResolverFn } = {}): Promise<TelegramResearchContext | null> {
  if (candidate.source !== "TELEGRAM") return null;
  const C = schema.opportunityCandidates, OC = schema.optionsClaims, M = schema.telegramMessages, S = schema.telegramSources;
  const [row] = await db.select({ claimId: C.claimId }).from(C).where(eq(C.id, candidate.id));
  if (!row?.claimId) return null;
  const [claim] = await db.select({ messageId: OC.telegramMessageId, claim: OC.claim }).from(OC).where(eq(OC.id, row.claimId));
  if (!claim?.messageId) return null;
  const [m] = await db.select({ id: M.id, source: M.telegramSourceId, external: M.externalMessageId, origin: M.originMessageId, at: M.messageTimestamp, channel: S.channelIdentifier })
    .from(M).innerJoin(S, eq(S.id, M.telegramSourceId)).where(eq(M.id, claim.messageId));
  if (!m) return null;

  // revision state: the same classification a stored decision's signal context uses
  const states = await getRevisionStates(db, m.source, originOf({ externalMessageId: m.external, originMessageId: m.origin }));
  const me = states.find((x) => x.id === m.id), others = states.filter((x) => x.id !== m.id).map((x) => x.id);
  let levelsChanged: boolean | null = false;
  if (others.length > 0) {
    const sibs = await db.select({ claim: OC.claim }).from(OC).where(inArray(OC.telegramMessageId, others));
    const mine = levelsOf(claim.claim);
    levelsChanged = sibs.length === 0 ? null : sibs.some((x) => levelsOf(x.claim) !== mine);
  }
  const revision: SignalContext["revision"] = { known: me !== undefined, otherVersions: others.length, state: me?.state ?? "unknown", anyAmbiguous: states.some((x) => x.state === "ambiguous"), levelsChanged: me === undefined ? null : levelsChanged };

  // source intelligence: point in time as of the MESSAGE, from the candidate's own parsed levels (the stop-loss rule applied exactly as candidateToAgentInputs applies it)
  const isOption = candidate.strike !== null && candidate.optionType !== null;
  const entryPrice = candidate.entryLow !== null && candidate.entryHigh !== null ? (candidate.entryLow + candidate.entryHigh) / 2 : candidate.entryLow ?? candidate.entryHigh;
  const stop = validateStopLoss({ instrumentType: isOption ? "option" : "equity", side: candidate.side === "BUY" ? "buy" : "sell", optionType: candidate.optionType, stopLoss: candidate.stopLoss, entryPrice, levelBasis: isOption ? "premium" : "price" });
  const stated = (claim.claim as { entry?: SignalForConfidence["entry"] } | null)?.entry ?? null;
  const entry: SignalForConfidence["entry"] = stated ?? (entryPrice === null ? null : { type: "at", price: entryPrice });
  const stopLossValid = stop.result === "VALID";
  const signal: SignalForConfidence = {
    market: candidate.exchange, instrumentType: isOption ? "option" : "equity", underlying: candidate.underlying, optionType: candidate.optionType, side: candidate.side, entry, stopLoss: candidate.stopLoss,
    targets: [...candidate.targets], expiryDate: candidate.expiry, timestamp: m.at, stopLossValid, dataQuality: stopLossValid && entry !== null ? "GOOD" : "INSUFFICIENT",
  };
  const intel = await (o.resolve ?? ((r) => getSignalIntelligence(db, r)))({ sourceLabel: m.channel, signal, marketContext: { available: false }, asOf: m.at });
  return {
    signalContext: { messageLinked: true, signalTimestamp: m.at.toISOString(), revision },
    sourceIntelligence: agentSourceIntelligence(intel),
    facts: { channelLabel: m.channel, intelligenceStatus: intel.status, reasonCode: intel.reasonCode, trustTier: intel.trust.tier, confidenceTier: intel.confidence.tier, revisionState: revision.state },
  };
}
/**
 * The research context of ANY candidate, for the shared research stage (packages/opportunity): the stored signal context and source intelligence of a channel signal, null for every other source.
 * The opportunity engine stays source-agnostic (it never names a message source itself); the source-specific reading is here.
 */
export const candidateResearchContext = telegramResearchContext;
