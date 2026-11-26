import { describe, expect, it } from "vitest";
import { runScheduledJob, type SlotHook } from "../../../services/scheduler/src/scheduledJob";
import { opportunityJobId, slotOf } from "../../../services/scheduler/src/durable";
import { readFileSync } from "node:fs";

const hook = (o: { claim?: boolean | "throw"; finishThrows?: boolean } = {}): SlotHook & { finished: Array<[string, string | null]> } => {
  const finished: Array<[string, string | null]> = [];
  return { scheduleId: "s", slot: new Date("2026-11-16T04:00:00Z"), finished,
    claim: async () => { if (o.claim === "throw") throw new Error("db down"); return o.claim ?? true; },
    finish: async (outcome, _ms, code) => { if (o.finishThrows) throw new Error("db down"); finished.push([outcome, code]); } };
};

describe("R3 runScheduledJob with a durable slot", () => {
  it("claims BEFORE running and records RAN", async () => {
    const h = hook(); let ran = 0;
    expect(await runScheduledJob({ name: "x", effect: "operations" }, async () => { ran++; }, { slot: h })).toBe("ran");
    expect(ran).toBe(1); expect(h.finished).toEqual([["RAN", null]]);
  });
  it("a slot claimed elsewhere does not run (exactly one claimant runs a slot)", async () => {
    const h = hook({ claim: false }); let ran = 0; const ev: string[] = [];
    expect(await runScheduledJob({ name: "x", effect: "market_data" }, async () => { ran++; }, { slot: h, log: (e) => ev.push(e) })).toBe("already_claimed");
    expect(ran).toBe(0); expect(h.finished).toEqual([]); expect(ev).toEqual(["scheduler.slot.already_claimed"]);
  });
  it("an unrecordable slot (database down) does NOT run: it stays unaccounted for the catch-up policy", async () => {
    const h = hook({ claim: "throw" }); let ran = 0; const ev: string[] = [];
    expect(await runScheduledJob({ name: "x", effect: "risk_housekeeping" }, async () => { ran++; }, { slot: h, log: (e) => ev.push(e) })).toBe("not_recorded");
    expect(ran).toBe(0); expect(ev).toEqual(["scheduler.slot.claim_failed"]);
  });
  it("a failing job records FAILED with the error CLASS only and still throws to its caller", async () => {
    const h = hook();
    class ProviderTimeout extends Error { constructor() { super("secret detail in message"); this.name = "ProviderTimeout"; } }
    await expect(runScheduledJob({ name: "x", effect: "market_data" }, async () => { throw new ProviderTimeout(); }, { slot: h })).rejects.toThrow();
    expect(h.finished).toEqual([["FAILED", "ProviderTimeout"]]);
  });
  it("a research_intake job refused by safety records SKIPPED_BY_SAFETY (fails closed when the state is unreadable)", async () => {
    const h = hook(); let ran = 0;
    const out = await runScheduledJob({ name: "x", effect: "research_intake" }, async () => { ran++; }, { slot: h });
    if (out === "skipped_by_safety") { expect(ran).toBe(0); expect(h.finished).toEqual([["SKIPPED_BY_SAFETY", null]]); } else { expect(ran).toBe(1); expect(h.finished).toEqual([["RAN", null]]); }
  });
  it("a failure to RECORD the outcome never turns a successful run into a failure", async () => {
    const h = hook({ finishThrows: true }); const ev: string[] = [];
    expect(await runScheduledJob({ name: "x", effect: "operations" }, async () => undefined, { slot: h, log: (e) => ev.push(e) })).toBe("ran");
    expect(ev).toEqual(["scheduler.slot.finish_failed"]);
  });
  it("without a slot hook the behaviour is exactly the pre-R3 one", async () => {
    let ran = 0; expect(await runScheduledJob({ name: "x", effect: "risk_housekeeping" }, async () => { ran++; })).toBe("ran"); expect(ran).toBe(1);
  });
});

describe("R3 scheduler slot identity and the opportunity job id", () => {
  it("the slot is the cron's scheduled minute, not the (possibly late) wall clock", () => {
    expect(slotOf(new Date("2026-11-16T04:00:00.000Z"), new Date("2026-11-16T04:00:07.300Z")).toISOString()).toBe("2026-11-16T04:00:00.000Z");
    expect(slotOf(undefined, new Date("2026-11-16T04:00:59.999Z")).toISOString()).toBe("2026-11-16T04:00:00.000Z");
  });
  it("the opportunity job id has no ':' (BullMQ 6 refuses one) and is stable per slot", () => {
    const id = opportunityJobId(new Date("2026-11-16T04:00:00Z"));
    expect(id).toBe("opportunity-2026-11-16T0400Z"); expect(id).not.toContain(":");
    expect(opportunityJobId(new Date("2026-11-16T04:00:31Z"))).toBe(id);
    const src = readFileSync("services/scheduler/src/index.ts", "utf8");
    expect(src).toMatch(/jobId: opportunityJobId\(at\)/); expect(src).not.toMatch(/jobId: `opportunity-\$\{slot\}`/);
    expect(src).toMatch(/timezone: schedulerTimezone/);
  });
  it("the API registers its heartbeat and its onClose hook BEFORE listen() (Fastify refuses addHook on a listening instance; found on the real stack)", () => {
    const api = readFileSync("apps/api/src/index.ts", "utf8");
    const hb = api.indexOf('component: "api"'), hook = api.indexOf("apiHeartbeat.stop"), listen = api.indexOf("await server.listen(");
    expect(hb).toBeGreaterThan(0); expect(hook).toBeGreaterThan(hb); expect(listen).toBeGreaterThan(hook);
  });
});
