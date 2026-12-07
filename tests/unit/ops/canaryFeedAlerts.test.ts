/**
 * Phase 9 step 13 (GR-11, GR-15): the pure alert rules for the end-to-end canary and the market-data feeds. Facts in, candidates out; the scheduler's evaluator owns the lifecycle
 * (tests/integration/ops/canaryFeedAlerts.test.ts). SYNTHETIC times.
 */
import { describe, expect, it } from "vitest";
import { evaluateOpsAlerts, OPS_ALERT_RULES, RULE, type CanaryFacts, type FeedFacts } from "../../../packages/shared/src/ops/alertRules";

const NOW = Date.parse("2026-11-27T10:00:00Z");
const base = { now: NOW, components: [], queues: [], schedules: [], budgets: [], backup: { exported: true, lastOkAt: "2026-11-27T01:00:00Z", lastAttemptOk: true }, redisOk: true };
const canary = (o: Partial<CanaryFacts> = {}): CanaryFacts => ({ present: true, readable: true, outcome: "PASSED", finishedAt: "2026-11-27T09:00:00Z", failedStage: null, ...o });
const feed = (o: Partial<FeedFacts> = {}): FeedFacts => ({ file: "owner-feed.ohlc.json", kind: "PRICE_BARS_15M", state: "FRESH", ageSeconds: 600, thresholdSeconds: 1800, session: "OPEN", ...o });
const ids = (x: ReturnType<typeof evaluateOpsAlerts>) => x.map((a) => `${a.ruleId}@${a.subject}`);

describe("the canary rules", () => {
  it("are declared: a failure is CRITICAL and delivered; staleness is a WARNING", () => {
    expect(RULE["ops.canary.failed"]).toMatchObject({ severity: "CRITICAL", external: true }); expect(RULE["ops.canary.stale"]).toMatchObject({ severity: "WARNING" });
    expect(OPS_ALERT_RULES.map((r) => r.id)).toEqual(expect.arrayContaining(["ops.canary.failed", "ops.canary.stale", "ops.data.feed_stale"]));
  });
  it("a canary never run on this host (not yet scheduled), or a caller without canary facts, raises nothing", () => {
    expect(evaluateOpsAlerts({ ...base, canary: canary({ present: false, readable: false, outcome: null, finishedAt: null }) })).toEqual([]);
    expect(evaluateOpsAlerts(base)).toEqual([]);
  });
  it("a fresh pass raises nothing; FAILED and REFUSED raise ops.canary.failed with the stage; a pass older than 26 h, or an unreadable result, raises ops.canary.stale", () => {
    expect(evaluateOpsAlerts({ ...base, canary: canary() })).toEqual([]);
    const failed = evaluateOpsAlerts({ ...base, canary: canary({ outcome: "FAILED", failedStage: "paper_execution" }) });
    expect(failed).toEqual([expect.objectContaining({ ruleId: "ops.canary.failed", subject: "canary", severity: "CRITICAL", details: { outcome: "FAILED", stage: "paper_execution", ageSeconds: 3600 } })]);
    expect(failed[0]!.summary).toMatch(/a pipeline stage is broken/);
    expect(evaluateOpsAlerts({ ...base, canary: canary({ outcome: "REFUSED", failedStage: "isolation" }) })[0]?.summary).toMatch(/not an isolated canary database/);
    expect(ids(evaluateOpsAlerts({ ...base, canary: canary({ finishedAt: "2026-11-26T07:59:00Z" }) }))).toEqual(["ops.canary.stale@canary"]); // 26 h 1 min
    expect(ids(evaluateOpsAlerts({ ...base, canary: canary({ finishedAt: "2026-11-26T08:01:00Z" }) }))).toEqual([]); // 25 h 59 min
    expect(evaluateOpsAlerts({ ...base, canary: canary({ readable: false, outcome: null, finishedAt: null }) })).toEqual([expect.objectContaining({ ruleId: "ops.canary.stale", details: { reason: "unreadable" } })]);
  });
});
describe("the feed rule (freshness-policy-v1)", () => {
  it("fresh feeds raise nothing; each STALE, UNKNOWN or INVALID file raises ops.data.feed_stale for that file, with its rule's numbers", () => {
    expect(evaluateOpsAlerts({ ...base, feeds: [feed(), feed({ file: "owner-feed.option-quotes.json", kind: "OPTION_QUOTES", thresholdSeconds: 120, ageSeconds: 30 })] })).toEqual([]);
    const out = evaluateOpsAlerts({ ...base, feeds: [feed({ state: "STALE", ageSeconds: 4000 }), feed({ file: "owner-feed.option-quotes.json", kind: "OPTION_QUOTES", state: "UNKNOWN", ageSeconds: null, thresholdSeconds: 120 }), feed({ file: "owner-feed.last-price.json", kind: "LAST_PRICE", state: "FRESH" })] });
    expect(ids(out)).toEqual(["ops.data.feed_stale@owner-feed.ohlc.json", "ops.data.feed_stale@owner-feed.option-quotes.json"]);
    expect(out[0]).toMatchObject({ severity: "WARNING", details: { state: "STALE", kind: "PRICE_BARS_15M", ageSeconds: 4000, thresholdSeconds: 1800, session: "OPEN" } }); expect(out[0]!.summary).toMatch(/stale by its freshness rule/);
    expect(out[1]!.summary).toMatch(/cannot be established \(unknown\)/); expect(out[1]!.details["ageSeconds"]).toBe(-1);
  });
});
