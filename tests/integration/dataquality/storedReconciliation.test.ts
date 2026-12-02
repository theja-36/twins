/**
 * Step 45 (GR-01 / DI-16) against REAL PostgreSQL, under the REAL system role (the scheduler's): the provider reconciliation over STORED observations and its alert lifecycle.
 *  - two providers' stored 15-minute bars of the same instrument are read with the runtime role (no provider call) and judged by provider-reconciliation-v1: MATCH, and DIVERGENT with both sides;
 *  - the scheduler's evaluator opens ops.data.provider_divergence for the DIVERGENT pair only, and resolves it when the next bar both providers hold agrees;
 *  - a reader that fails is an unavailable input: nothing is resolved on it;
 *  - with one provider the check reads NOT_AVAILABLE ("only one provider is connected") and raises nothing.
 * SYNTHETIC rows. The database is shared by the suite, so every run uses its own instruments, its own source names and its own week (a random Monday far in the future, 10:20 IST, in session):
 * the 5-day window of one run never holds another run's rows.
 */
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { evaluateOpsAlertsOnce } from "../../../services/scheduler/src/opsAlerts";
import { loadExchangeCalendar } from "../../../packages/shared/src/index";
import { ONLY_ONE_PROVIDER, reconciliationFactsOf, storedProviderReconciliation } from "../../../packages/dataquality/src/storedReconciliation";

const tag = randomBytes(3).toString("hex"), SYS = `twins_sys_s45_${tag}`, cal = loadExchangeCalendar({});
const A = `s45a-${tag}`, B = `s45b-${tag}`; // two provider names, in name order
const K = randomInt(1, 4000), at = (k: number, hhmm: string): Date => new Date(Date.parse(`2031-01-06T${hhmm}:00.000Z`) + k * 7 * 86_400_000); // Monday 6 Jan 2031 + k weeks
const symM = `S45M${tag.toUpperCase()}`, symD = `S45D${tag.toUpperCase()}`, symS = `S45S${tag.toUpperCase()}`;
let o: pg.Client, h: ReturnType<typeof dbAs>;
const made: string[] = [];
const instrument = async (symbol: string): Promise<string> => { const id = randomUUID(); await o.query("insert into instruments (id, symbol, exchange, instrument_type, tick_size) values ($1, $2, 'NSE', 'index', 0.05)", [id, symbol]); made.push(id); return id; };
const bar = (instrumentId: string, source: string, observedAt: Date, close: number) =>
  o.query("insert into market_observations (id, instrument_id, source, timeframe, observed_at, open, high, low, close) values ($1, $2, $3, '15m', $4, $5, $6, $7, $8)", [randomUUID(), instrumentId, source, observedAt, close - 10, close + 5, close - 15, close]);

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, SYS, ["app", "system"]); h = dbAs(SYS, 4);
});
afterAll(async () => {
  await o.query("delete from market_observations where instrument_id = any($1::uuid[])", [made]).catch(() => undefined);
  await o.query("delete from instruments where id = any($1::uuid[])", [made]).catch(() => undefined);
  await h.pool.end(); await dropRoles(o, [SYS]); await o.end();
});

const reader = (now: Date) => storedProviderReconciliation(h.db, { now, calendar: cal });
const evaluate = (now: Date, providerReconciliation: (at: Date) => ReturnType<typeof reconciliationFactsOf> | Promise<ReturnType<typeof reconciliationFactsOf>>) =>
  evaluateOpsAlertsOnce({ db: h.db, redis: null, sender: null, context: { environment: "test", service: "scheduler" }, statusDir: null, calendar: cal, schedules: () => [], schedulerStartedAt: now,
    expectedComponents: [], queues: [], now: () => now, log: () => undefined, providerReconciliation: async (t) => providerReconciliation(t) });
const alert = async (subject: string) => (await o.query("select state, severity, details from ops_alerts where rule_id = 'ops.data.provider_divergence' and subject = $1 order by last_seen_at desc limit 1", [subject])).rows[0] ?? null;

describe("GR-01: provider reconciliation over stored observations", () => {
  const NOW = at(K, "04:50"), T0430 = at(K, "04:30"), subjectD = `NSE:${symD}/BAR_900s/${A}/${B}`, subjectM = `NSE:${symM}/BAR_900s/${A}/${B}`;
  it("the runtime role reads both providers' stored bars: one instrument MATCHES, the other is DIVERGENT with both sides reported", async () => {
    const m = await instrument(symM), d = await instrument(symD);
    await bar(m, A, T0430, 24150); await bar(m, B, T0430, 24151); await bar(d, A, T0430, 52000); await bar(d, B, T0430, 52700);
    const r = await reader(NOW);
    expect(r).toMatchObject({ policy: "provider-reconciliation-v1", freshnessPolicy: "freshness-policy-v1", state: "DIVERGENT", store: "market_observations", providers: [A, B] });
    const pair = (symbol: string) => r.pairs.find((p) => p.instrument === `NSE:${symbol}`);
    expect(pair(symM)).toMatchObject({ verdict: "MATCH", kind: "BAR", intervalSeconds: 900, tickSize: "0.05", skewSeconds: 0,
      a: { provider: A, dataTime: T0430.toISOString(), provenance: { class: "UNSTATED", store: "market_observations" }, values: { close: "24150" }, freshness: { state: "FRESH", kind: "PRICE_BARS_15M" } }, b: { provider: B, values: { close: "24151" } } });
    expect(pair(symM)?.a?.provenance.ref).toMatch(/^market_observations:[0-9a-f-]{36}$/); expect(pair(symM)?.a?.receivedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(pair(symD)).toMatchObject({ verdict: "DIVERGENT", a: { provider: A, values: { close: "52000" } }, b: { provider: B, values: { close: "52700" } } });
    expect(pair(symD)?.reasons).toEqual(["open_beyond_tolerance", "high_beyond_tolerance", "low_beyond_tolerance", "close_beyond_tolerance"]);
  });
  it("the evaluator opens ops.data.provider_divergence for the DIVERGENT pair only; the next bar both providers agree on resolves it", async () => {
    await evaluate(NOW, async (t) => reconciliationFactsOf(await reader(t)));
    expect(await alert(subjectD)).toMatchObject({ state: "OPEN", severity: "WARNING", details: { instrument: `NSE:${symD}`, kind: "BAR_900s", providerA: A, providerB: B, field: "low", toleranceBps: 50, dataTime: T0430.toISOString() } });
    expect(await alert(subjectM)).toBeNull();
    // a failing reader is an unavailable input: the open alert is NOT resolved on it
    const failed = await evaluate(NOW, () => { throw new Error("database unavailable"); });
    expect(failed.inputsUnavailable).toContain("provider_reconciliation"); expect(failed.resolved).toBe(0); expect(await alert(subjectD)).toMatchObject({ state: "OPEN" });
    // the 04:45 bar: both providers agree. At 05:05 it is the newest complete bar both hold, so the pair matches and the alert resolves
    const d = (await o.query("select id from instruments where symbol = $1 and exchange = 'NSE'", [symD])).rows[0].id as string;
    await bar(d, A, at(K, "04:45"), 52100); await bar(d, B, at(K, "04:45"), 52101);
    const later = at(K, "05:05");
    expect((await reader(later)).pairs.find((p) => p.instrument === `NSE:${symD}`)).toMatchObject({ verdict: "MATCH", a: { dataTime: at(K, "04:45").toISOString() } });
    await evaluate(later, async (t) => reconciliationFactsOf(await reader(t)));
    expect(await alert(subjectD)).toMatchObject({ state: "RESOLVED" });
  });
  it("one provider: NOT_AVAILABLE with the reason, no pair, no alert; nothing stored: NOT_AVAILABLE too", async () => {
    const SOLO = at(K + 4001, "04:50"), s = await instrument(symS);
    await bar(s, A, at(K + 4001, "04:30"), 800);
    const r = await reader(SOLO);
    expect(r).toMatchObject({ state: "NOT_AVAILABLE", providers: [A], pairs: [], counts: { pairs: 0, match: 0, divergent: 0, notComparable: 0 } }); expect(r.reason.startsWith(ONLY_ONE_PROVIDER)).toBe(true);
    expect(reconciliationFactsOf(r)).toEqual([]);
    const empty = await reader(at(K + 8002, "04:50"));
    expect(empty).toMatchObject({ state: "NOT_AVAILABLE", providers: [], pairs: [] }); expect(empty.reason).toMatch(/no provider's observations are stored/);
  });
});
