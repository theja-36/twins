import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ECONOMIC_CALENDAR_FORMAT, loadAgentRulesConfig, MACRO_CONTEXT_FORMAT, MACRO_GLOBAL_AGENT_ID, MARKET_CALENDAR_AGENT_ID, macroGlobalAgent, marketCalendarAgent, reloadingEconomicCalendar, reloadingMacroProvider,
  resolveCalendarMacroProviders,
} from "../../../packages/agents/src/index";
import { evalAgents, inputs, NOW } from "../../support/agentFixtures";
import { holidayCalendar, rulesWith } from "../../support/calendarMacroFixtures";

/**
 * FRED world data (7 Dec 2026): the macro context and the economic calendar as `reload:<path>` sources, written by the provider exporter while the worker runs.
 * The rules under test: no file / an invalid file / a stale file never stops the process and never passes (the agent is UNAVAILABLE); a replaced file is read again.
 */
const dir = (): string => mkdtempSync(join(tmpdir(), "twins-reload-cm-"));
const put = (path: string, doc: unknown): void => { const tmp = `${path}.${Math.random().toString(36).slice(2)}.tmp`; writeFileSync(tmp, typeof doc === "string" ? doc : JSON.stringify(doc)); renameSync(tmp, path); };
const macroDoc = (asOf = "2025-01-06T04:00:00Z", level = 24500) => ({ format: MACRO_CONTEXT_FORMAT, source: "kite-snapshot+fred", as_of: asOf, contexts: { "NSE:*": {
  index: { symbol: "SYNTHIDX", level, previous_close: 24400, open: 24450, recent_closes: [24000, 24100, 24200, 24300, 24400] },
  global: [{ name: "SP500", session_status: "closed", change_pct_1d: 0.4 }], currency: { pair: "USDINR", change_pct_1d: 0.1 }, releases: [] } } });
const calDoc = (asOf = "2025-01-05T00:00:00Z", coverage = { from: "2025-01-01T00:00:00Z", to: "2025-12-31T00:00:00Z" }) => ({ format: ECONOMIC_CALENDAR_FORMAT, source: "fred-releases+fomc-schedule", as_of: asOf, coverage, events: [] });
const runMacro = async (path: string) => (await evalAgents([macroGlobalAgent(rulesWith(), reloadingMacroProvider(path))], inputs(), {}, [], NOW)).byId(MACRO_GLOBAL_AGENT_ID);
const runCalendar = async (path: string) => (await evalAgents([marketCalendarAgent(rulesWith(), holidayCalendar(), reloadingEconomicCalendar(path))], inputs(), {}, [], NOW)).byId(MARKET_CALENDAR_AGENT_ID);

describe("re-reading macro context (reload:)", () => {
  it("no file yet: the agent is UNAVAILABLE (no context), nothing throws at construction", async () => {
    const path = join(dir(), "macro-context.json"), p = reloadingMacroProvider(path);
    expect(p.name).toBe("reload:none"); expect(await p.context({ market: "NSE", underlying: "NIFTY" })).toBeNull();
    expect(await runMacro(path)).toMatchObject({ status: "UNAVAILABLE", verdict: "UNAVAILABLE", errorCode: "MACRO_CONTEXT_NOT_AVAILABLE" });
  });
  it("a file that appears is used; a REPLACED file is read again by the same provider", async () => {
    const path = join(dir(), "macro-context.json"), p = reloadingMacroProvider(path);
    put(path, macroDoc());
    expect((await p.context({ market: "NSE", underlying: "NIFTY" }))?.index?.level).toBe(24500); expect(p.name).toBe("file:kite-snapshot_fred");
    expect((await runMacro(path)).status).toBe("COMPLETED");
    put(path, macroDoc("2025-01-06T04:01:00Z", 24510));
    expect((await p.context({ market: "NSE", underlying: "NIFTY" }))?.index?.level).toBe(24510);
  });
  it("an invalid file is an error on every call (the agent is UNAVAILABLE, the old copy is never served); a good replacement recovers", async () => {
    const path = join(dir(), "macro-context.json"), p = reloadingMacroProvider(path);
    put(path, macroDoc());
    for (const broken of ["{ nope", { ...macroDoc(), format: "other" }, { ...macroDoc(), contexts: { "NSE:*": { index: { symbol: "X", level: -1, recent_closes: [] } } } }]) {
      put(path, broken);
      await expect(p.context({ market: "NSE", underlying: "NIFTY" })).rejects.toThrow();
      expect(await runMacro(path)).toMatchObject({ status: "UNAVAILABLE", errorCode: "MACRO_PROVIDER_UNAVAILABLE" });
      expect(p.name).toBe("reload:none");
    }
    put(path, macroDoc()); expect((await runMacro(path)).status).toBe("COMPLETED");
  });
  it("a stale file is UNAVAILABLE by the agent's own age rule (never a pass); a removed file is no context again", async () => {
    const path = join(dir(), "macro-context.json");
    put(path, macroDoc("2025-01-04T04:00:00Z"));
    expect(await runMacro(path)).toMatchObject({ status: "UNAVAILABLE", errorCode: "MACRO_CONTEXT_TOO_OLD" });
    rmSync(path); expect(await runMacro(path)).toMatchObject({ status: "UNAVAILABLE", errorCode: "MACRO_CONTEXT_NOT_AVAILABLE" });
  });
});

describe("re-reading economic calendar (reload:)", () => {
  it("no file yet: name / asOf describe nothing, coverage and events refuse, and the Market Calendar agent is UNAVAILABLE", async () => {
    const path = join(dir(), "economic-calendar.json"), p = reloadingEconomicCalendar(path);
    expect([p.name, p.asOf]).toEqual(["reload:none", null]);
    expect(() => p.coverage).toThrowError(expect.objectContaining({ code: "CALENDAR_PROVIDER_UNAVAILABLE" }) as Error);
    await expect(p.events({ from: "2025-01-06T00:00:00Z", to: "2025-01-07T00:00:00Z" })).rejects.toThrow();
    expect(await runCalendar(path)).toMatchObject({ status: "UNAVAILABLE", verdict: "UNAVAILABLE", errorCode: "CALENDAR_PROVIDER_UNAVAILABLE" });
  });
  it("a file that appears is used, a replaced one is read again, an invalid one is UNAVAILABLE on every run and a good one recovers", async () => {
    const path = join(dir(), "economic-calendar.json"), p = reloadingEconomicCalendar(path);
    put(path, calDoc());
    expect(await runCalendar(path)).toMatchObject({ status: "COMPLETED" }); expect(p.asOf).toBe("2025-01-05T00:00:00.000Z");
    put(path, calDoc("2025-01-06T00:00:00Z")); expect(p.asOf).toBe("2025-01-06T00:00:00.000Z");
    put(path, "{ broken");
    expect(await runCalendar(path)).toMatchObject({ status: "UNAVAILABLE", errorCode: "CALENDAR_PROVIDER_UNAVAILABLE" });
    expect(await runCalendar(path)).toMatchObject({ status: "UNAVAILABLE", errorCode: "CALENDAR_PROVIDER_UNAVAILABLE" });
    expect([p.name, p.asOf]).toEqual(["reload:none", null]);
    put(path, calDoc()); expect((await runCalendar(path)).status).toBe("COMPLETED");
  });
  it("a stale file whose coverage has ended is UNAVAILABLE by the agent's own coverage rule", async () => {
    const path = join(dir(), "economic-calendar.json");
    put(path, calDoc("2024-12-01T00:00:00Z", { from: "2024-12-01T00:00:00Z", to: "2024-12-31T00:00:00Z" }));
    expect(await runCalendar(path)).toMatchObject({ status: "UNAVAILABLE", errorCode: "ECONOMIC_CALENDAR_NOT_COVERING_NOW" });
  });
});

describe("configuration", () => {
  it("TWINS_AGENT_ECONOMIC_CALENDAR and TWINS_AGENT_MACRO_PROVIDER accept reload:<path> for a file that does not exist yet (start-up does not fail); the holiday calendar stays file: only", () => {
    const d = dir();
    const rules = loadAgentRulesConfig({ TWINS_AGENT_ECONOMIC_CALENDAR: `reload:${join(d, "economic-calendar.json")}`, TWINS_AGENT_MACRO_PROVIDER: `reload:${join(d, "macro-context.json")}` });
    const r = resolveCalendarMacroProviders(rules);
    expect(r.holidayCalendar).toBeNull(); expect(r.economicCalendar?.name).toBe("reload:none"); expect(r.macroProvider?.name).toBe("reload:none");
    expect(() => loadAgentRulesConfig({ TWINS_AGENT_HOLIDAY_CALENDAR: `reload:${join(d, "h.json")}` })).toThrow();
    // file: is unchanged: read once, and a missing file still stops start-up
    expect(() => resolveCalendarMacroProviders(loadAgentRulesConfig({ TWINS_AGENT_MACRO_PROVIDER: `file:${join(d, "missing.json")}` }))).toThrow();
  });
});
