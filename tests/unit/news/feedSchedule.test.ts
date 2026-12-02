/**
 * NW-02 (Phase C): the scheduled RSS/Atom collector. Pure decisions and the tick loop with fake stores and a fake collect (no network, no database). The real
 * collection path (licence gate, host allowlist, TOO_SOON, Retry-After) is NewsSourceService.collect, unchanged and covered by tests/integration/ingestion/news.test.ts.
 */
import { describe, expect, it } from "vitest";
import type { CollectionRunRow, IntegrationInstanceRow } from "@twins/database";
import { FEED_SCHEDULE_MAX_BACKOFF_MINUTES, feedDue, feedScheduleRefusal, loadFeedScheduleConfig, runFeedScheduleTick, startFeedSchedule } from "../../../apps/api/src/news/feedSchedule";

const OWNER = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-02T12:00:00Z");
const minsAgo = (m: number): string => new Date(NOW.getTime() - m * 60_000).toISOString();

function run(p: Partial<CollectionRunRow>): CollectionRunRow {
  return { id: "r", instanceId: "i", sourceId: "rss-fed", trigger: "SCHEDULE", status: "SUCCEEDED", startedAt: minsAgo(10), finishedAt: minsAgo(9), fetched: 1, inserted: 1, duplicates: 0, rejected: 0, errorCode: null, provenance: "LIVE", externalRunId: null, actorId: null, costCapUsd: null, estimatedCostUsd: null, actualCostUsd: null, httpStatus: 200, responseClass: "OK", etag: null, lastModified: null, retryAfterSeconds: null, ...p };
}
function inst(p: Partial<IntegrationInstanceRow> & { config?: Record<string, unknown> }): IntegrationInstanceRow {
  return { id: "aaaaaaaa-0000-4000-8000-000000000001", providerId: "news-feed", config: { source: "rss-fed", feed_url: "https://www.federalreserve.gov/feeds/press_all.xml" }, adminState: "ENABLED", configState: "CONFIGURED", disconnectedAt: null, ...p } as unknown as IntegrationInstanceRow;
}

describe("NW-02 switch: OFF by default", () => {
  it("is off without the switch, off without named owners, and refuses malformed values", () => {
    expect(loadFeedScheduleConfig({}).enabled).toBe(false);
    expect(loadFeedScheduleConfig({ TWINS_NEWS_FEED_SCHEDULE: "off", TWINS_NEWS_FEED_SCHEDULE_OWNERS: OWNER }).enabled).toBe(false);
    expect(loadFeedScheduleConfig({ TWINS_NEWS_FEED_SCHEDULE: "on" }).enabled).toBe(false); // nobody named: nothing to schedule
    expect(loadFeedScheduleConfig({ TWINS_NEWS_FEED_SCHEDULE: "on", TWINS_NEWS_FEED_SCHEDULE_OWNERS: OWNER })).toEqual({ enabled: true, owners: [OWNER], tickMs: 60_000 });
    expect(() => loadFeedScheduleConfig({ TWINS_NEWS_FEED_SCHEDULE: "true" })).toThrow();
    expect(() => loadFeedScheduleConfig({ TWINS_NEWS_FEED_SCHEDULE_OWNERS: "admin" })).toThrow();
    expect(() => loadFeedScheduleConfig({ TWINS_NEWS_FEED_SCHEDULE_TICK_MS: "1000" })).toThrow();
  });
  it("off: no timer and no call", () => {
    let calls = 0;
    const stop = startFeedSchedule(loadFeedScheduleConfig({}), { listInstances: async () => { calls++; return []; }, listRuns: async () => [], collect: async () => { throw new Error("never"); } });
    stop();
    expect(calls).toBe(0);
  });
});

describe("which connections may be scheduled", () => {
  it("only an ENABLED, CONFIGURED, connected RSS/Atom feed whose source access is not blocked", () => {
    expect(feedScheduleRefusal(inst({}))).toBeNull();
    expect(feedScheduleRefusal(inst({ providerId: "apify" }))).toBe("NOT_A_FEED");
    expect(feedScheduleRefusal(inst({ providerId: "web-crawler" }))).toBe("NOT_A_FEED");
    expect(feedScheduleRefusal(inst({ adminState: "DISABLED" } as never))).toBe("NOT_ENABLED");
    expect(feedScheduleRefusal(inst({ configState: "UNCONFIGURED" } as never))).toBe("NOT_CONFIGURED");
    expect(feedScheduleRefusal(inst({ disconnectedAt: NOW.toISOString() } as never))).toBe("DISCONNECTED");
    expect(feedScheduleRefusal(inst({ config: { source: "rss-rbi" } }))).toBe("ACCESS_BLOCKED"); // robots 418 -> ACCESS_DENIED
    expect(feedScheduleRefusal(inst({ config: { source: "rss-pib" } }))).toBe("ACCESS_BLOCKED"); // robots
    expect(feedScheduleRefusal(inst({ config: { source: "rss-sebi" } }))).toBe("ACCESS_BLOCKED"); // permission e-mail pending
    expect(feedScheduleRefusal(inst({ config: { source: "moneycontrol" } }))).toBe("NOT_COLLECTABLE");
    expect(feedScheduleRefusal(inst({ config: { source: "nope" } }))).toBe("NOT_COLLECTABLE");
  });
});

describe("when a feed is due", () => {
  it("never run -> due; within its frequency -> not due; after it -> due", () => {
    expect(feedDue([], 60, 30, NOW)).toMatchObject({ due: true, reason: "NEVER_RUN" });
    expect(feedDue([run({ startedAt: minsAgo(20) })], 60, 30, NOW)).toMatchObject({ due: false, reason: "NOT_DUE" });
    expect(feedDue([run({ startedAt: minsAgo(61) })], 60, 30, NOW)).toMatchObject({ due: true, reason: "DUE" });
  });
  it("never more often than the catalogue minimum", () => {
    expect(feedDue([run({ startedAt: minsAgo(20) })], 5, 30, NOW)).toMatchObject({ due: false, intervalMinutes: 30 });
  });
  it("backs off exponentially after failures, capped", () => {
    const failed = [run({ status: "FAILED", startedAt: minsAgo(100) }), run({ status: "FAILED", startedAt: minsAgo(200) })];
    expect(feedDue(failed, 60, 30, NOW)).toMatchObject({ due: false, reason: "BACKOFF", consecutiveFailures: 2, intervalMinutes: 240 });
    const many = Array.from({ length: 12 }, (_, i) => run({ status: "FAILED", startedAt: minsAgo(60 + i) }));
    expect(feedDue(many, 60, 30, NOW).intervalMinutes).toBe(FEED_SCHEDULE_MAX_BACKOFF_MINUTES);
    // a licence block counts as a failure; a TOO_SOON block is only timing
    expect(feedDue([run({ status: "BLOCKED", errorCode: "LICENCE_APPROVAL_REQUIRED", startedAt: minsAgo(90) })], 60, 30, NOW)).toMatchObject({ due: false, reason: "BACKOFF" });
    expect(feedDue([run({ status: "BLOCKED", errorCode: "TOO_SOON", startedAt: minsAgo(1) }), run({ startedAt: minsAgo(61) })], 60, 30, NOW)).toMatchObject({ due: true });
  });
  it("honours the publisher's Retry-After and a run still in progress", () => {
    expect(feedDue([run({ status: "FAILED", startedAt: minsAgo(500), finishedAt: minsAgo(10), retryAfterSeconds: 3600 })], 60, 30, NOW)).toMatchObject({ due: false, reason: "RETRY_AFTER" });
    expect(feedDue([run({ status: "RUNNING", startedAt: minsAgo(5), finishedAt: null })], 60, 30, NOW)).toMatchObject({ due: false, reason: "RUNNING" });
  });
});

describe("the tick", () => {
  function harness(o: { runs?: CollectionRunRow[]; instances?: IntegrationInstanceRow[]; safety?: string | null; existing?: Set<string> } = {}) {
    const keys: string[] = [];
    const existing = o.existing ?? new Set<string>();
    return {
      keys,
      deps: {
        owners: [OWNER], now: () => NOW,
        listInstances: async () => o.instances ?? [inst({})],
        listRuns: async () => o.runs ?? [],
        collect: async (_owner: string, _id: string, key: string) => { keys.push(key); const created = !existing.has(key); existing.add(key); return { run: run({ status: "SUCCEEDED" }), created }; },
        safety: async () => o.safety ?? null,
      },
    };
  }
  it("due -> exactly one collection with a slot key; not due -> none", async () => {
    const h = harness();
    expect(await runFeedScheduleTick(h.deps)).toMatchObject({ considered: 1, started: 1 });
    expect(h.keys).toHaveLength(1);
    expect(h.keys[0]).toMatch(/^feed-sched:aaaaaaaa-0000-4000-8000-000000000001:\d+$/);
    const n = harness({ runs: [run({ startedAt: minsAgo(5) })] });
    expect(await runFeedScheduleTick(n.deps)).toMatchObject({ started: 0, notDue: { NOT_DUE: 1 } });
    expect(n.keys).toHaveLength(0);
  });
  it("a second process in the same slot reuses the run (the key is durable), it never starts a second one", async () => {
    const existing = new Set<string>();
    const a = harness({ existing }), b = harness({ existing });
    expect((await runFeedScheduleTick(a.deps)).started).toBe(1);
    expect(await runFeedScheduleTick(b.deps)).toMatchObject({ started: 0, reused: 1 });
    expect(a.keys).toEqual(b.keys);
  });
  it("Retry-After honoured: no call", async () => {
    const h = harness({ runs: [run({ status: "FAILED", finishedAt: minsAgo(1), startedAt: minsAgo(400), retryAfterSeconds: 7200 })] });
    expect(await runFeedScheduleTick(h.deps)).toMatchObject({ started: 0, notDue: { RETRY_AFTER: 1 } });
  });
  it("intake safety refusal or an unreadable safety state collects nothing", async () => {
    const h = harness({ safety: "KILL_SWITCH_ACTIVE" });
    expect(await runFeedScheduleTick(h.deps)).toMatchObject({ skipped: "KILL_SWITCH_ACTIVE", considered: 0 });
    const u = harness();
    expect(await runFeedScheduleTick({ ...u.deps, safety: async () => { throw new Error("db down"); } })).toMatchObject({ skipped: "SAFETY_UNREADABLE" });
    expect(h.keys.length + u.keys.length).toBe(0);
  });
  it("refused connections and non-feeds are never collected; a collect error is counted, not thrown", async () => {
    const h = harness({ instances: [inst({ config: { source: "rss-rbi" } }), inst({ providerId: "apify" }), inst({ adminState: "DISABLED" } as never)] });
    expect(await runFeedScheduleTick(h.deps)).toMatchObject({ considered: 2, started: 0, refused: { ACCESS_BLOCKED: 1, NOT_ENABLED: 1 } });
    expect(h.keys).toHaveLength(0);
    const f = harness();
    expect(await runFeedScheduleTick({ ...f.deps, collect: async () => { throw new Error("x"); } })).toMatchObject({ failed: 1 });
  });
});
