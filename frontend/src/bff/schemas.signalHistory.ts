/**
 * 5 Dec 2026: STRICT relay schemas for the administrator's SIGNAL HISTORY routes (the signal history API module, proved by its integration test):
 * the archive import of a followed Telegram signal channel (up to two years, resumable), the decoded calls' evaluation and performance, the market data they need, and the versioned learned
 * rules the opportunity scanner may use once the platform owner activates a set. Undeclared fields are stripped; each write takes exactly its fields.
 */
import { z } from "zod";

const txt = (n = 400) => z.string().max(n), ts = z.string().max(40), id = z.string().max(64), int = z.number().int().nonnegative(), num = z.number().finite();
const nullableNum = num.nullable(), nullableTs = ts.nullable();

const Job = z.object({
  id, channelId: id, state: z.enum(["REQUESTED", "RUNNING", "WAITING_FLOOD", "DONE", "FAILED", "CANCELLED"]), rangeFrom: ts, rangeTo: ts, maxMessages: int, pages: int, messagesRead: int, messagesImported: int,
  duplicates: int, revisions: int, skipped: int, oldestReachedAt: nullableTs, newestSeenAt: nullableTs, floodWaitUntil: nullableTs, lastErrorCode: txt(60).nullable(),
  errors: z.array(z.object({ code: txt(60), at: ts })).max(20), requestedAt: ts, startedAt: nullableTs, lastPageAt: nullableTs, finishedAt: nullableTs, progress: z.number().min(0).max(1),
});
const Capture = z.object({ status: txt(40), authorizationState: txt(40), lastSeenAt: nullableTs, floodWaitUntil: nullableTs });
export const SignalImportsRelay = z.object({ version: z.literal("signal-history-v1"), capture: Capture, limits: z.object({ maxDays: int, maxMessages: int, pagesPerRound: int, messagesPerPage: int }), jobs: z.array(Job).max(100), notes: z.array(txt()).max(10) });
export const SignalImportRelay = z.object({ job: Job, capture: Capture });
export const StartSignalImportBody = z.strictObject({ channelId: z.string().uuid(), days: z.number().int().min(1).max(730).optional(), from: ts.optional(), to: ts.optional(), maxMessages: z.number().int().min(1).max(100_000).optional() });
export const SignalJobRelay = z.object({ job: Job });
export const EmptyBody = z.strictObject({});

const EvalReport = z.object({
  version: txt(80), channels: int, messages: int, calls: int, inserted: int, updated: int, kept: int, byState: z.record(txt(40), int), waitingFor: z.array(z.object({ need: txt(120), count: int })).max(50),
  decode: z.object({ originals: int, followUpsLinked: int, claims: int, notEvaluable: int }),
});
/** TR-01: a channel's track record as research reads it (identifiers, tiers and counts only). */
const TIERS = z.enum(["A", "B", "C", "D", "UNKNOWN"]);
const TrackRecord = z.object({
  channel: txt(80), liveLabel: txt(200).nullable(), status: z.enum(["BUILT", "NO_HISTORY"]), asOf: ts, tier: TIERS, tierLabel: txt(40), reason: txt(60), evaluable: int.nullable(), scorecardAsOf: nullableTs,
  labelled: int, skippedMixedBatches: int, aliasLinked: z.boolean(), aliasReason: txt(80).nullable(),
});
export const SignalEvaluateRelay = z.object({ report: EvalReport, trackRecords: z.array(TrackRecord).max(200).nullable().optional(), trackRecordError: txt(60).optional(), note: txt(600) });
const ActivePlaybook = z.object({ version: int, activatedAt: nullableTs, resolved: int, avgR: nullableNum, winRate: nullableNum });
const ChannelTrackRecord = z.object({
  channel: txt(80), channelId: id.nullable(), title: txt(200).nullable(), liveLabel: txt(200),
  trust: z.object({ tier: TIERS, label: txt(40), reason: txt(60), evaluable: int.nullable(), asOf: nullableTs, pointInTime: z.boolean().nullable() }),
  lastBuild: z.object({ at: ts, status: txt(20), trigger: txt(20), aliasLinked: z.boolean() }).nullable(),
  playbook: z.object({ latestVersion: int, playbooks: int, active: ActivePlaybook.nullable() }),
  measured: z.object({ evaluatedCalls: int, profileCalls: int, resolvedOutOfSample: int, avgR: nullableNum, winRate: nullableNum, refusals: z.array(txt(60)).max(10) }),
});
export const SignalTrackRecordsRelay = z.object({ version: txt(60), minimumSample: int, minimumPlaybookResolved: int, channels: z.array(ChannelTrackRecord).max(200), notes: z.array(txt()).max(10) });
const CHANNEL = z.string().regex(/^telegram:-100\d{9,13}$/);
export const TrackRecordRebuildBody = z.strictObject({ channel: CHANNEL.optional() });
export const TrackRecordRebuildRelay = z.object({ asOf: ts, trackRecords: z.array(TrackRecord).max(200), failed: z.array(z.object({ channel: txt(80), code: txt(60) })).max(200) });
export const PlaybookActivateBody = z.strictObject({ channel: CHANNEL, expectedVersion: z.number().int().min(0).max(100_000), idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/), note: z.string().trim().min(10).max(300) });
export const PlaybookActivateRelay = z.object({
  status: z.literal("ACTIVATED"), channel: txt(80), playbook: z.object({ playbookId: id, version: int, activatedBy: txt(40) }), replayed: z.boolean().optional(),
  evaluation: z.object({ resolved: int, avgR: nullableNum, winRate: nullableNum, drift: txt(40), profileCalls: int, profileWindowEnd: nullableTs, costPerTradeR: num }), note: txt(),
});
const Group = z.object({
  value: txt(120), calls: int, traded: int, wins: int, losses: int, notTraded: int, winRate: nullableNum, winRateInterval: z.object({ lower: num, upper: num }).nullable(), expectancyR: nullableNum, avgWinR: nullableNum,
  avgLossR: nullableNum, profitFactor: nullableNum, fillRate: nullableNum, sampleSize: int, reliability: z.enum(["INSUFFICIENT", "LOW", "MEDIUM", "HIGH"]),
});
export const SignalPerformanceRelay = z.object({ performance: z.object({
  version: txt(80), costPerTradeR: num, overall: Group, byState: z.record(txt(40), int), waitingFor: z.array(z.object({ need: txt(120), count: int })).max(50), byOutcome: z.record(txt(40), int),
  dimensions: z.record(txt(40), z.array(Group).max(500)), notes: z.array(txt()).max(10),
}) });

const Need = z.object({ kind: z.enum(["INDEX_OR_EQUITY_PRICE", "OPTION_PREMIUM"]), symbol: txt(30), market: txt(20).nullable(), strike: nullableNum, optionType: z.enum(["CE", "PE"]).nullable(), expiry: txt(10).nullable(), from: ts, to: ts, calls: int, source: z.enum(["KITE_READONLY", "FILE_UPLOAD"]), label: txt(120) });
const SeriesRow = z.object({ id, kind: txt(20), symbol: txt(30), market: txt(20).nullable(), strike: nullableNum, optionType: z.enum(["CE", "PE"]).nullable(), expiry: txt(10).nullable(), intervalSeconds: int, source: z.enum(["KITE_READONLY", "FILE_UPLOAD", "SYNTHETIC_TEST"]), bars: int, firstBarAt: nullableTs, lastBarAt: nullableTs });
export const SignalMarketDataRelay = z.object({ needs: z.array(Need).max(200), series: z.array(SeriesRow).max(500), notes: z.array(txt()).max(10) });
export const SignalFetchRelay = z.object({ report: z.object({ requested: int, stored: int, ignored: int, failed: z.array(z.object({ symbol: txt(30), code: txt(60) })).max(60), skipped: z.array(z.object({ label: txt(120), reason: txt(80) })).max(200) }) });
const BarIn = z.strictObject({ t: ts, o: num, h: num, l: num, c: num, v: num.optional(), oi: num.optional(), iv: num.optional() });
const SeriesIn = z.strictObject({ kind: z.enum(["equity_price", "underlying_price", "option_premium"]), symbol: txt(30), market: txt(20).nullable().optional(), strike: num.optional(), option_type: z.enum(["CE", "PE"]).optional(), expiry: txt(10).optional(), interval_seconds: z.number().int(), allowed_gap_seconds: z.number().int().optional(), bars: z.array(BarIn).max(200_000) });
export const UploadSignalBarsBody = z.strictObject({ dataset: z.strictObject({ format: z.literal("twins-historical-bars-v1"), provider: txt(80), dataset_id: txt(80), dataset_version: txt(80), series: z.array(SeriesIn).min(1).max(200) }) });
export const SignalUploadRelay = z.object({ stored: z.array(z.object({ symbol: txt(30), kind: txt(20), inserted: int, ignored: int, rejected: int })).max(200) });

const RuleSet = z.object({
  id, version: int, algorithmVersion: txt(80), method: z.record(txt(40), z.union([num, txt(80), z.boolean()])), summary: z.record(txt(40), z.unknown()), contentSha256: txt(64), samples: int, validatedRules: int, trainFrom: nullableTs, trainTo: nullableTs,
  holdoutFrom: nullableTs, holdoutTo: nullableTs, state: z.enum(["PROPOSED", "ACTIVE", "RETIRED"]), activatedAt: nullableTs, retiredAt: nullableTs, createdAt: ts,
});
const SliceStats = z.object({ trades: int, wins: int, winRate: nullableNum, expectancyR: nullableNum, sdR: nullableNum, lowerBoundR: nullableNum, from: nullableTs, to: nullableTs });
const Rule = z.object({ id, ruleKey: txt(300), conditions: z.record(txt(20), txt(40)), status: z.enum(["VALIDATED", "REJECTED"]), reasons: z.array(txt(60)).max(10), train: SliceStats.extend({ folds: z.array(z.object({ trades: int, expectancyR: nullableNum })).max(10).optional() }), holdout: SliceStats });
export const LearnSignalRulesBody = z.strictObject({ method: z.strictObject({ holdoutFraction: num.optional(), minTrainTrades: z.number().int().optional(), minHoldoutTrades: z.number().int().optional(), minTrainExpectancyR: num.optional(), minHoldoutRetention: num.optional(), walkForwardFolds: z.number().int().optional(), maxConditions: z.number().int().optional() }).optional() });
export const LearnSignalRulesRelay = z.object({ status: z.enum(["CREATED", "UNCHANGED", "REFUSED"]), ruleSet: RuleSet.optional(), validated: int.optional(), rejected: int.optional(), reason: txt().optional(), summary: z.record(txt(40), z.unknown()).optional() });
export const SignalRuleSetsRelay = z.object({ ruleSets: z.array(RuleSet).max(50), active: RuleSet.nullable(), defaultMethod: z.record(txt(40), num) });
export const SignalRuleSetRelay = z.object({ ruleSet: RuleSet, rules: z.array(Rule).max(400) });
export const ActivateRuleSetBody = z.strictObject({ note: z.string().trim().min(10).max(300) });
export const ActivateRuleSetRelay = z.object({ ruleSet: RuleSet, retiredVersion: int.nullable(), note: txt() });
export const RetireRuleSetRelay = z.object({ ruleSet: RuleSet });

export type SignalImportsT = z.infer<typeof SignalImportsRelay>; export type SignalImportT = z.infer<typeof SignalImportRelay>; export type StartSignalImportT = z.infer<typeof StartSignalImportBody>; export type SignalJobT = z.infer<typeof SignalJobRelay>;
export type SignalEvaluateT = z.infer<typeof SignalEvaluateRelay>; export type SignalPerformanceT = z.infer<typeof SignalPerformanceRelay>; export type SignalMarketDataT = z.infer<typeof SignalMarketDataRelay>; export type SignalFetchT = z.infer<typeof SignalFetchRelay>;
export type UploadSignalBarsT = z.infer<typeof UploadSignalBarsBody>; export type SignalUploadT = z.infer<typeof SignalUploadRelay>; export type LearnSignalRulesT = z.infer<typeof LearnSignalRulesBody>; export type LearnSignalRulesResultT = z.infer<typeof LearnSignalRulesRelay>;
export type SignalTrackRecordsT = z.infer<typeof SignalTrackRecordsRelay>; export type TrackRecordRebuildT = z.infer<typeof TrackRecordRebuildBody>; export type TrackRecordRebuildResultT = z.infer<typeof TrackRecordRebuildRelay>;
export type PlaybookActivateT = z.infer<typeof PlaybookActivateBody>; export type PlaybookActivateResultT = z.infer<typeof PlaybookActivateRelay>;
export type SignalRuleSetsT = z.infer<typeof SignalRuleSetsRelay>; export type SignalRuleSetT = z.infer<typeof SignalRuleSetRelay>; export type ActivateRuleSetT = z.infer<typeof ActivateRuleSetBody>; export type ActivateRuleSetResultT = z.infer<typeof ActivateRuleSetRelay>; export type RetireRuleSetResultT = z.infer<typeof RetireRuleSetRelay>;

export const SIGNAL_HISTORY_RELAY_SCHEMAS = {
  "admin.signalHistory.imports": SignalImportsRelay, "admin.signalHistory.job": SignalImportRelay, "admin.signalHistory.performance": SignalPerformanceRelay, "admin.signalHistory.marketData": SignalMarketDataRelay,
  "admin.signalHistory.ruleSets": SignalRuleSetsRelay, "admin.signalHistory.ruleSet": SignalRuleSetRelay, "admin.signalHistory.trackRecords": SignalTrackRecordsRelay,
} as const;
export const SIGNAL_HISTORY_WRITE_BODIES = {
  "admin.signalHistory.importStart": StartSignalImportBody, "admin.signalHistory.importCancel": EmptyBody, "admin.signalHistory.evaluate": EmptyBody, "admin.signalHistory.marketDataFetch": EmptyBody,
  "admin.signalHistory.marketDataUpload": UploadSignalBarsBody, "admin.signalHistory.learn": LearnSignalRulesBody, "admin.signalHistory.ruleSetActivate": ActivateRuleSetBody, "admin.signalHistory.ruleSetRetire": EmptyBody,
  "admin.signalHistory.trackRecordRebuild": TrackRecordRebuildBody, "admin.signalHistory.playbookActivate": PlaybookActivateBody,
} as const;
export const SIGNAL_HISTORY_WRITE_RESPONSES = {
  "admin.signalHistory.importStart": SignalJobRelay, "admin.signalHistory.importCancel": SignalJobRelay, "admin.signalHistory.evaluate": SignalEvaluateRelay, "admin.signalHistory.marketDataFetch": SignalFetchRelay,
  "admin.signalHistory.marketDataUpload": SignalUploadRelay, "admin.signalHistory.learn": LearnSignalRulesRelay, "admin.signalHistory.ruleSetActivate": ActivateRuleSetRelay, "admin.signalHistory.ruleSetRetire": RetireRuleSetRelay,
  "admin.signalHistory.trackRecordRebuild": TrackRecordRebuildRelay, "admin.signalHistory.playbookActivate": PlaybookActivateRelay,
} as const;
/** The bar upload carries a whole dataset (up to 12 MB); every other write keeps the relay's 4 096-byte default. */
export const SIGNAL_HISTORY_BODY_LIMITS: Readonly<Record<string, number>> = { "admin.signalHistory.marketDataUpload": 12_000_000 };
