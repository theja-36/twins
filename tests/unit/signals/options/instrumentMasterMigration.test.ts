import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Migration 0104 (step 45, MD-03): the stored options contract master. Static checks of the SQL itself; its behaviour under real roles is proven against PostgreSQL in
 * tests/integration/signals/contractMaster.test.ts. What must hold here: it only ADDS (two tables, one trigger function, their indexes, triggers and policies), it touches no existing
 * object, the rows can only be provider-listed, nothing can be changed or removed, and the journal names it.
 */
const DIR = join(process.cwd(), "packages/database/drizzle");
const sqlText = readFileSync(join(DIR, "0104_options_contract_master.sql"), "utf8"), statements = sqlText.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");
const T = ["options_contract_master_imports", "options_contract_master"];

describe("migration 0104: the stored options contract master", () => {
  it("is purely additive: two new tables and one new function; no change to any existing table, role, grant, function or row", () => {
    expect([...statements.matchAll(/CREATE TABLE public\.([a-z_]+)/g)].map((m) => m[1])).toEqual(T);
    expect([...statements.matchAll(/CREATE FUNCTION public\.([a-z_]+)/g)].map((m) => m[1])).toEqual(["twins_contract_master_import_guard"]);
    expect(statements).not.toMatch(/\bDROP\b|\bGRANT\b|\bREVOKE\b|\bCREATE ROLE\b|\bALTER ROLE\b|\bCREATE OR REPLACE\b|\bUPDATE public\b|\bDELETE FROM\b|\bINSERT INTO\b|\bADD COLUMN\b|SECURITY DEFINER/i);
    expect([...statements.matchAll(/ALTER TABLE public\.([a-z_]+)/g)].every((m) => T.includes(m[1] as string))).toBe(true);
    expect([...statements.matchAll(/CREATE (?:TRIGGER|POLICY|INDEX) \w+ (?:(?:BEFORE|AFTER) \w+(?: OR \w+)? )?ON public\.([a-z_]+)/g)].every((m) => T.includes(m[1] as string))).toBe(true);
    expect(sqlText.split("--> statement-breakpoint")).toHaveLength(19); // 19 statements, each its own journal step
  });
  it("both tables are append-only and never truncated, with forced row-level security, a read policy and an administrator-only insert policy", () => {
    for (const t of T) {
      expect(statements).toContain(`CREATE TRIGGER ${t}_no_update_delete BEFORE UPDATE OR DELETE ON public.${t} FOR EACH ROW EXECUTE FUNCTION public.twins_audit_forbid_change()`); // the name the role scripts read as "append-only"
      expect(statements).toContain(`CREATE TRIGGER ${t}_no_truncate BEFORE TRUNCATE ON public.${t} FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change()`);
      expect(statements).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY`); expect(statements).toContain(`ALTER TABLE public.${t} FORCE ROW LEVEL SECURITY`);
      expect([...statements.matchAll(new RegExp(`CREATE POLICY (\\w+) ON public\\.${t} FOR (\\w+)`, "g"))].map((m) => `${m[1]}:${m[2]}`)).toEqual([`${t}_read:SELECT`, `${t}_insert_admin:INSERT`]);
    }
    expect(statements).toMatch(/imported_by = \(SELECT public\.twins_bound_user_id\(\)\) AND EXISTS \(SELECT 1 FROM public\.users u WHERE u\.id = \(SELECT public\.twins_bound_user_id\(\)\) AND u\.role = 'ADMIN' AND u\.is_active\)/);
    expect(statements).toMatch(/imported_by uuid NOT NULL REFERENCES public\.users \(id\) ON DELETE RESTRICT/);
  });
  it("provenance is mandatory and the authority can only be PROVIDER_LISTED (never an official or a fixture row)", () => {
    expect(statements).toMatch(/authority text NOT NULL DEFAULT 'PROVIDER_LISTED' CONSTRAINT \w+ CHECK \(authority = 'PROVIDER_LISTED'\)/);
    expect(statements).not.toMatch(/'OFFICIAL'|'FIXTURE'|'OPERATOR_FILE'/);
    for (const col of ["provider text NOT NULL", "content_sha256 text NOT NULL", "data_date date NOT NULL", "retrieved_at timestamp with time zone NOT NULL", "diff_sha256 text NOT NULL", "source_format text NOT NULL", "importer_version text NOT NULL"]) expect(statements, col).toContain(col);
    expect(statements).toMatch(/UNIQUE \(provider, data_date\)/); expect(statements).toMatch(/UNIQUE \(provider, content_sha256\)/);
  });
  it("history cannot be rewritten underneath: imports apply in data-date order, a row starts on its import's data date and is added only with that import, one row per contract and start date", () => {
    expect(statements).toMatch(/CREATE TRIGGER options_contract_master_imports_guard BEFORE INSERT ON public\.options_contract_master_imports FOR EACH ROW EXECUTE FUNCTION public\.twins_contract_master_import_guard\(\)/);
    expect(statements).toMatch(/NEW\.data_date <= last_day THEN RAISE EXCEPTION/); expect(statements).toMatch(/NEW\.data_date > \(now\(\) AT TIME ZONE 'Asia\/Kolkata'\)::date THEN RAISE EXCEPTION/); expect(statements).toMatch(/NEW\.imported_at := now\(\)/);
    expect(statements).toMatch(/pg_advisory_xact_lock\(1953745, hashtext\(NEW\.provider\)\)/);
    expect(readFileSync(join(process.cwd(), "packages/database/src/stores/contractMasterStore.ts"), "utf8")).toMatch(/pg_advisory_xact_lock\(1953745, hashtext\(\$\{provider\}\)\)/); // the store takes the SAME lock before it reads the master
    expect(statements).toMatch(/FOREIGN KEY \(import_id, provider, effective_from\) REFERENCES public\.options_contract_master_imports \(id, provider, data_date\) ON DELETE RESTRICT/);
    expect(statements).toMatch(/CREATE TRIGGER options_contract_master_sealed AFTER INSERT ON public\.options_contract_master REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION public\.twins_quant_sealed\('CREATED_HERE', 'options_contract_master_imports', 'import_id'\)/);
    expect(statements).toMatch(/UNIQUE \(provider, exchange, underlying, expiry, strike, option_type, effective_from\)/);
    expect(statements).toMatch(/supersedes_id uuid REFERENCES public\.options_contract_master \(id\) ON DELETE RESTRICT/);
    expect(statements).toMatch(/CHECK \(\(change_kind = 'CHANGED'\) = \(supersedes_id IS NOT NULL\)/);
  });
  it("the functions it relies on exist in earlier migrations, and the journal names it once, after 0103, in ascending order", () => {
    expect(readFileSync(join(DIR, "0067_quant_intelligence.sql"), "utf8")).toMatch(/CREATE FUNCTION public\.twins_quant_sealed\(\)/);
    expect(readFileSync(join(DIR, "0010_audit_immutability_hash_chain.sql"), "utf8")).toMatch(/FUNCTION (public\.)?"?twins_audit_forbid_change"?\(\)/);
    const entries = (JSON.parse(readFileSync(join(DIR, "meta/_journal.json"), "utf8")) as { entries: Array<{ idx: number; when: number; tag: string }> }).entries, mine = entries.filter((e) => e.tag === "0104_options_contract_master");
    expect(mine).toHaveLength(1); expect(mine[0]?.idx).toBe(104);
    const before = entries.find((e) => e.tag === "0103_stop_entry_orders"); expect(before && (mine[0]?.when ?? 0) > before.when).toBe(true);
    for (let i = 1; i < entries.length; i++) { const p = entries[i - 1], c = entries[i]; expect(p && c && c.idx > p.idx && c.when > p.when, `journal order at ${c?.tag}`).toBe(true); }
  });
});
