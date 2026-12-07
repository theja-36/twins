import { describe, expect, it } from "vitest";
import { QuantError, SIZING_TERMS_FORMAT, prepareSizingTerms } from "../../../packages/quant/src/index";

/**
 * Owner decision D4: the document the administrator's "Add sizing terms" form sends. The caller never states how verified a row is: a row with an official reference is OFFICIAL, a row without
 * one is not. Strict: an unknown field or a malformed value refuses the whole document, and nothing is repaired.
 */
const term = (o: Record<string, unknown> = {}) => ({ exchange: "NSE", underlying: "NIFTY", instrumentType: "option", segment: "NFO_OPT", lotSize: 65, tickSize: "0.05", note: "Entered from the exchange circular for the test", effectiveFrom: "2026-01-01", ...o });
const doc = (...terms: unknown[]) => ({ format: SIZING_TERMS_FORMAT, terms });
const codeOf = (fn: () => unknown): string => { try { fn(); return "(accepted)"; } catch (e) { return e instanceof QuantError ? e.code : `not a QuantError: ${String(e)}`; } };

describe("sizing terms document", () => {
  it("a row with an official reference is OFFICIAL; a row without one is not; optional figures default to none", () => {
    const [a, b] = prepareSizingTerms(doc(term({ officialReference: "  NSE circular FAOP/70616 dated 2025-10-03  ", freezeQuantity: 1800, maxLots: 20, effectiveTo: "2027-01-01" }), term({ underlying: "BANKNIFTY", lotSize: 30, tickSize: "0.0500" })));
    expect(a).toEqual({ exchange: "NSE", underlying: "NIFTY", instrumentType: "option", segment: "NFO_OPT", lotSize: 65, tickSize: "0.05", freezeQuantity: 1800, maxLots: 20, sourceKind: "OFFICIAL", sourceRef: "NSE circular FAOP/70616 dated 2025-10-03", note: "Entered from the exchange circular for the test", effectiveFrom: "2026-01-01", effectiveTo: "2027-01-01" });
    expect(b).toMatchObject({ underlying: "BANKNIFTY", lotSize: 30, tickSize: "0.05", freezeQuantity: null, maxLots: null, sourceKind: "OPERATOR_FILE", sourceRef: null, effectiveTo: null });
  });
  it("the caller cannot claim a source kind, name a creator or add any other field", () => {
    for (const extra of [{ sourceKind: "OFFICIAL" }, { sourceRef: "x".repeat(20) }, { createdBy: "00000000-0000-4000-8000-000000000001" }, { verified: true }, { id: "x" }]) expect(codeOf(() => prepareSizingTerms(doc(term(extra)))), JSON.stringify(extra)).toBe("BAD_FIELD");
    expect(codeOf(() => prepareSizingTerms({ format: SIZING_TERMS_FORMAT, terms: [term()], platform: true }))).toBe("BAD_FIELD");
  });
  it("refuses a wrong format, an empty or oversized list, and every malformed value", () => {
    expect(codeOf(() => prepareSizingTerms({ format: "twins-quant-instruments-v1", terms: [term()] }))).toBe("UNKNOWN_FORMAT"); expect(codeOf(() => prepareSizingTerms(null))).toBe("UNKNOWN_FORMAT");
    expect(codeOf(() => prepareSizingTerms(doc()))).toBe("BAD_FIELD"); expect(codeOf(() => prepareSizingTerms(doc(...Array.from({ length: 201 }, (_, i) => term({ underlying: `U${i}` })))))).toBe("BAD_FIELD");
    for (const bad of [{ exchange: "nse" }, { exchange: "N" }, { underlying: "nifty" }, { underlying: "NIFTY 50" }, { underlying: "" }, { instrumentType: "index" }, { instrumentType: "OPTION" }, { segment: "nfo-opt" }, { segment: "NFO-OPT" }, { lotSize: 0 }, { lotSize: 1.5 }, { lotSize: "65" }, { lotSize: 1_000_001 },
      { tickSize: 0.05 }, { tickSize: "0" }, { tickSize: "-0.05" }, { tickSize: "five" }, { freezeQuantity: 0 }, { freezeQuantity: "1800" }, { maxLots: -1 }, { officialReference: "short" }, { officialReference: 12345678 }, { officialReference: "x".repeat(301) },
      { note: "too short" }, { note: undefined }, { effectiveFrom: "2026-02-30" }, { effectiveFrom: "01-01-2026" }, { effectiveFrom: undefined }, { effectiveTo: "2026-01-01" }, { effectiveTo: "2025-12-31" }]) expect(codeOf(() => prepareSizingTerms(doc(term(bad)))), JSON.stringify(bad)).toBe("BAD_FIELD");
    expect(codeOf(() => prepareSizingTerms(doc("a row")))).toBe("BAD_FIELD");
  });
  it("two rows for the same instrument and start date in one document are refused; the same instrument with different start dates, or a different type, is fine", () => {
    expect(codeOf(() => prepareSizingTerms(doc(term(), term({ lotSize: 75 }))))).toBe("OVERLAPPING_TERMS");
    expect(prepareSizingTerms(doc(term(), term({ effectiveFrom: "2026-06-01", lotSize: 75 }), term({ instrumentType: "future", segment: "NFO_FUT" })))).toHaveLength(3);
  });
});
