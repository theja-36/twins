/**
 * NW-11 (Phase C): Indian-market event keywords (event-keywords-v2-india). Deterministic, versioned, strictly additive over v1, "null, not a guess".
 * The fixture is SYNTHETIC (tests/fixtures/news/india-events.TEST-FIXTURE.json): its coverage figure is a regression figure for these rules, not live coverage.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runCli } from "../../../scripts/ops/news-event-coverage";
import { classifyEventType, classifyEventTypeV1, EVENT_KEYWORDS_VERSION, eventKeywordCoverage, INDIA_EVENT_TAGS, indiaMarketTags } from "../../../packages/entities/src/eventClassification";

const FIXTURE = JSON.parse(readFileSync("tests/fixtures/news/india-events.TEST-FIXTURE.json", "utf8")) as { items: Array<{ text: string; type: string | null; tags: string[] }> };

describe("event-keywords-v2-india", () => {
  it("is versioned", () => {
    expect(EVENT_KEYWORDS_VERSION).toBe("event-keywords-v2-india");
  });
  it("every fixture item gets exactly its expected type (null stays null) and at least its expected tags", () => {
    for (const it_ of FIXTURE.items) {
      expect(classifyEventType(it_.text), it_.text).toBe(it_.type);
      const tags = indiaMarketTags(it_.text);
      for (const t of it_.tags) expect(tags, it_.text).toContain(t);
      if (it_.type === null && it_.tags.length === 0) expect(tags, it_.text).toEqual([]); // the negatives: no tag either
    }
  });
  it("is strictly additive: whatever v1 typed keeps its v1 type", () => {
    for (const it_ of FIXTURE.items) { const v1 = classifyEventTypeV1(it_.text); if (v1) expect(classifyEventType(it_.text), it_.text).toBe(v1); }
    for (const t of ["Company reports strong quarterly results", "RBI announces repo rate hike of 25bps", "Company A to acquire Company B in $2B deal", "New tariffs imposed on steel imports"]) expect(classifyEventType(t)).toBe(classifyEventTypeV1(t));
  });
  it("whole words only: 'repost', 'reporting', 'stocks' and 'gdpr' do not trigger", () => {
    for (const t of ["Superb repost from our analyst", "Reporting live", "gdpr compliance update", "the cpis of the team"]) expect(classifyEventType(t), t).toBeNull();
  });
  it("the measured coverage on the synthetic fixture (pinned so a rule change is visible)", () => {
    const c = eventKeywordCoverage(FIXTURE.items.map((i) => i.text));
    expect(c.total).toBe(FIXTURE.items.length);
    expect(c.version).toBe(EVENT_KEYWORDS_VERSION);
    const expectedTyped = FIXTURE.items.filter((i) => i.type !== null).length;
    expect(c.typed).toBe(expectedTyped);
    expect({ total: c.total, typedV1: c.typedV1, typed: c.typed, tagged: c.tagged, typedOrTagged: c.typedOrTagged }).toMatchInlineSnapshot(`
      {
        "tagged": 41,
        "total": 62,
        "typed": 38,
        "typedOrTagged": 53,
        "typedV1": 5,
      }
    `);
    for (const tag of Object.keys(c.byTag)) expect(INDIA_EVENT_TAGS as readonly string[]).toContain(tag);
  });
  it("an empty set has no share (null, not 0)", () => {
    expect(eventKeywordCoverage([])).toMatchObject({ total: 0, typedShare: null, typedShareV1: null });
  });
});

describe("news-event-coverage CLI (fake database)", () => {
  it("reads in a READ ONLY transaction, writes nothing, prints counts only", async () => {
    const statements: string[] = [];
    const exec = async (q: { queryChunks?: unknown[] }) => {
      const t = JSON.stringify(q.queryChunks ?? q); statements.push(t);
      if (/FROM news_evidence/.test(t)) return { rows: [{ headline: "RBI keeps repo rate unchanged secretword", body_excerpt: null }, { headline: "hello", body_excerpt: null }] };
      if (/FROM news_events/.test(t)) return { rows: [{ n: 2, typed: 0 }] };
      return { rows: [] };
    };
    const db = { transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({ execute: exec }) };
    const out: string[] = [];
    expect(await runCli([], { env: { DATABASE_URL: "postgres://fake" }, out: (l) => out.push(l), err: () => undefined, openDb: () => ({ db: db as never, close: async () => undefined }) })).toBe(0);
    expect(statements[0]).toContain("SET TRANSACTION READ ONLY");
    for (const s of statements) expect(s).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/);
    expect(out.join("\n")).toContain("evidence items 2: typed by v1 1");
    expect(out.join("\n")).not.toContain("secretword");
  });
});
