import { describe, expect, it } from "vitest";
import { allowedOptionType, checkContractChoice, contractChoices, parentProblem, type ChoiceParent, type QuotedOption } from "../../../packages/opportunity/src/index";

/** D22 "you pick it", pure rules. SYNTHETIC candidates and quotes. */
const NOW = new Date("2031-01-06T05:00:00Z");
const P = (o: Partial<ChoiceParent> = {}): ChoiceParent => ({ id: "p", source: "INDEPENDENT", state: "READY_FOR_DECISION", underlying: "NIFTY", exchange: "NSE", side: "BUY", strike: null, optionType: null, expiresAt: new Date(NOW.getTime() + 3600_000), ...o });
const Q = (o: Partial<QuotedOption> = {}): QuotedOption => ({ exchange: "NSE", underlying: "NIFTY", expiry: "2031-01-08", strike: 24500, optionType: "CE", premium: 120, bid: 119.5, ask: 120.5, asOf: NOW.toISOString(), ...o });
const ROWS = [Q(), Q({ strike: 24400 }), Q({ expiry: "2031-01-15", strike: 24500 }), Q({ optionType: "PE" }), Q({ underlying: "BANKNIFTY", strike: 52000 }), Q({ expiry: "2031-01-02" })];
const PICK = { expiry: "2031-01-08", strike: 24500, optionType: "CE" as const }, LV = { entry: 120, stopLoss: 90, targets: [150, 180] };

describe("which candidates can take a contract", () => {
  it("only an active scanner candidate that names no contract", () => {
    expect(parentProblem(P(), NOW)).toBeNull();
    expect(parentProblem(P({ source: "TELEGRAM" }), NOW)).toBe("not_a_scanner_candidate");
    expect(parentProblem(P({ strike: 24500, optionType: "CE" }), NOW)).toBe("already_names_a_contract");
    for (const st of ["EXPIRED", "WITHDRAWN", "SUPERSEDED"]) expect(parentProblem(P({ state: st }), NOW)).toBe("candidate_not_active");
    expect(parentProblem(P({ expiresAt: NOW }), NOW)).toBe("candidate_not_active");
  });
});
describe("which contracts are offered", () => {
  it("bought in the setup's direction: a bullish setup gets calls, a bearish one puts", () => { expect(allowedOptionType("BUY")).toBe("CE"); expect(allowedOptionType("SELL")).toBe("PE"); });
  it("only quoted contracts of that type and underlying, not expired, nearest expiry first then by strike", () => {
    expect(contractChoices(P(), ROWS, NOW).map((q) => `${q.expiry}/${q.strike}`)).toEqual(["2031-01-08/24400", "2031-01-08/24500", "2031-01-15/24500"]);
    expect(contractChoices(P({ side: "SELL" }), ROWS, NOW).map((q) => q.optionType)).toEqual(["PE"]);
  });
});
describe("a choice is checked before anything is stored", () => {
  it("a quoted call with valid premium levels passes", () => { expect(checkContractChoice(P(), PICK, LV, ROWS, NOW)).toEqual([]); });
  it("refuses a put for a bullish setup, a contract nobody quoted, and an expired one", () => {
    expect(checkContractChoice(P(), { ...PICK, optionType: "PE" }, LV, ROWS, NOW)).toContain("option_type_against_setup");
    expect(checkContractChoice(P(), { ...PICK, strike: 30000 }, LV, ROWS, NOW)).toEqual(["contract_not_quoted"]);
    expect(checkContractChoice(P(), { ...PICK, expiry: "2031-01-02" }, LV, ROWS, NOW)).toEqual(["contract_not_quoted"]);
  });
  it("the levels must pass the mandatory stop-loss rule and targets must rise above the entry", () => {
    expect(checkContractChoice(P(), PICK, { ...LV, stopLoss: 130 }, ROWS, NOW).some((c) => c.startsWith("stop_loss_"))).toBe(true);
    expect(checkContractChoice(P(), PICK, { ...LV, stopLoss: 0 }, ROWS, NOW).some((c) => c.startsWith("stop_loss_"))).toBe(true);
    expect(checkContractChoice(P(), PICK, { ...LV, targets: [110] }, ROWS, NOW)).toContain("targets_not_above_entry_in_order");
    expect(checkContractChoice(P(), PICK, { ...LV, targets: [180, 150] }, ROWS, NOW)).toContain("targets_not_above_entry_in_order");
    expect(checkContractChoice(P(), PICK, { ...LV, targets: [] }, ROWS, NOW)).toContain("targets_invalid");
    expect(checkContractChoice(P(), PICK, { ...LV, entry: -1 }, ROWS, NOW)).toContain("entry_invalid");
  });
  it("a candidate that cannot take a contract is refused first, with that reason only", () => { expect(checkContractChoice(P({ source: "TELEGRAM" }), PICK, LV, ROWS, NOW)).toEqual(["not_a_scanner_candidate"]); });
});
