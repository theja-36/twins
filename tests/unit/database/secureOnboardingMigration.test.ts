import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Migration 0074 (D34-D39). Static checks of the SQL; its behaviour under the real roles is proven in tests/integration/auth/onboarding.test.ts, and a throwaway instance ran it under the staging
 * role-separation checks (docs/twins/AUTH_ONBOARDING_2026-11-20.md section 4).
 */
const DIR = join(process.cwd(), "packages/database/drizzle");
const sqlText = readFileSync(join(DIR, "0074_secure_onboarding.sql"), "utf8"), st = sqlText.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");

describe("migration 0074: secure onboarding", () => {
  it("adds exactly two tables, both with forced row-level security and a USING (false) read policy only, never deleted or truncated", () => {
    const tables = [...st.matchAll(/CREATE TABLE public\.([a-z_]+)/g)].map((m) => m[1]);
    expect(tables).toEqual(["platform_setup", "auth_challenges"]);
    for (const t of tables) {
      expect(st).toMatch(new RegExp(`ALTER TABLE public\\.${t} FORCE ROW LEVEL SECURITY`));
      expect([...st.matchAll(new RegExp(`CREATE POLICY (\\w+) ON public\\.${t} FOR (\\w+) USING \\(([^)]*)\\)`, "g"))].map((m) => [m[2], m[3]])).toEqual([["SELECT", "false"]]);
      expect(st).toMatch(new RegExp(`CREATE TRIGGER ${t}_no_truncate BEFORE TRUNCATE ON public\\.${t}`));
    }
    expect(st).toMatch(/CREATE TRIGGER auth_challenges_no_delete BEFORE DELETE ON public\.auth_challenges/);
    expect(st).toMatch(/CREATE TRIGGER platform_setup_one_time BEFORE UPDATE OR DELETE ON public\.platform_setup/);
  });
  it("is additive: no table or column dropped, no row deleted; only redefined functions' old signatures are dropped", () => {
    expect(st).not.toMatch(/DROP TABLE|DROP COLUMN|DELETE FROM|^\s*TRUNCATE\b/im); // (BEFORE TRUNCATE in a trigger declaration is the guard, not a truncation)
    expect([...st.matchAll(/DROP FUNCTION public\.(\w+)\(/g)].map((m) => m[1])).toEqual(["twins_invitation_list", "twins_set_trader_policy", "twins_distribution_policies"]);
    for (const c of ["users ADD COLUMN email_verified_at", "users ADD COLUMN trader_code", "trader_invitations ADD COLUMN role", "trader_invitations ADD COLUMN failed_attempts", "trader_policies ADD COLUMN max_capital"]) expect(st).toContain(`ALTER TABLE public.${c}`);
  });
  it("no new function is callable by PUBLIC; the operator-only setup-code door and the code generator are granted to no runtime role", () => {
    const created = [...st.matchAll(/CREATE FUNCTION public\.(\w+)\(/g)].map((m) => m[1]!);
    const revoke = /REVOKE ALL ON FUNCTION ([^;]+) FROM PUBLIC;/g, revoked = [...st.matchAll(revoke)].map((m) => m[1]!).join(" ");
    for (const f of created) expect(revoked, f).toContain(`public.${f}(`);
    const grants = [...st.matchAll(/GRANT EXECUTE ON FUNCTION ([^;]+) TO (\w+);/g)].map((m) => m[1]!).join(" ");
    for (const f of ["twins_setup_issue_code", "twins_new_trader_code", "twins_platform_setup_guard"]) expect(grants, f).not.toContain(f);
  });
  it("the role of a new account comes from the invitation, the setup closes for good, and the retired D30 link doors create nothing", () => {
    expect(st).toMatch(/VALUES \(nid, ch\.email, ch\.password_hash, coalesce\(ch\.display_name, inv\.display_name\), inv\.role, true, now\(\)/);
    expect(st).toMatch(/UPDATE platform_setup SET completed_at = now\(\), completed_user_id = nid/);
    expect(st).toMatch(/the initial setup is complete and cannot be reopened/);
    for (const f of ["twins_invitation_create", "twins_invitation_accept"]) expect(st).toMatch(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${f}\\([^)]*\\) RETURNS uuid LANGUAGE sql [A-Z ]*SECURITY DEFINER SET search_path = public, pg_temp AS \\$\\$\\s*SELECT NULL::uuid`));
    expect(st).not.toMatch(/current_setting\('twins\.user_id'/); // identity only from the bound transaction (0049)
  });
  it("is in the journal directly after 0073 (and 0075 follows it)", () => {
    const j = JSON.parse(readFileSync(join(DIR, "meta/_journal.json"), "utf8")) as { entries: Array<{ idx: number; tag: string; when: number }> };
    const k = j.entries.findIndex((e) => e.tag === "0074_secure_onboarding"), last = j.entries[k]!, prev = j.entries[k - 1]!, next = j.entries[k + 1]!;
    expect(prev.tag).toBe("0073_signal_knowledge_models"); expect(last.idx).toBe(74); expect(last.when).toBeGreaterThan(prev.when);
    expect(next.tag).toBe("0075_account_requests_access_codes"); expect(next.when).toBeGreaterThan(last.when);
  });
});
