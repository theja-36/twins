/** Stage 10.9: the failure guide never invents certainty: every adapter error code is classified; an unknown code is UNKNOWN with "retry safety unknown". */
import { describe, expect, it } from "vitest";
import { failureGuide, retryText } from "./failureGuide";

describe("failure guide", () => {
  it("classifies every provider adapter error code and separates temporary from credential problems", () => {
    for (const c of ["AUTH_FAILED", "PERMISSION_DENIED", "CREDENTIAL_EXPIRED", "RATE_LIMITED", "TIMEOUT", "NETWORK", "SERVER_ERROR", "BAD_RESPONSE", "NOT_SUPPORTED"]) expect(failureGuide(c)?.kind, c).not.toBe("UNKNOWN");
    expect(failureGuide("RATE_LIMITED")).toMatchObject({ kind: "TEMPORARY", retrySafe: true }); expect(failureGuide("CREDENTIAL_EXPIRED")).toMatchObject({ kind: "CREDENTIAL", retrySafe: false });
    expect(failureGuide("TIMEOUT")?.dataNote).toMatch(/kept with its original time/);
  });
  it("marks ambiguous recovery states as held for review with an administrator action, and never guesses about unknown codes", () => {
    for (const c of ["ATTEMPTS_EXHAUSTED", "VOLUME_IDENTITY_MISMATCH", "RUNTIME_UNAVAILABLE_DURING_RECOVERY", "CONTAINERS_NOT_RECONCILED"]) expect(failureGuide(c), c).toMatchObject({ kind: "REVIEW", retrySafe: false, adminAction: true });
    const u = failureGuide("SOMETHING_NEW"); expect(u).toMatchObject({ kind: "UNKNOWN", retrySafe: null }); expect(retryText(u!)).toMatch(/unknown/); expect(failureGuide(null)).toBeNull();
  });
});
