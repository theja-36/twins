import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { ADMIN, TRADER, expect, signIn, test } from "./fixtures";

const SHOTS = process.env["CAPTURE_DIR"];
const shot = async (page: Page, name: string): Promise<void> => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
const a11y = async (page: Page): Promise<void> => { await page.emulateMedia({ reducedMotion: "reduce" }); await page.waitForLoadState("networkidle"); const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze(); expect(r.violations.map((x) => `${x.id}: ${x.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]); };

test.describe("Data providers", () => {
  test("an administrator sees every provider with a truthful label (D25: a platform list): FIXTURE is never LIVE, missing credentials are named, values are never shown", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/providers"); await expect(page.getByRole("heading", { name: "Data providers", level: 1 })).toBeVisible();
    const t = page.getByRole("table", { name: "Data providers" }); await expect(t.locator("tbody tr")).toHaveCount(4);
    const row = (n: string) => t.locator("tr", { hasText: n });
    await expect(row("Kite Connect").locator(".badge", { hasText: "FIXTURE" })).toBeVisible(); await expect(row("Kite Connect").locator(".badge", { hasText: "LIVE" })).toHaveCount(0); await expect(row("GDELT").locator(".badge", { hasText: "LIVE" })).toBeVisible();
    await expect(row("NSE holiday").locator(".badge", { hasText: "DELAYED" })).toBeVisible(); await expect(row("FRED").locator(".badge", { hasText: "UNAVAILABLE" })).toBeVisible(); await expect(row("FRED")).toContainText("missing"); await expect(row("FRED")).toContainText("Not configured");
    await expect(page.getByTestId("provider-counts")).toContainText("FIXTURE"); await a11y(page); await shot(page, "10-providers");
    await page.getByRole("button", { name: /Show details for Zerodha Kite Connect/ }).click(); const d = page.getByTestId("provider-detail");
    await expect(d).toContainText("TWINS_KITE_API_KEY"); await expect(d).toContainText("values are never shown"); await expect(d).toContainText("no stock-level quotes"); await expect(d).toContainText("a real response was seen"); await expect(d).toContainText("DEMO-SYNTHETIC-FIXTURE"); await expect(d).toContainText("never labelled LIVE");
    const rt = d.getByTestId("runtime-status"); await expect(rt).toContainText("Degraded"); await expect(rt).toContainText("RATE_LIMITED"); await expect(rt).toContainText("5629 instruments"); await expect(rt).toContainText("stale_quote");
    const q = d.getByTestId("latest-quote"); await expect(q).toContainText("24512.35"); await expect(q).toContainText("Exchange (source) time"); await expect(q).toContainText("Ingested at"); await expect(q.locator(".badge", { hasText: "FIXTURE" })).toBeVisible(); await expect(d.getByTestId("quote-fields")).toContainText("Not provided: avg_volume, open_interest, bid_depth, ask_depth");
    await shot(page, "10-1-kite-detail");
    const html = await page.locator("main").innerHTML(); expect(html).not.toMatch(/apiKeyValue|SECRET-VALUE|Bearer|tws_/); // credential NAMES are shown, never values await a11y(page); await shot(page, "10-provider-detail");
  });
  test("an administrator can read it too (shared data), and it is read-only", async ({ page, request }) => {
    await signIn(page, ADMIN); await page.goto("/providers"); await expect(page.getByRole("table", { name: "Data providers" })).toBeVisible(); await expect(page.locator("main").getByRole("button", { name: /^(approve|reject|execute|connect now|log ?in|authori[sz]e)/i })).toHaveCount(0);
    const r = await page.request.post("/api/session/data-providers", { headers: { origin: new URL(page.url()).origin }, data: {} }); expect([403, 404, 405]).toContain(r.status()); void request;
  });
  test("the relay refuses queries and answers only to an administrator's session (D25/D33: provider status is administrator intelligence)", async ({ page, request, baseURL }) => {
    expect((await request.get(`${baseURL}/api/session/data-providers`)).status()).toBe(401);
    await signIn(page, TRADER); expect((await page.request.get("/api/session/data-providers")).status()).toBe(404);
    await page.context().clearCookies(); await signIn(page, ADMIN); expect((await page.request.get("/api/session/data-providers")).status()).toBe(200); expect((await page.request.get("/api/session/data-providers?x=1")).status()).toBe(422);
  });
});

test.describe("Data providers: phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("fits a phone without sideways scroll or accessibility violations", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/providers"); await expect(page.getByRole("table", { name: "Data providers" })).toBeVisible();
    const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o.sw).toBeLessThanOrEqual(o.iw); await a11y(page); await shot(page, "10-providers-phone");
    await page.getByRole("button", { name: /Show details for GDELT/ }).click(); await expect(page.getByTestId("provider-detail")).toBeVisible(); const o2 = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o2.sw).toBeLessThanOrEqual(o2.iw); await a11y(page); await shot(page, "10-provider-detail-phone");
  });
});
