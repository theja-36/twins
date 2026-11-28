import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PROVIDER_JOB_IDS, jobEnabled, providerJobsEnabled } from "../../../services/scheduler/src/jobPolicy";
import { SCHEDULE_DEFINITIONS } from "../../../packages/shared/src/ops/schedules";

/**
 * D-4 (27 Nov 2026): the operational alert rules run only in the scheduler. On an instance where outside provider calls are not approved (:3180), the scheduler must be able to run its
 * operational jobs with every provider job disabled.
 */
describe("scheduler provider-free mode (TWINS_SCHEDULER_PROVIDER_JOBS)", () => {
  it("unset or on: unchanged, every job fires", () => {
    for (const env of [{}, { TWINS_SCHEDULER_PROVIDER_JOBS: "on" }, { TWINS_SCHEDULER_PROVIDER_JOBS: "" }]) {
      expect(providerJobsEnabled(env)).toBe(true);
      for (const d of SCHEDULE_DEFINITIONS) expect(jobEnabled(d.id, env), d.id).toBe(true);
    }
  });
  it("off: every provider job is disabled, and every operational, risk and research job still fires", () => {
    const env = { TWINS_SCHEDULER_PROVIDER_JOBS: "off" };
    expect(providerJobsEnabled(env)).toBe(false);
    for (const d of SCHEDULE_DEFINITIONS) expect(jobEnabled(d.id, env), d.id).toBe(d.effect !== "market_data");
    for (const id of ["ops_alert_evaluation", "ops_retention_prune", "risk_decision_expiry", "circuit_breaker_evaluation"]) expect(jobEnabled(id, env), id).toBe(true);
  });
  it("every schedule whose effect is market_data (it leads to a provider call) is on the provider list, so a new one cannot slip past the switch", () => {
    expect(SCHEDULE_DEFINITIONS.filter((d) => d.effect === "market_data").map((d) => d.id).sort()).toEqual([...PROVIDER_JOB_IDS].sort());
  });
  it("off refuses a non-empty watchlist; any other value is refused, so a typo cannot re-enable a provider job", () => {
    expect(() => providerJobsEnabled({ TWINS_SCHEDULER_PROVIDER_JOBS: "off", MARKET_WATCHLIST: "RELIANCE:NSE" })).toThrow(/non-empty MARKET_WATCHLIST/);
    expect(providerJobsEnabled({ TWINS_SCHEDULER_PROVIDER_JOBS: "off", MARKET_WATCHLIST: " " })).toBe(false);
    for (const v of ["OFF", "false", "0", "no"]) expect(() => providerJobsEnabled({ TWINS_SCHEDULER_PROVIDER_JOBS: v }), v).toThrow(/must be "on" or "off"/);
  });
  it("the scheduler entry point uses the switch for the market-bars job and empties the watchlist in provider-free mode", () => {
    const src = readFileSync(new URL("../../../services/scheduler/src/index.ts", import.meta.url), "utf8");
    expect(src).toMatch(/schedule\("market_bars_enqueue", [^\n]*jobEnabled\("market_bars_enqueue", process\.env\)\);/);
    expect(src).toMatch(/const watchlist = providerJobs \? parseWatchlist\(process\.env\["MARKET_WATCHLIST"\]\) : \[\];/);
  });
});
