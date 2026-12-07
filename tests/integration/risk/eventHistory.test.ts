/**
 * PHASE 9 STEP 31 (RA-07) on REAL PostgreSQL: where the event scenarios' inputs come from, and nothing else.
 *  - prices: the DAILY bars of an instrument from a PLATFORM dataset (shared, read-only, imported by an administrator); a dataset of market history (REAL or DELAYED) is chosen before a FIXTURE
 *    one; a trader reads it through row-level security; a PRIVATE dataset of another user is never used;
 *  - events: the configured economic calendar FILE (TWINS_AGENT_ECONOMIC_CALENDAR=file:<path>, twins-economic-calendar-v1), past events only; no calendar is NO_EVENT_CALENDAR, an unreadable one is
 *    EVENT_CALENDAR_UNREADABLE (never a guess).
 * TEST-ONLY data: the bars are synthetic. One platform dataset is labelled REAL only so the choice between REAL and FIXTURE can be tested; it never leaves this throwaway database.
 */
import { randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { insertQuantDataset, platformDailyBars } from "../../../packages/database/src/index";
import { buildUserOps } from "../../../apps/api/src/userOps";
import { closeClients, db, newUser, NOW, owner } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
async function makeAdmin(): Promise<string> {
  const c = await owner(), id = randomUUID();
  await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)");
  await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [id, `${id}@example.invalid`]); await c.query("commit");
  return id;
}
const TAG = randomUUID().slice(0, 6), INST = `NSE:T31${TAG.toUpperCase()}`; // dataset keys are lower case without a colon
const daily = (n: number, start: string, close: (k: number) => number) => Array.from({ length: n }, (_, k) => { const ts = new Date(Date.parse(start) + k * 86_400_000).toISOString(); const c = String(close(k)); return { ts, open: c, high: c, low: c, close: c, volume: null, openInterest: null }; });
const ds = (key: string, provenance: string, bars: ReturnType<typeof daily>, inst = INST) => ({ datasetKey: key, version: "v1", provider: "test-synthetic", provenance, licenceNote: "TEST-ONLY synthetic bars", retrievedAt: null, contentSha256: randomUUID().replace(/-/g, "").padEnd(64, "0").slice(0, 64), barCount: bars.length, quality: "OK", series: [{ descriptor: { instrument: inst, intervalSeconds: 86400 }, bars }] });

describe("RA-07 inputs: platform daily bars and the calendar file", () => {
  it("market history before a fixture; a trader reads it through row-level security; another user's private dataset is never used", async () => {
    const admin = await makeAdmin(), { userId: trader } = await newUser(), { userId: other } = await newUser();
    expect(await platformDailyBars(db, trader, INST)).toBeNull(); // nothing yet: null, never a default
    expect((await insertQuantDataset(db, other, ds(`priv-${TAG}`, "REAL", daily(5, "2031-01-01T10:00:00Z", () => 500)))).status).toBe("CREATED"); // PRIVATE to `other`
    expect(await platformDailyBars(db, trader, INST)).toBeNull();
    expect((await insertQuantDataset(db, admin, ds(`fx-${TAG}`, "FIXTURE", daily(30, "2031-01-01T10:00:00Z", (k) => 100 + k)), { platform: true })).status).toBe("CREATED");
    expect((await platformDailyBars(db, trader, INST))?.dataset).toMatchObject({ datasetKey: `fx-${TAG}`, provenance: "FIXTURE" }); // the only one: returned with its provenance (the route refuses it for a shock)
    expect((await insertQuantDataset(db, admin, ds(`real-${TAG}`, "REAL", daily(20, "2030-06-01T10:00:00Z", (k) => 200 + k)), { platform: true })).status).toBe("CREATED"); // older bars, but market history
    const r = (await platformDailyBars(db, trader, INST))!;
    expect(r.dataset).toMatchObject({ datasetKey: `real-${TAG}`, provenance: "REAL", version: "v1", provider: "test-synthetic" });
    expect(r.bars).toHaveLength(20); expect(r.bars[0]).toMatchObject({ t: "2030-06-01T10:00:00.000Z", c: "200" }); expect(r.bars[19]).toMatchObject({ c: "219" }); // oldest first
    expect((await platformDailyBars(db, trader, INST, 5))!.bars.map((b) => b.c)).toEqual(["215", "216", "217", "218", "219"]); // a limit keeps the NEWEST bars
    const c = await owner(); expect((await c.query("select count(*)::int n from quant_bars where instrument = $1 and owner_key = $2::uuid", [INST, other])).rows[0].n).toBe(5); // the private bars exist, unused
  }, 120_000);
  it("events come only from the configured calendar file, past events only; none is NO_EVENT_CALENDAR; an unreadable file says so", async () => {
    const { userId } = await newUser(), dir = mkdtempSync(join(tmpdir(), "twins-cal-")), file = join(dir, "economic-calendar.json");
    writeFileSync(file, JSON.stringify({ format: "twins-economic-calendar-v1", source: "test-calendar", as_of: "2031-01-06T00:00:00+05:30", coverage: { from: "2030-01-01T00:00:00+05:30", to: "2031-12-31T00:00:00+05:30" },
      events: [{ id: "rbi-past", name: "RBI policy decision", at: "2030-12-06T10:00:00+05:30", impact: "HIGH", markets: ["NSE"], category: "rbi_policy" }, { id: "rbi-future", name: "RBI policy decision", at: "2031-02-06T10:00:00+05:30", impact: "HIGH", markets: ["NSE"], category: "rbi_policy" }] }));
    const ops = (env: Record<string, string>) => buildUserOps(db, { ...process.env, ...env }, () => NOW);
    expect(await ops({}).eventHistory(userId, INST, NOW)).toMatchObject({ calendar: { missing: "NO_EVENT_CALENDAR" } });
    const h = await ops({ TWINS_AGENT_ECONOMIC_CALENDAR: `file:${file}` }).eventHistory(userId, INST, NOW);
    expect(h.calendar).toEqual({ source: "file:test-calendar", asOf: "2031-01-05T18:30:00.000Z", events: [{ id: "rbi-past", name: "RBI policy decision", at: "2030-12-06T04:30:00.000Z", impact: "HIGH", category: "rbi_policy" }] }); // the future event is not history; times as the parser normalises them (UTC)
    writeFileSync(file, "{ not json");
    expect((await ops({ TWINS_AGENT_ECONOMIC_CALENDAR: `file:${file}` }).eventHistory(userId, INST, NOW)).calendar).toEqual({ missing: "EVENT_CALENDAR_UNREADABLE" });
    expect((await ops({ TWINS_AGENT_ECONOMIC_CALENDAR: `file:${join(dir, "absent.json")}` }).eventHistory(userId, INST, NOW)).calendar).toEqual({ missing: "EVENT_CALENDAR_UNREADABLE" });
  }, 60_000);
});
