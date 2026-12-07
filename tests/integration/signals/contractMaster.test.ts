/**
 * Step 45 (MD-03, migration 0104) against REAL PostgreSQL under REAL roles: the stored options contract master and its update path (dry-run diff, confirmed apply, append-only history,
 * historical-versus-current resolution, the report beside the sizing terms). The API side is a runtime role built from app-role.sql and bound by real session tokens.
 * EVERY instrument row is a hand-made TEST FIXTURE in the column layout of Kite's instruments dump (made-up tokens and lot sizes); nothing is fetched and no value is a real contract term.
 * The tables are shared and append-only, and a provider's files apply only in data-date order, so each run takes the three days AFTER the last data date already stored (starting 3000 days
 * back in an empty database): a re-run in the same database stays independent of the runs before it.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { runWithSessionCredential } from "../../../packages/database/src/withUser";
import { contractMasterHistory, contractMasterInForce, listContractMasterImports } from "../../../packages/database/src/index";
import { quantApiFromDb } from "../../../apps/api/src/quantApi";
import { QuantError } from "../../../packages/quant/src/index";
import { applyContractMaster, contractMasterOverview, contractTermsAt, INSTRUMENT_MASTER_IMPORT_FORMAT, InstrumentMasterApplyError, previewContractMasterImport } from "../../../packages/signals/src/options/index";

const sfx = randomBytes(3).toString("hex"), R = { app: `cm_app_${sfx}`, sys: `cm_sys_${sfx}`, auth: `cm_auth_${sfx}` };
let o: pg.Client, app: ReturnType<typeof dbAs>, sys: ReturnType<typeof dbAs>;
const U: Record<string, string> = {}, tok: Record<string, string> = {};
const as = <T>(k: string, fn: () => Promise<T>): Promise<T> => runWithSessionCredential(tok[k] as string, fn);
const code = async (p: Promise<unknown>): Promise<string> => p.then(() => "(resolved)", (e: unknown) => (e instanceof InstrumentMasterApplyError || e instanceof QuantError ? e.code : /row-level security/.test(`${(e as Error).message} ${String(((e as { cause?: Error }).cause)?.message ?? "")}`) ? "RLS" : String((e as { cause?: { message?: string } }).cause?.message ?? (e as Error).message).slice(0, 120)));
const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const istToday = (): string => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

// ── FIXTURE files, dated relative to this run's three days ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
let D1 = "", D2 = "", D3 = "", MONTHLY = "", WEEKLY = "", NEXT = "";
const HEADER = "instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange";
interface Fx { token: number; und: string; expiry: string; strike: number; type: "CE" | "PE"; lot: number; seg?: string; exch?: string }
const csv = (rows: Fx[]): string => `${[HEADER, ...rows.map((f) => `${f.token},${f.token % 100000},${f.und}FIXTURE${f.strike}${f.type},"${f.und}",0,${f.expiry},${f.strike}.0,0.05,${f.lot},${f.type},${f.seg ?? "NFO-OPT"},${f.exch ?? "NFO"}`), `# run ${sfx}`].join("\n")}\n`; // the run tag makes each run's file content (and checksum) its own
const day1 = (): Fx[] => [{ token: 9000001, und: "NIFTY", expiry: MONTHLY, strike: 24500, type: "CE", lot: 75 }, { token: 9000002, und: "NIFTY", expiry: MONTHLY, strike: 24500, type: "PE", lot: 75 }, { token: 9000003, und: "NIFTY", expiry: WEEKLY, strike: 24500, type: "CE", lot: 75 },
  { token: 9000004, und: "BANKNIFTY", expiry: MONTHLY, strike: 56000, type: "CE", lot: 35 }, { token: 9000005, und: "SENSEX", expiry: MONTHLY, strike: 82000, type: "CE", lot: 20, seg: "BFO-OPT", exch: "BFO" }];
/** Day 2: the NIFTY monthly lot is listed as 65, a next-month contract is new, SENSEX is no longer listed (unexpired). Day 3: the weekly has expired and left the file. */
const day2 = (): Fx[] => { const d = day1(); return [{ ...(d[0] as Fx), lot: 65 }, { ...(d[1] as Fx), lot: 65 }, d[2] as Fx, d[3] as Fx, { token: 9000006, und: "NIFTY", expiry: NEXT, strike: 24500, type: "CE", lot: 65 }]; };
const day3 = (): Fx[] => day2().filter((f) => f.expiry !== WEEKLY);
const doc = (rows: Fx[], dataDate: string, extra: Record<string, unknown> = {}) => ({ format: INSTRUMENT_MASTER_IMPORT_FORMAT, provider: "kite", dataDate, retrievedAt: `${dataDate}T04:00:00Z`, csv: csv(rows), ...extra });
const NIFTY_CE = () => ({ underlying: "NIFTY", expiryDate: MONTHLY, strike: 24500, optionType: "CE" as const });

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, R.app, ["app"]); await roleFromScripts(o, R.sys, ["app", "system"]); await roleFromScripts(o, R.auth, ["auth"]);
  for (const [k, role] of [["a", "TRADER"], ["adm", "ADMIN"], ["adm2", "ADMIN"]] as const) {
    const id = randomUUID(); U[k] = id;
    await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', $3, true)", [id, `${k}-${sfx}@cm.example`, role]); await o.query("commit");
    const t = "tws_" + randomBytes(32).toString("base64url"); tok[k] = t;
    await o.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, $2, now(), now() + interval '1 hour')", [id, createHash("sha256").update(t).digest("hex")]);
  }
  app = dbAs(R.app); sys = dbAs(R.sys);
  const last = (await as("adm", () => listContractMasterImports(app.db, U.adm as string, { provider: "kite", limit: 1 })))[0]?.dataDate ?? addDays(istToday(), -3000);
  D1 = addDays(last, 1); D2 = addDays(last, 2); D3 = addDays(last, 3); WEEKLY = D2; MONTHLY = addDays(last, 40); NEXT = addDays(last, 70);
  if (D3 > istToday()) throw new Error("this test database holds contract-master imports up to today: there is no later day left for a fixture file (use a fresh test database)");
}, 120_000);
afterAll(async () => { await app?.pool.end(); await sys?.pool.end(); await dropRoles(o, Object.values(R)); await o.end(); });

describe("migration 0104: the stored options contract master", () => {
  it("two tables: FORCE row-level security, append-only and never truncated, exactly SELECT and INSERT for the runtime roles, the reviewed policies and triggers", async () => {
    for (const t of ["options_contract_master_imports", "options_contract_master"]) {
      expect((await o.query("select relrowsecurity r, relforcerowsecurity f from pg_class where oid = $1::regclass", [`public.${t}`])).rows[0], t).toEqual({ r: true, f: true });
      expect((await o.query("select polname, polcmd from pg_policy where polrelid = $1::regclass order by polname", [`public.${t}`])).rows, t).toEqual([{ polname: `${t}_insert_admin`, polcmd: "a" }, { polname: `${t}_read`, polcmd: "r" }]);
      const priv = async (role: string, p: string) => (await o.query("select has_table_privilege($1, $2, $3) v", [role, `public.${t}`, p])).rows[0].v;
      for (const role of [R.app, R.sys]) expect([await priv(role, "SELECT"), await priv(role, "INSERT"), await priv(role, "UPDATE"), await priv(role, "DELETE"), await priv(role, "TRUNCATE")], `${role} ${t}`).toEqual([true, true, false, false, false]);
      expect(await priv(R.auth, "SELECT"), t).toBe(false);
    }
    const trg = async (t: string) => (await o.query("select tgname from pg_trigger where tgrelid = $1::regclass and not tgisinternal order by tgname", [`public.${t}`])).rows.map((r) => r.tgname);
    expect(await trg("options_contract_master_imports")).toEqual(["options_contract_master_imports_guard", "options_contract_master_imports_no_truncate", "options_contract_master_imports_no_update_delete"]);
    expect(await trg("options_contract_master")).toEqual(["options_contract_master_no_truncate", "options_contract_master_no_update_delete", "options_contract_master_sealed"]);
  });

  it("a dry run writes nothing; a TRADER cannot apply (the database refuses), nor can an apply go without its confirmed diff", async () => {
    const before = (await as("adm", () => listContractMasterImports(app.db, U.adm as string))).length;
    const p = await as("adm", () => previewContractMasterImport(app.db, U.adm as string, doc(day1(), D1)));
    if (p.status !== "DIFF") throw new Error("expected a diff");
    expect(p.diff).toMatchObject({ provider: "kite", authority: "PROVIDER_LISTED", dataDate: D1, appliable: true, rowsToWrite: 5, counts: { inDump: 5, added: 5, changed: 0, unchanged: 0 }, blockers: [] });
    expect(p.file).toMatchObject({ rowsRead: 6, kept: 5 }); expect(p.carriedAs).toBe("csv");
    expect((await as("adm", () => listContractMasterImports(app.db, U.adm as string))).length).toBe(before);
    const trader = await as("a", () => previewContractMasterImport(app.db, U.a as string, doc(day1(), D1))); // reading is allowed to every bound user: the diff is not a secret
    expect(trader.status).toBe("DIFF");
    expect(await code(as("a", () => applyContractMaster(app.db, U.a as string, doc(day1(), D1, { expectedDiffSha256: p.diff.diffSha256 }))))).toBe("RLS");
    expect(await code(applyContractMaster(sys.db, U.a as string, doc(day1(), D1, { expectedDiffSha256: p.diff.diffSha256 })))).toBe("RLS"); // the worker's role, bound to a trader: refused as well
    expect(await code(as("adm", () => applyContractMaster(app.db, U.adm as string, doc(day1(), D1))))).toBe("DIFF_REQUIRED");
    expect(await code(as("adm", () => applyContractMaster(app.db, U.adm as string, doc(day1(), D1, { expectedDiffSha256: "0".repeat(64) }))))).toBe("DIFF_MISMATCH");
    expect((await as("adm", () => listContractMasterImports(app.db, U.adm as string))).length).toBe(before); // none of the refusals stored anything
  });

  it("an ADMINISTRATOR applies the confirmed diff: one import with its provenance and one row per contract from the data date; the same file again is EXISTS", async () => {
    const p = await as("adm", () => previewContractMasterImport(app.db, U.adm as string, doc(day1(), D1)));
    if (p.status !== "DIFF") throw new Error("expected a diff");
    const r = await as("adm", () => applyContractMaster(app.db, U.adm as string, doc(day1(), D1, { expectedDiffSha256: p.diff.diffSha256 })));
    expect(r).toMatchObject({ status: "CREATED", rowsWritten: 5, import: { provider: "kite", authority: "PROVIDER_LISTED", dataDate: D1, importedBy: U.adm, sourceFormat: "kite-instruments-v3", retrievalTimeSource: "owner_supplied", contentSha256: createHash("sha256").update(csv(day1())).digest("hex"), counts: { rowsRead: 6, rowsKept: 5, added: 5, changed: 0, unchanged: 0, missingListed: 0, missingExpired: 0 } } });
    expect(Math.abs(Date.parse(r.import.importedAt) - Date.now())).toBeLessThan(120_000); // the import time is the database's clock
    expect(await as("adm", () => previewContractMasterImport(app.db, U.adm as string, doc(day1(), D1)))).toMatchObject({ status: "EXISTS", import: { id: r.import.id } });
    expect(await as("adm2", () => applyContractMaster(app.db, U.adm2 as string, doc(day1(), D2, { expectedDiffSha256: "0".repeat(64) })))).toMatchObject({ status: "EXISTS", import: { id: r.import.id, importedBy: U.adm } }); // the same file under another date or administrator: still the stored one
    const rows = await as("a", () => contractMasterHistory(app.db, U.a as string, NIFTY_CE())); // every bound user reads the master
    expect(rows).toEqual([expect.objectContaining({ importId: r.import.id, provider: "kite", exchange: "NFO", lotSize: 75, tickSizeRaw: "0.05", providerToken: "9000001", tradingSymbol: "NIFTYFIXTURE24500CE", effectiveFrom: D1, changeKind: "ADDED", changedFields: [], supersedesId: null })]);
  });

  it("a later file: the changed lot size is a NEW row from the new data date, the old row stays; unchanged writes nothing; a missing contract is reported and kept", async () => {
    const p = await as("adm", () => previewContractMasterImport(app.db, U.adm as string, doc(day2(), D2)));
    if (p.status !== "DIFF") throw new Error("expected a diff");
    expect(p.diff).toMatchObject({ counts: { inDump: 5, added: 1, changed: 2, unchanged: 2, missingListed: 1, missingExpired: 0 }, changedFieldCounts: { lotSize: 2 }, rowsToWrite: 3, basis: { lastDataDate: D1, contractsInMaster: 5 } });
    expect(p.diff.changed.rows).toEqual([{ contract: `NFO NIFTY ${MONTHLY} 24500 CE`, previousFrom: D1, fields: [{ field: "lotSize", from: 75, to: 65 }] }, { contract: `NFO NIFTY ${MONTHLY} 24500 PE`, previousFrom: D1, fields: [{ field: "lotSize", from: 75, to: 65 }] }]);
    expect(p.diff.missingListed.sample).toEqual([`BFO SENSEX ${MONTHLY} 82000 CE`]);
    const r = await as("adm2", () => applyContractMaster(app.db, U.adm2 as string, doc(day2(), D2, { expectedDiffSha256: p.diff.diffSha256 })));
    expect(r).toMatchObject({ status: "CREATED", rowsWritten: 3, import: { dataDate: D2, importedBy: U.adm2, counts: { added: 1, changed: 2, unchanged: 2, missingListed: 1 } } });
    const hist = await as("adm", () => contractMasterHistory(app.db, U.adm as string, NIFTY_CE()));
    expect(hist.map((h) => [h.effectiveFrom, h.lotSize, h.changeKind, h.changedFields])).toEqual([[D1, 75, "ADDED", []], [D2, 65, "CHANGED", ["lotSize"]]]); expect(hist[1]?.supersedesId).toBe(hist[0]?.id);
    expect((await as("adm", () => contractMasterHistory(app.db, U.adm as string, { underlying: "SENSEX", expiryDate: MONTHLY, strike: 82000, optionType: "CE" }))).map((h) => h.effectiveFrom)).toEqual([D1]); // not deleted
    // historical versus current
    expect(await as("a", () => contractTermsAt(app.db, U.a as string, NIFTY_CE(), D1))).toMatchObject({ status: "found", current: false, versions: 2, row: { lotSize: 75 } });
    expect(await as("a", () => contractTermsAt(app.db, U.a as string, NIFTY_CE(), D2))).toMatchObject({ status: "found", current: true, row: { lotSize: 65 } });
    expect(await as("a", () => contractTermsAt(app.db, U.a as string, NIFTY_CE(), addDays(D1, -1)))).toEqual({ status: "not_yet_known", firstKnownFrom: D1 });
    expect(await as("a", () => contractTermsAt(app.db, U.a as string, { ...NIFTY_CE(), strike: 24550 }, D2))).toEqual({ status: "not_in_master" });
    const inForce = await as("a", () => contractMasterInForce(app.db, U.a as string, { provider: "kite", day: D1, underlying: "NIFTY" })); expect(inForce.rows.map((x) => x.lotSize)).toEqual([75, 75, 75]); // the master AS OF day 1
  });

  it("history cannot be rewritten: a file dated on or before the last one is refused by the service AND by the database; no row is updated, deleted or truncated; nothing is added to an old import", async () => {
    for (const day of [D2, D1]) { const p = await as("adm", () => previewContractMasterImport(app.db, U.adm as string, doc(day3(), day))); expect(p.status === "DIFF" && p.diff.blockers.map((b) => b.code), day).toContain("DATA_DATE_NOT_LATER"); expect(p.status === "DIFF" && p.diff.appliable).toBe(false); }
    expect(await code(as("adm", () => applyContractMaster(app.db, U.adm as string, doc(day3(), D2, { expectedDiffSha256: "0".repeat(64) }))))).toBe("DIFF_BLOCKED");
    const c = await app.pool.connect();
    try {
      const ins = (day: string, by: string) => c.query("insert into options_contract_master_imports (imported_by, provider, source_url, source_format, importer_version, content_sha256, data_date, retrieved_at, retrieval_time_source, diff_sha256, rows_read, rows_kept, added, changed, unchanged, missing_listed, missing_expired) values ($1, 'kite', 'https://example.invalid/fixture', 'fixture', 'fixture', $2, $3::date, now(), 'owner_supplied', $2, 1, 1, 1, 0, 0, 0, 0) returning id", [by, randomBytes(32).toString("hex"), day]);
      const attempt = async (fn: () => Promise<unknown>): Promise<string> => { await c.query("savepoint s"); try { await fn(); await c.query("release savepoint s"); return "(accepted)"; } catch (e) { await c.query("rollback to savepoint s"); return (e as Error).message; } };
      await c.query("begin"); await c.query("select twins_bind_session($1)", [tok["adm"]]);
      expect(await attempt(() => ins(D1, U.adm as string))).toMatch(/must be later than the last applied one/); expect(await attempt(() => ins(D2, U.adm as string))).toMatch(/must be later than the last applied one/);
      expect(await attempt(() => ins(addDays(istToday(), 2), U.adm as string))).toMatch(/is in the future/);
      expect(await attempt(() => ins(D3, U.adm2 as string))).toMatch(/row-level security/); // an administrator IS bound, but the row names someone else as its importer
      const old = (await c.query("select id, data_date::text d from options_contract_master_imports where provider = 'kite' and data_date = $1::date", [D1])).rows[0] as { id: string; d: string };
      expect(await attempt(() => c.query("insert into options_contract_master (import_id, provider, exchange, underlying, expiry, strike, option_type, segment, lot_size, effective_from, change_kind) values ($1, 'kite', 'NFO', 'NIFTY', $2::date, 99999, 'CE', 'NFO-OPT', 75, $3::date, 'ADDED')", [old.id, MONTHLY, old.d]))).toMatch(/sealed/);
      expect(await attempt(() => c.query("insert into options_contract_master (import_id, provider, exchange, underlying, expiry, strike, option_type, segment, lot_size, effective_from, change_kind) values ($1, 'kite', 'NFO', 'NIFTY', $2::date, 99999, 'CE', 'NFO-OPT', 75, $3::date, 'ADDED')", [old.id, MONTHLY, D2]))).toMatch(/options_contract_master_import_fk|sealed/); // a row cannot start on another day than its import's
      await c.query("rollback");
    } finally { c.release(); }
    await expect(o.query("update options_contract_master set lot_size = 1 where provider = 'kite'")).rejects.toThrow(); await expect(o.query("delete from options_contract_master where provider = 'kite'")).rejects.toThrow();
    await expect(o.query("update options_contract_master_imports set data_date = data_date - 1")).rejects.toThrow(); await expect(o.query("delete from options_contract_master_imports")).rejects.toThrow();
    await expect(o.query("truncate options_contract_master")).rejects.toThrow(); await expect(o.query("truncate options_contract_master_imports cascade")).rejects.toThrow();
    expect((await as("adm", () => contractMasterHistory(app.db, U.adm as string, NIFTY_CE()))).map((h) => h.lotSize)).toEqual([75, 65]);
  });

  it("through the administrator's existing route: the dry run, the apply, what the master lists today beside the sizing terms; an expired contract that left the file is counted apart", async () => {
    const api = quantApiFromDb(app.db);
    const d = await as("adm", () => api.platformIngest(U.adm as string, "CONTRACT_MASTER_DIFF", doc(day3(), D3))) as { kind: string; status: string; id: null; count: number; diff: { diffSha256: string; counts: Record<string, number> } };
    expect(d).toMatchObject({ kind: "CONTRACT_MASTER_DIFF", status: "DIFF", id: null, count: 0, diff: { counts: { inDump: 4, added: 0, changed: 0, unchanged: 4, missingListed: 1, missingExpired: 1 } } }); // nothing to write: the file CONFIRMS the master as of day 3
    expect(await code(as("adm", () => api.platformIngest(U.adm as string, "CONTRACT_MASTER", doc(day3(), D3))))).toBe("DIFF_REQUIRED");
    expect(await code(as("a", () => api.platformIngest(U.a as string, "CONTRACT_MASTER", doc(day3(), D3, { expectedDiffSha256: d.diff.diffSha256 }))))).toBe("RLS"); // even if a route let a trader through, the database would not
    expect(await code(as("adm", () => api.platformIngest(U.adm as string, "CONTRACT_MASTER_DIFF", { ...doc(day3(), D3), format: "x" })))).toBe("UNKNOWN_FORMAT");
    const a = await as("adm", () => api.platformIngest(U.adm as string, "CONTRACT_MASTER", doc(day3(), D3, { expectedDiffSha256: d.diff.diffSha256 }))) as { status: string; count: number; id: string };
    expect(a).toMatchObject({ kind: "CONTRACT_MASTER", status: "CREATED", count: 0 }); // the import is recorded (the master was confirmed on day 3) though no contract row was written
    expect(await as("adm", () => api.platformIngest(U.adm as string, "CONTRACT_MASTER", doc(day3(), D3, { expectedDiffSha256: d.diff.diffSha256 })))).toMatchObject({ status: "EXISTS", count: 0, id: a.id });
    const ov = await as("adm", () => contractMasterOverview(app.db, U.adm as string, { sizingInForce: [{ exchange: "NSE", underlying: "NIFTY", instrumentType: "option", lotSize: 75, sourceKind: "OPERATOR_FILE", effectiveFrom: "2026-01-01" }], now: new Date(Date.parse(`${D3}T06:00:00Z`)) }));
    const kite = ov.providers.find((x) => x.provider === "kite");
    expect(kite).toMatchObject({ lastImport: { dataDate: D3, id: a.id }, ageDays: 0, contractsListed: 5, truncated: false }); // 3 NIFTY + BANKNIFTY + the SENSEX contract that is missing from later files but unexpired
    expect(kite?.listed.find((l) => l.underlying === "NIFTY")?.lots).toEqual([{ lotSize: 65, expiries: 2, firstExpiry: MONTHLY, lastExpiry: NEXT }]);
    expect(kite?.sizingCrossCheck.map((x) => [x.underlying, x.status, x.sizingLotSize, x.listedLotSizes])).toEqual([["SENSEX", "NO_SIZING_TERM", null, [20]], ["BANKNIFTY", "NO_SIZING_TERM", null, [35]], ["NIFTY", "DIFFERS", 75, [65]]]); // reported; the sizing term is untouched
    expect(ov.imports.filter((i) => [D1, D2, D3].includes(i.dataDate)).map((i) => i.dataDate)).toEqual([D3, D2, D1]);
    const pd = await as("adm", () => api.platformData(U.adm as string)) as { contractMaster: { authority: string; providers: Array<{ provider: string }> }; formats: Record<string, string>; sizingTerms: unknown[] };
    expect(pd.contractMaster.authority).toBe("PROVIDER_LISTED"); expect(pd.contractMaster.providers.map((x) => x.provider)).toContain("kite"); expect(pd.formats["contractMaster"]).toBe(INSTRUMENT_MASTER_IMPORT_FORMAT);
    expect((await o.query("select count(*)::int n from quant_sizing_terms where note like '%contract master%'")).rows[0].n).toBe(0); // no sizing term was created by any import
  });
});
