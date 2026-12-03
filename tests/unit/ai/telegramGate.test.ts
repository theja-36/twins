import { describe, expect, it } from "vitest";
import { hasTelegramEvidence, isTelegramSourcedTask, TELEGRAM_AI_BLOCK, TELEGRAM_SOURCED_TASKS } from "../../../apps/api/src/ai/telegramGate";
import { AI_TASKS } from "../../../apps/api/src/ai/tasks";

const ID = "0f8e2c1a-1b2c-4d3e-8f90-123456789abc";
const db = (rows: unknown[] | Error) => ({ calls: 0, async execute() { this.calls++; if (rows instanceof Error) throw rows; return { rows }; } });

describe("Telegram AI compliance gate (owner decision T1; Telegram Content Licensing and AI Scraping terms)", () => {
  it("names exactly the tasks whose input is Telegram content by nature, and they are real tasks", () => {
    expect([...TELEGRAM_SOURCED_TASKS].sort()).toEqual(["SIGNAL_CLASSIFICATION", "TELEGRAM_EXTRACTION"]);
    for (const t of TELEGRAM_SOURCED_TASKS) expect(AI_TASKS).toContain(t);
    expect(isTelegramSourcedTask("TELEGRAM_EXTRACTION")).toBe(true);
    expect(isTelegramSourcedTask("SENTIMENT")).toBe(false);
    expect(isTelegramSourcedTask(undefined)).toBe(false);
    expect(TELEGRAM_AI_BLOCK).toMatch(/^[A-Z][A-Z0-9_]{2,60}$/); // fits the run error-code shape
  });

  it("detects Telegram news evidence; ignores other evidence kinds without a query", async () => {
    const none = db([]);
    expect(await hasTelegramEvidence(none, [{ kind: "macro_observation", id: ID }, { kind: "research_package", id: ID }])).toBe(false);
    expect(none.calls).toBe(0);
    expect(await hasTelegramEvidence(db([]), [{ kind: "news_evidence", id: ID }])).toBe(false);
    expect(await hasTelegramEvidence(db([{ "?column?": 1 }]), [{ kind: "news_evidence", id: ID }])).toBe(true);
  });

  it("fails CLOSED: a malformed id or an unreadable check counts as Telegram content", async () => {
    expect(await hasTelegramEvidence(db([]), [{ kind: "news_evidence", id: "not-a-uuid" }])).toBe(true);
    expect(await hasTelegramEvidence(db(new Error("database down")), [{ kind: "news_evidence", id: ID }])).toBe(true);
  });
});
