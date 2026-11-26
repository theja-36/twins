/**
 * Owner decision D4 (master roadmap WS-13) against REAL PostgreSQL under REAL roles: migration 0070 (`quant_sizing_terms`), who may add and read sizing terms, and the database-backed specification
 * provider that sizing reads when no file is configured. The API side is a runtime role built from app-role.sql and bound by real session tokens; the worker side is a system role that binds each
 * user through twins_bind_system_user. EVERY value here is SYNTHETIC (made-up lot sizes and rates under per-run instrument names); nothing is an exchange's real term.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { runWithSessionCredential } from "../../../packages/database/src/withUser";
import { insertSizingTerms, listSizingTerms, sizingTermInForce } from "../../../packages/database/src/index";
import { quantApiFromDb, sizingTermsView } from "../../../apps/api/src/quantApi";
import { DATABASE_SPECS_NAME, databaseSpecProvider, specIsVerified } from "../../../packages/planning/src/index";
import { QuantError, SIZING_TERMS_FORMAT, saveFeeSchedules, saveSizingTerms } from "../../../packages/quant/src/index";

const sfx = randomBytes(3).toString("hex").toUpperCase(), R = { app: `d4_app_${sfx.toLowerCase()}`, sys: `d4_sys_${sfx.toLowerCase()}`, auth: `d4_auth_${sfx.toLowerCase()}` };
const UND = `D4${sfx}`, SEG = `SEG_${sfx}`, SEG2 = `SEGB_${sfx}`; // the table is shared and append-only: per-run names keep a re-run in the same database independent
let o: pg.Client, app: ReturnType<typeof dbAs>, sys: ReturnType<typeof dbAs>;
const U: Record<string, string> = {}, tok: Record<string, string> = {};
const as = <T>(k: string, fn: () => Promise<T>): Promise<T> => runWithSessionCredential(tok[k] as string, fn);
const code = async (p: Promise<unknown>): Promise<string> => p.then(() => "(resolved)", (e: unknown) => (e instanceof QuantError ? e.code : /row-level security/.test(`${(e as Error).message} ${String(((e as { cause?: Error }).cause)?.message ?? "")}`) ? "RLS" : String((e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code ?? (e as Error).message).slice(0, 60)));
const term = (over: Record<string, unknown> = {}) => ({ exchange: "NSE", underlying: UND, instrumentType: "option", segment: SEG, lotSize: 50, tickSize: "0.05", note: "Synthetic terms entered by the test suite", effectiveFrom: "2026-01-01", ...over });
const doc = (...terms: unknown[]) => ({ format: SIZING_TERMS_FORMAT, terms });
const fee = (over: Record<string, unknown> = {}) => ({ feeVersion: `d4-${sfx}-1`, sourceKind: "OPERATOR_FILE", sourceRef: null, effectiveFrom: "2026-01-01T00:00:00+05:30", effectiveTo: null, segment: SEG, brokerage: { kind: "FLAT", perOrder: "20" }, exchangeChargePct: "0.05", sebiPct: "0.0001", stampDutyBuyPct: "0.003", sttSellPct: "0.0625", sttBuyPct: "0", gstPctOnServices: "18", otherPerOrder: "0", ...over });
const fees = (...schedules: unknown[]) => ({ format: "twins-quant-fees-v1", schedules });
const AT = (iso: string) => new Date(iso), Q = (at: string, userId: string | undefined, o2: Record<string, unknown> = {}) => ({ exchange: "NSE", underlying: UND, instrumentType: "option" as const, at: AT(at), ...(userId ? { userId } : {}), ...o2 });

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, R.app, ["app"]); await roleFromScripts(o, R.sys, ["app", "system"]); await roleFromScripts(o, R.auth, ["auth"]);
  for (const [k, role] of [["a", "TRADER"], ["b", "TRADER"], ["adm", "ADMIN"], ["adm2", "ADMIN"]] as const) {
    const id = randomUUID(); U[k] = id;
    await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', $3, true)", [id, `${k}-${sfx}@d4.example`, role]); await o.query("commit");
    const t = "tws_" + randomBytes(32).toString("base64url"); tok[k] = t;
    await o.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, $2, now(), now() + interval '1 hour')", [id, createHash("sha256").update(t).digest("hex")]);
  }
  app = dbAs(R.app); sys = dbAs(R.sys);
}, 120_000);
afterAll(async () => { await app?.pool.end(); await sys?.pool.end(); await dropRoles(o, Object.values(R)); await o.end(); });

describe("migration 0070: sizing terms entered by an administrator", () => {
  it("one table: FORCE row-level security, append-only and never truncated, exactly SELECT and INSERT for the runtime roles, closed to every door role", async () => {
    const t = "quant_sizing_terms";
    expect((await o.query("select relrowsecurity r, relforcerowsecurity f from pg_class where oid = $1::regclass", [`public.${t}`])).rows[0]).toEqual({ r: true, f: true });
    expect((await o.query("select tgname from pg_trigger where tgrelid = $1::regclass and not tgisinternal order by tgname", [`public.${t}`])).rows.map((r) => r.tgname)).toEqual([`${t}_no_truncate`, `${t}_no_update_delete`]);
    expect((await o.query("select polname, polcmd from pg_policy where polrelid = $1::regclass order by polname", [`public.${t}`])).rows).toEqual([{ polname: `${t}_insert_admin`, polcmd: "a" }, { polname: `${t}_read`, polcmd: "r" }]);
    const priv = async (role: string, p: string) => (await o.query("select has_table_privilege($1, $2, $3) v", [role, `public.${t}`, p])).rows[0].v;
    for (const role of [R.app, R.sys]) expect([await priv(role, "SELECT"), await priv(role, "INSERT"), await priv(role, "UPDATE"), await priv(role, "DELETE"), await priv(role, "TRUNCATE")], role).toEqual([true, true, false, false, false]);
    for (const role of [R.auth, "twins_telegram_door", "twins_usage_reader", "twins_ops_door", "twins_marketplace_door", "twins_budget_door"]) expect(await priv(role, "SELECT"), role).toBe(false);
  });
  it("a TRADER cannot add terms through the service, the administrator's ingest or SQL, under the API role or the worker role; nobody can add them under another person's id", async () => {
    expect(await code(as("a", () => saveSizingTerms(app.db, U.a as string, doc(term()))))).toBe("RLS");
    expect(await code(as("a", () => quantApiFromDb(app.db).platformIngest(U.a as string, "SIZING_TERMS", doc(term()))))).toBe("RLS"); // even if a route let a trader through, the database would not
    expect(await code(saveSizingTerms(sys.db, U.a as string, doc(term())))).toBe("RLS");
    const row = { exchange: "NSE", underlying: UND, instrumentType: "option" as const, segment: SEG, lotSize: 50, tickSize: "0.05", freezeQuantity: null, maxLots: null, sourceKind: "OPERATOR_FILE" as const, sourceRef: null, note: "written under another id", effectiveFrom: "2026-01-01", effectiveTo: null };
    const c = await app.pool.connect();
    try { await c.query("begin"); await c.query("select twins_bind_session($1)", [tok["adm"]]); // an administrator IS bound, but the row names someone else as its author
      await expect(c.query("insert into quant_sizing_terms (created_by, exchange, underlying, instrument_type, segment, lot_size, tick_size, source_kind, note, effective_from) values ($1, 'NSE', $2, 'option', $3, 50, 0.05, 'OPERATOR_FILE', 'written under another id', '2026-01-01')", [U.adm2, UND, SEG])).rejects.toThrow(/row-level security/);
    } finally { await c.query("rollback"); c.release(); }
    void row; expect(await as("adm", () => listSizingTerms(app.db, U.adm as string))).not.toEqual(expect.arrayContaining([expect.objectContaining({ underlying: UND })]));
  });
  it("an ADMINISTRATOR adds terms; the same instrument and start date is left as it is; the database refuses a fixture, an official row without its reference, and any change or removal", async () => {
    expect(await as("adm", () => quantApiFromDb(app.db).platformIngest(U.adm as string, "SIZING_TERMS", doc(term())))).toEqual({ kind: "SIZING_TERMS", status: "CREATED", id: null, count: 1 });
    expect(await as("adm", () => quantApiFromDb(app.db).platformIngest(U.adm as string, "SIZING_TERMS", doc(term({ lotSize: 999 }))))).toEqual({ kind: "SIZING_TERMS", status: "EXISTS", id: null, count: 0 }); // not overwritten
    const mine = (await as("adm", () => listSizingTerms(app.db, U.adm as string))).filter((r) => r.underlying === UND);
    expect(mine).toEqual([expect.objectContaining({ exchange: "NSE", instrumentType: "option", segment: SEG, lotSize: 50, tickSize: "0.05", freezeQuantity: null, maxLots: null, sourceKind: "OPERATOR_FILE", sourceRef: null, effectiveFrom: "2026-01-01", effectiveTo: null })]);
    expect((await o.query("select created_by from quant_sizing_terms where underlying = $1", [UND])).rows).toEqual([{ created_by: U.adm }]); // who entered it is recorded by the database
    const direct = (kind: string, ref: string | null) => o.query("insert into quant_sizing_terms (created_by, exchange, underlying, instrument_type, segment, lot_size, tick_size, source_kind, source_ref, note, effective_from) values ($1, 'NSE', $2, 'future', $3, 50, 0.05, $4, $5, 'a direct insert by the owner', '2026-01-01')", [U.adm, UND, SEG, kind, ref]);
    await expect(direct("FIXTURE", null)).rejects.toThrow(/quant_sizing_terms_source_kind_check|row-level security/); await expect(direct("OFFICIAL", null)).rejects.toThrow(/quant_sizing_terms_official_check|row-level security/);
    await expect(o.query("update quant_sizing_terms set lot_size = 1 where underlying = $1", [UND])).rejects.toThrow(/append-only|never changed/); await expect(o.query("delete from quant_sizing_terms where underlying = $1", [UND])).rejects.toThrow(/append-only|never deleted/);
    await expect(o.query("truncate quant_sizing_terms")).rejects.toThrow();
    expect((await o.query("select lot_size from quant_sizing_terms where underlying = $1 and instrument_type = 'option'", [UND])).rows).toEqual([{ lot_size: 50 }]);
  });
  it("every bound user can READ the terms (they are reference data); a session with no user bound sees nothing", async () => {
    for (const k of ["a", "b", "adm2"]) expect((await as(k, () => listSizingTerms(app.db, U[k] as string))).filter((r) => r.underlying === UND), k).toHaveLength(1);
    expect((await listSizingTerms(sys.db, U.b as string)).filter((r) => r.underlying === UND)).toHaveLength(1); // the worker, bound to a user
    const c = await app.pool.connect(); try { expect((await c.query("select count(*)::int n from quant_sizing_terms")).rows[0]).toEqual({ n: 0 }); } finally { c.release(); }
  });
});

describe("the database specification provider (what sizing reads when no file is configured)", () => {
  const specs = () => databaseSpecProvider(app.db), worker = () => databaseSpecProvider(sys.db);
  it("answers for a named user under the API role and under the worker role; with no user it answers nothing", async () => {
    expect(specs().name).toBe(DATABASE_SPECS_NAME);
    const s = await as("a", () => specs().instrument(Q("2026-03-02T05:00:00Z", U.a)));
    expect(s).toMatchObject({ sourceKind: "OPERATOR_FILE", sourceRef: null, exchange: "NSE", underlying: UND, instrumentType: "option", segment: SEG, lotSize: "50", tickSize: "0.05", freezeQuantity: null, maxLots: null, effectiveFrom: "2025-12-31T18:30:00.000Z", effectiveTo: null });
    expect(s?.specVersion).toMatch(/^db:[0-9a-f-]{36}$/); expect(specIsVerified(s as never)).toBe(false); // no official reference: the existing RESTRICTED treatment applies
    expect(await worker().instrument(Q("2026-03-02T05:00:00Z", U.b))).toEqual(s);
    expect(await as("a", () => specs().instrument(Q("2026-03-02T05:00:00Z", undefined)))).toBeNull(); expect(await worker().fees({ segment: SEG, at: AT("2026-03-02T05:00:00Z") })).toBeNull();
    for (const miss of [{ underlying: `${UND}X` }, { exchange: "BSE" }, { instrumentType: "future" as const }, { instrumentType: "equity" as const }]) expect(await worker().instrument(Q("2026-03-02T05:00:00Z", U.a, miss)), JSON.stringify(miss)).toBeNull();
  });
  it("the LATEST start date on or before the day decides: before any row there is none, a later row replaces an earlier one from its own day (IST), and a row dated in the future is not used yet", async () => {
    await as("adm", () => saveSizingTerms(app.db, U.adm as string, doc(term({ effectiveFrom: "2026-06-01", lotSize: 65, freezeQuantity: 1800, maxLots: 20, officialReference: `Synthetic circular ${sfx} of 2026-05-20` }), term({ effectiveFrom: "2031-01-01", lotSize: 7 }))));
    const lot = async (at: string) => (await worker().instrument(Q(at, U.a)))?.lotSize ?? null;
    expect(await lot("2025-12-31T18:29:59Z")).toBeNull(); // 23:59:59 IST on 31 December: the first row starts on 1 January
    expect(await lot("2025-12-31T18:30:00Z")).toBe("50"); expect(await lot("2026-05-31T18:29:59Z")).toBe("50");
    expect(await lot("2026-05-31T18:30:00Z")).toBe("65"); expect(await lot("2030-12-31T12:00:00Z")).toBe("65"); expect(await lot("2031-01-01T00:00:00Z")).toBe("7");
    const official = await worker().instrument(Q("2026-07-01T05:00:00Z", U.a));
    expect(official).toMatchObject({ sourceKind: "OFFICIAL", sourceRef: `Synthetic circular ${sfx} of 2026-05-20`, lotSize: "65", freezeQuantity: 1800, maxLots: 20 }); expect(specIsVerified(official as never)).toBe(true);
  });
  it("a row that has ENDED means none: the older, open-ended row is never brought back", async () => {
    const und = `${UND}E`, t = (over: Record<string, unknown>) => term({ underlying: und, ...over });
    await as("adm", () => saveSizingTerms(app.db, U.adm as string, doc(t({ effectiveFrom: "2026-01-01", lotSize: 10 }), t({ effectiveFrom: "2026-03-01", effectiveTo: "2026-04-01", lotSize: 20 }))));
    const lot = async (at: string) => (await worker().instrument(Q(at, U.a, { underlying: und })))?.lotSize ?? null;
    expect(await lot("2026-02-10T05:00:00Z")).toBe("10"); expect(await lot("2026-03-10T05:00:00Z")).toBe("20"); expect(await lot("2026-03-31T05:00:00Z")).toBe("20");
    expect(await lot("2026-04-01T05:00:00Z")).toBeNull(); expect(await lot("2026-09-01T05:00:00Z")).toBeNull(); // not "10" again
    expect(await sizingTermInForce(sys.db, U.a as string, { exchange: "NSE", underlying: und, instrumentType: "option", day: "2026-09-01" })).toBeNull();
  });
  it("fees: only a PLATFORM schedule of the segment is used; a trader's own schedule never is; the latest start decides; an ended schedule or two starting together mean none", async () => {
    const at = AT("2026-03-02T05:00:00Z"), ask = (segment = SEG, when = at) => worker().fees({ segment, at: when, userId: U.a as string });
    expect(await ask()).toBeNull();
    await as("a", () => saveFeeSchedules(app.db, U.a as string, fees(fee({ feeVersion: `d4-${sfx}-private` })))); // the trader's OWN schedule for the same segment
    expect(await ask()).toBeNull(); expect(await as("a", () => databaseSpecProvider(app.db).fees({ segment: SEG, at, userId: U.a as string }))).toBeNull();
    await as("adm", () => saveFeeSchedules(app.db, U.adm as string, fees(fee()), { platform: true }));
    expect(await ask()).toMatchObject({ feeVersion: `d4-${sfx}-1`, sourceKind: "OPERATOR_FILE", segment: SEG, brokerage: { kind: "FLAT", perOrder: "20" }, sttSellPct: "0.0625" });
    expect(await ask(SEG, AT("2025-12-01T00:00:00Z"))).toBeNull(); // before it starts
    await as("adm", () => saveFeeSchedules(app.db, U.adm as string, fees(fee({ feeVersion: `d4-${sfx}-2`, effectiveFrom: "2026-02-01T00:00:00+05:30", sourceKind: "OFFICIAL", sourceRef: `Synthetic rate card ${sfx}`, brokerage: { kind: "NONE" } })), { platform: true }));
    expect(await ask()).toMatchObject({ feeVersion: `d4-${sfx}-2`, sourceKind: "OFFICIAL", sourceRef: `Synthetic rate card ${sfx}`, brokerage: { kind: "NONE" } }); expect(await ask(SEG, AT("2026-01-15T05:00:00Z"))).toMatchObject({ feeVersion: `d4-${sfx}-1` });
    // a second segment: one schedule that ended, then two that start at the same moment
    await as("adm", () => saveFeeSchedules(app.db, U.adm as string, fees(fee({ segment: SEG2, feeVersion: `d4-${sfx}-b1`, effectiveTo: "2026-02-01T00:00:00+05:30" })), { platform: true }));
    expect(await ask(SEG2, AT("2026-01-10T05:00:00Z"))).toMatchObject({ feeVersion: `d4-${sfx}-b1` }); expect(await ask(SEG2)).toBeNull();
    await as("adm", () => saveFeeSchedules(app.db, U.adm as string, fees(fee({ segment: SEG2, feeVersion: `d4-${sfx}-b2`, effectiveFrom: "2026-02-15T00:00:00+05:30" })), { platform: true }));
    expect(await ask(SEG2)).toMatchObject({ feeVersion: `d4-${sfx}-b2` });
    await as("adm", () => saveFeeSchedules(app.db, U.adm as string, fees(fee({ segment: SEG2, feeVersion: `d4-${sfx}-b3`, effectiveFrom: "2026-02-15T00:00:00+05:30", otherPerOrder: "5" })), { platform: true }));
    expect(await ask(SEG2)).toBeNull(); // two schedules of one segment starting at the same moment: neither is chosen
    expect(await code(as("adm", () => saveFeeSchedules(app.db, U.adm as string, fees(fee({ feeVersion: `d4-${sfx}-fx`, sourceKind: "FIXTURE", effectiveFrom: "2026-05-01T00:00:00+05:30" })), { platform: true })))).toBe("LICENCE_REQUIRED"); // a fixture is never a platform schedule
  });
  it("the administrator's screen is told the same thing sizing is: which row decides today and which rows are verified", async () => {
    const view = (await as("adm", () => sizingTermsView(app.db, U.adm as string, AT("2026-07-01T05:00:00Z")))).filter((r) => r.underlying === UND || r.underlying === `${UND}E`);
    const key = (r: (typeof view)[number]) => `${r.underlying}:${r.effectiveFrom}:${r.inForce ? "decides" : "no"}:${r.verified ? "verified" : "restricted"}`;
    expect(view.map(key).sort()).toEqual([`${UND}:2026-01-01:no:restricted`, `${UND}:2026-06-01:decides:verified`, `${UND}:2031-01-01:no:restricted`, `${UND}E:2026-01-01:no:restricted`, `${UND}E:2026-03-01:no:restricted`]); // the ended row decides nothing and brings nothing back
    const pd = await as("adm", () => quantApiFromDb(app.db).platformData(U.adm as string)) as { sizingTerms: Array<{ underlying: string }>; sizingSource: string; formats: Record<string, string> };
    expect(pd.sizingTerms.some((r) => r.underlying === UND)).toBe(true); expect(pd.formats["sizingTerms"]).toBe(SIZING_TERMS_FORMAT); expect(["DATABASE", "FILE"]).toContain(pd.sizingSource);
    void insertSizingTerms;
  });
});
