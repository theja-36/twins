import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { ADMIN, STUB, expect, signIn, test, TRADER } from "./fixtures";

const who = (n: string) => ({ email: `${n}@example.test`, password: `${n}-pass-123` });
const a11y = async (page: Page): Promise<void> => { await page.emulateMedia({ reducedMotion: "reduce" }); await page.waitForLoadState("networkidle"); const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze(); expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]); };
const open = async (page: Page, source: string, connection: string): Promise<void> => { await page.goto("/integrations#news"); await page.getByRole("button", { name: `Details of ${source}` }).click(); await page.getByRole("button", { name: `Open ${connection}` }).click(); await expect(page.getByTestId("source-connection")).toBeVisible(); };
const news = async (page: Page): Promise<Array<{ user: string; method: string; path: string; bodyKeys: string[] }>> => ((await (await page.request.get(`${STUB}/__approvals`)).json()) as { news: Array<{ user: string; method: string; path: string; bodyKeys: string[] }> }).news;

test.describe("Source Manager (Stage 10.4)", () => {
  test("the catalogue is honest: UNKNOWN is not approved, a licence-required source cannot be connected, and filters and search work", async ({ page }) => {
    await signIn(page, who("news1")); await page.goto("/integrations#news"); const t = page.getByRole("table", { name: "Source catalogue" }); await expect(t).toBeVisible();
    await expect(t.getByText("Licence UNKNOWN: not approved").first()).toBeVisible(); await expect(t.getByText("Licence required: none held")).toBeVisible(); await expect(t.getByText("Not collectable here")).toHaveCount(1);
    await page.getByLabel("Category").selectOption("NEWS_AGENCY"); await expect(t.locator("tbody tr")).toHaveCount(1); await page.getByLabel("Category").selectOption(""); await page.getByLabel("Search sources", { exact: true }).fill("apify"); await expect(t.locator("tbody tr")).toHaveCount(1); await page.getByLabel("Search sources", { exact: true }).fill("");
    await page.getByRole("button", { name: "Details of Reuters" }).click(); const d = page.getByTestId("source-detail"); await expect(d).toContainText(/licence required/i); await expect(d.getByRole("button", { name: /^Connect/ })).toHaveCount(0); await expect(d).toContainText(/not collectable/i);
  });
  test("licence flow end to end: blocked until an administrator approves, then the collection runs and shows counts, provenance and rejection reasons; a trader cannot decide", async ({ page, browser }) => {
    await signIn(page, who("news1")); await open(page, "RSS / Atom feed (your own)", "My feed"); const panel = page.getByTestId("source-connection");
    await panel.getByRole("button", { name: "Collect now" }).click(); await expect(panel.getByTestId("news-done")).toContainText(/blocked/i); await expect(panel.getByText("Blocked: the licence for this source is not approved.").first()).toBeVisible();
    await panel.getByRole("button", { name: "Request licence approval" }).click(); await expect(panel.getByRole("table", { name: "Approvals" })).toContainText(/pending/i);
    { const tc = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.249" } }), tp = await tc.newPage(); await signIn(tp, TRADER); const th = { origin: new URL(tp.url()).origin, "x-csrf-token": (await tc.cookies()).find((c) => c.name === "twins_csrf")?.value ?? "" };
      expect([403, 404]).toContain((await tp.request.post("/api/session/admin/news-approvals/7777aaaa-0000-4000-8000-000000000001/decide", { headers: th, data: { decision: "APPROVED" } })).status()); expect([403, 404]).toContain((await tp.request.get("/api/session/admin/news-approvals")).status()); await tc.close(); } // a trader cannot decide
    const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.249" } }), ap = await ctx.newPage(); await signIn(ap, ADMIN); await ap.goto("/admin/news-approvals"); const t = ap.getByRole("table", { name: "Pending approval requests" }); await expect(t).toContainText("rss-generic"); await expect(t).toContainText("77777770"); await a11y(ap);
    await ap.getByLabel("Note (recorded with the decision)").fill("terms reviewed"); await t.getByRole("button", { name: "Approve rss-generic" }).click(); await expect(ap.getByRole("button", { name: "Approve rss-generic" })).toHaveCount(0); await ctx.close();
    await panel.getByRole("button", { name: "Collect now" }).click(); await expect(panel.getByTestId("news-done")).toContainText(/partial/i); await expect(panel.getByRole("table", { name: "Collection runs" })).toContainText("5 fetched · 2 new · 1 duplicate · 2 rejected"); await expect(panel.getByRole("table", { name: "Ingestion errors" })).toContainText("No publication time (never guessed)");
    await expect(panel.getByRole("table", { name: "Approvals" })).toContainText(/approved/i); await a11y(page);
    await panel.getByRole("button", { name: /Revoke approval rss-generic/ }).click(); await expect(panel.getByRole("table", { name: "Approvals" })).toContainText(/revoked/i);
    expect((await news(page)).filter((c) => c.user === "news1@example.test" && c.path.endsWith("/collect")).every((c) => c.bodyKeys.join() === "idempotencyKey")).toBe(true);
  });
  test("Apify: nothing can be collected until an administrator approves the actor with its caps; invalid JSON never reaches the backend; no token or secret field is in the page", async ({ page, browser }) => {
    await signIn(page, who("news2")); await open(page, "Apify actors (approved only)", "My Apify"); const panel = page.getByTestId("source-connection"), form = panel.getByTestId("actor-request-form");
    await expect(panel.getByRole("button", { name: "Collect now" })).toBeDisabled(); await expect(page.locator('input[type="password"]')).toHaveCount(0);
    const before = (await news(page)).length; await form.getByLabel(/^Actor/).fill("someuser~news-scraper"); await form.getByLabel(/Frozen input/).fill("{oops"); await form.getByRole("button", { name: "Request approval" }).click(); await expect(form.getByText("The input must be valid JSON.")).toBeVisible(); expect((await news(page)).length).toBe(before);
    await form.getByLabel(/Frozen input/).fill('{"startUrls":[{"url":"https://news.example.org"}]}'); await form.getByRole("button", { name: "Request approval" }).click(); await expect(panel.getByRole("table", { name: "Approvals" })).toContainText("someuser~news-scraper");
    const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.248" } }), ap = await ctx.newPage(); await signIn(ap, ADMIN); await ap.goto("/admin/news-approvals"); const t = ap.getByRole("table", { name: "Pending approval requests" }); await expect(t).toContainText("cap $0.5000 per run"); await expect(t).toContainText("news.example.org");
    await t.getByRole("button", { name: "Approve someuser~news-scraper" }).click(); await expect(ap.getByRole("button", { name: "Approve someuser~news-scraper" })).toHaveCount(0); await ctx.close();
    await page.reload(); await page.getByRole("button", { name: "Details of Apify actors (approved only)" }).click(); await page.getByRole("button", { name: "Open My Apify" }).click(); const p2 = page.getByTestId("source-connection");
    await p2.getByLabel("Approved actor").selectOption("someuser~news-scraper"); await p2.getByRole("button", { name: "Collect now" }).click(); await expect(p2.getByTestId("news-done")).toContainText(/partial/i); await expect(p2.getByRole("table", { name: "Collection runs" })).toContainText("provider-reported not reported");
  });
  test("a trader has no Source Manager (404 on its routes, D25) and no approval screen; an administrator has both", async ({ page }) => {
    await signIn(page, TRADER); expect((await page.request.get("/api/session/news/sources")).status()).toBe(404); await page.context().clearCookies(); await signIn(page, ADMIN); expect((await page.request.get("/api/session/news/sources")).status()).toBe(200); await page.goto("/admin/news-approvals"); await expect(page.getByRole("heading", { name: "News source approvals", level: 1 })).toBeVisible();
  });
});

test.describe("Source Manager: phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("the catalogue, detail and connection panel fit a phone without sideways scroll or accessibility violations", async ({ page }) => {
    await signIn(page, who("news1")); await open(page, "RSS / Atom feed (your own)", "My feed"); const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o.sw).toBeLessThanOrEqual(o.iw); await a11y(page);
  });
});
