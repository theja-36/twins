import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Migration 0071 (D27, D28). Static checks of the SQL; its behaviour under the real roles is proven in tests/integration/distribution/traderDistribution.test.ts.
 * What must hold: three new append-only tables with forced row-level security; the three user doors keep every 0040 rule and add the super-admin rule; no existing table changes.
 */
const DIR = join(process.cwd(), "packages/database/drizzle");
const sqlText = readFileSync(join(DIR, "0071_trader_management_distribution.sql"), "utf8"), st = sqlText.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");

describe("migration 0071: trader management and distribution", () => {
  it("adds exactly three tables, each append-only, never truncated, with forced row-level security", () => {
    const tables = [...st.matchAll(/CREATE TABLE public\.([a-z_]+)/g)].map((m) => m[1]);
    expect(tables).toEqual(["platform_super_admins", "trader_policies", "distribution_events"]);
    for (const t of tables) {
      expect(st).toMatch(new RegExp(`CREATE TRIGGER ${t}_no_update_delete BEFORE UPDATE OR DELETE ON public\\.${t} FOR EACH ROW EXECUTE FUNCTION public\\.twins_audit_forbid_change\\(\\)`));
      expect(st).toMatch(new RegExp(`CREATE TRIGGER ${t}_no_truncate BEFORE TRUNCATE ON public\\.${t}`));
      expect(st).toMatch(new RegExp(`ALTER TABLE public\\.${t} FORCE ROW LEVEL SECURITY`));
    }
    expect(st).not.toMatch(/\bDROP\b|ADD COLUMN|ALTER TABLE public\.(users|accounts|opportunity_candidates|user_decisions)\b/i);
  });
  it("the doors keep the 0040 rules (bound actor, active administrator, never the target, last administrator) and add: only a super-admin manages an administrator", () => {
    for (const f of ["twins_create_user", "twins_set_user_role", "twins_set_user_active"]) expect(st).toMatch(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${f}\\(`));
    expect(st.match(/uid IS NULL OR uid <> p_actor OR p_actor = p_target THEN RETURN false/g)).toHaveLength(2);
    expect(st.match(/<= 1 THEN RETURN false/g)).toHaveLength(2);
    expect(st).toMatch(/\(t\.role = 'ADMIN' OR p_value = 'ADMIN'\) AND NOT public\.twins_is_super_admin\(p_actor\) THEN RETURN false/);
    expect(st).toMatch(/t\.role = 'ADMIN' AND NOT public\.twins_is_super_admin\(p_actor\) THEN RETURN false/);
    expect(st).toMatch(/only the platform owner \(super-admin\) can create an administrator/);
    expect(st).not.toMatch(/current_setting\('twins\.user_id'/); // 0049: identity comes only from the bound transaction
  });
  it("a trader policy is written only through its door by an active administrator for a trader, with an audit event; the trader and administrators read it", () => {
    expect(st).not.toMatch(/CREATE POLICY \w+ ON public\.trader_policies FOR INSERT/);
    expect(st).toMatch(/IF NOT FOUND OR t\.role <> 'TRADER' THEN RETURN NULL/);
    expect(st).toMatch(/'trader\.policy_set'/);
    expect(st).toMatch(/CREATE POLICY distribution_events_insert_own ON public\.distribution_events FOR INSERT WITH CHECK \(user_id = \(SELECT public\.twins_bound_user_id\(\)\)\)/);
  });
  it("is in the journal directly after 0070", () => {
    const j = JSON.parse(readFileSync(join(DIR, "meta/_journal.json"), "utf8")) as { entries: Array<{ idx: number; tag: string; when: number }> };
    const k = j.entries.findIndex((e) => e.tag === "0071_trader_management_distribution"), last = j.entries[k]!, prev = j.entries[k - 1]!;
    expect([last.tag, last.idx, prev.tag]).toEqual(["0071_trader_management_distribution", 71, "0070_platform_sizing_terms"]); expect(last.when).toBeGreaterThan(prev.when);
  });
});
