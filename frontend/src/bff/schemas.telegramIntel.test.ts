/** The Telegram intelligence relay schemas accept the REAL captured service output (synthetic channel content) and refuse what the contract forbids. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TELEGRAM_INTEL_RELAY_SCHEMAS as S } from "./schemas.telegramIntel";

const F = JSON.parse(readFileSync(new URL("../../e2e/fixtures/r6.telegram.json", import.meta.url), "utf8")) as Record<string, Record<string, unknown>>;
describe("Telegram intelligence relay schemas (real captured output)", () => {
  it("every captured response passes its schema unchanged in its declared fields", () => {
    for (const [route, key] of [["intelligence.channel", "channel"], ["intelligence.channelPerformance", "performance"], ["intelligence.claims", "claims"], ["intelligence.claim", "claim"], ["intelligence.historicalMatches", "matches"], ["intelligence.archiveChannels", "archive"], ["intelligence.pipeline", "pipeline"], ["intelligence.candidates", "candidates"]] as const) {
      const r = S[route].safeParse(F[key]); expect(r.success, `${route}: ${r.success ? "" : JSON.stringify(r.error.issues.slice(0, 3))}`).toBe(true);
    }
    expect(S["intelligence.historicalMatches"].parse(F["matches"]).result?.aggregate.status).toBe("INSUFFICIENT_EVIDENCE");
  });
  it("a reliability claim, an unmasked kind or an oversized list is refused", () => {
    expect(S["intelligence.channelPerformance"].safeParse({ ...F["performance"], reliability: 0.9 }).success).toBe(false);
    expect(S["intelligence.claims"].safeParse({ claims: [{ ...((F["claims"]?.["claims"] as object[])[0] ?? {}), resultKind: "certain" }] }).success).toBe(false);
    expect(S["intelligence.claims"].safeParse({ claims: Array.from({ length: 201 }, () => (F["claims"]?.["claims"] as object[])[0]) }).success).toBe(false);
  });
});
