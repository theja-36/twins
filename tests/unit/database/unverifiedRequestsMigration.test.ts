import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Migration 0076 (D48): an unverified account request never locks an e-mail address. Static checks of the SQL; its behaviour under the real roles is proven in
 * tests/integration/auth/onboarding.test.ts and its upgrade path on a populated database in tests/integration/database/migrationUpgrade0076.test.ts.
 */
const DIR = "packages/database/drizzle";
const sqlText = readFileSync(join(DIR, "0076_unverified_requests_never_lock.sql"), "utf8"), st = sqlText.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");
const fn = (name: string): string => { const m = new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`).exec(st); expect(m, name).not.toBeNull(); return m![0]; };

describe("migration 0076: unverified requests never lock an address", () => {
  it("replaces exactly the two request doors, with the same signatures, as reviewed SECURITY DEFINER functions; nothing else", () => {
    const made = [...st.matchAll(/CREATE (OR REPLACE )?FUNCTION public\.(\w+)\(([^)]*)\)/g)].map((m) => [m[1] ? "replace" : "create", m[2], m[3]!.replace(/\s+/g, " ")]);
    expect(made).toEqual([
      ["replace", "twins_admin_request_create", "p_id uuid, p_email text, p_name text, p_pw_hash text, p_secret_hash text, p_expires_at timestamptz"],
      ["replace", "twins_trader_request_create", "p_id uuid, p_admin_code text, p_email text, p_name text"],
    ]);
    for (const f of ["twins_admin_request_create", "twins_trader_request_create"]) expect(fn(f)).toMatch(/RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS \$\$/);
    // no table, column, policy, role or grant change, and no data rewritten by the migration itself
    expect(st).not.toMatch(/\b(ALTER|DROP|GRANT|REVOKE|CREATE (TABLE|INDEX|POLICY|ROLE|TRIGGER))\b/i);
    expect(st.replace(/\$\$[\s\S]*?\$\$/g, "")).not.toMatch(/\b(UPDATE|INSERT|DELETE)\b/i);
  });
  it("an administrator request: an account or a request waiting for a decision is still a duplicate; an unverified request is closed (its hashes erased, audited) and replaced", () => {
    const f = fn("twins_admin_request_create");
    expect(f).toMatch(/IF EXISTS \(SELECT 1 FROM users WHERE email = e\) OR EXISTS \(SELECT 1 FROM account_requests WHERE email = e AND status = 'PENDING_APPROVAL'\) THEN[\s\S]*?RETURN 'DUPLICATE'/);
    expect(f).toMatch(/status = 'PENDING_VERIFICATION' FOR UPDATE LOOP\s+UPDATE account_requests SET status = 'EXPIRED', password_hash = NULL, verify_hash = NULL WHERE id = old\.id;\s+INSERT INTO audit_events[^;]*'account\.request_closed'/);
    expect(f.indexOf("RETURN 'DUPLICATE'")).toBeLessThan(f.indexOf("FOR old IN")); // a duplicate never closes anything
    expect(f.indexOf("FOR old IN")).toBeLessThan(f.indexOf("INSERT INTO account_requests"));
    expect(f).toMatch(/pg_advisory_xact_lock\(hashtext\('account_requests:' \|\| e\)\)/); // one decision per address at a time (0075's lock, kept)
    expect(f).toMatch(/p_expires_at > now\(\) \+ interval '11 minutes' THEN RETURN 'INVALID'/); // the 10-minute code window, kept
  });
  it("a trader request: only an unverified request whose code no longer works (or a day-old one) is closed; a live code still holds the address", () => {
    const f = fn("twins_trader_request_create");
    expect(f).toMatch(/status = 'PENDING_VERIFICATION' AND \(verify_expires_at IS NULL OR verify_expires_at <= now\(\) OR created_at < now\(\) - interval '24 hours'\) FOR UPDATE LOOP/);
    expect(f).toMatch(/status IN \('PENDING_VERIFICATION', 'PENDING_APPROVAL'\)\) THEN[\s\S]*?RETURN 'DUPLICATE'/);
    expect(f).toMatch(/SELECT id INTO adm FROM users WHERE admin_code = upper\(btrim\(coalesce\(p_admin_code, ''\)\)\) AND role = 'ADMIN' AND is_active;/);
  });
  it("is in the journal directly after 0075 (and D49's 0077 follows it)", () => {
    const j = JSON.parse(readFileSync(join(DIR, "meta/_journal.json"), "utf8")) as { entries: Array<{ idx: number; tag: string; when: number }> };
    const k = j.entries.findIndex((e) => e.tag === "0076_unverified_requests_never_lock"), last = j.entries[k]!, prev = j.entries[k - 1]!, next = j.entries[k + 1]!;
    expect(prev.tag).toBe("0075_account_requests_access_codes"); expect(last.idx).toBe(76); expect(last.when).toBeGreaterThan(prev.when); expect(next.tag).toBe("0077_openrouter_ai_gateway"); expect(next.when).toBeGreaterThan(last.when);
  });
});
