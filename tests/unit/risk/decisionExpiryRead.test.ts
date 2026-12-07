import { describe, expect, it } from "vitest";
import { DEFAULT_EXPIRY_CONFIG, summarizeDecision, type RiskDecisionRecord } from "../../../packages/risk/src/index";

/**
 * Phase 5 (27 Nov 2026): a risk decision past its validity window is shown as DUE to expire even before housekeeping records the EXPIRED version (the scheduler is off on :3180, so 20
 * PENDING decisions sat there). The stored status is never changed by a read; the approval already refuses the same window.
 */
const T0 = new Date("2031-01-06T05:00:00.000Z");
const rec = (o: Partial<RiskDecisionRecord>): RiskDecisionRecord => ({ id: "d1", decisionVersion: 1, status: "PENDING", effectiveStatus: "PENDING", supersededById: null, signalId: "s1", createdAt: T0, targets: [], ...o } as unknown as RiskDecisionRecord);
const at = (minutes: number) => ({ now: new Date(T0.getTime() + minutes * 60_000), expiry: DEFAULT_EXPIRY_CONFIG });
describe("the time-aware read of a risk decision", () => {
  it("PENDING: valid for 30 minutes from creation; due to expire from then on, while its stored status stays PENDING", () => {
    expect(summarizeDecision(rec({}), at(29))).toMatchObject({ status: "PENDING", validUntil: "2031-01-06T05:30:00.000Z", expiryDue: false });
    expect(summarizeDecision(rec({}), at(30))).toMatchObject({ status: "PENDING", effectiveStatus: "PENDING", expiryDue: true });
  });
  it("APPROVED_FOR_REVIEW: 15 minutes", () => {
    expect(summarizeDecision(rec({ status: "APPROVED_FOR_REVIEW", effectiveStatus: "APPROVED_FOR_REVIEW" }), at(16))).toMatchObject({ validUntil: "2031-01-06T05:15:00.000Z", expiryDue: true });
  });
  it("a status that does not expire, and a superseded version, have no window and are never due", () => {
    for (const status of ["EXPIRED", "REJECTED", "APPROVED"]) expect(summarizeDecision(rec({ status, effectiveStatus: status } as never), at(999))).toMatchObject({ validUntil: null, expiryDue: false });
    expect(summarizeDecision(rec({ supersededById: "d2" }), at(999))).toMatchObject({ validUntil: null, expiryDue: false });
  });
  it("without a clock the window is still given, and 'due' is unknown, never guessed", () => {
    expect(summarizeDecision(rec({}))).toMatchObject({ validUntil: "2031-01-06T05:30:00.000Z", expiryDue: null });
  });
});
