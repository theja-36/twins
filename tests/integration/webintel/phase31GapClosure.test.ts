/**
 * Phase 3.1 (the gaps the Phase 3 post-deployment audit found) on real PostgreSQL, under roles built from the REAL role scripts. No network.
 *   R2  migration 0082: what a source published is immutable for the runtime roles AND (through the triggers) for the owner; the event link is set once and never moved or unlinked, except by the
 *       foreign key when its event row is deleted; the entity registry is append-only;
 *   R6  annotation is atomic (a failure leaves no mention and no event), and the backfill retries only rows never annotated (ambiguous rows only on request);
 *   R7  the cross-process domain lock is a real advisory lock: a site held by another connection is waited for, then DOMAIN_BUSY; released afterwards;
 *   R9  the ledger exporter refuses the worker's system role, a superuser and a connection it cannot check; it runs as the API role, also on a schedule (loop mode);
 *       the entities-reference CLI (seed, annotate, --include-ambiguous).
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { ingestNewsItems } from "../../../packages/ingestion/src/index";
import { annotateNewsEvidence, annotatePending, seedFinancialReference } from "../../../packages/entities/src/index";
import { createDb, EVIDENCE_GUARDS_SQL } from "../../../packages/database/src/index";
import { DomainBusyError, domainLockKey, withDomainLocks, type DomainLockPool } from "../../../services/worker/src/webCrawl";
import { runCli as exportCli } from "../../../scripts/ops/ledger-news-export";
import { runCli as entitiesCli } from "../../../scripts/ops/entities-reference";

const sfx = randomBytes(3).toString("hex"), SFX = sfx.toUpperCase(), R = { app: `p31_app_${sfx}`, sys: `p31_sys_${sfx}`, weak: `p31_weak_${sfx}` };
let o: pg.Client, app: ReturnType<typeof dbAs>, sys: ReturnType<typeof dbAs>, weak: ReturnType<typeof dbAs>;
const q = async <T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> => (await o.query(text, params)).rows as T[];
const code = async (c: { query: (t: string, p?: unknown[]) => Promise<unknown> }, text: string, params: unknown[] = []): Promise<string> => { try { await c.query(text, params); return "allowed"; } catch (e) { return String((e as { code?: string }).code ?? "error"); } };
const NOW = new Date();
const at = (minAgo: number) => new Date(NOW.getTime() - minAgo * 60_000);
const ingest = async (source: string, items: Array<{ url: string; headline: string; at: Date }>) => {
  const provider = { providerName: source, sourceTier: "A" as const, getHealth: async () => ({ providerName: source, providerType: "news", status: "healthy", checkedAt: NOW }) as never,
    fetchLatest: async () => items.map((i) => ({ sourceName: source, sourceTier: "A" as const, sourceUrl: i.url, headline: i.headline, sourceTimestamp: i.at, rawPayload: { collector: "phase31-test" } })) };
  await ingestNewsItems(sys.db as never, provider as never, {});
  return Promise.all(items.map(async (i) => (await q<{ id: string }>("select id from news_evidence where source_url = $1", [i.url]))[0]!.id));
};
const X = { symbol: `ALPHA${SFX}`, name: `Alpha ${sfx} Industries Limited`, sector: "Metals", market: "NSE" as const }, Y = { symbol: `BETA${SFX}`, name: `Beta ${sfx} Industries Limited`, sector: "Metals", market: "NSE" as const };
const u = (p: string) => `https://news-${sfx}.example.com/${p}`;

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, R.app, ["app"]); await roleFromScripts(o, R.sys, ["app", "system"]); await roleFromScripts(o, R.weak, ["app", "system"]);
  app = dbAs(R.app, 2); sys = dbAs(R.sys, 3); weak = dbAs(R.weak, 2);
  await seedFinancialReference(sys.db as never, [X, Y]);
});
afterAll(async () => { await Promise.all([app?.pool.end(), sys?.pool.end(), weak?.pool.end()]); await dropRoles(o, Object.values(R)); await o.end(); });

describe("R2: the evidence ledger and the entity registry are immutable (migration 0082)", () => {
  it("the eight guards exist and fire ALWAYS; the runtime roles may insert and read, and set an evidence row's event link, nothing else", async () => {
    expect((await q<{ ok: boolean }>(EVIDENCE_GUARDS_SQL)).map((g) => g.ok)).toEqual(Array(8).fill(true));
    for (const role of [R.app, R.sys]) {
      const p = await q<Record<string, boolean>>(`select has_table_privilege($1, 'news_evidence', 'INSERT') ins, has_table_privilege($1, 'news_evidence', 'SELECT') sel, has_any_column_privilege($1, 'news_evidence', 'UPDATE') upd_any,
        has_column_privilege($1, 'news_evidence', 'news_event_id', 'UPDATE') upd_link, has_column_privilege($1, 'news_evidence', 'headline', 'UPDATE') upd_headline, has_table_privilege($1, 'news_evidence', 'DELETE') del,
        has_table_privilege($1, 'entities', 'UPDATE') ent_upd, has_table_privilege($1, 'entity_aliases', 'DELETE') alias_del, has_table_privilege($1, 'entity_relationships', 'UPDATE') rel_upd, has_table_privilege($1, 'entity_relationships', 'INSERT') rel_ins`, [role]);
      expect(p[0]).toEqual({ ins: true, sel: true, upd_any: true, upd_link: true, upd_headline: false, del: false, ent_upd: false, alias_del: false, rel_upd: false, rel_ins: true });
    }
  });
  it("as the runtime role: content changes, deletes and truncates are refused; as the OWNER too (the triggers bind everyone)", async () => {
    const [ev] = await ingest(`web:news-${sfx}.example.com`, [{ url: u("immutable"), headline: `${X.symbol} wins a contract (${sfx})`, at: at(30) }]);
    const c = await sys.pool.connect();
    try {
      expect(await code(c, "update news_evidence set headline = 'rewritten' where id = $1", [ev])).toBe("42501");
      expect(await code(c, "delete from news_evidence where id = $1", [ev])).toBe("42501");
      expect(await code(c, "truncate news_evidence")).toBe("42501");
      expect(await code(c, "update entities set description = 'x' where canonical_name = $1", [X.name])).toBe("42501");
      expect(await code(c, "delete from entity_relationships where subject_type = 'entity'")).toBe("42501");
      expect(await code(c, "update news_evidence set news_event_id = news_event_id where id = $1", [ev])).toBe("allowed"); // the event link column only (nothing changes)
    } finally { c.release(); }
    for (const [sql, params] of [["update news_evidence set headline = 'rewritten' where id = $1", [ev]], ["update news_evidence set source_timestamp = now() where id = $1", [ev]], ["update news_evidence set raw_payload = '{}' where id = $1", [ev]],
      ["delete from news_evidence where id = $1", [ev]], ["update entities set description = 'x' where canonical_name = $1", [X.name]], ["delete from entity_aliases where alias = $1", [X.symbol]],
      ["update entity_relationships set matched_text = 'x' where subject_type = 'entity'", []]] as const) {
      await o.query("begin"); try { expect(["42501", "23001"], sql).toContain(await code(o, sql, [...params])); } finally { await o.query("rollback"); } // 42501: the evidence guard; 23001: twins_audit_forbid_change
    }
    for (const t of ["news_evidence", "entities", "entity_aliases", "entity_relationships"]) { await o.query("begin"); try { expect(await code(o, `truncate ${t} cascade`), t).not.toBe("allowed"); } finally { await o.query("rollback"); } }
    expect((await q<{ headline: string }>("select headline from news_evidence where id = $1", [ev]))[0]?.headline).toBe(`${X.symbol} wins a contract (${sfx})`);
  });
  it("the event link is set once (clustering), never moved and never unlinked directly; only deleting its event empties it (the foreign key)", async () => {
    const [ev] = await ingest(`web:news-${sfx}.example.com`, [{ url: u("link"), headline: `Weekly digest (${sfx})`, at: at(25) }]);
    const a = await annotateNewsEvidence(sys.db as never, ev!); expect(a.eventId).toBeTruthy();
    const other = (await q<{ id: string }>("insert into news_events (id, title, first_seen_at, event_time) values (gen_random_uuid(), 'other', now(), now()) returning id"))[0]!.id;
    const c = await sys.pool.connect();
    try {
      expect(await code(c, "update news_evidence set news_event_id = $2 where id = $1", [ev, other])).toBe("42501"); // moved
      expect(await code(c, "update news_evidence set news_event_id = null where id = $1", [ev])).toBe("42501"); // unlinked (a move in two steps)
    } finally { c.release(); }
    await o.query("begin"); try { expect(await code(o, "update news_evidence set news_event_id = null where id = $1", [ev])).toBe("42501"); } finally { await o.query("rollback"); }
    await o.query("delete from news_events where id = $1", [a.eventId]); // the owner deletes the event: ON DELETE SET NULL is allowed
    expect((await q<{ e: string | null; h: string }>("select news_event_id e, headline h from news_evidence where id = $1", [ev]))[0]).toEqual({ e: null, h: `Weekly digest (${sfx})` });
    await o.query("delete from news_events where id = $1", [other]);
  });
});

describe("R6: annotation is atomic; the backfill retries only rows never annotated", () => {
  it("a failure half-way (the event cannot be written) leaves no mention and no event; the backfill then annotates the row", async () => {
    await o.query(`revoke insert on news_events from ${R.weak}`);
    const [ev] = await ingest(`web:news-${sfx}.example.com`, [{ url: u("atomic"), headline: `${X.symbol} and ${Y.symbol} sign a supply pact (${sfx})`, at: at(20) }]);
    await expect(annotateNewsEvidence(weak.db as never, ev!)).rejects.toThrow();
    expect((await q<{ n: number }>("select count(*)::int n from entity_relationships where subject_type = 'news_evidence' and subject_id = $1", [ev]))[0]!.n).toBe(0); // the mentions were rolled back with it
    expect((await q<{ e: string | null }>("select news_event_id e from news_evidence where id = $1", [ev]))[0]!.e).toBeNull();
    const r = await annotatePending(sys.db as never, { since: new Date(Date.now() - 3_600_000), limit: 5000 });
    expect(r.failed).toBe(0); expect(r.annotated).toBeGreaterThanOrEqual(1);
    expect((await q<{ e: string | null }>("select news_event_id e from news_evidence where id = $1", [ev]))[0]!.e).not.toBeNull();
    expect((await q<{ n: number }>("select count(*)::int n from entity_relationships where subject_type = 'news_evidence' and subject_id = $1 and relationship_type = 'MENTIONS'", [ev]))[0]!.n).toBe(2);
  });
  it("an AMBIGUOUS row (two existing events match) keeps its mentions, stays unclustered, and is retried only with includeAmbiguous", async () => {
    const Z = { symbol: `GAMMA${SFX}`, name: `Gamma ${sfx} Industries Limited`, sector: "Metals", market: "NSE" as const }, W = { symbol: `DELTA${SFX}`, name: `Delta ${sfx} Industries Limited`, sector: "Metals", market: "NSE" as const };
    await seedFinancialReference(sys.db as never, [Z, W]); const since = new Date(Date.now() - 1000);
    const [a, b, c] = await ingest(`web:wire-${sfx}.example.com`, [{ url: u("amb-a"), headline: `${Z.symbol} raises prices`, at: at(15) }, { url: u("amb-b"), headline: `${W.symbol} cuts output`, at: at(14) }, { url: u("amb-c"), headline: `${Z.symbol} and ${W.symbol} talks`, at: at(13) }]);
    await annotateNewsEvidence(sys.db as never, a!); await annotateNewsEvidence(sys.db as never, b!);
    expect(await annotateNewsEvidence(sys.db as never, c!)).toMatchObject({ clusterAmbiguous: true, eventId: null, mentions: 2 });
    const plain = await annotatePending(sys.db as never, { since }); expect(plain).toMatchObject({ annotated: 0, ambiguous: 0, failed: 0 });
    const asked = await annotatePending(sys.db as never, { since, includeAmbiguous: true }); expect(asked).toMatchObject({ annotated: 1, ambiguous: 1, failed: 0 });
    expect((await q<{ n: number }>("select count(*)::int n from entity_relationships where subject_type = 'news_evidence' and subject_id = $1", [c]))[0]!.n).toBe(2); // idempotent: no duplicate mention
  });
});

describe("acceptance #2 of Phase 3 (open after the audit): an RBI / repo-rate headline", () => {
  it("is linked to the RBI and policy-rate entities and its event is typed interest_rate_decision (dated outside every other test's 72-hour window, so its event is its own)", async () => {
    const day = 24 * 60; const [ev] = await ingest("web:pib.gov.in", [{ url: `https://pib.gov.in/PressReleaseIframePage.aspx?PRID=${Date.now()}`, headline: `RBI keeps the repo rate unchanged at the Monetary Policy Committee meeting (${sfx})`, at: at(20 * day) }]);
    const a = await annotateNewsEvidence(sys.db as never, ev!);
    expect(a).toMatchObject({ eventType: "interest_rate_decision", eventCreated: true, clusterAmbiguous: false });
    const named = (await q<{ n: string }>("select e.canonical_name n from entity_relationships r join entities e on e.id = r.object_id where r.subject_type = 'news_evidence' and r.subject_id = $1 and r.relationship_type = 'MENTIONS' order by 1", [ev])).map((x) => x.n);
    expect(named).toEqual(expect.arrayContaining(["RBI monetary policy", "Reserve Bank of India"]));
  });
});

describe("R7: one crawl per website across worker processes (real advisory locks)", () => {
  it("a site held by another connection is waited for and then DOMAIN_BUSY; once free the job runs; nothing stays locked", async () => {
    const site = `p31-${sfx}.example.org`, holder = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await holder.connect();
    try {
      await holder.query("select pg_advisory_lock(hashtextextended($1, 0))", [domainLockKey(site)]);
      let ran = false, waited = 0;
      await expect(withDomainLocks([site], async () => { ran = true; }, () => { waited++; }, { pool: sys.pool as unknown as DomainLockPool, waitMs: 300, pollMs: 50 })).rejects.toBeInstanceOf(DomainBusyError);
      expect(ran).toBe(false); expect(waited).toBe(1);
      await holder.query("select pg_advisory_unlock(hashtextextended($1, 0))", [domainLockKey(site)]);
      await withDomainLocks([site, `*.${site}`], async () => {
        ran = true; expect((await holder.query("select pg_try_advisory_lock(hashtextextended($1, 0)) got", [domainLockKey(site)])).rows[0].got).toBe(false); // held by the job's connection
      }, undefined, { pool: sys.pool as unknown as DomainLockPool, waitMs: 300, pollMs: 50 });
      expect(ran).toBe(true);
      expect((await holder.query("select pg_try_advisory_lock(hashtextextended($1, 0)) got", [domainLockKey(site)])).rows[0].got).toBe(true); // released
    } finally { await holder.end(); }
  });
});

describe("R9: the ledger exporter's role check, and its schedule", () => {
  const dirWith = (content?: string) => { const d = mkdtempSync(join(tmpdir(), "twins-p31x-")); if (content !== undefined) writeFileSync(join(d, "news.json"), content); return d; };
  const capture = () => { const out: string[] = [], err: string[] = []; return { out, err, deps: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) } }; };
  it("as the API role it publishes; as the worker's system role, as a superuser, or without a pool to check it refuses (82) and leaves the previous file", async () => {
    const ok = capture(), d1 = dirWith();
    expect(await exportCli(["--dir", d1], { env: { DATABASE_URL: "injected" }, ...ok.deps, openDb: () => ({ db: app.db, pool: app.pool, close: async () => undefined }) })).toBe(0);
    expect(ok.err).toEqual([]); expect(JSON.parse(readFileSync(join(d1, "news.json"), "utf8")).format).toBe("twins-news-v1");
    const ownerPool = new pg.Pool({ connectionString: requireTestDatabaseUrl(), max: 1 });
    try {
      for (const [h, why] of [[{ db: sys.db, pool: sys.pool }, /other_can_bind_system/], [{ db: createDb(ownerPool as never), pool: ownerPool }, /role_is:rolsuper/], [{ db: app.db }, /cannot be checked/]] as const) {
        const c = capture(), d = dirWith("previous");
        expect(await exportCli(["--dir", d], { env: { DATABASE_URL: "injected" }, ...c.deps, openDb: () => ({ ...h, close: async () => undefined }) as never })).toBe(82);
        expect(c.err.join(" ")).toMatch(why); expect(readFileSync(join(d, "news.json"), "utf8")).toBe("previous");
      }
    } finally { await ownerPool.end(); }
  });
  it("loop mode: exports on every tick (timestamped lines), ignores the launcher's marker, and stops at once on a failed role check", async () => {
    const c = capture(), d = dirWith(); let sleeps = 0;
    expect(await exportCli(["--dir", d, "--every-minutes", "15", "--twins-instance=local"], { env: { DATABASE_URL: "injected" }, ...c.deps, maxRuns: 2, sleep: async (ms) => { expect(ms).toBe(15 * 60_000); sleeps++; }, openDb: () => ({ db: app.db, pool: app.pool, close: async () => undefined }) })).toBe(0);
    expect(c.out).toHaveLength(2); expect(c.out.every((l) => /^\d{4}-\d\d-\d\dT.*twins-news-v1 \(ledger\)/.test(l))).toBe(true); expect(sleeps).toBe(1);
    const bad = capture();
    expect(await exportCli(["--dir", d, "--every-minutes", "15"], { env: { DATABASE_URL: "injected" }, ...bad.deps, maxRuns: 5, sleep: async () => { throw new Error("must not sleep"); }, openDb: () => ({ db: sys.db, pool: sys.pool, close: async () => undefined }) })).toBe(82);
    expect(await exportCli(["--dir", d, "--every-minutes", "2"], { env: {}, ...capture().deps })).toBe(2); // under 5 minutes: usage
  });
});

describe("the entities-reference CLI", () => {
  it("seed is idempotent; annotate reports ambiguous rows and accepts --include-ambiguous; anything else is a usage error", async () => {
    const run = async (argv: string[]) => { const c = capture(); const n = await entitiesCli(argv, { env: { DATABASE_URL: "injected" }, ...c.deps, openDb: () => ({ db: sys.db, close: async () => undefined }) }); return { n, ...c }; };
    const s = await run(["seed"]); expect(s.n).toBe(0); expect(s.out[0]).toMatch(/^reference: 26 built-in entries, 0 companies/);
    const a = await run(["annotate", "--limit", "50"]); expect(a.n).toBe(0); expect(a.out[0]).toMatch(/^annotated \d+ evidence rows \(\d+ entity mentions, \d+ left unclustered as ambiguous\), 0 failed$/);
    expect((await run(["annotate", "--include-ambiguous", "--limit", "50"])).n).toBe(0);
    for (const bad of [["annotate", "--bogus"], ["seed", "--include-ambiguous"], ["frobnicate"]]) expect((await run(bad)).n).toBe(2);
  });
  function capture() { const out: string[] = [], err: string[] = []; return { out, err, deps: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) } }; }
});
