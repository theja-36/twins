/**
 * Telegram channel and claim intelligence (administrator, D25/D33): STRICT relay schemas for the seven reads behind the Telegram channels screen, built from REAL service output captured by
 * tests/integration/telegram/strategyReads.test.ts (e2e/fixtures/r6.telegram.json, synthetic content). Undeclared fields are stripped; a declared field that breaks the contract refuses the
 * whole response. Channel identifiers arrive masked (***1234) and stay masked. Nothing here is a reliability score: the backend says NOT_AVAILABLE until real outcomes are resolved.
 */
import { z } from "zod";

const id = z.string().uuid(), ts = z.string().max(40), txt = (n = 300) => z.string().max(n), num = z.number().finite(), nn = num.nullable(), count = z.number().int().nonnegative();
const counts = z.record(z.string().max(40), count).refine((o) => Object.keys(o).length <= 40, "too many keys");
type J = string | number | boolean | null | J[] | { [k: string]: J };
const jsonAt = (d: number): z.ZodType<J> => (d <= 0 ? z.union([z.string().max(400), z.number(), z.boolean(), z.null()]) : z.lazy(() => z.union([z.string().max(400), z.number(), z.boolean(), z.null(), z.array(jsonAt(d - 1)).max(60), z.record(z.string().max(60), jsonAt(d - 1)).refine((o) => Object.keys(o).length <= 80, "too many keys")])));
const JsonObject = z.record(z.string().max(60), jsonAt(4)).refine((o) => Object.keys(o).length <= 80, "too many keys");
/** One live channel as `/intelligence/channels` lists it (identifier masked, health computed by the server; reliability is always NOT_AVAILABLE). Shared with the channel list schema. */
export const ChannelRow = z.object({
  id: z.string().max(64), channel: z.string().max(40), name: z.string().max(200).nullable(), messages: z.number(), messages24h: z.number(), claims: z.object({ claim: z.number(), ambiguous: z.number(), unsupported: z.number() }), candidates: z.record(z.string(), z.number()),
  firstMessageAt: ts.nullable(), lastMessageAt: ts.nullable(),
  health: z.object({ status: z.string().max(20), lastMessageAgeSeconds: z.number().nullable(), messages24h: z.number(), capture: z.enum(["NO_DATA", "TIMELY", "DELAYED"]), reasons: z.array(z.string().max(60)).max(10), reliability: z.literal("NOT_AVAILABLE") }),
});

/** One parsed message of a channel: the parse, what the candidacy policy decided, and the candidate it became (if any). Raw text is never sent. */
const Claim = z.object({
  id, resultKind: z.enum(["claim", "ambiguous", "unsupported"]), parserVersion: txt(60), channelId: id, messageTimestamp: ts, capturedAt: ts, captureMethod: txt(40),
  claim: JsonObject.nullable(), classification: JsonObject.nullable(),
  candidacy: z.object({ outcome: txt(40), evaluatedAt: ts }).passthrough().nullable(),
  candidate: z.object({ id, state: txt(40), expiresAt: ts }).passthrough().nullable(),
});
const Match = z.object({ caseId: id, similarity: num, coverage: num, matched: z.array(txt(40)).max(20), differing: z.array(txt(40)).max(20), unknown: z.array(txt(40)).max(20), outcome: z.enum(["WIN", "LOSS", "BREAKEVEN", "UNRESOLVED"]), rMultiple: nn, observedAt: ts });

export const TELEGRAM_INTEL_RELAY_SCHEMAS = {
  "intelligence.channel": z.object({ channel: ChannelRow, recentClaims: z.array(Claim).max(50) }),
  "intelligence.channelPerformance": z.object({
    channel: z.object({ id, channel: txt(40), name: txt(120).nullable() }),
    funnel: z.object({ claims: counts, candidacy: counts, candidates: counts, firstClaimAt: ts.nullable(), lastClaimAt: ts.nullable() }),
    outcomes: z.object({ status: z.literal("NOT_AVAILABLE"), reason: txt(400) }), reliability: z.literal("NOT_AVAILABLE"), archive: z.object({ linked: z.boolean(), note: txt(400) }),
  }),
  "intelligence.claims": z.object({ claims: z.array(Claim).max(200) }),
  "intelligence.claim": z.object({ claim: Claim }),
  "intelligence.historicalMatches": z.object({
    claimId: id, asOf: ts.optional(), source: z.literal("ARCHIVE_IMPORT").optional(), state: txt(40), reason: txt(400).optional(), casesConsidered: count.optional(), targetDimensions: z.record(z.string().max(40), z.string().max(60).nullable()).optional(),
    result: z.object({ version: txt(60), aggregate: z.object({ considered: count, resolved: count, wins: count, losses: count, breakeven: count, unresolved: count, winRate: nn, winRateInterval: z.object({ lower: num, upper: num }).nullable(), avgR: nn, status: txt(40) }),
      matches: z.array(Match).max(20), excluded: JsonObject.or(z.array(jsonAt(2)).max(100)).nullable().optional(), temporal: JsonObject.nullable().optional(), notes: z.array(txt(400)).max(20) }).nullable(),
    limitations: z.array(txt(400)).max(10).optional(),
  }),
  "intelligence.archiveChannels": z.object({
    source: z.literal("ARCHIVE_IMPORT"), state: z.enum(["EMPTY", "OK"]), note: txt(600),
    scorecards: z.array(z.object({ sourceId: id, channelLabel: txt(120), asOf: ts, algorithmVersion: txt(80), trustTier: z.object({ tier: txt(40), label: txt(60) }).nullable(),
      windows: z.array(z.object({ windowType: txt(40), windowStart: ts, windowEnd: ts, sampleSize: count, metrics: z.record(z.string().max(60), num.nullable()).refine((o) => Object.keys(o).length <= 80, "too many keys") })).max(12) })).max(100),
  }),
  "intelligence.pipeline": z.object({ policyVersion: txt(60), claimsTotal: count, claimsParsed: count, byOutcome: counts, candidates: counts, oldestPendingMinutes: num.nullable(), note: txt(400) }),
  "intelligence.candidates": z.object({ source: z.literal("TELEGRAM"), candidates: z.array(z.object({ id, claimId: id.nullable(), state: txt(40), underlying: txt(40).nullable(), strike: nn, optionType: z.enum(["CE", "PE"]).nullable(), expiry: txt(20).nullable(),
    side: z.enum(["BUY", "SELL"]).nullable(), entryKind: txt(20).nullable(), entryLow: nn, entryHigh: nn, stopLoss: nn, targets: z.array(num).max(10), thesis: txt(600).nullable(), missingInformation: z.array(txt(60)).max(20), validationStatus: txt(40), dataSource: txt(20), createdAt: ts, expiresAt: ts })).max(200) }),
} as const;
type R = typeof TELEGRAM_INTEL_RELAY_SCHEMAS;
export type ChannelDetailT = z.infer<R["intelligence.channel"]>; export type ChannelPerformanceT = z.infer<R["intelligence.channelPerformance"]>; export type TgClaimT = z.infer<typeof Claim>;
export type HistoricalMatchesT = z.infer<R["intelligence.historicalMatches"]>; export type ArchiveChannelsT = z.infer<R["intelligence.archiveChannels"]>; export type TgPipelineT = z.infer<R["intelligence.pipeline"]>; export type TgCandidatesT = z.infer<R["intelligence.candidates"]>;
