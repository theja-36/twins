import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

/**
 * ADR-030: the Integration Hub's shared SOURCE MONITORING, from the real ledgers only (nothing estimated, nothing sampled). Owner-scoped figures (the administrator's own connections, runs,
 * crawl jobs, approvals) run under `withUser`; platform figures (Telegram channels and capture status, the evidence ledger, the intake outbox, process heartbeats) are read directly.
 * Source reliability is NOT_AVAILABLE: no channel or website has resolved, measured outcomes yet, and a small sample is never presented as a verdict.
 */
type X = Pick<Db, "execute">;
const x = (tx: unknown): X => tx as X;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());
const n = (v: unknown): number => Number(v ?? 0);

export interface SourceMonitoring {
  asOf: string;
  sources: { total: number; active: number; approved: number; blocked: number; needsReview: number; byKind: Record<string, number> };
  telegram: { channels: number; active: number; signal: number; news: number; pendingVerification: number; accessDenied: number; paused: number; capture: { authorizationState: string; lastSeenAt: string | null; floodWaitUntil: string | null; lastErrorCode: string | null; channelsWatched: number }; messages24h: number; lastMessageAt: string | null };
  ingestion: { lastSuccessAt: string | null; evidence24h: number; evidence7d: number; evidenceTotal: number; annotatedShare: number | null; failedRuns24h: number; failedCrawls24h: number; duplicateRate7d: number | null; parsing7d: { messages: number; parsed: number; rate: number | null } };
  queues: { telegramOutboxPending: number; telegramOutboxDeadLetter: number; crawlJobsWaiting: number; crawlJobsDeadLetter: number };
  workers: Array<{ component: string; state: string; lastBeatAt: string | null; stale: boolean }>;
  reliability: "NOT_AVAILABLE";
  lastHealthCheckAt: string | null;
}
export async function sourceMonitoring(db: Pick<Db, "transaction" | "execute">, userId: string): Promise<SourceMonitoring> {
  const own = await withUser(db as never, userId, async (tx) => {
    const inst = rowsOf(await x(tx).execute(sql`select provider_id, admin_state, connectivity_state, quality_state, disconnected_at, last_test_at, last_data_at from integration_instances where user_id = ${userId}::uuid`));
    const holds = rowsOf(await x(tx).execute(sql`select count(*) filter (where hold <> 'NONE')::int held from web_source_state where user_id = ${userId}::uuid`))[0];
    const appr = rowsOf(await x(tx).execute(sql`select count(*) filter (where status = 'APPROVED')::int approved, count(*) filter (where status = 'PENDING')::int pending from news_source_approvals where user_id = ${userId}::uuid and revoked_at is null`))[0];
    const runs = rowsOf(await x(tx).execute(sql`select count(*) filter (where status = 'FAILED' and started_at > now() - interval '24 hours')::int failed24,
        coalesce(sum(inserted) filter (where started_at > now() - interval '7 days'), 0)::int ins7, coalesce(sum(duplicates) filter (where started_at > now() - interval '7 days'), 0)::int dup7,
        max(finished_at) filter (where status in ('SUCCEEDED', 'PARTIAL')) last_ok from news_collection_runs where user_id = ${userId}::uuid`))[0];
    const jobs = rowsOf(await x(tx).execute(sql`select count(*) filter (where status in ('PENDING', 'PROCESSING', 'FAILED'))::int waiting, count(*) filter (where status = 'DEAD_LETTER')::int dead,
        count(*) filter (where status in ('FAILED', 'DEAD_LETTER') and updated_at > now() - interval '24 hours')::int failed24 from web_crawl_jobs where user_id = ${userId}::uuid`))[0];
    return { inst, holds, appr, runs, jobs };
  });
  const tg = rowsOf(await db.execute(sql`select count(*)::int total, count(*) filter (where state = 'ACTIVE')::int active, count(*) filter (where purpose = 'SIGNAL')::int signal, count(*) filter (where purpose = 'NEWS')::int news,
      count(*) filter (where state = 'PENDING_VERIFICATION')::int pending, count(*) filter (where state = 'ACCESS_DENIED')::int denied, count(*) filter (where state = 'PAUSED')::int paused from telegram_channels where state <> 'REMOVED'`))[0] ?? {};
  const cap = rowsOf(await db.execute(sql`select * from telegram_capture_state where id = 1`))[0] ?? {};
  const msgs = rowsOf(await db.execute(sql`select count(*) filter (where received_at > now() - interval '24 hours')::int d1, max(message_timestamp) last_at from telegram_messages`))[0] ?? {};
  const ev = rowsOf(await db.execute(sql`select count(*)::int total, count(*) filter (where received_at > now() - interval '24 hours')::int d1, count(*) filter (where received_at > now() - interval '7 days')::int d7,
      count(*) filter (where news_event_id is not null)::int annotated, max(received_at) last_at from news_evidence`))[0] ?? {};
  const parse = rowsOf(await db.execute(sql`select count(*)::int total, count(*) filter (where result_kind = 'claim')::int parsed from options_claims where created_at > now() - interval '7 days'`))[0] ?? {};
  const outbox = rowsOf(await db.execute(sql`select count(*) filter (where status in ('PENDING', 'PROCESSING', 'FAILED'))::int pending, count(*) filter (where status = 'DEAD_LETTER')::int dead from telegram_intake_outbox`))[0] ?? {};
  const beats = rowsOf(await db.execute(sql`select component, state, max(last_beat_at) last_beat from ops_process_heartbeats group by component, state order by component`));
  const byKind: Record<string, number> = {};
  for (const i of own.inst) byKind[String(i["provider_id"])] = (byKind[String(i["provider_id"])] ?? 0) + 1;
  byKind["telegram-channel"] = n(tg["total"]);
  const activeInst = own.inst.filter((i) => i["admin_state"] === "ENABLED" && !i["disconnected_at"]).length;
  const blockedInst = own.inst.filter((i) => i["connectivity_state"] === "BLOCKED" || i["quality_state"] === "INVALID").length;
  const ins7 = n(own.runs?.["ins7"]), dup7 = n(own.runs?.["dup7"]), parsedTotal = n(parse["total"]);
  const lastTests = [...own.inst.map((i) => iso(i["last_test_at"])), iso(cap["last_seen_at"])].filter((v): v is string => v !== null).sort();
  const lastOk = [iso(own.runs?.["last_ok"]), iso(ev["last_at"])].filter((v): v is string => v !== null).sort();
  const now = Date.now();
  return {
    asOf: new Date(now).toISOString(),
    sources: { total: own.inst.length + n(tg["total"]), active: activeInst + n(tg["active"]), approved: n(own.appr?.["approved"]) + n(tg["active"]), blocked: blockedInst + n(own.holds?.["held"]) + n(tg["denied"]), needsReview: n(own.appr?.["pending"]) + n(own.holds?.["held"]) + n(tg["pending"]), byKind },
    telegram: { channels: n(tg["total"]), active: n(tg["active"]), signal: n(tg["signal"]), news: n(tg["news"]), pendingVerification: n(tg["pending"]), accessDenied: n(tg["denied"]), paused: n(tg["paused"]),
      capture: { authorizationState: String(cap["authorization_state"] ?? "NOT_CONNECTED"), lastSeenAt: iso(cap["last_seen_at"]), floodWaitUntil: iso(cap["flood_wait_until"]), lastErrorCode: (cap["last_error_code"] as string | null) ?? null, channelsWatched: n(cap["channels_watched"]) },
      messages24h: n(msgs["d1"]), lastMessageAt: iso(msgs["last_at"]) },
    ingestion: { lastSuccessAt: lastOk.at(-1) ?? null, evidence24h: n(ev["d1"]), evidence7d: n(ev["d7"]), evidenceTotal: n(ev["total"]), annotatedShare: n(ev["total"]) > 0 ? n(ev["annotated"]) / n(ev["total"]) : null,
      failedRuns24h: n(own.runs?.["failed24"]), failedCrawls24h: n(own.jobs?.["failed24"]), duplicateRate7d: ins7 + dup7 > 0 ? dup7 / (ins7 + dup7) : null,
      parsing7d: { messages: parsedTotal, parsed: n(parse["parsed"]), rate: parsedTotal > 0 ? n(parse["parsed"]) / parsedTotal : null } },
    queues: { telegramOutboxPending: n(outbox["pending"]), telegramOutboxDeadLetter: n(outbox["dead"]), crawlJobsWaiting: n(own.jobs?.["waiting"]), crawlJobsDeadLetter: n(own.jobs?.["dead"]) },
    workers: beats.map((b) => { const at = iso(b["last_beat"]); return { component: String(b["component"]).slice(0, 40), state: String(b["state"] ?? "UNKNOWN").slice(0, 20), lastBeatAt: at, stale: at === null || now - Date.parse(at) > 5 * 60_000 }; }),
    reliability: "NOT_AVAILABLE",
    lastHealthCheckAt: lastTests.at(-1) ?? null,
  };
}
