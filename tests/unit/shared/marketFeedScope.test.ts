import { describe, expect, it } from "vitest";
import { MARKET_FEED_OWNER_ENV, NO_FEED_REASON, loadMarketFeedScope, mayUseMarketData } from "../../../packages/shared/src/marketdata/feedScope";

/** Owner decision D3 ("staged, mine first"): one account holder's broker data is for that account holder alone. */
const OWNER = "0b6f2d4e-1c3a-4f5b-8d7e-9a1b2c3d4e5f", OTHER = "11111111-2222-4333-8444-555555555555";
describe("market feed scope", () => {
  it("unset or empty is UNSCOPED: exactly the behaviour before the setting existed", () => {
    for (const env of [{}, { [MARKET_FEED_OWNER_ENV]: "" }]) { const s = loadMarketFeedScope(env); expect(s).toEqual({ mode: "UNSCOPED", ownerUserId: null }); expect(mayUseMarketData(s, OTHER)).toBe(true); expect(mayUseMarketData(s, null)).toBe(true); }
  });
  it("a user id makes it OWNER_ONLY: that user may, nobody else may, and an unknown user never may", () => {
    const s = loadMarketFeedScope({ [MARKET_FEED_OWNER_ENV]: OWNER });
    expect(s).toEqual({ mode: "OWNER_ONLY", ownerUserId: OWNER });
    expect(mayUseMarketData(s, OWNER)).toBe(true);
    for (const u of [OTHER, "", null, undefined, OWNER.toUpperCase(), ` ${OWNER}`]) expect(mayUseMarketData(s, u), String(u)).toBe(false);
  });
  it.each(["me", "true", "*", "all", OWNER.toUpperCase(), ` ${OWNER}`, `${OWNER},${OTHER}`, OWNER.slice(0, -1), "00000000-0000-0000-0000-000000000000"])("a malformed owner (%j) stops start-up instead of showing data to everyone", (v) => {
    expect(() => loadMarketFeedScope({ [MARKET_FEED_OWNER_ENV]: v })).toThrow(/TWINS_MARKET_FEED_OWNER/);
  });
  it("the refusal reason is a fixed code that carries no user id", () => { expect(NO_FEED_REASON).toBe("no_licensed_market_feed_for_this_account"); });
});
