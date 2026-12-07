/** ADMIN restrictions (verified model, D25): an ADMIN session reaches NO private TRADING route and no trader data (404, data layer untouched); the intelligence tools are the administrator's and a TRADER is refused them. */
import { describe, expect, it } from "vitest";
import { ADMIN_INTELLIGENCE_ROUTES, ANALYTICS_ROUTES, INTEGRATION_CONTROL_ROUTES, ROLE_PERMISSIONS, SHARED_ROUTES, TRADING_PRIVATE_ROUTES, roleHasPermission } from "../../../packages/api-contracts/src/index";
import { ACCOUNT, DECISION, build } from "../../support/contractHarness";

/** A valid value for each required query key: an account id, except the daily P&L range (v8: `from` and `to` are IST calendar dates, validated by the route). */
const SAMPLE: Readonly<Record<string, string>> = { from: "2026-11-01", to: "2026-11-30" };
const url = (p: string, req: readonly string[]): string => p.replace(/:id/g, DECISION) + (req.length ? `?${req.map((n) => `${n}=${SAMPLE[n] ?? ACCOUNT}`).join("&")}` : "");

describe("ADMIN cannot reach private trader routes", () => {
  it("every private TRADING and analytics route answers 404 NOT_FOUND to an ADMIN session, and the data layer is never called", async () => {
    const h = await build(), a = await h.admin();
    for (const e of [...TRADING_PRIVATE_ROUTES, ...ANALYTICS_ROUTES]) {
      const res = await h.call(e.method, url(e.path, e.query.required), a.token, e.method === "POST" ? { idempotencyKey: "key-0000001", reason: "a valid reason" } : undefined);
      expect(res.statusCode, `${e.method} ${e.path}`).toBe(404);
      const body = res.json() as Record<string, unknown>; expect(body["error"], e.path).toBe("NOT_FOUND"); expect(Object.keys(body).sort()).toEqual(["error", "message", "reasons"]); // not an approval-error body either
    }
    expect(h.seen).toEqual([]); // no private data function ran for the ADMIN
  });
  it("the same routes DO answer a TRADER (so the 404 is the role, not a broken route), and so does the integration control plane", async () => {
    const h = await build(), t = await h.trader();
    for (const e of [...TRADING_PRIVATE_ROUTES, ...INTEGRATION_CONTROL_ROUTES].filter((x) => x.method === "GET")) expect((await h.call("GET", url(e.path, e.query.required), t.token)).statusCode, e.path).toBe(200);
  });
  it("D25: the intelligence routes answer an ADMIN and refuse a TRADER with 404", async () => {
    const h = await build(), a = await h.admin(), t = await h.trader();
    for (const e of ADMIN_INTELLIGENCE_ROUTES.filter((x) => x.method === "GET" && !x.path.includes("/opportunities/candidates/"))) {
      expect((await h.call("GET", url(e.path, e.query.required), t.token)).statusCode, `TRADER ${e.path}`).toBe(404);
      expect((await h.call("GET", url(e.path, e.query.required), a.token)).statusCode, `ADMIN ${e.path}`).not.toBe(404);
    }
  });
  it("an ADMIN is not a super-trader in the mirror either: no private trading permission; shared + admin + intelligence", () => {
    for (const e of [...TRADING_PRIVATE_ROUTES, ...ANALYTICS_ROUTES]) expect(roleHasPermission("ADMIN", e.permission ?? "system:read"), e.id).toBe(false);
    for (const e of [...SHARED_ROUTES, ...ADMIN_INTELLIGENCE_ROUTES, ...INTEGRATION_CONTROL_ROUTES]) expect(roleHasPermission("ADMIN", e.permission ?? "signals:read"), e.id).toBe(true);
    expect(ROLE_PERMISSIONS.ADMIN.length).toBe(17); // shared 6 + admin 6 + intelligence 5
  });
  it("an ADMIN session still reads its own identity; a TRADER cannot use ADMIN-role routes", async () => {
    const h = await build(), a = await h.admin(), t = await h.trader();
    const me = (await h.call("GET", "/auth/me", a.token)).json() as { user: { role: string } }; expect(me.user.role).toBe("ADMIN");
    expect((await h.call("POST", "/admin/users", t.token, { email: "x@example.com", password: "another long password 1" })).statusCode).toBe(403);
  });
});
