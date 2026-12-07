/**
 * GR-11 (Phase 8 step 11): the end-to-end canary's isolation guard, its status writer and the Operations view of its result. No database: the real run is tests/integration/ops/canary.test.ts.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { canaryTarget, main, STAGES, writeCanaryStatus, type CanaryResult } from "../../../scripts/ops/canary";
import { canaryView, CANARY_MAX_AGE_HOURS } from "../../../apps/api/src/opsApi";

const URL_OK = "postgresql://u:p@127.0.0.1:55498/twins_canary";
const dirs: string[] = [];
const dir = (): string => { const d = mkdtempSync(join(tmpdir(), "canary-")); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const result = (o: Partial<CanaryResult> = {}): CanaryResult => ({ format: "twins-canary-v1", outcome: "PASSED", startedAt: "2026-11-27T10:00:00.000Z", finishedAt: "2026-11-27T10:00:06.000Z", durationMs: 6000, database: { name: "twins_canary", migrations: 92 }, dataSource: "SYNTHETIC",
  stages: STAGES.map((name) => ({ name, status: "PASSED" as const, ms: 10, detail: `${name} ok` })), failure: null, caveats: ["synthetic"], code: { commit: null }, ...o });

describe("the isolation guard (canaryTarget)", () => {
  it("accepts only TWINS_CANARY_DATABASE_URL naming twins_canary or twins_canary_<suffix>", () => {
    expect(canaryTarget({ TWINS_CANARY_DATABASE_URL: URL_OK })).toEqual({ ok: true, url: URL_OK, name: "twins_canary" });
    expect(canaryTarget({ TWINS_CANARY_DATABASE_URL: URL_OK.replace("twins_canary", "twins_canary_ci7") })).toMatchObject({ ok: true, name: "twins_canary_ci7" });
    for (const name of ["twins", "twins_ci", "twins_canaryx", "twins_canary_", "TWINS_CANARY", "twins_canary_A", "postgres"]) expect(canaryTarget({ TWINS_CANARY_DATABASE_URL: URL_OK.replace("twins_canary", name) }), name).toMatchObject({ ok: false });
  });
  it("refuses with no URL, a malformed URL, LIVE_TRADING=true, or a DATABASE_URL that names another database", () => {
    expect(canaryTarget({})).toEqual({ ok: false, reason: "TWINS_CANARY_DATABASE_URL is not set" });
    expect(canaryTarget({ TWINS_CANARY_DATABASE_URL: "not a url" })).toMatchObject({ ok: false });
    expect(canaryTarget({ TWINS_CANARY_DATABASE_URL: URL_OK, LIVE_TRADING: "true" })).toMatchObject({ ok: false, reason: expect.stringMatching(/live_trading_not_false/) });
    expect(canaryTarget({ TWINS_CANARY_DATABASE_URL: URL_OK, TRADING_MODE: "live" })).toMatchObject({ ok: false, reason: expect.stringMatching(/trading_mode_not_permitted/) }); // the platform guard: paper or shadow only
    expect(canaryTarget({ TWINS_CANARY_DATABASE_URL: URL_OK, LIVE_TRADING: "false", TRADING_MODE: "paper" })).toMatchObject({ ok: true });
    expect(canaryTarget({ TWINS_CANARY_DATABASE_URL: URL_OK, DATABASE_URL: "postgresql://u:p@127.0.0.1:55470/twins" })).toMatchObject({ ok: false, reason: expect.stringMatching(/another database/) });
    expect(canaryTarget({ TWINS_CANARY_DATABASE_URL: URL_OK, DATABASE_URL: URL_OK })).toMatchObject({ ok: true });
  });
  it("main(): a refusal exits 2, connects to nothing, and still records REFUSED for Operations", async () => {
    const d = dir(), out: string[] = [];
    expect(await main(["--status-dir", d], { TWINS_CANARY_DATABASE_URL: URL_OK.replace("twins_canary", "twins") }, (l) => out.push(l))).toBe(2);
    expect(JSON.parse(out[0]!)).toMatchObject({ outcome: "REFUSED" });
    expect(JSON.parse(readFileSync(join(d, "canary.json"), "utf8"))).toMatchObject({ outcome: "REFUSED", database: null, failure: { stage: "isolation" }, stages: [] });
  });
});

describe("the status writer", () => {
  it("writes canary.json whole and keeps the last 50 runs in canary-history.jsonl", async () => {
    const d = dir();
    for (let i = 0; i < 53; i++) await writeCanaryStatus(d, result({ startedAt: `2026-11-27T10:${String(i % 60).padStart(2, "0")}:00.000Z`, outcome: i === 52 ? "FAILED" : "PASSED", failure: i === 52 ? { stage: "outcome", message: "no outcome row" } : null }));
    expect(JSON.parse(readFileSync(join(d, "canary.json"), "utf8"))).toMatchObject({ outcome: "FAILED", failure: { stage: "outcome" } });
    const h = readFileSync(join(d, "canary-history.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { outcome: string; startedAt: string });
    expect(h).toHaveLength(50); expect(h.at(-1)).toMatchObject({ outcome: "FAILED" }); expect(h[0]!.startedAt).toBe("2026-11-27T10:03:00.000Z");
  });
});

describe("the Operations view (canaryView)", () => {
  const at = (iso: string) => Date.parse(iso);
  it("no status directory, no file, an unreadable or foreign file are UNKNOWN, never healthy", async () => {
    expect(await canaryView(undefined, Date.now())).toMatchObject({ state: "NOT_CONFIGURED", opsState: "UNKNOWN" });
    const d = dir(); expect(await canaryView(d, Date.now())).toMatchObject({ state: "NEVER_RUN", opsState: "UNKNOWN" });
    writeFileSync(join(d, "canary.json"), "{not json"); expect(await canaryView(d, Date.now())).toMatchObject({ state: "UNREADABLE", opsState: "UNKNOWN" });
    writeFileSync(join(d, "canary.json"), JSON.stringify({ ...result(), format: "something-else" })); expect(await canaryView(d, Date.now())).toMatchObject({ state: "UNREADABLE" });
    writeFileSync(join(d, "canary.json"), JSON.stringify({ ...result(), outcome: "MAYBE" })); expect(await canaryView(d, Date.now())).toMatchObject({ state: "UNREADABLE" });
  });
  it(`PASSED is HEALTHY while fresh and STALE after ${CANARY_MAX_AGE_HOURS} hours; FAILED is FAILED with its stage; REFUSED is DEGRADED`, async () => {
    const d = dir(); await writeCanaryStatus(d, result());
    expect(await canaryView(d, at("2026-11-28T10:00:00Z"))).toMatchObject({ state: "PASSED", opsState: "HEALTHY", ageSeconds: 86_394, durationMs: 6000, database: { name: "twins_canary", migrations: 92 }, dataSource: "SYNTHETIC" });
    expect(await canaryView(d, at("2026-11-28T12:00:07Z"))).toMatchObject({ state: "STALE", opsState: "STALE" });
    await writeCanaryStatus(d, result({ outcome: "FAILED", failure: { stage: "paper_execution", message: "execution refused" } }));
    const f = await canaryView(d, at("2026-11-27T10:05:00Z"));
    expect(f).toMatchObject({ state: "FAILED", opsState: "FAILED", failure: { stage: "paper_execution", message: "execution refused" } });
    expect((f["history"] as Array<{ outcome: string }>).map((h) => h.outcome)).toEqual(["FAILED", "PASSED"]); // newest first
    await writeCanaryStatus(d, result({ outcome: "REFUSED", stages: [], database: null })); expect(await canaryView(d, at("2026-11-27T10:05:00Z"))).toMatchObject({ state: "REFUSED", opsState: "DEGRADED", database: null });
  });
  it("passes on only the declared fields, bounded", async () => {
    const d = dir();
    writeFileSync(join(d, "canary.json"), JSON.stringify({ ...result(), secret: "x", stages: [{ name: "scan", status: "WEIRD", ms: 1.7, detail: "y".repeat(900), extra: 1 }], failure: null }));
    const v = await canaryView(d, at("2026-11-27T10:05:00Z"));
    expect(v).not.toHaveProperty("secret");
    expect(v["stages"]).toEqual([{ name: "scan", status: "SKIPPED", ms: 2, detail: "y".repeat(300) }]);
  });
});
