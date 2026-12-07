import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { sql } from "drizzle-orm";
import {
  CAPTURE_AUTH_STATES, CHAT_ID_RE, VERIFY_OUTCOMES, archiveTasks, captureTasks, getArchiveJob, recordArchivePage, recordArchiveProblem, recordCaptureState, recordTelegramBackfill, recordTelegramVerification, setArchiveBatch,
  type CaptureAuthState, type Db as FullDb, type VerifyOutcome,
} from "@twins/database";
import { storeArchivePage, type ArchiveMessage } from "@twins/quant";
import type { StructuredLogger } from "@twins/shared";
import { bearerMatches, hasProxyHeader, WindowCounter } from "./internalIngest.js";

/**
 * ADR-030: the capture client's CONTROL channel. The API never talks to Telegram; the capture client (the only Telegram client, services/telegram-capture) asks TWINS what to do and reports
 * what happened, with the same internal token as POST /internal/ingest/telegram-user (absent unless TWINS_CAPTURE_INGEST_TOKEN is set; proxied requests refused; constant-time token check).
 *   GET  /internal/capture/tasks    the channels to watch (ACTIVE: chat id + purpose), pending verifications and backfill requests. The call also records the client's status
 *                                   (authorisation state, flood-wait end, last error code, version, channels watched) from query parameters, so the Hub can show it.
 *   POST /internal/capture/results  one verification or backfill result (fixed outcome codes and counts only; never message text, a phone number or a code), or an ARCHIVE job's problem
 *                                   (FLOOD_WAIT with Telegram's wait, or a fixed failure code).
 *   POST /internal/capture/archive  5 Dec 2026: one page of an administrator's ARCHIVE job (signal-history learning). The page is stored in the historical archive tables (never in
 *                                   telegram_messages, never in the outbox: imported history cannot become a live candidate), the job's cursor and counts move, and the answer says whether
 *                                   to continue. Re-sending a page stores nothing twice (the historical identity de-duplicates). Its own daily message cap (TWINS_CAPTURE_MAX_ARCHIVE_PER_DAY).
 * Every result is audited (hash-chained) with the channel id and the outcome.
 */
export const CAPTURE_TASKS_PATH = "/internal/capture/tasks";
export const CAPTURE_RESULTS_PATH = "/internal/capture/results";
export const CAPTURE_ARCHIVE_PATH = "/internal/capture/archive";
export const DEFAULT_ARCHIVE_MESSAGES_PER_DAY = 200_000;
type Db = FullDb;
export interface InternalCaptureDeps { token: string; db: Db; log: StructuredLogger; now?: () => Date; /** archived messages accepted per day (default 200,000) */ archivePerDay?: number; /** the market of a call that names none (TELEGRAM_SIGNAL_EXCHANGE, default NSE) */ defaultMarket?: string }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CODE = /^[A-Z0-9_]{2,60}$/, VERSION = /^[A-Za-z0-9._-]{1,40}$/;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const intIn = (v: unknown, lo: number, hi: number): number | null => (typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : typeof v === "string" && /^\d{1,7}$/.test(v) && Number(v) >= lo && Number(v) <= hi ? Number(v) : null);

export function registerInternalCapture(app: FastifyInstance, deps: InternalCaptureDeps): void {
  const now = deps.now ?? (() => new Date()), perMinute = new WindowCounter(60_000, 120), archiveDay = new WindowCounter(86_400_000, deps.archivePerDay ?? DEFAULT_ARCHIVE_MESSAGES_PER_DAY);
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
    // 5 Dec 2026: archive jobs (at most 2 per round; one waiting out a flood-wait is handed out only after it)
    const archive = (await archiveTasks(deps.db, now(), 2)).map((a) => ({ channelId: a.channelId, kind: "ARCHIVE" as const, jobId: a.jobId, chatId: a.chatId, fromMessageId: a.fromMessageId, oldestDate: a.oldestUnix, newestDate: a.newestUnix }));
    return reply.header("cache-control", "no-store").send({ schemaVersion: 1, watch: t.watch, tasks: [...t.tasks, ...archive] });
  });

  app.post(CAPTURE_RESULTS_PATH, { onRequest: guard, bodyLimit: 16 * 1024 }, async (request, reply) => {
    const b = request.body;
    if (!isRecord(b) || typeof b["channelId"] !== "string" || !UUID.test(b["channelId"]) || (b["kind"] !== "VERIFY" && b["kind"] !== "BACKFILL" && b["kind"] !== "ARCHIVE")) return reply.code(400).send({ error: "Invalid payload" });
    const channelId = b["channelId"];
    if (b["kind"] === "ARCHIVE") {
      const jobId = b["jobId"], code = b["code"];
      if (typeof jobId !== "string" || !UUID.test(jobId) || typeof code !== "string" || !CODE.test(code) || (b["state"] !== "FLOOD_WAIT" && b["state"] !== "FAILED")) return reply.code(400).send({ error: "Invalid payload" });
      const job = await getArchiveJob(deps.db, jobId);
      if (!job || job.channelId !== channelId) return reply.code(404).send({ error: "Not Found" });
      const row = await recordArchiveProblem(deps.db, jobId, { code, retryAfterSeconds: intIn(b["retryAfterSeconds"], 0, 86_400), now: now() });
      if (!row) return reply.code(409).send({ error: "the archive job is not active" });
      await audit("TELEGRAM_ARCHIVE_PROBLEM", channelId, { jobId, code, state: row.state, floodWaitUntil: row.floodWaitUntil });
      return reply.send({ state: row.state });
    }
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

  app.post(CAPTURE_ARCHIVE_PATH, { onRequest: guard, bodyLimit: 1024 * 1024 }, async (request, reply) => {
    const b = request.body;
    const page = isRecord(b) ? parseArchivePage(b) : null;
    if (!page) return reply.code(400).send({ error: "Invalid payload" });
    const job = await getArchiveJob(deps.db, page.jobId);
    if (!job || job.channelId !== page.channelId || job.chatId !== page.chatId) return reply.code(404).send({ error: "Not Found" });
    if (job.state !== "REQUESTED" && job.state !== "RUNNING" && job.state !== "WAITING_FLOOD") return reply.send({ continue: false, state: job.state });
    const cap = archiveDay.tryConsume(page.messages.length, now().getTime());
    if (!cap.ok) return reply.code(429).header("Retry-After", String(cap.retryAfterSeconds)).send({ error: "Too Many Requests", reason: "volume_cap" });
    const inRange = page.messages.filter((m) => m.date * 1000 >= Date.parse(job.rangeFrom) && m.date * 1000 <= Date.parse(job.rangeTo)); // the job's window, checked again here
    const stored = await storeArchivePage(deps.db, { jobId: job.id, chatId: job.chatId, batchId: job.importBatchId, messages: inRange, defaultMarket: deps.defaultMarket ?? "NSE", now: now() });
    if (!job.importBatchId) await setArchiveBatch(deps.db, job.id, stored.batchId);
    const dates = inRange.map((m) => m.date * 1000);
    const row = await recordArchivePage(deps.db, job.id, {
      read: page.read, imported: stored.imported, duplicates: stored.duplicates, revisions: stored.revisions, skippedNoText: page.skippedNoText + (page.messages.length - inRange.length) + stored.invalid, nextCursor: page.nextCursor,
      oldestAt: dates.length ? new Date(Math.min(...dates)) : null, newestAt: dates.length ? new Date(Math.max(...dates)) : null, reachedStart: page.reachedStart,
    });
    deps.log.info("capture.archive.page", { jobId: job.id, page: page.page, read: page.read, imported: stored.imported, duplicates: stored.duplicates, state: row?.state ?? "GONE" });
    if (row && row.state === "DONE") await audit("TELEGRAM_ARCHIVE_DONE", job.channelId, { jobId: job.id, read: row.messagesRead, imported: row.messagesImported, duplicates: row.duplicates, oldest: row.oldestReachedAt });
    return reply.send({ continue: row !== null && row.state === "RUNNING", state: row?.state ?? "GONE", imported: stored.imported, duplicates: stored.duplicates });
  });
}

export interface ArchivePage { jobId: string; channelId: string; chatId: string; page: number; read: number; skippedNoText: number; nextCursor: number; reachedStart: boolean; messages: ArchiveMessage[] }
/** The capture client's page (services/telegram-capture mapping.build_archive_payload), validated field by field; anything else is refused. */
export function parseArchivePage(b: Record<string, unknown>): ArchivePage | null {
  const allowed = new Set(["schemaVersion", "jobId", "channelId", "chatId", "page", "read", "skippedNoText", "nextCursor", "reachedStart", "oldestDate", "newestDate", "messages"]);
  if (Object.keys(b).some((k) => !allowed.has(k)) || b["schemaVersion"] !== 1) return null;
  const jobId = b["jobId"], channelId = b["channelId"], chatId = b["chatId"], list = b["messages"];
  if (typeof jobId !== "string" || !UUID.test(jobId) || typeof channelId !== "string" || !UUID.test(channelId) || typeof chatId !== "string" || !CHAT_ID_RE.test(chatId) || !Array.isArray(list) || list.length > 100) return null;
  const page = intIn(b["page"], 1, 1000), read = intIn(b["read"], 0, 100), skipped = intIn(b["skippedNoText"], 0, 100), cursor = typeof b["nextCursor"] === "number" && Number.isSafeInteger(b["nextCursor"]) && b["nextCursor"] >= 0 ? b["nextCursor"] : null;
  if (page === null || read === null || skipped === null || cursor === null || typeof b["reachedStart"] !== "boolean") return null;
  const messages: ArchiveMessage[] = [];
  for (const m of list) {
    if (!isRecord(m) || Object.keys(m).some((k) => !["id", "date", "editDate", "text", "replyToMessageId", "views", "forwards"].includes(k))) return null;
    const id = m["id"], date = m["date"], text = m["text"];
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0 || typeof date !== "number" || !Number.isInteger(date) || date < 1_375_315_200 || typeof text !== "string" || text.length === 0 || text.length > 20_000) return null;
    const opt = (k: string): number | null => { const v = m[k]; return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null; };
    if (m["editDate"] !== undefined && opt("editDate") === null) return null;
    messages.push({ id, date, text, editDate: opt("editDate"), replyToMessageId: opt("replyToMessageId"), views: opt("views"), forwards: opt("forwards") });
  }
  return { jobId, channelId, chatId, page, read, skippedNoText: skipped, nextCursor: cursor, reachedStart: b["reachedStart"], messages };
}
