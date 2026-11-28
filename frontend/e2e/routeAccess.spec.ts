import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ADMIN, TRADER, expect, setTheme, signIn, test } from "./fixtures";

/**
 * Every screen, as a TRADER and as an ADMIN, in the light and the dark theme (27 Nov 2026 acceptance audit, promoted from the audit's sweep). For each visit:
 * - the role gate is exactly the access table (`fixtures/routeAccess.json`): the screen opens for the role it is meant for, and the other role is refused or redirected;
 * - the chosen theme is applied;
 * - the page does not scroll sideways at 1280 px;
 * - NO console error, page error or failed relay call occurs.
 * The audit found two console errors this way: the missing app icon (D-6) and a trader-opened playbook page the API refused (D-5).
 */
const TABLE = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/routeAccess.json"), "utf8")) as { ids: Record<string, string>; routes: Record<string, { TRADER: boolean; ADMIN: boolean }> };
const routes = Object.keys(TABLE.routes);
const same = (route: string, path: string): boolean => new RegExp(`^${route.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace("\\[id\\]", "[^/]+")}$`).test(path);

for (const theme of ["light", "dark"] as const) for (const [role, who] of [["TRADER", TRADER], ["ADMIN", ADMIN]] as const) {
  test(`${theme} ${role}: every screen opens or is refused exactly as the access table says, with no console error`, async ({ page }) => {
    test.setTimeout(300_000);
    const problems: string[] = []; let at = "";
    page.on("console", (m) => { if (m.type() === "error") problems.push(`${at}: console: ${m.text().slice(0, 160)}`); });
    page.on("pageerror", (e) => problems.push(`${at}: pageerror: ${String(e).slice(0, 160)}`));
    page.on("response", (r) => { const u = new URL(r.url()); if (u.pathname.startsWith("/api/") && r.status() >= 400) problems.push(`${at}: ${r.status()} ${u.pathname}`); });
    await setTheme(page, theme); await signIn(page, who);
    const wrong: string[] = [];
    for (const route of routes) {
      at = route; const path = route.replace("[id]", TABLE.ids[route] ?? "x");
      await page.goto(path); await page.waitForLoadState("networkidle");
      const refused = (await page.getByRole("heading", { name: /^Not available to (you|administrators)$/ }).count()) > 0;
      const opened = !refused && same(route, new URL(page.url()).pathname);
      if (opened !== TABLE.routes[route]![role]) wrong.push(`${route}: expected ${TABLE.routes[route]![role] ? "to open" : "to be refused"}, ${refused ? "was refused" : opened ? "opened" : `went to ${new URL(page.url()).pathname}`}`);
      expect(await page.evaluate(() => document.documentElement.dataset["theme"]), route).toBe(theme);
      const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
      expect(o.sw, `${route}: page scroll width ${o.sw} > viewport ${o.iw}`).toBeLessThanOrEqual(o.iw);
    }
    expect(wrong).toEqual([]);
    expect(problems).toEqual([]);
  });
}
