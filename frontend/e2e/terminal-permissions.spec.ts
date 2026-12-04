import { ADMIN, TRADER, expect, test } from "./fixtures";
import { ACCESS, BLOCKED_HEADING, DETAIL_ROUTES, FRAME, LIST_ROUTES, REGISTERED_PATHS, type Role, mayOpen, pathOf, signInTerminal, stubLog } from "./terminal";

/**
 * Terminal interface, permissions (final rebuild, Dec 2026). Each role is tested on its own, in the terminal interface (`twins_ui=terminal`):
 * - every route registered in src/nav/registry.ts SCREENS (and the four detail routes) opens inside the terminal frame with a page heading when the access table allows it;
 * - a refused route shows the explanation panel inside the frame and makes NO data request: the browser sends no /api/session/... request, and the stub receives nothing but the
 *   server's own session check (/auth/...);
 * - the sidebar lists only the role's own areas (ADMIN: Operate, Manage; TRADER: Trade, Account) and every link in it is a route the role may open;
 * - the two roles' data never mix: a trader's browser never receives a successful answer from an administrator route, an administrator's never from a trader's private route.
 * The access table is e2e/fixtures/routeAccess.json (kept equal to the registry's canView by src/nav/registry.test.ts).
 */
const WHO: Record<Role, { email: string; password: string }> = { ADMIN, TRADER };
/** Backend routes private to a trading account (the stub answers 404 to an ADMIN; the real API does the same). */
const TRADER_PRIVATE = [/^\/accounts$/, /^\/approvals$/, /^\/decisions/, /^\/portfolio$/, /^\/capital\//, /^\/risk\//, /^\/execution\//, /^\/analytics\//, /^\/counterfactuals$/, /^\/inbox/, /^\/signals$/, /^\/trader\//];
const foreign: Record<Role, (backendPath: string) => boolean> = {
  TRADER: (p) => p.startsWith("/admin/"),
  ADMIN: (p) => TRADER_PRIVATE.some((re) => re.test(p)),
};
const SIDEBAR_GROUPS: Record<Role, string[]> = { ADMIN: ["Operate", "Manage"], TRADER: ["Trade", "Account"] };

test("every route registered in the navigation registry has an access-table row (so the sweep below covers all of them)", () => {
  expect(REGISTERED_PATHS.length).toBeGreaterThan(30);
  expect(REGISTERED_PATHS.filter((p) => !(p in ACCESS.routes))).toEqual([]);
  for (const d of DETAIL_ROUTES) expect(ACCESS.routes[d], d).toBeTruthy();
});

for (const role of ["ADMIN", "TRADER"] as const) {
  test.describe(`${role} in the terminal interface`, () => {
    test(`${role}: every registered route opens in the terminal frame or is refused without a data request; no data of the other role reaches the browser`, async ({ page }) => {
      test.setTimeout(420_000);
      const sessionReqs: string[] = [], leaks: string[] = [];
      page.on("request", (r) => { const u = new URL(r.url()); if (u.pathname.startsWith("/api/session/")) sessionReqs.push(`${r.method()} ${u.pathname}`); });
      page.on("response", (r) => { const u = new URL(r.url()); if (!u.pathname.startsWith("/api/session/")) return; const p = u.pathname.slice("/api/session".length); if (r.status() < 300 && foreign[role](p)) leaks.push(`${r.status()} ${u.pathname}`); });
      await signInTerminal(page, WHO[role]);
      const wrong: string[] = [];
      for (const route of LIST_ROUTES) {
        const path = pathOf(route);
        if (mayOpen(role, route)) {
          await page.goto(path); await page.waitForLoadState("networkidle");
          if (new URL(page.url()).pathname !== path) { wrong.push(`${route}: expected to open, went to ${new URL(page.url()).pathname}`); continue; }
          if ((await page.getByRole("heading", { name: BLOCKED_HEADING }).count()) > 0) { wrong.push(`${route}: expected to open, was refused`); continue; }
          if (!(await page.locator(FRAME).isVisible())) wrong.push(`${route}: not rendered in the terminal frame`);
          if (!(await page.locator("main h1").first().isVisible())) wrong.push(`${route}: no page heading (h1) in main`);
          continue;
        }
        // ADMIN on "/" (a trader's Overview) is sent to the administrator's landing page instead of a panel (registry landingFor); nothing of "/" is rendered.
        if (role === "ADMIN" && route === "/") {
          await page.goto("/"); await page.waitForLoadState("networkidle");
          if (new URL(page.url()).pathname !== "/admin/system") wrong.push(`/: expected the redirect to /admin/system, got ${new URL(page.url()).pathname}`);
          continue;
        }
        // A refused route: start from a blank page so no request of the previous screen can be counted, then watch both the browser and the stub.
        await page.goto("about:blank"); sessionReqs.length = 0; const before = (await stubLog(page)).length;
        await page.goto(path); await page.waitForLoadState("networkidle");
        if ((await page.getByRole("heading", { name: BLOCKED_HEADING }).count()) === 0) { wrong.push(`${route}: expected to be refused, ${new URL(page.url()).pathname === path ? "it opened" : `went to ${new URL(page.url()).pathname}`}`); continue; }
        if (!(await page.locator(FRAME).isVisible())) wrong.push(`${route}: the refusal is not shown inside the terminal frame`);
        if (sessionReqs.length) wrong.push(`${route}: refused but the browser requested ${sessionReqs.join(", ")}`);
        const reached = (await stubLog(page)).slice(before).filter((e) => !e.path.startsWith("/auth/")).map((e) => `${e.method} ${e.path}`);
        if (reached.length) wrong.push(`${route}: refused but the backend was asked for ${reached.join(", ")}`);
      }
      expect(wrong, "route-by-route problems").toEqual([]);
      expect(leaks, `a ${role} must never receive the other role's data`).toEqual([]);
    });

    test(`${role}: the four detail routes open or are refused exactly as the access table says`, async ({ page }) => {
      test.setTimeout(120_000);
      const sessionReqs: string[] = [];
      page.on("request", (r) => { const u = new URL(r.url()); if (u.pathname.startsWith("/api/session/")) sessionReqs.push(`${r.method()} ${u.pathname}`); });
      await signInTerminal(page, WHO[role]);
      for (const route of DETAIL_ROUTES) {
        const path = pathOf(route);
        await page.goto("about:blank"); sessionReqs.length = 0; const before = (await stubLog(page)).length;
        await page.goto(path); await page.waitForLoadState("networkidle");
        await expect(page.locator(FRAME), route).toBeVisible();
        expect(new URL(page.url()).pathname, route).toBe(path);
        if (mayOpen(role, route)) {
          await expect(page.getByRole("heading", { name: BLOCKED_HEADING }), route).toHaveCount(0);
          await expect(page.locator("main h1").first(), `${route}: page heading`).toBeVisible();
          expect(sessionReqs.length, `${route}: an opened detail loads its record`).toBeGreaterThan(0);
        } else {
          await expect(page.getByRole("heading", { name: BLOCKED_HEADING }), route).toBeVisible();
          expect(sessionReqs, `${route}: refused, so no data request`).toEqual([]);
          expect((await stubLog(page)).slice(before).filter((e) => !e.path.startsWith("/auth/")).map((e) => `${e.method} ${e.path}`), `${route}: nothing reached the backend`).toEqual([]);
        }
      }
    });

    test(`${role}: the sidebar shows only the role's own areas, each one a route the role may open`, async ({ page }) => {
      await signInTerminal(page, WHO[role]);
      // the landing page and a refused page carry the same navigation
      const refused = role === "ADMIN" ? "/paper" : "/admin/system";
      for (const path of [role === "ADMIN" ? "/admin/operations" : "/", refused]) {
        await page.goto(path); await page.waitForLoadState("networkidle");
        const side = page.locator('aside[aria-label="Primary"]');
        await expect(side.locator(".ds-nav-label")).toHaveText(SIDEBAR_GROUPS[role]);
        const hrefs = await side.locator(".ds-nav a").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
        expect(hrefs.length, path).toBeGreaterThan(role === "ADMIN" ? 6 : 4);
        expect(hrefs.filter((h) => !mayOpen(role, h)), `${path}: sidebar links the ${role} may not open`).toEqual([]);
        await expect(side.locator(".ds-brand-role")).toHaveText(role === "ADMIN" ? "Admin" : "Trader");
      }
    });
  });
}
