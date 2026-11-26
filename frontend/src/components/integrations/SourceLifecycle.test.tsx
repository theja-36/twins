// @vitest-environment jsdom
/** The source lifecycle panel renders the server's codes in plain words and never upgrades a stage (21 Nov 2026). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SourceLifecycleT } from "@/api/newsTypes";
import { NEXT_TEXT, SOURCE_STATE_TEXT, SourceLifecyclePanel, sourceReasonText } from "./SourceLifecycle";

const base = (o: Partial<SourceLifecycleT> = {}): SourceLifecycleT => ({
  state: "VERIFIED", reason: "READY_TO_TURN_ON", next: "TURN_ON",
  stages: { configured: true, reached: true, authentication: "NOT_REQUIRED", data: { items: 20, usable: 20, noZone: 0, noTime: 0, badTime: 0 }, verified: true, approval: "APPROVED", active: false, dataReceived: false },
  test: { at: "2026-11-21T14:00:00.000Z", passed: true, check: "FEED_OK", http: "2XX", redirectHost: null, redirectAllowed: null, errorCode: null, webCheck: null },
  collection: { lastAt: null, lastStatus: null, lastHttpStatus: null, lastResponseClass: null, lastInserted: null, lastRejected: null, lastErrorCode: null, lastSuccessAt: null, lastDataAt: null },
  access: { status: "AVAILABLE", note: "" }, ...o,
});

afterEach(() => cleanup());

describe("source lifecycle panel", () => {
  it("every state has a label; every next action has a sentence", () => {
    for (const s of Object.values(SOURCE_STATE_TEXT)) expect(s.label.length).toBeGreaterThan(3);
    for (const t of Object.values(NEXT_TEXT)) expect(t).toMatch(/\.$/);
  });
  it("RBI-like: blocked, with what the test saw (entries without a zone) and the permission needed; no approval button", () => {
    const lc = base({ state: "BLOCKED", reason: "ACCESS_ACCESS_DENIED", next: "OBTAIN_PERMISSION", access: { status: "ACCESS_DENIED", note: "Written permission needed." },
      stages: { configured: true, reached: true, authentication: "NOT_REQUIRED", data: { items: 10, usable: 0, noZone: 10, noTime: 0, badTime: 0 }, verified: false, approval: "NOT_AVAILABLE", active: false, dataReceived: false } });
    render(<SourceLifecyclePanel lc={lc} onRequestApproval={() => undefined} />);
    expect(screen.getByTestId("source-lifecycle").dataset["state"]).toBe("BLOCKED");
    expect(screen.getByTestId("source-reason").textContent).toBe("Blocked: Written permission needed.");
    expect(screen.getByTestId("stage-data").textContent).toBe("10 entries listed · 0 acceptable as evidence · 10 without a time zone");
    expect(screen.getByTestId("stage-verified").textContent).toBe("no"); expect(screen.getByTestId("stage-approval").textContent).toBe("not possible (see why above)");
    expect(screen.getByTestId("stage-received").textContent).toBe("no evidence stored yet");
    expect(screen.getByTestId("source-next").textContent).toMatch(/written permission/);
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("verified but not approved: the next action is the approval request, which the panel offers", () => {
    const req = vi.fn();
    render(<SourceLifecyclePanel lc={base({ state: "WAITING_FOR_LICENCE_APPROVAL", reason: "LICENCE_NOT_REQUESTED", next: "REQUEST_APPROVAL", stages: { ...base().stages, approval: "NOT_REQUESTED" } })} onRequestApproval={req} />);
    expect(screen.getByTestId("source-reason").textContent).toMatch(/verified, but its licence is not approved/);
    expect(screen.getByTestId("stage-auth").textContent).toMatch(/^not required/);
    fireEvent.click(screen.getByRole("button", { name: "Request licence approval" })); expect(req).toHaveBeenCalledWith();
  });
  it("times without a zone: the request carries the publisher's declared format and offset", () => {
    const req = vi.fn();
    render(<SourceLifecyclePanel lc={base({ state: "WAITING_FOR_DATA", reason: "TIMES_WITHOUT_ZONE", next: "REQUEST_APPROVAL_WITH_TIME_ZONE", stages: { ...base().stages, data: { items: 4, usable: 0, noZone: 4, noTime: 0, badTime: 0 }, verified: false, approval: "NOT_REQUESTED" } })} onRequestApproval={req} />);
    expect(screen.getByTestId("source-reason").textContent).toMatch(/4 entries, but 4 have a publication time with no time zone/);
    fireEvent.click(screen.getByRole("button", { name: "Request approval with this time zone" }));
    expect(req).toHaveBeenCalledWith({ format: "DD MMM YYYY HH:mm:ss", utcOffset: "+05:30" });
  });
  it("a redirect names the target host and says it is never followed; a web page is called a web page", () => {
    expect(sourceReasonText(base({ state: "CONNECTION_FAILED", reason: "REDIRECT_TO_OTHER_HOST", next: "FIX_ADDRESS", test: { ...base().test!, passed: false, check: "REDIRECTED", http: "3XX", redirectHost: "www.nseindia.in", redirectAllowed: false } }))).toBe("The address redirects to www.nseindia.in, which is not this source's website. TWINS never follows a redirect.");
    expect(sourceReasonText(base({ state: "CONNECTION_FAILED", reason: "NOT_A_FEED", next: "FIX_ADDRESS" }))).toMatch(/^The address answered with a web page/);
  });
  it("active: data received only from a stored collection, with the publisher's answer", () => {
    render(<SourceLifecyclePanel lc={base({ state: "ACTIVE", reason: "DATA_RECEIVED", next: "COLLECT", stages: { ...base().stages, active: true, dataReceived: true }, collection: { lastAt: "2026-11-21T14:30:00.000Z", lastStatus: "SUCCEEDED", lastHttpStatus: 200, lastResponseClass: "FEED_OK", lastInserted: 20, lastRejected: 0, lastErrorCode: null, lastSuccessAt: "2026-11-21T14:30:00.000Z", lastDataAt: "2026-11-21T14:30:00.000Z" } })} />);
    expect(screen.getByTestId("stage-active").textContent).toBe("yes");
    expect(screen.getByTestId("stage-received").textContent).toMatch(/^yes, evidence last stored .* last collection .*: succeeded, HTTP 200, a feed with entries, 20 new$/);
  });
});
