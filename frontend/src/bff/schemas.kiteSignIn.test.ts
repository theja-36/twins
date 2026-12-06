/** T4 (kite-session-v1): the one-click Kite sign-in target is relayed strictly: only its own login-start path, an in-app connections path, and no undeclared field. */
import { describe, expect, it } from "vitest";
import { matchRoute } from "./allowlist";
import { KiteSignInRelay } from "./schemas.integrations";

const ID = "00000000-0000-4000-8000-000000000123";
const ok = { version: "kite-session-v1", state: "SIGN_IN_REQUIRED", instanceId: ID, sessionEndsAt: null, nextCutoffAt: "2026-12-07T00:30:00.000Z", cutoffIst: "06:00 IST", loginStartPath: `/integrations/instances/${ID}/login/start`, connectionsPath: "/integrations" };

describe("Kite sign-in relay", () => {
  it("GET /integrations/kite/sign-in is relayed (read only)", () => {
    expect(matchRoute("GET", "/integrations/kite/sign-in")?.entry.id).toBe("integrations.kiteSignIn");
    expect(matchRoute("POST", "/integrations/kite/sign-in")).toBeNull();
  });
  it("accepts the server's shape and strips any undeclared field", () => {
    const r = KiteSignInRelay.parse({ ...ok, accessToken: "never" });
    expect(r).toEqual(ok); expect(r).not.toHaveProperty("accessToken");
    expect(KiteSignInRelay.safeParse({ ...ok, state: "NO_KITE_CONNECTION", instanceId: null, loginStartPath: null }).success).toBe(true);
  });
  it("refuses a login-start path other than the connection's own route, an outside link, an unknown state or another cutoff", () => {
    for (const bad of [{ loginStartPath: "https://evil.example/login" }, { loginStartPath: `/integrations/instances/${ID}/credentials` }, { connectionsPath: "https://evil.example" }, { connectionsPath: "//evil.example" }, { state: "ANYTHING" }, { cutoffIst: "07:00 IST" }])
      expect(KiteSignInRelay.safeParse({ ...ok, ...bad }).success, JSON.stringify(bad)).toBe(false);
  });
});
