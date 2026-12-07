/**
 * Stage 10.5: STRICT relay schemas for the Telegram and FRED panels of the Integration Hub. Responses: undeclared fields are stripped, so a token, webhook secret, public webhook reference or URL could not reach the browser even if the backend
 * returned one. Requests: bodies are rebuilt from parsed values; nothing here names a user, a URL or a host.
 */
import { z } from "zod";
import { NewsErrorsRelay, NewsRunRelay, NewsRunsRelay } from "./schemas.news";

const txt = (n = 300) => z.string().max(n), ts = z.string().max(40), KEY = /^[A-Za-z0-9_.:-]{8,128}$/;
export const TelegramStatusRelay = z.object({
  instanceId: z.string().max(64),
  webhook: z.object({ state: z.enum(["NOT_REGISTERED", "REGISTERED", "REMOVED"]), registeredAt: ts.nullable(), removedAt: ts.nullable(), baseConfigured: z.boolean(), host: txt(120).nullable() }),
  intake: z.object({ acceptedCount: z.number().int(), replayCount: z.number().int(), ignoredCount: z.number().int(), rejectedCount: z.number().int(), lastUpdateAt: ts.nullable(), lastUpdateAgeSeconds: z.number().int().nullable(), health: z.enum(["NOT_RECEIVING", "WAITING_FOR_FIRST_UPDATE", "RECEIVING", "STALE"]) }),
  approvedChats: z.number().int(),
  provider: z.object({ urlMatches: z.boolean(), urlSet: z.boolean(), pendingUpdateCount: z.number().int(), lastErrorAt: ts.nullable(), lastErrorMessage: txt(200).nullable(), allowedUpdates: z.array(txt(40)).max(20) }).nullable(),
  liveError: txt(40).nullable(),
});
const Series = z.object({ id: txt(30), title: txt(300), frequency: txt(60), units: txt(120), seasonalAdjustment: txt(80).nullable(), observationStart: txt(10).nullable(), observationEnd: txt(10).nullable(), lastUpdated: ts.nullable(), popularity: z.number().nullable() });
const Freshness = z.object({ state: z.enum(["FRESH", "DELAYED", "STALE", "UNKNOWN"]), ageDays: z.number().int().nullable(), toleranceDays: z.number().int().nullable(), latestObservation: txt(10).nullable(), basis: txt(200) });
export const FredSearchRelay = z.object({ query: txt(100), total: z.number().int().nullable(), series: z.array(Series).max(50), tracked: z.array(txt(30)).max(10) });
export const FredSeriesRelay = z.object({ series: Series, observations: z.array(z.object({ date: txt(10), value: z.number().nullable(), missing: z.boolean() })).max(100), freshness: Freshness, tracked: z.boolean() });
export const FredObservationsRelay = z.object({ seriesId: txt(30), observations: z.array(z.object({ date: txt(10), value: txt(40), unit: txt(120).nullable(), receivedAt: ts, quality: txt(20) })).max(200), freshness: Freshness, provenance: z.enum(["LIVE", "UNAVAILABLE"]), source: txt(200) });
export const PANEL_RELAY_SCHEMAS = { "telegram.status": TelegramStatusRelay, "fred.search": FredSearchRelay, "fred.series": FredSeriesRelay, "fred.observations": FredObservationsRelay, "fred.runs": NewsRunsRelay, "fred.errors": NewsErrorsRelay } as const;
const Empty = z.object({}).strict();
export const FredCollectBody = z.object({ idempotencyKey: z.string().regex(KEY) }).strict();
export const PANEL_WRITE_BODIES = { "telegram.register": Empty, "telegram.remove": Empty, "fred.collect": FredCollectBody } as const;
export const PANEL_WRITE_RESPONSES = { "telegram.register": TelegramStatusRelay, "telegram.remove": TelegramStatusRelay, "fred.collect": NewsRunRelay } as const;
