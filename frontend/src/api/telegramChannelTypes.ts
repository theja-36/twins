/** ADR-030: response shapes of the Telegram channel and source-monitoring routes (the relay's strict schemas in src/bff/schemas.telegramChannels.ts are their source of truth). */
export type TgPurpose = "SIGNAL" | "NEWS";
export type TgState = "PENDING_VERIFICATION" | "ACTIVE" | "PAUSED" | "DISCONNECTED" | "ACCESS_DENIED" | "REMOVED";
type Small = Record<string, string | number | boolean | null>;
export interface TelegramChannelT {
  id: string; chatId: string | null; username: string | null; title: string | null; purpose: TgPurpose; state: TgState; sourceClass: "UNVERIFIED"; verifiedAt: string | null; verifyPending: boolean; verification: Small;
  backfill: { state: "NONE" | "REQUESTED" | "RUNNING" | "DONE" | "FAILED"; maxMessages: number | null; maxDays: number | null; requestedAt: string | null; result: Small };
  lastErrorCode: string | null; lastErrorAt: string | null; note: string | null; createdAt: string; stateChangedAt: string;
  stats: { messages: number; lastMessageAt: string | null; edits: number; deletions: number; claims: number; claimsParsed: number; claimsRejected: number; candidates: number; newsEvidence: number; newsAnnotated: number; lastNewsAt: string | null };
}
export interface TelegramChannelsT {
  channels: TelegramChannelT[];
  capture: { authorizationState: string; floodWaitUntil: string | null; lastErrorCode: string | null; clientVersion: string | null; channelsWatched: number; lastSeenAt: string | null; updatedAt: string; status: "NOT_CONNECTED" | "WAITING_FOR_LOGIN" | "CONNECTED" | "FLOOD_WAIT" | "LOGGED_OUT" | "ERROR" | "STALE" };
  limits: { maxChannels: number; live: number };
}
export interface TelegramChannelDetailT { channel: TelegramChannelT; history: Array<{ event: string; by: "administrator" | "capture client"; at: string; detail: Small }> }
export interface SourceMonitoringT {
  asOf: string;
  sources: { total: number; active: number; approved: number; blocked: number; needsReview: number; byKind: Record<string, number> };
  telegram: { channels: number; active: number; signal: number; news: number; pendingVerification: number; accessDenied: number; paused: number; capture: { authorizationState: string; lastSeenAt: string | null; floodWaitUntil: string | null; lastErrorCode: string | null; channelsWatched: number }; messages24h: number; lastMessageAt: string | null };
  ingestion: { lastSuccessAt: string | null; evidence24h: number; evidence7d: number; evidenceTotal: number; annotatedShare: number | null; failedRuns24h: number; failedCrawls24h: number; duplicateRate7d: number | null; parsing7d: { messages: number; parsed: number; rate: number | null } };
  queues: { telegramOutboxPending: number; telegramOutboxDeadLetter: number; crawlJobsWaiting: number; crawlJobsDeadLetter: number };
  workers: Array<{ component: string; state: string; lastBeatAt: string | null; stale: boolean }>;
  reliability: "NOT_AVAILABLE"; lastHealthCheckAt: string | null;
}
