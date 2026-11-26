// @vitest-environment jsdom
/**
 * v7 (25 Nov 2026): the workflow pill tones cover every state the backend can send, the words stay the backend's own, and profit/loss colours are never used for a state.
 */
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { DECISION_STATES, PAPER_ORDER_STATES, POSITION_STATUSES } from "@twins/api-contracts";
import { DecisionStatusBadge, OrderStatusBadge, PositionStatusBadge, stateTone } from "./badges";
import { ART, artSrc } from "./artLibrary";

describe("v7 workflow pill tones", () => {
  it("maps every known state to one tone", () => {
    expect(Object.fromEntries(DECISION_STATES.map((s) => [s, stateTone(s)]))).toEqual({ PENDING: "wait", APPROVED: "go", REJECTED: "stop", EXPIRED: "idle", SUPERSEDED: "idle", CANCELLED: "idle" });
    expect(Object.fromEntries(PAPER_ORDER_STATES.map((s) => [s, stateTone(s)]))).toEqual({ PROPOSED: "wait", SUBMITTED: "wait", ACCEPTED: "go", PARTIALLY_FILLED: "go", FILLED: "done", REJECTED: "stop", CANCELLED: "idle", EXPIRED: "idle" });
    expect(Object.fromEntries(POSITION_STATUSES.map((s) => [s, stateTone(s)]))).toEqual({ OPEN: "go", CLOSED: "done" });
  });
  it("keeps the backend's words and draws the tone as an attribute only", () => {
    const { container } = render(<><DecisionStatusBadge state="PENDING" /><OrderStatusBadge status="PARTIALLY_FILLED" /><PositionStatusBadge status="CLOSED" /><DecisionStatusBadge state="SOMETHING_NEW" /></>);
    const pills = [...container.querySelectorAll(".badge")];
    expect(pills.map((p) => [p.textContent, p.getAttribute("data-tone")])).toEqual([["PENDING", "wait"], ["PARTIALLY FILLED", "go"], ["CLOSED", "done"], ["UNKNOWN (SOMETHING_NEW)", null]]);
    for (const p of pills) expect(p.className).not.toMatch(/gain|loss/);
  });
});

describe("v7 artwork", () => {
  it("the six new pieces are in the library, served from this origin", () => {
    for (const n of ["signin-horizon", "trader-management", "system-health", "audit-ledger", "integration-hub", "portfolio-allocation"] as const) { expect(ART[n]).toBeTruthy(); expect(artSrc(n)).toBe(`/art/${n}.svg`); }
    expect(Object.keys(ART)).toHaveLength(35);
  });
});
