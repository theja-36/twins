import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Migration 0070 (owner decision D4): the table of sizing terms an administrator enters. Static checks of the SQL itself; its behaviour under real roles is proven against PostgreSQL in
 * tests/integration/quant/sizingTerms.test.ts. What must hold here: it only ADDS (one table, its index, triggers and policies), it touches no existing object, and it is the journal's last entry.
 */
const DIR = join(process.cwd(), "packages/database/drizzle");
const sqlText = readFileSync(join(DIR, "0070_platform_sizing_terms.sql"), "utf8"), statements = sqlText.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");

describe("migration 0070: platform sizing terms", () => {
  it("is purely additive: one new table, no change to any existing table, role, grant, function or row", () => {
    expect([...statements.matchAll(/CREATE TABLE public\.([a-z_]+)/g)].map((m) => m[1])).toEqual(["quant_sizing_terms"]);
    expect(statements).not.toMatch(/\bDROP\b|\bGRANT\b|\bREVOKE\b|\bCREATE ROLE\b|\bALTER ROLE\b|\bCREATE (OR REPLACE )?FUNCTION\b|\bUPDATE public\b|\bDELETE FROM\b|\bINSERT INTO\b|\bADD COLUMN\b/i);
    expect([...statements.matchAll(/ALTER TABLE public\.([a-z_]+)/g)].every((m) => m[1] === "quant_sizing_terms")).toBe(true);
    expect([...statements.matchAll(/CREATE (?:TRIGGER|POLICY|INDEX) \w+ (?:BEFORE \w+(?: OR \w+)? )?ON public\.([a-z_]+)/g)].map((m) => m[1])).toEqual(["quant_sizing_terms", "quant_sizing_terms", "quant_sizing_terms", "quant_sizing_terms", "quant_sizing_terms"]);
  });
  it("is append-only and never truncated, with forced row-level security, a read policy and an administrator-only insert policy", () => {
    expect(statements).toMatch(/CREATE TRIGGER quant_sizing_terms_no_update_delete BEFORE UPDATE OR DELETE ON public\.quant_sizing_terms FOR EACH ROW EXECUTE FUNCTION public\.twins_quant_guard\(\)/);
    expect(statements).toMatch(/CREATE TRIGGER quant_sizing_terms_no_truncate BEFORE TRUNCATE ON public\.quant_sizing_terms/);
    expect(statements).toMatch(/ENABLE ROW LEVEL SECURITY/); expect(statements).toMatch(/FORCE ROW LEVEL SECURITY/);
    expect([...statements.matchAll(/CREATE POLICY (\w+) ON public\.quant_sizing_terms FOR (\w+)/g)].map((m) => `${m[1]}:${m[2]}`)).toEqual(["quant_sizing_terms_read:SELECT", "quant_sizing_terms_insert_admin:INSERT"]);
    expect(statements).toMatch(/created_by = \(SELECT public\.twins_bound_user_id\(\)\) AND EXISTS \(SELECT 1 FROM public\.users u WHERE u\.id = \(SELECT public\.twins_bound_user_id\(\)\) AND u\.role = 'ADMIN' AND u\.is_active\)/);
  });
  it("cannot hold a fixture, and an official row cannot exist without its reference", () => {
    expect(statements).toMatch(/source_kind IN \('OFFICIAL', 'OPERATOR_FILE'\)/); expect(statements).not.toMatch(/'FIXTURE'/);
    expect(statements).toMatch(/CHECK \(source_kind <> 'OFFICIAL' OR source_ref IS NOT NULL\)/);
    expect(statements).toMatch(/created_by uuid NOT NULL REFERENCES public\.users \(id\) ON DELETE RESTRICT/);
  });
  it("is in the journal directly after 0069", () => {
    const journal = JSON.parse(readFileSync(join(DIR, "meta/_journal.json"), "utf8")) as { entries: Array<{ idx: number; tag: string; when: number }> };
    const i = journal.entries.findIndex((e) => e.tag === "0070_platform_sizing_terms"), last = journal.entries[i]!, prev = journal.entries[i - 1]!;
    expect([last.tag, last.idx, prev.tag]).toEqual(["0070_platform_sizing_terms", 70, "0069_signal_reviews"]); expect(last.when).toBeGreaterThan(prev.when);
  });
});
