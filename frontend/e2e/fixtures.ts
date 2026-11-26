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
/** Every test gets its own client address (the BFF throttles per source), so tests never throttle each other. */
export const test = base.extend({
  context: async ({ browser }, use) => { n += 1; const c = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": `198.51.100.${(n % 250) + 1}` } }); await use(c); await c.close(); },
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
/** The interface is light only since 22 Nov 2026 (no dark theme). Kept so the sweeps still name their theme; storing "light" changes nothing. */
export async function setTheme(page: Page, theme: "light"): Promise<void> { await page.addInitScript((t) => { try { localStorage.setItem("twins-theme", t); } catch { /* storage blocked */ } }, theme); }
