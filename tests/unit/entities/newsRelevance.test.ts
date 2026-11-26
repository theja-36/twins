/** 26 Nov 2026: deterministic news relevance (is this about markets at all?). Every text is SYNTHETIC; the promotional ones are shaped like the first real Telegram NEWS posts. */
import { describe, expect, it } from "vitest";
import { scoreNewsRelevance } from "../../../packages/entities/src/newsRelevance";

const none = { eventType: null, linkedEntities: 0 };
describe("news relevance", () => {
  it("market news: typed and linked 0.9; typed or linked 0.7", () => {
    expect(scoreNewsRelevance("ACME Ltd quarterly results beat", { eventType: "earnings", linkedEntities: 1 })).toEqual({ score: 0.9, class: "MARKET_NEWS", reasons: ["event_type", "linked_entity"] });
    expect(scoreNewsRelevance("RBI repo rate unchanged", { eventType: "interest_rate_decision", linkedEntities: 0 })).toMatchObject({ score: 0.7, reasons: ["event_type"] });
    expect(scoreNewsRelevance("ACME Ltd plant visit", { eventType: null, linkedEntities: 2 })).toMatchObject({ score: 0.7, reasons: ["linked_entity"] });
  });
  it("promotional and link-only posts score 0 (no market content)", () => {
    expect(scoreNewsRelevance("To support our channel use the link below", none)).toMatchObject({ score: 0, class: "PROMOTIONAL" });
    expect(scoreNewsRelevance("Important youtube short videos: https://youtu.be/abc", none)).toMatchObject({ score: 0, class: "PROMOTIONAL" });
    expect(scoreNewsRelevance("Best term insurance, monthly pay", none)).toMatchObject({ score: 0, class: "PROMOTIONAL" });
    expect(scoreNewsRelevance("✅ https://youtu.be/abc123", none)).toEqual({ score: 0, class: "LINK_ONLY", reasons: ["link_without_text"] });
  });
  it("market vocabulary without a type or entity is 0.4; promotional wording about markets is not called promotional", () => {
    expect(scoreNewsRelevance("Nifty and Sensex open flat; FIIs net sellers", none)).toMatchObject({ score: 0.4, class: "MARKET_VOCABULARY" });
    expect(scoreNewsRelevance("Don't miss: Nifty expiry analysis today", none)).toMatchObject({ score: 0.4, class: "MARKET_VOCABULARY" });
  });
  it("anything else is unclassified 0.2, never a guess upward", () => {
    expect(scoreNewsRelevance("Good morning everyone", none)).toEqual({ score: 0.2, class: "UNCLASSIFIED", reasons: [] });
  });
  it("a recognised type or a linked entity always wins over promotional wording (a real event is never discarded as an advert)", () => {
    expect(scoreNewsRelevance("Subscribe for updates: ACME announces dividend", { eventType: "dividend", linkedEntities: 1 }).score).toBe(0.9);
  });
});
