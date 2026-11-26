/**
 * ADR-030: Telegram signal and news channels, and the shared source monitoring. STRICT relay schemas: undeclared fields are stripped, so a session, a phone number, a login code or message text
 * can never reach the browser (the backend never holds the first three and never sends the last). Requests are rebuilt from parsed values; nothing here can name a user.
 */
import { z } from "zod";

const txt = (n = 300) => z.string().max(n), id = z.string().max(64), ts = z.string().max(40), num = z.number();
const Small = z.record(z.string(), z.union([z.string().max(200), z.number(), z.boolean(), z.null()])).refine((v) => Object.keys(v).length <= 20, "too large");
const Purpose = z.enum(["SIGNAL", "NEWS"]);
const State = z.enum(["PENDING_VERIFICATION", "ACTIVE", "PAUSED", "DISCONNECTED", "ACCESS_DENIED", "REMOVED"]);
const Stats = z.object({ messages: num, lastMessageAt: ts.nullable(), edits: num, deletions: num, claims: num, claimsParsed: num, claimsRejected: num, candidates: num, newsEvidence: num, newsAnnotated: num, lastNewsAt: ts.nullable() });
export const TelegramChannel = z.object({
  id, chatId: txt(20).nullable(), username: txt(32).nullable(), title: txt(128).nullable(), purpose: Purpose, state: State, sourceClass: z.literal("UNVERIFIED"), verifiedAt: ts.nullable(), verifyPending: z.boolean(),
  verification: Small, backfill: z.object({ state: z.enum(["NONE", "REQUESTED", "RUNNING", "DONE", "FAILED"]), maxMessages: num.nullable(), maxDays: num.nullable(), requestedAt: ts.nullable(), result: Small }),
  lastErrorCode: txt(60).nullable(), lastErrorAt: ts.nullable(), note: txt(500).nullable(), createdAt: ts, stateChangedAt: ts, stats: Stats,
});
export const CaptureStatus = z.object({
  authorizationState: txt(30), floodWaitUntil: ts.nullable(), lastErrorCode: txt(60).nullable(), clientVersion: txt(40).nullable(), channelsWatched: num, lastSeenAt: ts.nullable(), updatedAt: ts,
  status: z.enum(["NOT_CONNECTED", "WAITING_FOR_LOGIN", "CONNECTED", "FLOOD_WAIT", "LOGGED_OUT", "ERROR", "STALE"]),
});
export const TelegramChannelsRelay = z.object({ channels: z.array(TelegramChannel).max(500), capture: CaptureStatus, limits: z.object({ maxChannels: num, live: num }) });
export const TelegramChannelDetailRelay = z.object({ channel: TelegramChannel, history: z.array(z.object({ event: txt(60), by: z.enum(["administrator", "capture client"]), at: ts, detail: Small })).max(50) });
export const SourceMonitoringRelay = z.object({
  asOf: ts,
  sources: z.object({ total: num, active: num, approved: num, blocked: num, needsReview: num, byKind: z.record(z.string().max(40), num) }),
  telegram: z.object({ channels: num, active: num, signal: num, news: num, pendingVerification: num, accessDenied: num, paused: num,
    capture: z.object({ authorizationState: txt(30), lastSeenAt: ts.nullable(), floodWaitUntil: ts.nullable(), lastErrorCode: txt(60).nullable(), channelsWatched: num }), messages24h: num, lastMessageAt: ts.nullable() }),
  ingestion: z.object({ lastSuccessAt: ts.nullable(), evidence24h: num, evidence7d: num, evidenceTotal: num, annotatedShare: num.nullable(), failedRuns24h: num, failedCrawls24h: num, duplicateRate7d: num.nullable(),
    parsing7d: z.object({ messages: num, parsed: num, rate: num.nullable() }) }),
  queues: z.object({ telegramOutboxPending: num, telegramOutboxDeadLetter: num, crawlJobsWaiting: num, crawlJobsDeadLetter: num }),
  workers: z.array(z.object({ component: txt(40), state: txt(20), lastBeatAt: ts.nullable(), stale: z.boolean() })).max(50),
  reliability: z.literal("NOT_AVAILABLE"), lastHealthCheckAt: ts.nullable(),
});
export const TELEGRAM_RELAY_SCHEMAS = { "telegram.channels": TelegramChannelsRelay, "telegram.channel": TelegramChannelDetailRelay, "integrations.monitoring": SourceMonitoringRelay } as const;

const Note = z.string().max(500).regex(/^[^\u0000-\u001f]*$/);
const ChannelRef = z.string().trim().regex(/^(-100[0-9]{9,13}|@[A-Za-z][A-Za-z0-9_]{3,31}|(https:\/\/)?t\.me\/[A-Za-z][A-Za-z0-9_]{3,31}\/?)$/, "a -100… id, @username or t.me link");
export const TelegramAddBody = z.object({ channel: ChannelRef, purpose: Purpose, note: Note.optional() }).strict();
export const TelegramStateBody = z.object({ action: z.enum(["pause", "resume", "disconnect", "remove"]), note: Note.optional() }).strict()
  .refine((b) => (b.action !== "disconnect" && b.action !== "remove") || (b.note ?? "").trim().length >= 10, "say why (at least 10 characters)");
export const TelegramBackfillBody = z.object({ maxMessages: z.number().int().min(1).max(500), maxDays: z.number().int().min(1).max(30) }).strict();
const Empty = z.object({}).strict();
const ChannelRelay = z.object({ channel: TelegramChannel });
export const TelegramStateRelay = z.object({ channel: TelegramChannel, previousState: State });
export const TELEGRAM_WRITE_BODIES = { "telegram.add": TelegramAddBody, "telegram.verify": Empty, "telegram.state": TelegramStateBody, "telegram.backfill": TelegramBackfillBody } as const;
export const TELEGRAM_WRITE_RESPONSES = { "telegram.add": ChannelRelay, "telegram.verify": ChannelRelay, "telegram.state": TelegramStateRelay, "telegram.backfill": ChannelRelay } as const;
