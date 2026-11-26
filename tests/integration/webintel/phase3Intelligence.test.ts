/**
 * Phase 3 (real-world financial data intelligence) on real PostgreSQL under the REAL worker role (app-role.sql + system-role.sql). No network.
 *   1. the financial reference: built-in entries + the owner's constituents, idempotent;
 *   2. annotation of new evidence through the existing entity layer: entities named in the headline (exact alias; ambiguous = not linked), the event and its deterministic type; two sources
 *      reporting the same company event within the window share one event (corroboration); the evidence row itself is untouched apart from its event link;
 *   3. the ledger export: the agents' own parser accepts the file; official / corroborated / unverified with 0.9 / 0.6 / 0.3; sentiment always NEUTRAL; a stopped collection is refused (the
 *      previous file stays);
 *   4. the schedule's failure back-off (circuit breaker): ×2 per consecutive failure, capped at 24 h, reset by a success.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { ingestNewsItems } from "../../../packages/ingestion/src/index";
import { annotateNewsEvidence, seedFinancialReference } from "../../../packages/entities/src/index";
import { getSourceState, recordJobOnSource } from "../../../packages/database/src/index";
import { parseNewsFile } from "../../../packages/agents/src/index";
import { runCli } from "../../../scripts/ops/ledger-news-export";

const sfx = randomBytes(3).toString("hex"), R = { sys: `p3_sys_${sfx}`, app: `p3_app_${sfx}` };
let o: pg.Client, sys: ReturnType<typeof dbAs>, app: ReturnType<typeof dbAs>; // the exporter runs as the API role (Phase 3.1: its role check also runs here)
const q = async <T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> => (await o.query(text, params)).rows as T[];
const NOW = new Date();
const at = (minAgo: number) => new Date(NOW.getTime() - minAgo * 60_000);
const ingest = async (source: string, items: Array<{ url: string; headline: string; at: Date }>) => {
  const provider = { providerName: source, sourceTier: "A" as const, getHealth: async () => ({ providerName: source, providerType: "news", status: "healthy", checkedAt: NOW }) as never,
    fetchLatest: async () => items.map((i) => ({ sourceName: source, sourceTier: "A" as const, sourceUrl: i.url, headline: i.headline, sourceTimestamp: i.at, rawPayload: { collector: "phase3-test" } })) };
  await ingestNewsItems(sys.db as never, provider as never, {});
  return Promise.all(items.map(async (i) => (await q<{ id: string }>("select id from news_evidence where source_url = $1", [i.url]))[0]!.id));
};
const constituents = [{ symbol: `RIL${sfx.toUpperCase()}`, name: `Reliance Test ${sfx} Industries Limited`, sector: "Oil and Gas", market: "NSE" as const }];

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, R.sys, ["app", "system"]); sys = dbAs(R.sys, 3); await roleFromScripts(o, R.app, ["app"]); app = dbAs(R.app, 2);
});
afterAll(async () => { await sys?.pool.end(); await app?.pool.end(); await dropRoles(o, Object.values(R)); await o.end(); });

describe("1. the financial reference", () => {
  it("built-in entries and the owner's constituents are seeded by the worker's role, idempotently (a second run adds nothing)", async () => {
    const r1 = await seedFinancialReference(sys.db as never, constituents);
    const count = async () => (await q<{ e: number; a: number; l: number }>("select (select count(*)::int from entities) e, (select count(*)::int from entity_aliases) a, (select count(*)::int from entity_relationships where subject_type = 'entity') l"))[0]!;
    const c1 = await count(); const r2 = await seedFinancialReference(sys.db as never, constituents); const c2 = await count();
    expect(r1).toMatchObject({ companies: 1 }); expect(r2.companies).toBe(1); expect(c2).toEqual(c1);
    const company = (await q<{ id: string; description: string }>("select id, description from entities where entity_type = 'company' and canonical_name = $1", [constituents[0]!.name]))[0]!;
    expect(company.description).toBe(`NSE:${constituents[0]!.symbol}`);
    expect((await q<{ t: string }>("select r.relationship_type t from entity_relationships r where r.subject_type = 'entity' and r.subject_id = $1 order by 1", [company.id])).map((x) => x.t)).toEqual(["BELONGS_TO", "TRADED_ON"]);
  });
});

let official = "", corroborating = "", lonely = "", companyFirst = ""; const URL_: Record<string, string> = {};
describe("2. annotation of new evidence", () => {
  it("names the entities in the headline and types the event; two sources on the same company event within the window share one event; the evidence text is untouched", async () => {
    const prid = Date.now();
    Object.assign(URL_, { official: `https://pib.gov.in/PressReleaseIframePage.aspx?PRID=${prid}`, company: `https://pib.gov.in/PressReleaseIframePage.aspx?PRID=${prid + 1}`, corroborating: `https://news-${sfx}.example.com/markets/${prid}`, lonely: `https://blog-${sfx}.example.net/p/${prid}` });
    // (a GDP release: no other test names that macro entity, so its event is this test's own)
    [official] = await ingest(`web:pib.gov.in`, [{ url: URL_["official"] as string, headline: `GDP growth data for the second quarter released by the statistics ministry (${sfx})`, at: at(30) }]);
    [companyFirst] = await ingest(`web:pib.gov.in`, [{ url: URL_["company"] as string, headline: `${constituents[0]!.symbol} board approves acquisition of a solar business`, at: at(20) }]);
    [corroborating] = await ingest(`web:news-${sfx}.example.com`, [{ url: URL_["corroborating"] as string, headline: `${constituents[0]!.symbol} to acquire solar business, says filing`, at: at(10) }]);
    [lonely] = await ingest(`web:blog-${sfx}.example.net`, [{ url: URL_["lonely"] as string, headline: `Weekend reading list (${sfx})`, at: at(5) }]);
    const before = await q("select id, headline, source_url, source_timestamp, dedupe_hash, raw_payload from news_evidence where id = any($1::uuid[]) order by id", [[official, companyFirst, corroborating, lonely]]);
    const a1 = await annotateNewsEvidence(sys.db as never, official);
    expect(a1).toMatchObject({ eventType: "gdp_release", eventCreated: true, clusterAmbiguous: false }); expect(a1.mentions).toBeGreaterThanOrEqual(1);
    expect((await q<{ n: string }>("select e.canonical_name n from entity_relationships r join entities e on e.id = r.object_id where r.subject_type = 'news_evidence' and r.subject_id = $1 and r.relationship_type = 'MENTIONS' order by 1", [official])).map((x) => x.n)).toContain("India GDP");
    const a2 = await annotateNewsEvidence(sys.db as never, companyFirst), a3 = await annotateNewsEvidence(sys.db as never, corroborating), a4 = await annotateNewsEvidence(sys.db as never, lonely);
    expect(a2).toMatchObject({ eventType: "merger_acquisition", eventCreated: true }); expect(a3).toMatchObject({ eventId: a2.eventId, eventCreated: false }); // same company, inside the window: one event
    expect(a4).toMatchObject({ mentions: 0, eventType: null, eventCreated: true }); // nothing named, no type guessed
    expect(await annotateNewsEvidence(sys.db as never, official)).toMatchObject({ eventId: a1.eventId, eventCreated: false }); // idempotent
    const after = await q("select id, headline, source_url, source_timestamp, dedupe_hash, raw_payload from news_evidence where id = any($1::uuid[]) order by id", [[official, companyFirst, corroborating, lonely]]);
    expect(after).toEqual(before);
  });
});

describe("3. the ledger as the agents' news input", () => {
  it("writes a file the News agent's own parser accepts: official 0.9, corroborated 0.6, unverified 0.3 (LOW impact), all NEUTRAL; the company symbol comes from the reference", async () => {
    const dir = mkdtempSync(join(tmpdir(), "twins-p3-")), out: string[] = [], err: string[] = [];
    const code = await runCli(["--dir", dir], { env: { DATABASE_URL: "injected" }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => NOW, openDb: () => ({ db: app.db, pool: app.pool, close: async () => undefined }) });
    expect(err).toEqual([]); expect(code).toBe(0); expect(out[0]).toMatch(/twins-news-v1 \(ledger\): \d+ evidence rows in 24 h -> \d+ items/);
    const doc = JSON.parse(readFileSync(join(dir, "news.json"), "utf8")) as { items: Array<Record<string, unknown>> };
    expect(() => parseNewsFile(doc)).not.toThrow();
    const by = (u: string) => doc.items.find((i) => i["reference"] === u)!;
    const off = by(URL_["official"] as string), corr = by(URL_["corroborating"] as string), solo = by(URL_["lonely"] as string);
    expect(doc.items.every((i) => i["sentiment_label"] === "NEUTRAL" && i["sentiment_score"] === undefined)).toBe(true);
    expect(off).toMatchObject({ source_reliability: 0.9, impact: "HIGH", category: "gdp_release", symbols: ["*"], markets: ["ALL"], source_label: "pib.gov.in official" });
    expect(corr).toMatchObject({ source_reliability: 0.6, impact: "MEDIUM", category: "merger_acquisition", symbols: [constituents[0]!.symbol], markets: ["NSE"] });
    expect(solo).toMatchObject({ source_reliability: 0.3, impact: "LOW", category: "unclassified", symbols: ["*"], markets: ["ALL"] });
    expect(by(URL_["company"] as string)).toMatchObject({ source_reliability: 0.9, impact: "MEDIUM", category: "merger_acquisition", symbols: [constituents[0]!.symbol] }); // the official report of the same event
  });
  it("a stopped collection is refused: no evidence received recently → exit 1 and the previous file is left exactly as it was", async () => {
    const dir = mkdtempSync(join(tmpdir(), "twins-p3s-")), p = join(dir, "news.json"); writeFileSync(p, "previous");
    const err: string[] = [];
    const code = await runCli(["--dir", dir, "--max-silence-hours", "1"], { env: { DATABASE_URL: "injected" }, out: () => undefined, err: (l) => err.push(l), now: () => new Date(NOW.getTime() + 3 * 3_600_000), openDb: () => ({ db: app.db, pool: app.pool, close: async () => undefined }) });
    expect(code).toBe(1); expect(err[0]).toMatch(/collection is not running/); expect(readFileSync(p, "utf8")).toBe("previous");
  });
});

describe("4. the schedule's failure back-off (circuit breaker)", () => {
  it("each consecutive failure doubles the wait (frequency × 2^(n−1), at most 24 h); a success resets it", async () => {
    const owner = randomUUID(), inst = randomUUID();
    await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
    await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [owner, `p3-${sfx}@example.com`]); await o.query("commit");
    await o.query("insert into integration_instances (id, user_id, provider_id, name, config, config_state, admin_state) values ($1, $2, 'web-crawler', 'Backoff site', $3, 'CONFIGURED', 'ENABLED')", [inst, owner, JSON.stringify({ start_url: "https://pib.gov.in/", allowed_domains: "pib.gov.in", frequency_minutes: 60 })]);
    const wait = async (success: boolean): Promise<number> => {
      const t0 = Date.now(); await recordJobOnSource(sys.db, owner, inst, { success, hold: null, holdDetail: null, jobId: randomUUID(), nextDueAt: new Date(t0 + 60 * 60_000), failureBaseMinutes: 60 });
      const s = await getSourceState(sys.db, owner, inst); return Math.round((Date.parse(String(s?.nextDueAt)) - t0) / 60_000);
    };
    expect([await wait(false), await wait(false), await wait(false), await wait(false)]).toEqual([60, 120, 240, 480]);
    for (let i = 0; i < 4; i++) await wait(false);
    expect(await wait(false)).toBe(24 * 60); // capped
    expect((await getSourceState(sys.db, owner, inst))?.consecutiveFailures).toBe(9);
    expect(await wait(true)).toBe(60); expect((await getSourceState(sys.db, owner, inst))?.consecutiveFailures).toBe(0);
  });
});
