/** The mirrored role -> permission table equals the backend's own authorisation model; ADMIN never holds a private TRADING permission; D25 moves Quant Lab to ADMIN; D28 adds SUPER_ADMIN. */
import { describe, expect, it } from "vitest";
import { ADMIN_PERMISSIONS as B_ADMIN, PRIVATE_PERMISSIONS as B_PRIVATE, SHARED_PERMISSIONS as B_SHARED, PlatformError, authorize, hasPermission, isPrivatePermission as bPrivate, type Principal } from "../../../packages/types/src/index";
import { INTELLIGENCE_PERMISSIONS, SUPER_ADMIN_PERMISSIONS, ADMIN_PERMISSIONS, ALL_PERMISSIONS, PRIVATE_PERMISSIONS, ROLES, ROLE_PERMISSIONS, SHARED_PERMISSIONS, isPrivatePermission, roleHasPermission } from "../../../packages/api-contracts/src/index";

const principal = (role: "TRADER" | "ADMIN"): Principal => ({ kind: "user", userId: "u1" as never, roles: [role] });

describe("role-permission parity with packages/types/src/platform/auth.ts", () => {
  it("the permission lists equal the backend lists (same members, same order)", () => {
    expect([...SHARED_PERMISSIONS]).toEqual([...B_SHARED]); expect([...PRIVATE_PERMISSIONS]).toEqual([...B_PRIVATE]); expect([...ADMIN_PERMISSIONS]).toEqual([...B_ADMIN]);
  });
  it("for every role and every permission, the mirror agrees with the backend's hasPermission", () => {
    for (const role of ROLES) for (const p of ALL_PERMISSIONS) expect(roleHasPermission(role, p), `${role} ${p}`).toBe(hasPermission(principal(role), p));
    for (const p of ALL_PERMISSIONS) expect(isPrivatePermission(p), p).toBe(bPrivate(p));
  });
  it("ADMIN holds NO private TRADING permission (only the owner-scoped intelligence ones, D25); TRADER holds NO admin permission and no Quant Lab; both hold every shared permission", () => {
    const intel = new Set<string>(INTELLIGENCE_PERMISSIONS);
    for (const p of PRIVATE_PERMISSIONS) expect(ROLE_PERMISSIONS.ADMIN.includes(p), `ADMIN ${p}`).toBe(intel.has(p));
    for (const p of ["quant:read", "quant:write"] as const) expect(ROLE_PERMISSIONS.TRADER.includes(p), `TRADER ${p}`).toBe(false);
    for (const p of ["integrations:read", "integrations:configure", "integrations:credentials"] as const) expect(ROLE_PERMISSIONS.TRADER.includes(p), `TRADER ${p} (own broker only)`).toBe(true);
    for (const p of ADMIN_PERMISSIONS) expect(ROLE_PERMISSIONS.TRADER.includes(p), `TRADER ${p}`).toBe(false);
    for (const p of SHARED_PERMISSIONS) { expect(ROLE_PERMISSIONS.ADMIN).toContain(p); expect(ROLE_PERMISSIONS.TRADER).toContain(p); }
  });
  it("only a SUPER_ADMIN holds admins:manage; it always comes with ADMIN", () => {
    for (const p of SUPER_ADMIN_PERMISSIONS) { expect(hasPermission(principal("ADMIN"), p)).toBe(false); expect(hasPermission({ kind: "user", userId: "u1" as never, roles: ["ADMIN", "SUPER_ADMIN"] }, p)).toBe(true); expect(hasPermission(principal("TRADER"), p)).toBe(false); }
  });
  it("the backend answers NOT_FOUND (never FORBIDDEN) when an ADMIN calls any private TRADING permission, even for their own id", () => {
    for (const p of PRIVATE_PERMISSIONS.filter((x) => !(INTELLIGENCE_PERMISSIONS as readonly string[]).includes(x))) { let code = ""; try { authorize(principal("ADMIN"), p, "u1" as never); } catch (e) { code = e instanceof PlatformError ? e.code : "OTHER"; } expect(code, p).toBe("NOT_FOUND"); }
  });
});
