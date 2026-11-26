import { describe, expect, it } from "vitest";
import { whyAgentDidNotRun } from "./agentErrorCodes";

describe("why a research agent did not run, in plain words", () => {
  it("the six codes every real package shows today each get a sentence naming what is missing", () => {
    expect(whyAgentDidNotRun("MACRO_PROVIDER_NOT_CONFIGURED")).toBe("No macro data source is connected on this server, so this check has no evidence.");
    expect(whyAgentDidNotRun("HOLIDAY_CALENDAR_NOT_CONFIGURED")).toContain("market holiday calendar");
    expect(whyAgentDidNotRun("NEWS_PROVIDER_NOT_CONFIGURED")).toContain("No news source");
    expect(whyAgentDidNotRun("CONSTITUENT_PROVIDER_NOT_CONFIGURED")).toContain("index constituents");
    expect(whyAgentDidNotRun("PATTERN_PROVIDER_NOT_CONFIGURED")).toContain("historical pattern");
    expect(whyAgentDidNotRun("PROVIDER_NOT_CONFIGURED")).toContain("market regime");
  });
  it("a skipped agent says what it was waiting for", () => {
    expect(whyAgentDidNotRun("DEPENDENCY_NOT_COMPLETED")).toContain("at least one of them did not complete");
    expect(whyAgentDidNotRun("MISSING_REQUIRED_INPUT")).toContain("no signal message");
  });
  it("a missing quote says what to do about it, without promising a result", () => {
    expect(whyAgentDidNotRun("OPTION_QUOTE_NOT_AVAILABLE")).toContain("refresh option data");
    expect(whyAgentDidNotRun("CONTRACT_INCOMPLETE")).toContain("expiry, strike or type");
    expect(whyAgentDidNotRun("INDEX_FUTURE_NOT_LISTED")).toContain("no future");
  });
  it("families of codes are covered by their ending", () => {
    expect(whyAgentDidNotRun("OHLC_PROVIDER_UNAVAILABLE")).toBe("The price bar source could not be read.");
    expect(whyAgentDidNotRun("NEWS_DATA_MALFORMED")).toContain("failed validation");
    expect(whyAgentDidNotRun("MACRO_CONTEXT_TOO_OLD")).toContain("too old");
    expect(whyAgentDidNotRun("OHLC_DATA_FROM_FUTURE")).toContain("ahead of the clock");
  });
  it("no sentence is ever invented: an unknown code, an unknown source and no code all give null", () => {
    for (const c of ["SOMETHING_NEW", "WIDGET_NOT_CONFIGURED", "WIDGET_UNAVAILABLE", "", null, undefined]) expect(whyAgentDidNotRun(c)).toBeNull();
  });
  it("no sentence calls a missing check a pass", () => {
    for (const c of ["MACRO_PROVIDER_NOT_CONFIGURED", "DEPENDENCY_NOT_COMPLETED", "QUOTE_NOT_AVAILABLE", "NEWS_DATA_MALFORMED"]) expect(whyAgentDidNotRun(c) ?? "").not.toMatch(/\b(pass|passed|ok|fine|safe)\b/i);
  });
});
