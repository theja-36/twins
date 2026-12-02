/**
 * NW-02 (Phase C, 2 Dec 2026): scheduled RSS/Atom collection. OFF by default.
 *
 * It runs the EXISTING source lifecycle (`NewsSourceService.collect`: connected + ENABLED + CONFIGURED, the licence gate re-checked at collection time, the host
 * allowlist, conditional GET, TOO_SOON and the publisher's Retry-After) on a schedule, and adds only the "when": a feed is offered for collection when its
 * frequency has passed since its last attempt, with exponential back-off after failures and never before a Retry-After has passed. It never collects:
 *  - when the switch is off (TWINS_NEWS_FEED_SCHEDULE unset or "off": the default);
 *  - for anything but an RSS/Atom feed connection (`news-feed`): never Apify (paid) and never a website (crawling has its own switch and governance);
 *  - for a connection that is disconnected, not ENABLED by an administrator, not CONFIGURED, whose catalogue source is not collectable, or whose source
 *    access review blocks it (robots / terms / permission: `accessBlocks`), or whose licence is NOT_PERMITTED / LICENCE_REQUIRED;
 *  - while the platform's intake safety refuses (intake disabled or the kill switch on).
 * Connections are per owner under row-level security, so the scheduler only looks at the connections of the owners NAMED in TWINS_NEWS_FEED_SCHEDULE_OWNERS
 * (administrator user ids; no cross-user listing is added). Each attempt is a normal collection run (trigger SCHEDULE) with a slot idempotency key
 * (`feed-sched:<instance>:<slot>`), so two API processes, or a restart, can never start two runs for the same slot.
 */
import type { CollectionRunRow, IntegrationInstanceRow } from "@twins/database";
import { accessBlocks, collectable, sourceById } from "./sourceCatalogue.js";
import { reviewedSourceOf } from "./sourceService.js";

export const FEED_SCHEDULE_VERSION = "nw02-feed-schedule-v1";
/** Ceiling of the failure back-off (owner decision: a conservative default; a failing feed is retried at most once a day). */
export const FEED_SCHEDULE_MAX_BACKOFF_MINUTES = 24 * 60;
/** At most this many collections are started per tick (a burst guard). */
export const FEED_SCHEDULE_MAX_PER_TICK = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** Blocked outcomes that are only about timing (the lifecycle's own TOO_SOON / RETRY_AFTER); they do not count as failures for the back-off. */
const TIMING_BLOCKS = new Set(["TOO_SOON", "RETRY_AFTER"]);

export interface FeedScheduleConfig { enabled: boolean; owners: string[]; tickMs: number }

export function loadFeedScheduleConfig(env: Record<string, string | undefined> = process.env): FeedScheduleConfig {
  const flag = env["TWINS_NEWS_FEED_SCHEDULE"];
  if (flag !== undefined && flag !== "" && flag !== "on" && flag !== "off") throw new Error("TWINS_NEWS_FEED_SCHEDULE must be on or off");
  const rawOwners = (env["TWINS_NEWS_FEED_SCHEDULE_OWNERS"] ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (rawOwners.length > 10 || rawOwners.some((o) => !UUID.test(o))) throw new Error("TWINS_NEWS_FEED_SCHEDULE_OWNERS must be at most 10 user ids (uuid), comma separated");
  const tick = env["TWINS_NEWS_FEED_SCHEDULE_TICK_MS"];
  const tickMs = tick === undefined || tick === "" ? 60_000 : Number(tick);
  if (!Number.isInteger(tickMs) || tickMs < 30_000 || tickMs > 3_600_000) throw new Error("TWINS_NEWS_FEED_SCHEDULE_TICK_MS must be an integer between 30000 and 3600000");
  return { enabled: flag === "on" && rawOwners.length > 0, owners: [...new Set(rawOwners)], tickMs };
}

export interface FeedDue { due: boolean; reason: "NEVER_RUN" | "DUE" | "NOT_DUE" | "RUNNING" | "RETRY_AFTER" | "BACKOFF"; nextAt: string | null; consecutiveFailures: number; intervalMinutes: number }

/**
 * Pure: is the feed due? `runs` newest first (any trigger). The interval is the feed's frequency (never below the catalogue minimum), doubled for each consecutive
 * failed attempt (FAILED, or BLOCKED for a reason other than timing), capped at FEED_SCHEDULE_MAX_BACKOFF_MINUTES. A Retry-After from the last fetch is honoured.
 */
export function feedDue(runs: readonly CollectionRunRow[], frequencyMinutes: number, minFrequencyMinutes: number, now: Date): FeedDue {
  const base = Math.max(1, Number.isFinite(frequencyMinutes) ? frequencyMinutes : 60, minFrequencyMinutes);
  const attempts = runs.filter((r) => !(r.status === "BLOCKED" && r.errorCode !== null && TIMING_BLOCKS.has(r.errorCode)));
  let failures = 0;
  for (const r of attempts) { if (r.status === "FAILED" || r.status === "BLOCKED") failures++; else break; }
  const interval = Math.min(base * 2 ** Math.min(failures, 20), Math.max(base, FEED_SCHEDULE_MAX_BACKOFF_MINUTES));
  const t = now.getTime(), last = attempts[0];
  if (!last) return { due: true, reason: "NEVER_RUN", nextAt: null, consecutiveFailures: 0, intervalMinutes: base };
  if (last.status === "RUNNING" && t - Date.parse(last.startedAt) < interval * 60_000) return { due: false, reason: "RUNNING", nextAt: new Date(Date.parse(last.startedAt) + interval * 60_000).toISOString(), consecutiveFailures: failures, intervalMinutes: interval };
  const fetched = runs.find((r) => r.status !== "BLOCKED" && r.status !== "RUNNING");
  if (fetched?.retryAfterSeconds && fetched.finishedAt) {
    const until = Date.parse(fetched.finishedAt) + fetched.retryAfterSeconds * 1000;
    if (t < until) return { due: false, reason: "RETRY_AFTER", nextAt: new Date(until).toISOString(), consecutiveFailures: failures, intervalMinutes: interval };
  }
  const next = Date.parse(last.startedAt) + interval * 60_000;
  if (t < next) return { due: false, reason: failures > 0 ? "BACKOFF" : "NOT_DUE", nextAt: new Date(next).toISOString(), consecutiveFailures: failures, intervalMinutes: interval };
  return { due: true, reason: "DUE", nextAt: null, consecutiveFailures: failures, intervalMinutes: interval };
}

/** Pure: may this connection be collected on a schedule at all? Returns null when it may, else a fixed reason code. */
export function feedScheduleRefusal(inst: Pick<IntegrationInstanceRow, "providerId" | "config" | "adminState" | "configState" | "disconnectedAt">): string | null {
  if (inst.providerId !== "news-feed") return "NOT_A_FEED";
  if (inst.disconnectedAt !== null) return "DISCONNECTED";
  if (inst.adminState !== "ENABLED") return "NOT_ENABLED";
  if (inst.configState !== "CONFIGURED") return "NOT_CONFIGURED";
  const src = sourceById(String(inst.config["source"] ?? ""));
  if (!src || src.integrationProviderId !== "news-feed" || src.collector !== "RSS_ATOM" || !collectable(src)) return "NOT_COLLECTABLE";
  const reviewed = reviewedSourceOf(inst);
  if (!reviewed || accessBlocks(reviewed)) return "ACCESS_BLOCKED";
  if (reviewed.licence.status === "NOT_PERMITTED" || reviewed.licence.status === "LICENCE_REQUIRED" || src.licence.status === "NOT_PERMITTED" || src.licence.status === "LICENCE_REQUIRED") return "LICENCE_NOT_AVAILABLE";
  return null;
}

export interface FeedScheduleDeps {
  owners: readonly string[];
  listInstances: (ownerId: string) => Promise<IntegrationInstanceRow[]>;
  listRuns: (ownerId: string, instanceId: string) => Promise<CollectionRunRow[]>;
  collect: (ownerId: string, instanceId: string, idempotencyKey: string) => Promise<{ run: CollectionRunRow; created: boolean }>;
  /** Returns a refusal reason when intake safety forbids collection now (intake disabled, kill switch), else null. */
  safety?: () => Promise<string | null>;
  now?: () => Date;
  log?: (event: string, fields: Record<string, string | number | boolean | null>) => void;
  maxPerTick?: number;
}
export interface FeedTickSummary { considered: number; refused: Record<string, number>; notDue: Record<string, number>; started: number; reused: number; failed: number; skipped: string | null }

/** One pass: every named owner's feed connections; at most `maxPerTick` collections started. Errors are counted per connection, never thrown. */
export async function runFeedScheduleTick(d: FeedScheduleDeps): Promise<FeedTickSummary> {
  const s: FeedTickSummary = { considered: 0, refused: {}, notDue: {}, started: 0, reused: 0, failed: 0, skipped: null };
  const now = (d.now ?? (() => new Date()))(), log = d.log ?? (() => undefined), cap = d.maxPerTick ?? FEED_SCHEDULE_MAX_PER_TICK;
  const refusal = d.safety ? await d.safety().catch(() => "SAFETY_UNREADABLE") : null; // fail closed: an unreadable safety state collects nothing
  if (refusal) { s.skipped = refusal; log("news.feed_schedule.skipped", { reason: refusal }); return s; }
  for (const owner of d.owners) {
    let instances: IntegrationInstanceRow[];
    try { instances = await d.listInstances(owner); } catch { s.failed++; log("news.feed_schedule.owner_failed", { owner: owner.slice(0, 8) }); continue; }
    for (const inst of instances) {
      if (inst.providerId !== "news-feed") continue;
      s.considered++;
      const why = feedScheduleRefusal(inst);
      if (why) { s.refused[why] = (s.refused[why] ?? 0) + 1; continue; }
      if (s.started + s.reused >= cap) { s.notDue["TICK_CAP"] = (s.notDue["TICK_CAP"] ?? 0) + 1; continue; }
      try {
        const src = sourceById(String(inst.config["source"]))!;
        const due = feedDue(await d.listRuns(owner, inst.id), Number(inst.config["frequency_minutes"] ?? src.defaultFrequencyMinutes), src.minFrequencyMinutes, now);
        if (!due.due) { s.notDue[due.reason] = (s.notDue[due.reason] ?? 0) + 1; continue; }
        const slot = Math.floor(now.getTime() / (due.intervalMinutes * 60_000));
        const r = await d.collect(owner, inst.id, `feed-sched:${inst.id}:${slot}`);
        if (r.created) s.started++; else s.reused++;
        log("news.feed_schedule.collected", { instance: inst.id.slice(0, 8), status: r.run.status, created: r.created, code: r.run.errorCode });
      } catch (e) {
        s.failed++;
        log("news.feed_schedule.collect_failed", { instance: inst.id.slice(0, 8), error: e instanceof Error ? e.name : "Error" });
      }
    }
  }
  return s;
}

/** Starts the loop when the switch is on; returns a stop function. Ticks never overlap. Off: nothing is scheduled at all. */
export function startFeedSchedule(cfg: FeedScheduleConfig, d: Omit<FeedScheduleDeps, "owners">): () => void {
  if (!cfg.enabled) { d.log?.("news.feed_schedule.disabled", { version: FEED_SCHEDULE_VERSION }); return () => undefined; }
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    runFeedScheduleTick({ ...d, owners: cfg.owners })
      .then((s) => d.log?.("news.feed_schedule.tick", { considered: s.considered, started: s.started, reused: s.reused, failed: s.failed, skipped: s.skipped }))
      .catch(() => d.log?.("news.feed_schedule.tick_failed", {}))
      .finally(() => { busy = false; });
  }, cfg.tickMs);
  timer.unref?.();
  d.log?.("news.feed_schedule.enabled", { version: FEED_SCHEDULE_VERSION, owners: cfg.owners.length, tickMs: cfg.tickMs });
  return () => clearInterval(timer);
}
