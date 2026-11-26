import { describe, expect, it } from "vitest";
import { ApiError } from "@/state/dataState";
import { NO_FEED_NOTE, feedDeniedNote } from "./marketFeed";

describe("the note shown when market-derived data is licensed to another account (D3)", () => {
  it("explains the feed refusal, and only that refusal", () => {
    expect(feedDeniedNote(new ApiError(403, "FORBIDDEN", "market-derived data is licensed to another account", ["no_licensed_market_feed_for_this_account"]))).toBe(NO_FEED_NOTE);
    expect(feedDeniedNote(new ApiError(403, "FORBIDDEN", "not permitted", []), "Research is not available to you.")).toBe("Research is not available to you.");
    expect(feedDeniedNote(new ApiError(404, "NOT_FOUND", "not found", ["no_licensed_market_feed_for_this_account"]))).toBeUndefined(); // the reason counts only on the refusal itself
    expect(feedDeniedNote(null)).toBeUndefined(); expect(feedDeniedNote(new Error("x"), "fallback")).toBe("fallback");
  });
  it("names no account and promises nothing", () => { expect(NO_FEED_NOTE).not.toMatch(/[0-9a-f]{8}-|@|soon|will be/i); });
});
