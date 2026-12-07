import { describe, expect, it } from "vitest";
import { WRITE_BODY_SCHEMAS, WRITE_RESPONSE_SCHEMAS } from "./schemas.approval";
import { QUANT_INTEL_RELAY_SCHEMAS } from "./schemas.quantIntel";
import { matchRoute, matchWriteRoute } from "./allowlist";

/** WS-6: the relay's contract for hand reviews of signal messages. A review names a message; it never carries the message. */
describe("signal review relay schemas", () => {
  const ID = "00000000-0000-4000-8000-0000000000ab", REASON = "The exit refers to the second signal.";
  it("the queue read and the review write are relayed for a history id, and for nothing else", () => {
    expect(matchRoute("GET", `/quant/signal-sets/${ID}/reviews`)?.entry.id).toBe("quant.signalReviews");
    expect(matchWriteRoute(`/quant/signal-sets/${ID}/reviews`)?.entry.id).toBe("quant.signalReview");
    expect(matchWriteRoute("/quant/signal-sets/not-an-id/reviews")).toBeNull(); expect(matchWriteRoute(`/quant/signal-sets/${ID}/reviews/extra`)).toBeNull();
  });
  it("the request body is a message reference, a resolution, an optional target and a reason of 10 to 400 characters", () => {
    const body = WRITE_BODY_SCHEMAS["quant.signalReview"];
    expect(body.safeParse({ sourceRef: "fu-1", resolution: "LINK_TO_SIGNAL", linkToRef: "s1", reason: REASON }).success).toBe(true);
    expect(body.safeParse({ sourceRef: "fu-1", resolution: "NOT_A_SIGNAL", linkToRef: null, reason: REASON }).success).toBe(true);
    expect(body.safeParse({ sourceRef: "fu-1", resolution: "NOT_A_SIGNAL", reason: REASON }).success).toBe(true);
    for (const bad of [{ resolution: "NOT_A_SIGNAL", reason: REASON }, { sourceRef: "fu-1", resolution: "DELETE", reason: REASON }, { sourceRef: "fu-1", resolution: "NOT_A_SIGNAL", reason: "short" }, { sourceRef: "has space", resolution: "NOT_A_SIGNAL", reason: REASON },
      { sourceRef: "fu-1", resolution: "NOT_A_SIGNAL", reason: "x".repeat(401) }, { sourceRef: "fu-1", resolution: "NOT_A_SIGNAL", reason: REASON, rawText: "Exit now" }, { sourceRef: "fu-1", resolution: "NOT_A_SIGNAL", reason: REASON, userId: ID }]) expect(body.safeParse(bad).success, JSON.stringify(bad).slice(0, 80)).toBe(false);
  });
  it("the queue and a recorded review parse; an unknown resolution does not", () => {
    const review = { id: ID, setId: ID, sourceRef: "fu-1", resolution: "LINK_TO_SIGNAL", linkToRef: "s1", reason: REASON, policyVersion: "signal-review-v1", createdAt: "2026-01-06T05:00:00.000Z" };
    const item = { seq: 21, sourceRef: "fu-1", messageAt: "2026-01-05T04:10:30.000Z", relation: "EXIT", kind: "FOLLOW_UP", rawText: "Exit now", candidates: ["s0", "s1"], ambiguous: [], review };
    expect(QUANT_INTEL_RELAY_SCHEMAS["quant.signalReviews"].safeParse({ policyVersion: "signal-review-v1", awaiting: 0, resolved: 1, items: [item] }).success).toBe(true);
    expect(QUANT_INTEL_RELAY_SCHEMAS["quant.signalReviews"].safeParse({ policyVersion: "signal-review-v1", awaiting: 1, resolved: 0, items: [{ ...item, review: null }] }).success).toBe(true);
    expect(WRITE_RESPONSE_SCHEMAS["quant.signalReview"].safeParse({ review }).success).toBe(true);
    expect(WRITE_RESPONSE_SCHEMAS["quant.signalReview"].safeParse({ review: { ...review, resolution: "ERASED" } }).success).toBe(false);
  });
});
