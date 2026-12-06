/**
 * SIGNAL HISTORY AND LEARNING (owner request, 5 Dec 2026: "import 1 year / 2 years of data from the Telegram signal channels, decode those signals, learn how successful trades are generated,
 * find independent opportunities, and send signals to traders"). ADMINISTRATORS only (an ADMIN session; anyone else 403); activating a rule set is the platform owner's (SUPER_ADMIN). Every write
 * is audited. The API never talks to Telegram: an import is carried out by the capture client through the internal capture endpoints (internalCapture.ts).
 *
 *   GET  /admin/signal-history/imports                    archive jobs (state, messages read / imported, oldest reached, errors) and the capture client's sign-in state
 *   GET  /admin/signal-history/imports/:id                one job
 *   POST /admin/signal-history/imports                    { channelId, days (1-730) | from + to, maxMessages? } start a resumable import of one followed SIGNAL channel. Refused with a reason when the
 *                                                         owner's Telegram account is not signed in to the capture client, the channel is not verified, or a job is already active
 *   POST /admin/signal-history/imports/:id/cancel         stop a job (what was imported stays)
 *   POST /admin/signal-history/evaluate                   decode and score the archived calls on the stored price series (calls without data WAIT and name the series)
 *   GET  /admin/signal-history/performance                win rate, expectancy, sample size and reliability, overall, per channel and per pattern
 *   GET  /admin/signal-history/market-data                the series the waiting calls need, and the stored series
 *   POST /admin/signal-history/market-data/fetch          the FEED OWNER fetches the index bars (NIFTY, BANKNIFTY, SENSEX) the waiting calls need through their read-only Kite connection
 *   POST /admin/signal-history/market-data/upload         { dataset } a twins-historical-bars-v1 document (index, equity or expired option premium bars), validated strictly, stored as FILE_UPLOAD
 *   POST /admin/signal-history/learning/run               learn a new rule-set version (chronological holdout + walk-forward); PROPOSED, never used until activated
 *   GET  /admin/signal-history/learning/rule-sets         every version, and the active one
 *   GET  /admin/signal-history/learning/rule-sets/:id     one version with its validated and rejected rules and the reasons
 *   POST /admin/signal-history/learning/rule-sets/:id/activate   { note } SUPER_ADMIN: the scanner uses this set's VALIDATED rules from its next scan (the previous set is retired)
 *   POST /admin/signal-history/learning/rule-sets/:id/retire     SUPER_ADMIN: the scanner stops using it
 *   GET  /admin/signal-history/track-records              each archived channel's TRACK RECORD as research reads it: the trust tier and sample size its live identifier resolves to now
 *                                                         (source-intelligence-v1), the channel playbook in use, and whether a measured playbook could be activated (and why not)
 *   POST /admin/signal-history/track-records/rebuild      { channel? } rebuild the track record (outcome labels on the stored series, the explicit live-identifier link, the point-in-time
 *                                                         scorecard and trust tier, the pattern library) of one archived channel or of all; also run after every evaluation
 *   POST /admin/signal-history/track-records/playbook     { channel, expectedVersion, idempotencyKey, note } SUPER_ADMIN: use the channel's MEASURED playbook (described on its oldest 30% of
 *                                                         calls, evaluated out of sample on the rest; the existing owner activation). It changes the strength of that channel's signals.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { sql } from "drizzle-orm";
import { PlatformError, toErrorBody, type Principal } from "@twins/types";
import type { AuthService } from "@twins/auth";
import {
  ARCHIVE_MAX_DAYS, ARCHIVE_MAX_MESSAGES, activateRuleSet, cancelArchiveJob, createArchiveJob, getArchiveJob, getCaptureState, getRuleSet, getTelegramChannel, listArchiveJobs, listTelegramChannels, listRuleSets, listSeries, retireRuleSet,
  type ArchiveJobRow, type Db, type IntegrationInstanceRow,
} from "@twins/database";
import { NO_FEED_REASON, mayUseMarketData, type MarketFeedScope } from "@twins/shared";
import { channelIdentifierOf } from "@twins/adapter-telegram";
import { resolveTelegramSource } from "@twins/ingestion";
import {
  activateMeasuredPlaybook, archiveChatId, archivedChannels as archivedChannelLabels, channelPlaybookState, PLAYBOOK_MINIMUM_RESOLVED as MIN_ACTIVATION_RESOLVED, PlaybookError, TRUST_MINIMUM_SAMPLE, trustAsOf, measuredCalls, planMeasuredPlaybook, rebuildTrackRecords, resolveSignalEvalConfig, trackRecordAsOf, type ChannelTrackRecordResult, type TrackRecordsReport,
} from "@twins/quant";
import {
  BarsDatasetInvalid, DEFAULT_LEARNING_METHOD, PERFORMANCE_DIMENSIONS, validateBarsDataset, evaluateArchivedSignals, fetchNeededIndexBars, learnSignalRules, marketDataNeeds, signalPerformance, storeSeriesBars, type IndexBarsFetch, type LearningMethod, type PerformanceDimension,
} from "@twins/quant";
import { requireAdmin, requireSession } from "./authApi.js";
import { captureStatus } from "./telegramChannelsApi.js";
import type { OwnerFeedSource } from "./integrations/ownerFeed.js";
import { pickKiteConnection } from "./integrations/ownerFeedSchedule.js";
import { body, query, uuid } from "./userApi.js";

export const SIGNAL_HISTORY_API_VERSION = "signal-history-v1";
const DAY = 86_400_000;
const CAPTURE_FRESH_MS = 3 * 60_000;
/** The read-only market data the feed owner can lend the evaluation, or the reason it cannot (no feed owner, not the feed owner, no Kite connection, sign-in needed). */
export type MarketBarsResolver = (userId: string) => Promise<{ ok: true; fetch: IndexBarsFetch } | { ok: false; reason: string; message: string }>;
export interface SignalHistoryDeps { auth: AuthService; db: Db; now?: () => Date; marketBars?: MarketBarsResolver; defaultMarket?: string }

const jobView = (j: ArchiveJobRow) => ({
  id: j.id, channelId: j.channelId, state: j.state, rangeFrom: j.rangeFrom, rangeTo: j.rangeTo, maxMessages: j.maxMessages, pages: j.pages, messagesRead: j.messagesRead, messagesImported: j.messagesImported,
  duplicates: j.duplicates, revisions: j.revisions, skipped: j.skippedNoText, oldestReachedAt: j.oldestReachedAt, newestSeenAt: j.newestSeenAt, floodWaitUntil: j.floodWaitUntil, lastErrorCode: j.lastErrorCode,
  errors: j.errors.slice(0, 20), requestedAt: j.requestedAt, startedAt: j.startedAt, lastPageAt: j.lastPageAt, finishedAt: j.finishedAt,
  progress: j.oldestReachedAt === null ? 0 : Math.max(0, Math.min(1, Math.round(((Date.parse(j.rangeTo) - Date.parse(j.oldestReachedAt)) / Math.max(1, Date.parse(j.rangeTo) - Date.parse(j.rangeFrom))) * 1000) / 1000)),
});
/** A channel's rebuilt track record, identifiers, tiers and counts only. */
const trackView = (c: ChannelTrackRecordResult) => ({
  channel: c.channel, liveLabel: c.liveLabel, status: c.status, asOf: c.asOf, tier: c.trust.tier, tierLabel: c.trust.label, reason: c.trust.reason, evaluable: c.trust.evaluable, scorecardAsOf: c.trust.asOf,
  labelled: c.evaluation.runs.reduce((n, r) => n + r.labelled, 0), skippedMixedBatches: c.evaluation.skippedMixedBatches, aliasLinked: c.alias.linked, aliasReason: c.alias.reason,
});
const NUM_KEYS: ReadonlyArray<keyof LearningMethod> = ["holdoutFraction", "minTrainTrades", "minHoldoutTrades", "minTrainExpectancyR", "minHoldoutRetention", "walkForwardFolds", "maxConditions"];

export function registerSignalHistoryRoutes(app: FastifyInstance, d: SignalHistoryDeps): void {
  const now = d.now ?? (() => new Date());
  const send = (reply: FastifyReply, e: unknown): FastifyReply => { const { status, body: b } = toErrorBody(e); return reply.code(status).send(b); };
  const admin = async (req: FastifyRequest): Promise<Extract<Principal, { kind: "user" }>> => { const p = requireAdmin(await requireSession(d.auth, req)); if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted"); return p; };
  const audit = (userId: string, event: string, entityId: string | null, meta: Record<string, unknown>): Promise<unknown> =>
    d.db.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), ${event}, 'signal_history', ${entityId}::uuid, 'user', ${userId}, ${JSON.stringify(meta)}::jsonb)`);
  type Req = FastifyRequest<{ Params: { id?: string } }>;
  const get = (path: string, keys: readonly string[], h: (u: Extract<Principal, { kind: "user" }>, req: Req, q: Record<string, string>) => Promise<unknown>): void => {
    app.get(path, async (req, reply) => { try { const u = await admin(req); const q = query(req as never, keys); return reply.header("cache-control", "no-store").send(await h(u, req as Req, q)); } catch (e) { return send(reply, e); } });
  };
  const post = (path: string, fields: readonly string[], required: readonly string[], h: (u: Extract<Principal, { kind: "user" }>, req: Req, b: Record<string, unknown>) => Promise<{ status?: number; body: unknown }>): void => {
    app.post(path, async (req, reply) => { try { const u = await admin(req); query(req as never, []); const r = await h(u, req as Req, body(req as never, fields, required)); return reply.code(r.status ?? 200).header("cache-control", "no-store").send(r.body); } catch (e) { return send(reply, e); } });
  };
  const owner = (p: Extract<Principal, { kind: "user" }>): void => { if (!p.roles.includes("SUPER_ADMIN")) throw new PlatformError("FORBIDDEN", "only the platform owner may change which learned rules the scanner uses", ["owner_only"]); };
  const capture = async () => { const c = await getCaptureState(d.db); return { status: captureStatus(c, now().getTime()), authorizationState: c.authorizationState, lastSeenAt: c.lastSeenAt, floodWaitUntil: c.floodWaitUntil }; };
  /** The live channel identifier of a Telegram chat id: the capture path's stored source when one exists, else the identifier user capture gives it (`tg_chat_<chat id>`). */
  const liveOf = async (chat: string): Promise<{ label: string; sourceId: string | null }> => {
    const r = ((await d.db.execute(sql`select id::text as id, channel_identifier from telegram_sources where chat_id = ${chat} limit 1`)) as unknown as { rows: Array<{ id: string; channel_identifier: string }> }).rows[0];
    return r ? { label: r.channel_identifier, sourceId: r.id } : { label: channelIdentifierOf(Number(chat)), sourceId: null };
  };
  const buildTrackRecords = async (userId: string, labels: readonly string[], trigger: "EVALUATION" | "MANUAL"): Promise<TrackRecordsReport> => {
    const channels: Array<{ channel: string; liveLabel: string | null }> = [];
    for (const channel of labels) { const chat = archiveChatId(channel); if (chat) channels.push({ channel, liveLabel: (await liveOf(chat)).label }); }
    const rep = await rebuildTrackRecords(d.db, { channels, asOf: trackRecordAsOf(now()) });
    for (const c of rep.channels) await audit(userId, "SIGNAL_HISTORY_TRACK_RECORD_BUILT", null, { trigger, channel: c.channel, liveLabel: c.liveLabel, status: c.status, tier: c.trust.tier, evaluable: c.trust.evaluable, asOf: c.asOf,
      scorecardRunId: c.scorecard?.runId ?? null, scorecardCreated: c.scorecard?.created ?? false, evaluationRunIds: c.evaluation.runs.map((x) => x.runId), skippedMixedBatches: c.evaluation.skippedMixedBatches, aliasLinked: c.alias.linked, aliasReason: c.alias.reason });
    for (const f of rep.failed) await audit(userId, "SIGNAL_HISTORY_TRACK_RECORD_FAILED", null, { trigger, channel: f.channel, code: f.code });
    return rep;
  };

  // ── 1. import ──
  get("/admin/signal-history/imports", ["channelId"], async (_u, _req, q) => {
    const channelId = q["channelId"] !== undefined ? uuid(q["channelId"], "channelId") : undefined;
    const jobs = await listArchiveJobs(d.db, { ...(channelId ? { channelId } : {}), limit: 100 });
    return { version: SIGNAL_HISTORY_API_VERSION, capture: await capture(), limits: { maxDays: ARCHIVE_MAX_DAYS, maxMessages: ARCHIVE_MAX_MESSAGES, pagesPerRound: 10, messagesPerPage: 50 }, jobs: jobs.map(jobView),
      notes: ["The owner's Telegram account must be signed in to the capture client (the owner signs in once, in their own terminal); TWINS never signs in by itself.", "Imported history is research data: it never becomes a live signal, a risk decision or a trade.", "A Telegram flood-wait pauses the job until Telegram's wait has ended; it then resumes from the oldest message reached."] };
  });
  get("/admin/signal-history/imports/:id", [], async (_u, req) => { const j = await getArchiveJob(d.db, uuid(req.params.id, "id")); if (!j) throw new PlatformError("NOT_FOUND", "not found"); return { job: jobView(j), capture: await capture() }; });
  post("/admin/signal-history/imports", ["channelId", "days", "from", "to", "maxMessages"], ["channelId"], async (u, _req, b) => {
    const channelId = uuid(typeof b["channelId"] === "string" ? b["channelId"] : undefined, "channelId");
    const t = now();
    let from: Date, to: Date;
    if (b["days"] !== undefined) {
      if (typeof b["days"] !== "number" || !Number.isInteger(b["days"]) || b["days"] < 1 || b["days"] > ARCHIVE_MAX_DAYS || b["from"] !== undefined || b["to"] !== undefined) throw new PlatformError("VALIDATION", `give days (1-${ARCHIVE_MAX_DAYS}) or from and to`, ["bad_range"]);
      to = t; from = new Date(t.getTime() - b["days"] * DAY);
    } else {
      const f = typeof b["from"] === "string" ? new Date(b["from"]) : null, e = typeof b["to"] === "string" ? new Date(b["to"]) : t;
      if (!f || Number.isNaN(f.getTime()) || Number.isNaN(e.getTime()) || !(e > f) || e.getTime() > t.getTime() + 60_000 || e.getTime() - f.getTime() > ARCHIVE_MAX_DAYS * DAY) throw new PlatformError("VALIDATION", `the range must end by now and span at most ${ARCHIVE_MAX_DAYS} days`, ["bad_range"]);
      from = f; to = e;
    }
    const maxMessages = b["maxMessages"] === undefined ? ARCHIVE_MAX_MESSAGES : b["maxMessages"];
    if (typeof maxMessages !== "number" || !Number.isInteger(maxMessages) || maxMessages < 1 || maxMessages > ARCHIVE_MAX_MESSAGES) throw new PlatformError("VALIDATION", `maxMessages must be 1-${ARCHIVE_MAX_MESSAGES}`, ["bad_size"]);
    const c = await getTelegramChannel(d.db, channelId);
    if (!c || c.state === "REMOVED") throw new PlatformError("NOT_FOUND", "not found");
    if (c.purpose !== "SIGNAL") throw new PlatformError("CONFLICT", "only a SIGNAL channel's history is imported for learning", ["not_a_signal_channel"]);
    if ((c.state !== "ACTIVE" && c.state !== "PAUSED") || !c.chatId) throw new PlatformError("CONFLICT", "verify the channel first: the capture client must have confirmed it can read it", ["channel_not_verified"]);
    const cap = await capture();
    if (cap.authorizationState !== "READY" || cap.lastSeenAt === null || t.getTime() - Date.parse(cap.lastSeenAt) > CAPTURE_FRESH_MS) {
      throw new PlatformError("CONFLICT", cap.authorizationState === "READY" ? "the capture client has not reported in the last 3 minutes, so nothing was started" : "the owner's Telegram account is not signed in to the capture client, so the history cannot be read. The owner signs in once in their own terminal (main.py login); TWINS never signs in by itself.", [cap.authorizationState === "READY" ? "capture_offline" : "telegram_not_signed_in", `capture_state:${cap.status}`]);
    }
    const r = await createArchiveJob(d.db, { channelId, chatId: c.chatId, rangeFrom: from, rangeTo: to, maxMessages, requestedBy: u.userId });
    if (!r.created) throw new PlatformError("CONFLICT", "an import of this channel is already running; cancel it first or wait for it", ["active_job_exists", ...(r.job ? [`job:${r.job.id}`] : [])]);
    await audit(u.userId, "SIGNAL_HISTORY_IMPORT_REQUESTED", r.job.id, { channelId, from: from.toISOString(), to: to.toISOString(), maxMessages });
    return { status: 201, body: { job: jobView(r.job) } };
  });
  post("/admin/signal-history/imports/:id/cancel", [], [], async (u, req) => {
    const id = uuid(req.params.id, "id"), j = await cancelArchiveJob(d.db, id);
    if (!j) { if (!(await getArchiveJob(d.db, id))) throw new PlatformError("NOT_FOUND", "not found"); throw new PlatformError("CONFLICT", "this import has already finished", ["not_active"]); }
    await audit(u.userId, "SIGNAL_HISTORY_IMPORT_CANCELLED", id, { read: j.messagesRead, imported: j.messagesImported });
    return { body: { job: jobView(j) } };
  });

  // ── 2. decode + evaluate ──
  post("/admin/signal-history/evaluate", [], [], async (u) => {
    const rep = await evaluateArchivedSignals(d.db, { asOf: now(), config: { defaultMarket: d.defaultMarket ?? "NSE" }, maxCalls: 20_000 });
    await audit(u.userId, "SIGNAL_HISTORY_EVALUATED", null, { version: rep.version, calls: rep.calls, byState: rep.byState });
    // the evaluated history becomes each channel's TRACK RECORD (scorecard, trust tier, pattern library) as research reads it; a failure here never undoes the evaluation
    let trackRecords: ReturnType<typeof trackView>[] | null = null, trackRecordError: string | null = null;
    try { trackRecords = (await buildTrackRecords(u.userId, await archivedChannelLabels(d.db), "EVALUATION")).channels.map(trackView); } catch { trackRecordError = "TRACK_RECORD_FAILED"; }
    return { body: { report: rep, trackRecords, ...(trackRecordError ? { trackRecordError } : {}), note: "Calls waiting for market data are evaluated as soon as their series is stored (fetch from Kite or upload a file, then evaluate again). No price is ever estimated. Each channel's track record (trust tier and sample size) was rebuilt from the evaluated calls." } };
  });
  get("/admin/signal-history/performance", ["channel", "dimension"], async (_u, _req, q) => {
    const channel = q["channel"], dim = q["dimension"];
    if (channel !== undefined && !/^telegram:-100\d{9,13}$/.test(channel)) throw new PlatformError("VALIDATION", "channel must be telegram:<chat id>", ["bad_channel"]);
    if (dim !== undefined && !(PERFORMANCE_DIMENSIONS as readonly string[]).includes(dim)) throw new PlatformError("VALIDATION", `dimension must be one of ${PERFORMANCE_DIMENSIONS.join(", ")}`, ["bad_dimension"]);
    return { performance: await signalPerformance(d.db, { config: { defaultMarket: d.defaultMarket ?? "NSE" }, ...(channel ? { channelLabel: channel } : {}), ...(dim ? { dimensions: [dim as PerformanceDimension] } : {}) }) };
  });

  // ── market data ──
  get("/admin/signal-history/market-data", [], async () => ({ needs: (await marketDataNeeds(d.db, { config: { defaultMarket: d.defaultMarket ?? "NSE" } })).slice(0, 200), series: await listSeries(d.db),
    notes: ["Index bars (NIFTY, BANKNIFTY, SENSEX) come from the feed owner's read-only Kite connection (Fetch).", "Kite has no history for EXPIRED option contracts: option calls scored on the premium wait until their premium bars are uploaded as a twins-historical-bars-v1 file."] }));
  post("/admin/signal-history/market-data/fetch", [], [], async (u) => {
    const src = d.marketBars ? await d.marketBars(u.userId) : { ok: false as const, reason: "no_market_data_source", message: "no market-data source is wired on this server" };
    if (!src.ok) throw new PlatformError("CONFLICT", src.message, [src.reason]);
    const rep = await fetchNeededIndexBars(d.db, { fetch: src.fetch, now: now(), maxRequests: 12, createdBy: "service:signal-history", config: { defaultMarket: d.defaultMarket ?? "NSE" } });
    await audit(u.userId, "SIGNAL_HISTORY_BARS_FETCHED", null, { requested: rep.requested, stored: rep.stored, failed: rep.failed.length });
    return { body: { report: rep } };
  });
  post("/admin/signal-history/market-data/upload", ["dataset"], ["dataset"], async (u, _req, b) => {
    let ds;
    try { ds = validateBarsDataset(b["dataset"]); } catch (e) { throw new PlatformError("VALIDATION", "the dataset is not a valid twins-historical-bars-v1 document", [e instanceof BarsDatasetInvalid ? e.code : "dataset_invalid"]); }
    const out: Array<{ symbol: string; kind: string; inserted: number; ignored: number; rejected: number }> = [];
    for (const s of ds.series) {
      if (![60, 180, 300, 600, 900, 1800, 3600, 86_400].includes(s.intervalSeconds)) throw new PlatformError("VALIDATION", "bar intervals must be 1, 3, 5, 10, 15, 30 or 60 minutes, or a day", ["interval_unsupported"]);
      const r = await storeSeriesBars(d.db, { meta: { kind: s.key.kind, symbol: s.key.symbol, market: s.key.market, strike: s.key.strike, optionType: s.key.optionType, expiry: s.key.expiry, intervalSeconds: s.intervalSeconds, allowedGapSeconds: Math.max(60, Math.min(s.allowedGapSeconds, 2_592_000)) }, source: "FILE_UPLOAD", createdBy: "service:signal-history",
        bars: s.bars.map((x) => ({ t: x.ts.toISOString(), o: x.open, h: x.high, l: x.low, c: x.close, v: x.volume, oi: x.openInterest })) });
      out.push({ symbol: s.key.symbol, kind: s.key.kind, inserted: r.inserted, ignored: r.ignored, rejected: r.rejected });
    }
    await audit(u.userId, "SIGNAL_HISTORY_BARS_UPLOADED", null, { provider: ds.providerId, dataset: ds.datasetId, version: ds.datasetVersion, series: out.length });
    return { body: { stored: out } };
  });

  // ── 3. learn ──
  post("/admin/signal-history/learning/run", ["method"], [], async (u, _req, b) => {
    const m = b["method"] ?? {};
    if (typeof m !== "object" || m === null || Array.isArray(m)) throw new PlatformError("VALIDATION", "method must be an object", ["bad_method"]);
    const method: Partial<LearningMethod> = {};
    for (const [k, v] of Object.entries(m as Record<string, unknown>)) {
      if (!NUM_KEYS.includes(k as keyof LearningMethod) || typeof v !== "number" || !Number.isFinite(v)) throw new PlatformError("VALIDATION", `method fields: ${NUM_KEYS.join(", ")} (numbers)`, ["bad_method"]);
      (method as Record<string, number>)[k] = v;
    }
    let r;
    try { r = await learnSignalRules(d.db, { createdBy: `user:${u.userId}`, method, config: { defaultMarket: d.defaultMarket ?? "NSE" } }); } catch (e) { if (e instanceof Error && /must be|bad /.test(e.message)) throw new PlatformError("VALIDATION", e.message.slice(0, 120), ["bad_method"]); throw e; }
    if (r.status === "REFUSED") return { status: 409, body: { status: "REFUSED", reason: r.reason, summary: { samples: r.result.samples, train: r.result.train, holdout: r.result.holdout } } };
    await audit(u.userId, "SIGNAL_RULES_LEARNED", r.ruleSet.id, { version: r.ruleSet.version, status: r.status, validated: r.ruleSet.validatedRules, samples: r.ruleSet.samples });
    return { status: r.status === "CREATED" ? 201 : 200, body: { status: r.status, ruleSet: r.ruleSet, validated: r.result.rules.filter((x) => x.status === "VALIDATED").length, rejected: r.result.rules.filter((x) => x.status === "REJECTED").length } };
  });
  get("/admin/signal-history/learning/rule-sets", [], async () => { const sets = await listRuleSets(d.db, 50); return { ruleSets: sets, active: sets.find((s) => s.state === "ACTIVE") ?? null, defaultMethod: DEFAULT_LEARNING_METHOD }; });
  get("/admin/signal-history/learning/rule-sets/:id", [], async (_u, req) => { const s = await getRuleSet(d.db, uuid(req.params.id, "id")); if (!s) throw new PlatformError("NOT_FOUND", "not found"); return s; });
  post("/admin/signal-history/learning/rule-sets/:id/activate", ["note"], ["note"], async (u, req, b) => {
    owner(u);
    const note = typeof b["note"] === "string" ? b["note"].trim() : "";
    if (note.length < 10 || note.length > 300) throw new PlatformError("VALIDATION", "say why, in 10-300 characters", ["bad_note"]);
    const id = uuid(req.params.id, "id"), r = await activateRuleSet(d.db, id, u.userId);
    if (!r.ok) { if (r.reason === "NOT_FOUND") throw new PlatformError("NOT_FOUND", "not found"); throw new PlatformError("CONFLICT", r.reason === "NO_VALIDATED_RULES" ? "this rule set has no validated rule: nothing would be used" : "only a proposed rule set can be activated", [r.reason.toLowerCase()]); }
    await audit(u.userId, "SIGNAL_RULE_SET_ACTIVATED", id, { version: r.ruleSet.version, retiredVersion: r.retired, note: note.slice(0, 300) });
    return { body: { ruleSet: r.ruleSet, retiredVersion: r.retired, note: "The opportunity scanner uses this set's VALIDATED rules from its next scan. A matching setup becomes a research candidate (source INDEPENDENT) and goes through research, stop-loss validation, risk and the release gate like every other." } };
  });
  post("/admin/signal-history/learning/rule-sets/:id/retire", [], [], async (u, req) => {
    owner(u);
    const id = uuid(req.params.id, "id"), s = await retireRuleSet(d.db, id);
    if (!s) { if (!(await getRuleSet(d.db, id))) throw new PlatformError("NOT_FOUND", "not found"); throw new PlatformError("CONFLICT", "this rule set is already retired", ["not_active"]); }
    await audit(u.userId, "SIGNAL_RULE_SET_RETIRED", id, { version: s.version });
    return { body: { ruleSet: s } };
  });

  // ── 4. the channel's track record (what research reads) and its measured playbook ──
  const CHANNEL = /^telegram:-100\d{9,13}$/;
  const archived = async (channel: unknown): Promise<string> => {
    if (typeof channel !== "string" || !CHANNEL.test(channel)) throw new PlatformError("VALIDATION", "channel must be telegram:<chat id>", ["bad_channel"]);
    if (!(await archivedChannelLabels(d.db)).includes(channel)) throw new PlatformError("NOT_FOUND", "no imported history for this channel", ["no_history"]);
    return channel;
  };
  get("/admin/signal-history/track-records", [], async () => {
    const t = now(), cfg = resolveSignalEvalConfig({ defaultMarket: d.defaultMarket ?? "NSE" }), chans = await listTelegramChannels(d.db, { includeRemoved: true });
    const builds = new Map(((await d.db.execute(sql`select distinct on (metadata->>'channel') metadata->>'channel' as channel, created_at, metadata from audit_events where event_type = 'SIGNAL_HISTORY_TRACK_RECORD_BUILT' order by metadata->>'channel', created_at desc`)) as unknown as { rows: Array<{ channel: string; created_at: string | Date; metadata: Record<string, unknown> }> }).rows.map((r) => [r.channel, r]));
    const channels = [];
    for (const label of (await archivedChannelLabels(d.db)).filter((l) => CHANNEL.test(l))) {
      const chat = archiveChatId(label) as string, ch = chans.find((c) => c.chatId === chat) ?? null, live = await liveOf(chat), trust = await trustAsOf(d.db, live.label, t);
      const calls = await measuredCalls(d.db, { channel: label, asOf: t, config: cfg }), plan = planMeasuredPlaybook(calls, t, cfg.costPerTradeR), last = builds.get(label);
      const pb = live.sourceId ? await channelPlaybookState(d.db, live.sourceId) : { playbooks: 0, playbookId: null, latestVersion: 0, active: null };
      channels.push({
        channel: label, channelId: ch?.id ?? null, title: ch?.title ?? (ch?.username ? `@${ch.username}` : null), liveLabel: live.label,
        trust: { tier: trust.tier, label: trust.label, reason: trust.reason, evaluable: trust.evaluable, asOf: trust.asOf, pointInTime: trust.pointInTime ?? null },
        lastBuild: last ? { at: new Date(last.created_at).toISOString(), status: String(last.metadata["status"] ?? ""), trigger: String(last.metadata["trigger"] ?? ""), aliasLinked: last.metadata["aliasLinked"] === true } : null,
        playbook: { latestVersion: pb.latestVersion, playbooks: pb.playbooks, active: pb.active },
        measured: { evaluatedCalls: calls.length, profileCalls: plan.profileCalls, resolvedOutOfSample: plan.evaluation.resolved,
          avgR: typeof plan.evaluation.metrics["avgR"] === "number" ? plan.evaluation.metrics["avgR"] : null, winRate: typeof plan.evaluation.metrics["winRate"] === "number" ? plan.evaluation.metrics["winRate"] : null, refusals: plan.refusals },
      });
    }
    return { version: "signal-history-track-record-v1", minimumSample: TRUST_MINIMUM_SAMPLE, minimumPlaybookResolved: MIN_ACTIVATION_RESOLVED, channels,
      notes: ["The trust tier is what research reads for a live signal from this channel, point in time: only calls resolved before the signal count.", `Fewer than ${TRUST_MINIMUM_SAMPLE} evaluable calls stay "insufficient evidence": research treats the channel with caution and its signals are not released automatically.`, "Historical association only; not a forecast."] };
  });
  post("/admin/signal-history/track-records/rebuild", ["channel"], [], async (u, _req, b) => {
    const labels = b["channel"] === undefined ? (await archivedChannelLabels(d.db)).filter((l) => CHANNEL.test(l)) : [await archived(b["channel"])];
    const rep = await buildTrackRecords(u.userId, labels, "MANUAL");
    return { body: { asOf: rep.asOf, trackRecords: rep.channels.map(trackView), failed: rep.failed } };
  });
  post("/admin/signal-history/track-records/playbook", ["channel", "expectedVersion", "idempotencyKey", "note"], ["channel", "expectedVersion", "idempotencyKey", "note"], async (u, _req, b) => {
    owner(u);
    const key = b["idempotencyKey"], expectedVersion = b["expectedVersion"], note = typeof b["note"] === "string" ? b["note"].trim() : "";
    if (typeof key !== "string" || !/^[A-Za-z0-9_-]{8,80}$/.test(key)) throw new PlatformError("VALIDATION", "idempotencyKey must be 8-80 letters, digits, - or _", ["bad_idempotency_key"]);
    if (typeof expectedVersion !== "number" || !Number.isInteger(expectedVersion) || expectedVersion < 0) throw new PlatformError("VALIDATION", "expectedVersion must be the playbook version you saw (0 when there is none)", ["bad_expected_version"]);
    if (note.length < 10 || note.length > 300) throw new PlatformError("VALIDATION", "say why, in 10-300 characters", ["bad_note"]);
    const channel = await archived(b["channel"]);
    const prior = ((await d.db.execute(sql`select metadata from audit_events where event_type = 'SIGNAL_HISTORY_PLAYBOOK_ACTIVATED' and metadata->>'idempotencyKey' = ${key} order by created_at limit 1`)) as unknown as { rows: Array<{ metadata: Record<string, unknown> }> }).rows[0];
    if (prior) {
      if (prior.metadata["channel"] !== channel) throw new PlatformError("CONFLICT", "this idempotency key was used for another channel", ["idempotency_key_reused"]);
      return { body: { ...(prior.metadata["result"] as Record<string, unknown>), replayed: true } };
    }
    const t = now(), cfg = resolveSignalEvalConfig({ defaultMarket: d.defaultMarket ?? "NSE" }), chat = archiveChatId(channel) as string, live = await liveOf(chat);
    const refuse = (reasons: string[], evaluation: { resolved: number; driftFlag: boolean } | null, latest: number | null): never => {
      if (reasons.includes("stale_version")) throw new PlatformError("CONFLICT", `the channel's playbook changed since you read it (latest version ${latest ?? 0}): nothing was written`, ["stale_version"]);
      throw new PlatformError("CONFLICT", `the measured playbook cannot be used: ${reasons.join(", ")}${evaluation ? ` (${evaluation.resolved} resolved calls out of sample, ${MIN_ACTIVATION_RESOLVED} needed)` : ""}`, reasons);
    };
    let sourceId = live.sourceId;
    if (!sourceId) {
      // no live message from this channel yet: nothing to supersede, so the owner saw version 0; the plan is checked before the channel's live source is registered
      if (expectedVersion !== 0) refuse(["stale_version"], null, 0);
      const plan = planMeasuredPlaybook(await measuredCalls(d.db, { channel, asOf: t, config: cfg }), t, cfg.costPerTradeR);
      if (plan.refusals.length) refuse(plan.refusals, plan.evaluation, 0);
      const ch = (await listTelegramChannels(d.db, { includeRemoved: true })).find((c) => c.chatId === chat);
      sourceId = await resolveTelegramSource(d.db as never, { channelIdentifier: channelIdentifierOf(Number(chat)), chatId: chat, displayName: ch?.title ?? undefined });
    }
    let r;
    try { r = await activateMeasuredPlaybook(d.db, { channel, telegramSourceId: sourceId, ownerId: u.userId, expectedVersion, note, asOf: t, config: cfg }); }
    catch (e) { if (e instanceof PlaybookError) refuse(e.reasons.length ? e.reasons : [e.code], null, null); throw e; }
    if (r.status === "REFUSED") return refuse(r.reasons, r.evaluation, r.latestVersion);
    const m = r.evaluation.metrics, result = {
      status: "ACTIVATED", channel, playbook: { playbookId: r.playbookId, version: r.version, activatedBy: "platform owner" },
      evaluation: { resolved: r.evaluation.resolved, avgR: typeof m["avgR"] === "number" ? m["avgR"] : null, winRate: typeof m["winRate"] === "number" ? m["winRate"] : null, drift: String(m["drift"] ?? "UNKNOWN"), profileCalls: r.profileCalls, profileWindowEnd: r.profileWindowEnd, costPerTradeR: cfg.costPerTradeR },
      note: "From now on the strength of this channel's signals includes this playbook's out-of-sample result (the strategy component). Every other check (research, stop-loss, risk, the release gate, each trader's rules) is unchanged.",
    };
    await audit(u.userId, "SIGNAL_HISTORY_PLAYBOOK_ACTIVATED", r.playbookId, { channel, idempotencyKey: key, expectedVersion, version: r.version, resolved: r.evaluation.resolved, note: note.slice(0, 300), result });
    return { status: 201, body: result };
  });
}

/**
 * The production resolver: ONLY the feed owner (the administrator whose read-only Kite connection supplies market data, D13) can lend it, and only through their ONE enabled, signed-in Kite
 * connection (the same pick as the owner feed schedule). Kite tokens expire at 06:00 IST every day: without today's sign-in the fetch is refused with that reason and the calls keep waiting.
 */
export function kiteMarketBarsResolver(o: {
  scope: MarketFeedScope; listInstances: (userId: string) => Promise<IntegrationInstanceRow[]>; feedSource: (userId: string, instanceId: string) => Promise<OwnerFeedSource>; now?: () => Date;
}): MarketBarsResolver {
  return async (userId) => {
    if (o.scope.mode !== "OWNER_ONLY") return { ok: false, reason: "no_feed_owner", message: "no market feed owner is configured on this server" };
    if (!mayUseMarketData(o.scope, userId)) return { ok: false, reason: NO_FEED_REASON, message: "only the feed owner can lend their read-only Kite connection" };
    const pick = pickKiteConnection(await o.listInstances(userId), (o.now ?? (() => new Date()))());
    if (!pick.ok) return { ok: false, reason: pick.reason.toLowerCase(), message: pick.reason === "NO_KITE_CONNECTION" ? "connect Kite (read-only) in the Integration Hub first" : pick.reason === "MORE_THAN_ONE_CONNECTION" ? "keep exactly one enabled Kite connection" : "sign in to Kite today first (Kite sessions end at 06:00 IST every day)" };
    const src = await o.feedSource(userId, pick.instanceId);
    return { ok: true, fetch: async (q) => (await src.bars(q)).map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v })) };
  };
}
