import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, type Page } from "@playwright/test";

/** The stub backend and the web origin of this run. The defaults are the ports in playwright.config.ts; a run on other ports (so it never touches another run's harness) sets E2E_STUB_URL and E2E_WEB_ORIGIN. */
export const STUB = process.env["E2E_STUB_URL"] ?? "http://127.0.0.1:4010";
export const WEB_ORIGIN = process.env["E2E_WEB_ORIGIN"] ?? "http://127.0.0.1:3100";
/**
 * Opens every folded disclosure on the page ("About this page", "More info", a note's "More", a folded "Not available" section, "About these figures"), as a
 * person would by clicking them, so a test can check that secondary information is still on the page and one click away.
 */
export async function openDetails(page: Page): Promise<void> {
  // wait until the screen has its data (no loading placeholder), so disclosures rendered with the data are opened too
  await page.waitForLoadState("networkidle"); await expect(page.locator("main [aria-busy='true']")).toHaveCount(0);
  await page.locator("main details:not([open])").evaluateAll((els) => { for (const d of els) (d as HTMLDetailsElement).open = true; });
}
export const TRADER = { email: "trader@example.test", password: "trader-pass-123" };
export const ADMIN = { email: "admin@example.test", password: "admin-pass-123" };
/** Stub users whose screens are populated: the seeded quantitative-intelligence trader and an Integration Hub trader. Used read-only by the visual and accessibility sweep. */
export const INTEL = { email: "intel2@example.test", password: "intel2-pass-123" };
export const HUB = { email: "hub1@example.test", password: "hub1-pass-123" };
let n = 0;
/**
 * Every test gets its own client address (the BFF throttles sign-in per source for ten minutes), so tests never throttle each other. The addresses come from the IPv6 documentation
 * range and never repeat within a run: the earlier 250 IPv4 addresses wrapped around inside the ten-minute window once the suite ran in two themes, and collided with the fixed
 * 198.51.100.2xx addresses that the throttle and cross-account tests use on purpose.
 */
export const test = base.extend({
  context: async ({ browser }, use) => { n += 1; const c = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": `2001:db8::${(process.pid % 65536).toString(16)}:${(n % 65536).toString(16)}` } }); await use(c); await c.close(); },
  page: async ({ context }, use) => { await use(await context.newPage()); },
});
export { expect };
/**
 * Signs in as the stub would let that person: an ADMINISTRATOR with e-mail and password; a TRADER with Admin ID + Trader ID + Access Code (D43/D47: traders have no password sign-in). The trader's three
 * values come from the stub's test-only /__creds (seeded SYNTHETIC values), exactly as the trader would read them in the approval e-mail.
 */
export async function signIn(page: Page, who: { email: string; password: string }): Promise<void> {
  const c = (await (await page.request.get(`${STUB}/__creds?email=${encodeURIComponent(who.email)}`)).json()) as { role: string | null; adminId?: string; traderId?: string; accessCode?: string | null };
  if (c.role === "TRADER" && c.adminId && c.traderId && c.accessCode) {
    await page.goto("/login?as=trader"); await page.getByLabel("Admin ID").fill(c.adminId); await page.getByLabel("Trader ID", { exact: true }).fill(c.traderId); await page.getByLabel("Access Code").fill(c.accessCode);
  } else { await page.goto("/login?as=admin"); await page.getByLabel("Email").fill(who.email); await page.getByLabel("Password").fill(who.password); }
  await page.getByRole("button", { name: "Sign in" }).click(); await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}
/** Design v6: an administrator's sidebar groups are an accordion (one open at a time). Opens the named group, if it is folded, so its destinations can be used. */
export async function openRailGroup(page: Page, group: string): Promise<void> {
  const b = page.getByRole("complementary", { name: "Primary" }).getByRole("button", { name: group, exact: true });
  if ((await b.count()) > 0 && (await b.getAttribute("aria-expanded")) === "false") await b.click();
}
/** The theme a page opens in (26 Nov 2026: light by default, dark by choice). The choice lives in the `twins_theme` cookie, which the server reads, exactly as the top-bar switch leaves it. */
export async function setTheme(page: Page, theme: "light" | "dark"): Promise<void> { await page.context().addCookies([{ name: "twins_theme", value: theme, url: WEB_ORIGIN }]); }
/**
 * Waits until every FINITE animation on the page has finished, so axe measures the settled colours in the DEFAULT motion setting. A fold or a page fades in from opacity 0 over 0.2 s
 * (desk.css `fade-in`, `page-in`); axe caught mid-fade reads a transient contrast that no reader sees once it settles. A spinner or a loading skeleton loops forever and is ignored.
 * (27 Nov 2026: replaces `emulateMedia({ reducedMotion: "reduce" })` in the specs written for Phase 5–7, which measured the reduced-motion presentation instead of the default one.)
 */
export async function settled(page: Page): Promise<void> {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getComputedTiming().iterations === Infinity), undefined, { timeout: 5_000 });
}
/** The WCAG tags every axe run in this suite checks (WCAG 2.2 AA, colour contrast included). */
export const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/**
 * FE-11/FE-12 (Phase C): axe on the settled page (or on one region of it) plus the sideways-scroll check, as one helper. Returns nothing; fails the test with the rule ids and targets.
 * Waits for the data (no loading placeholder) and for finite animations to finish, so the colours measured are the ones a reader sees.
 */
export async function expectAccessible(page: Page, include?: string): Promise<void> {
  await page.waitForLoadState("networkidle"); await expect(page.locator("main [aria-busy='true']")).toHaveCount(0); await settled(page);
  const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o.sw, "the page must not scroll sideways").toBeLessThanOrEqual(o.iw);
  const b = new AxeBuilder({ page }).withTags(WCAG_TAGS), r = await (include ? b.include(include) : b).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 4).map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
}
/** The two widths and two themes the per-screen accessibility checks run in (phone and laptop, light and dark). */
export const A11Y_MATRIX = [{ theme: "light", width: 390 }, { theme: "light", width: 1280 }, { theme: "dark", width: 390 }, { theme: "dark", width: 1280 }] as const;
