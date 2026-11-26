import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { sql } from "drizzle-orm";
import {
  CAPTURE_AUTH_STATES, CHAT_ID_RE, VERIFY_OUTCOMES, captureTasks, recordCaptureState, recordTelegramBackfill, recordTelegramVerification, type CaptureAuthState, type VerifyOutcome,
} from "@twins/database";
import type { StructuredLogger } from "@twins/shared";
import { bearerMatches, hasProxyHeader, WindowCounter } from "./internalIngest.js";

/**
 * ADR-030: the capture client's CONTROL channel. The API never talks to Telegram; the capture client (the only Telegram client, services/telegram-capture) asks TWINS what to do and reports
 * what happened, with the same internal token as POST /internal/ingest/telegram-user (absent unless TWINS_CAPTURE_INGEST_TOKEN is set; proxied requests refused; constant-time token check).
 *   GET  /internal/capture/tasks    the channels to watch (ACTIVE: chat id + purpose), pending verifications and backfill requests. The call also records the client's status
 *                                   (authorisation state, flood-wait end, last error code, version, channels watched) from query parameters, so the Hub can show it.
 *   POST /internal/capture/results  one verification or backfill result (fixed outcome codes and counts only; never message text, a phone number or a code).
 * Every result is audited (hash-chained) with the channel id and the outcome.
 */
export const CAPTURE_TASKS_PATH = "/internal/capture/tasks";
export const CAPTURE_RESULTS_PATH = "/internal/capture/results";
type Db = Parameters<typeof captureTasks>[0];
export interface InternalCaptureDeps { token: string; db: Db; log: StructuredLogger; now?: () => Date }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CODE = /^[A-Z0-9_]{2,60}$/, VERSION = /^[A-Za-z0-9._-]{1,40}$/;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const intIn = (v: unknown, lo: number, hi: number): number | null => (typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : typeof v === "string" && /^\d{1,7}$/.test(v) && Number(v) >= lo && Number(v) <= hi ? Number(v) : null);

export function registerInternalCapture(app: FastifyInstance, deps: InternalCaptureDeps): void {
  const now = deps.now ?? (() => new Date()), perMinute = new WindowCounter(60_000, 120);
  const guard = async (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | undefined> => {
    if (hasProxyHeader(request.headers)) { deps.log.warn("capture.control.rejected", { requestId: request.id, reason: "proxy_header" }); return reply.code(404).send({ error: "Not Found" }); }
    if (!bearerMatches(request.headers.authorization, deps.token)) { deps.log.warn("capture.control.rejected", { requestId: request.id, reason: "unauthorized" }); return reply.code(401).send({ error: "Unauthorized" }); }
    const rate = perMinute.tryConsume(1, now().getTime());
    if (!rate.ok) return reply.code(429).header("Retry-After", String(rate.retryAfterSeconds)).send({ error: "Too Many Requests" });
    return undefined;
  };
  const audit = (event: string, channelId: string, meta: Record<string, string | number | boolean | null>): Promise<unknown> =>
    deps.db.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), ${event}, 'telegram_channel', ${channelId}::uuid, 'system', 'telegram-capture', ${JSON.stringify(meta)}::jsonb)`);

  app.get(CAPTURE_TASKS_PATH, { onRequest: guard }, async (request, reply) => {
    const q = (request.query ?? {}) as Record<string, unknown>;
    const auth = typeof q["auth"] === "string" && (CAPTURE_AUTH_STATES as readonly string[]).includes(q["auth"]) ? (q["auth"] as CaptureAuthState) : null;
    if (auth) {
      const flood = typeof q["floodUntil"] === "string" && /^\d{10}$/.test(q["floodUntil"]) ? new Date(Number(q["floodUntil"]) * 1000) : null;
      const err = typeof q["error"] === "string" && CODE.test(q["error"]) ? q["error"] : null, version = typeof q["version"] === "string" && VERSION.test(q["version"]) ? q["version"] : null;
      await recordCaptureState(deps.db, { authorizationState: auth, floodWaitUntil: flood, lastErrorCode: err, clientVersion: version, channelsWatched: intIn(q["watching"], 0, 500) ?? 0 });
    }
    const t = await captureTasks(deps.db);
    return reply.header("cache-control", "no-store").send({ schemaVersion: 1, watch: t.watch, tasks: t.tasks });
  });

  app.post(CAPTURE_RESULTS_PATH, { onRequest: guard, bodyLimit: 16 * 1024 }, async (request, reply) => {
    const b = request.body;
    if (!isRecord(b) || typeof b["channelId"] !== "string" || !UUID.test(b["channelId"]) || (b["kind"] !== "VERIFY" && b["kind"] !== "BACKFILL")) return reply.code(400).send({ error: "Invalid payload" });
    const channelId = b["channelId"];
    if (b["kind"] === "VERIFY") {
      const outcome = b["outcome"]; if (typeof outcome !== "string" || !(VERIFY_OUTCOMES as readonly string[]).includes(outcome)) return reply.code(400).send({ error: "Invalid payload" });
      const chatId = typeof b["chatId"] === "string" && CHAT_ID_RE.test(b["chatId"]) ? b["chatId"] : null;
      const title = typeof b["title"] === "string" && b["title"].length > 0 && b["title"].length <= 128 ? b["title"] : null;
      const detail: Record<string, string | number | boolean | null> = {};
      for (const k of ["isMember", "hasProtectedContent", "isChannel"] as const) if (typeof b[k] === "boolean") detail[k] = b[k] as boolean;
      if (typeof b["usernameMatches"] === "boolean") detail["usernameMatches"] = b["usernameMatches"];
      const r = await recordTelegramVerification(deps.db, channelId, { outcome: outcome as VerifyOutcome, chatId, title, detail });
      if (r.result === "NOT_FOUND") return reply.code(404).send({ error: "Not Found" });
      await audit("TELEGRAM_CHANNEL_VERIFIED", channelId, { outcome, result: r.result, state: r.channel?.state ?? null });
      return reply.send({ result: r.result, state: r.channel?.state ?? null });
    }
    const state = b["state"]; if (state !== "RUNNING" && state !== "DONE" && state !== "FAILED") return reply.code(400).send({ error: "Invalid payload" });
    const detail: Record<string, string | number | boolean | null> = {};
    for (const k of ["read", "sent", "skipped", "duplicates"] as const) { const n = intIn(b[k], 0, 100_000); if (n !== null) detail[k] = n; }
    if (typeof b["code"] === "string" && CODE.test(b["code"])) detail["code"] = b["code"];
    const row = await recordTelegramBackfill(deps.db, channelId, { state, detail });
    if (!row) return reply.code(409).send({ error: "no backfill is pending for this channel" });
    await audit("TELEGRAM_CHANNEL_BACKFILL", channelId, { state, ...detail });
    return reply.send({ state: row.backfillState });
  });
}
