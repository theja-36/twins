import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Migration 0075 (D41-D46): account requests, Admin IDs, trader ownership and Access Codes. Static checks of the SQL; its behaviour under the real roles is proven in
 * tests/integration/auth/onboarding.test.ts, and its upgrade of a populated database in tests/integration/database/migrationUpgrade*.test.ts.
 */
const DIR = join(process.cwd(), "packages/database/drizzle");
const sqlText = readFileSync(join(DIR, "0075_account_requests_access_codes.sql"), "utf8"), st = sqlText.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");
const fn = (name: string): string => { const i = st.indexOf(`FUNCTION public.${name}(`); expect(i, name).toBeGreaterThan(-1); return st.slice(i, st.indexOf("$$;", i)); };

describe("migration 0075: account requests and Access Codes", () => {
  it("adds exactly one table, with forced row-level security, a USING (false) read policy only, never deleted or truncated", () => {
    expect([...st.matchAll(/CREATE TABLE public\.([a-z_]+)/g)].map((m) => m[1])).toEqual(["account_requests"]);
    expect(st).toMatch(/ALTER TABLE public\.account_requests FORCE ROW LEVEL SECURITY/);
    expect([...st.matchAll(/CREATE POLICY (\w+) ON public\.account_requests FOR (\w+) USING \(([^)]*)\)/g)].map((m) => [m[2], m[3]])).toEqual([["SELECT", "false"]]);
    expect(st).toMatch(/CREATE TRIGGER account_requests_no_delete BEFORE DELETE ON public\.account_requests/);
    expect(st).toMatch(/CREATE TRIGGER account_requests_no_truncate BEFORE TRUNCATE ON public\.account_requests/);
    expect(st).toMatch(/CREATE UNIQUE INDEX account_requests_open_email ON public\.account_requests \(email\) WHERE status IN \('PENDING_VERIFICATION', 'PENDING_APPROVAL'\)/); // one open request per e-mail
  });
  it("is additive: no table or column dropped, no row deleted; existing accounts keep their passwords; IDs are unique and shaped", () => {
    expect(st).not.toMatch(/DROP TABLE|DROP COLUMN|DROP FUNCTION|^\s*TRUNCATE\b/im);
    expect([...st.matchAll(/DELETE FROM (\w+)/g)].map((m) => m[1])).toEqual(["trader_group_members"]); // only the existing "remove a member from a group" door (0072), redefined with the ownership check
    for (const c of ["users ADD COLUMN admin_code", "users ADD COLUMN owner_admin_id", "users ADD COLUMN access_code_hash", "users ADD COLUMN access_code_issued_at"]) expect(st).toContain(`ALTER TABLE public.${c}`);
    expect(st).toMatch(/CREATE UNIQUE INDEX users_admin_code_unique ON public\.users \(admin_code\) WHERE admin_code IS NOT NULL/);
    expect(st).toMatch(/admin_code ~ '\^ADM-\[0-9A-HJKMNP-TV-Z\]\{4\}-\[0-9A-HJKMNP-TV-Z\]\{4\}\$'/);
    expect(st).toMatch(/access_code_hash ~ '\^\[0-9a-f\]\{64\}\$'/); // only a SHA-256 hex digest can be stored, never a code
    // exactly two statements write users.password_hash, both inside doors, neither a backfill: a completed reset link (the person's new hash) and the placeholder that closes an Access Code account's password path
    const writes = [...st.matchAll(/UPDATE (?:public\.)?users SET ([^;]*);/g)].map((m) => m[1]!).filter((w) => /password_hash\s*=/.test(w));
    expect(writes).toHaveLength(2); expect(writes[0]).toMatch(/^password_hash = '!access-code-only'.*WHERE id = p_user AND role = 'TRADER'$/); expect(writes[1]).toMatch(/^password_hash = p_pw_hash,/);
  });
  it("no new function is callable by PUBLIC; the internal account door and the generators are granted to no runtime role", () => {
    const created = [...st.matchAll(/CREATE FUNCTION public\.(\w+)\(/g)].map((m) => m[1]!);
    const revoked = [...st.matchAll(/REVOKE ALL ON FUNCTION ([^;]+) FROM PUBLIC;/g)].map((m) => m[1]!).join(" ");
    for (const f of created) expect(revoked, f).toContain(`public.${f}(`);
    const grants = [...st.matchAll(/GRANT EXECUTE ON FUNCTION ([^;]+) TO (\w+);/g)].map((m) => m[1]!).join(" ");
    for (const f of ["twins_account_from_request", "twins_close_password_path", "twins_request_forget_secret", "twins_new_admin_code", "twins_platform_owner"]) expect(grants, f).not.toContain(f);
    for (const f of ["twins_trader_request_decide", "twins_admin_request_decide", "twins_access_code_rotate", "twins_request_list"]) expect(fn(f), f).not.toMatch(/password_hash/); // no door the API role may call handles a password hash (R2 credential boundary)
    expect(fn("twins_manages_trader")).toMatch(/twins_bound_user_id\(\)/); // answers only for the bound administrator
  });
  it("approval decides once, under a row lock, only for the addressed administrator, and audits the decision and the credential issue", () => {
    const d = fn("twins_trader_request_decide");
    expect(d).toMatch(/FOR UPDATE/); expect(d).toMatch(/twins_bound_user_id\(\)/); expect(d).toMatch(/'NOT_PENDING'/); expect(d).toMatch(/admin_user_id <> p_actor|admin_user_id = p_actor/);
    for (const e of ["trader.request_approved", "trader.access_code_issued", "trader.request_rejected"]) expect(d).toContain(`'${e}'`);
    expect(fn("twins_account_from_request")).toMatch(/'!access-code-only'/); // a new trader has no usable password: only the three-value sign-in
  });
  it("trader sign-in checks all three values against one ACTIVE trader of THAT administrator; a rotation revokes every session and closes the password path", () => {
    const c = fn("twins_trader_access_check");
    expect(c).toMatch(/u\.trader_code = upper/); expect(c).toMatch(/a\.admin_code = upper/); expect(c).toMatch(/JOIN users a ON a\.id = u\.owner_admin_id/); expect(c).toMatch(/NOT t\.is_active/); expect(c).toMatch(/t\.access_code_hash <> p_access_hash/);
    const r = fn("twins_access_code_rotate");
    expect(r).toMatch(/twins_manages_trader\(p_actor, p_trader\)/); expect(r).toMatch(/UPDATE user_sessions SET revoked_at = now\(\) WHERE user_id = p_trader/); expect(r).toMatch(/twins_close_password_path\(p_trader\)/); expect(r).not.toMatch(/password_hash/); expect(r).toContain("'trader.access_code_rotated'");
    expect(fn("twins_close_password_path")).toMatch(/password_hash = '!access-code-only'/); // the placeholder is written only by an internal helper that no role may execute
    for (const f of ["twins_password_reset_start", "twins_password_reset_complete"]) expect(fn(f), f).toMatch(/role = 'ADMIN'/); // D47: no reset link for any trader
    expect(fn("twins_auth_credential")).toMatch(/u\.role = 'ADMIN'/); expect(st).toContain("GRANT SELECT (role) ON public.users TO twins_auth_door;"); // D47: e-mail and password sign-in is for administrators only
  });
  it("an administrator manages only their own traders (the platform owner all): every trader-changing door asks twins_manages_trader", () => {
    expect(fn("twins_manages_trader")).toMatch(/owner_admin_id = p_actor/);
    for (const f of ["twins_set_user_active", "twins_set_trader_policy", "twins_trader_group_member"]) expect(fn(f), f).toMatch(/twins_manages_trader\(/);
  });
  it("administrator requests can never make a platform owner, and the retired invitation-code registration doors answer INVALID", () => {
    expect(fn("twins_account_from_request")).not.toMatch(/super_admin|is_super/i);
    for (const f of ["twins_registration_start", "twins_registration_complete"]) expect(fn(f), f).toMatch(/'INVALID'/);
    expect(fn("twins_invitation_issue")).toMatch(/p_role <> 'ADMIN'|p_role = 'ADMIN'/);
  });
  it("is in the journal directly after 0074 (and 0076 follows it)", () => {
    const j = JSON.parse(readFileSync(join(DIR, "meta/_journal.json"), "utf8")) as { entries: Array<{ idx: number; tag: string; when: number }> };
    const k = j.entries.findIndex((e) => e.tag === "0075_account_requests_access_codes"), last = j.entries[k]!, prev = j.entries[k - 1]!, next = j.entries[k + 1]!;
    expect(prev.tag).toBe("0074_secure_onboarding"); expect(last.idx).toBe(75); expect(last.when).toBeGreaterThan(prev.when);
    expect(next.tag).toBe("0076_unverified_requests_never_lock"); expect(next.when).toBeGreaterThan(last.when);
  });
});
