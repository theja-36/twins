import { describe, expect, it } from "vitest";
import { AUTO_TEST_EVERY_MS, autoEnableAfterApproval, loadNewsAutoEnable, type AutoEnableFacts } from "../../../apps/api/src/news/autoEnable";
import { feedTickFailed } from "../../../apps/api/src/news/feedSchedule";

function deps(f: AutoEnableFacts, o: { test?: boolean; enableThrows?: boolean } = {}) {
  const calls = { tests: 0, enables: 0 }; let t = Date.parse("2026-12-05T06:00:00Z");
  return { calls, at: (ms: number) => { t += ms; }, d: { facts: async () => f, test: async () => { calls.tests++; return o.test ?? true; }, enable: async () => { calls.enables++; if (o.enableThrows) throw new Error("refused"); }, now: () => new Date(t) } };
}
describe("news-auto-enable-v1", () => {
  it("switch: on by default, off restores the button only", () => {
    expect(loadNewsAutoEnable({})).toBe(true); expect(loadNewsAutoEnable({ TWINS_NEWS_FEED_AUTO_ENABLE: "off" })).toBe(false); expect(() => loadNewsAutoEnable({ TWINS_NEWS_FEED_AUTO_ENABLE: "yes" })).toThrow();
  });
  it("only an approved, never-enabled connection with a passing test is turned on", async () => {
    const pass = { passed: true, at: "2026-12-05T05:00:00Z" };
    let h = deps({ approved: false, everEnabled: false, lastTest: pass }); expect(await autoEnableAfterApproval(h.d, "o", "i", new Map())).toBe("NO_APPROVAL"); expect(h.calls.enables).toBe(0);
    h = deps({ approved: true, everEnabled: true, lastTest: pass }); expect(await autoEnableAfterApproval(h.d, "o", "i", new Map())).toBe("TURNED_OFF_BY_A_PERSON"); expect(h.calls.enables).toBe(0);
    h = deps({ approved: true, everEnabled: false, lastTest: pass }); expect(await autoEnableAfterApproval(h.d, "o", "i", new Map())).toBe("ENABLED"); expect(h.calls).toEqual({ tests: 0, enables: 1 });
    h = deps({ approved: true, everEnabled: false, lastTest: pass }, { enableThrows: true }); expect(await autoEnableAfterApproval(h.d, "o", "i", new Map())).toBe("REFUSED");
  });
  it("no passing test: runs the connection's own test, at most once an hour", async () => {
    const mem = new Map<string, number>(), h = deps({ approved: true, everEnabled: false, lastTest: { passed: false, at: "x" } }, { test: false });
    expect(await autoEnableAfterApproval(h.d, "o", "i", mem)).toBe("TEST_FAILED");
    h.at(5 * 60_000); expect(await autoEnableAfterApproval(h.d, "o", "i", mem)).toBe("TEST_LATER");
    h.at(AUTO_TEST_EVERY_MS); expect(await autoEnableAfterApproval(h.d, "o", "i", mem)).toBe("TEST_FAILED");
    expect(h.calls.tests).toBe(2); expect(h.calls.enables).toBe(0);
    const ok = deps({ approved: true, everEnabled: false, lastTest: null }, { test: true }); expect(await autoEnableAfterApproval(ok.d, "o", "i", new Map())).toBe("ENABLED");
  });
  it("a tick that only turned connections on is not a failing tick", () => {
    expect(feedTickFailed({ considered: 2, refused: {}, notDue: {}, started: 0, reused: 0, failed: 1, skipped: null, autoEnabled: 1 })).toBe(false);
    expect(feedTickFailed({ considered: 2, refused: {}, notDue: {}, started: 0, reused: 0, failed: 1, skipped: null })).toBe(true);
  });
});
