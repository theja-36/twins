import AxeBuilder from "@axe-core/playwright";
import { expect, setTheme, signIn, test } from "./fixtures";

/**
 * R4-J Integration Hub: provider readiness and market-data verification through the REAL frontend and BFF (strict relay schemas, CSRF-protected write) against the stub backend, which serves the
 * REAL service output captured in e2e/fixtures/r4.sample.json. Its provider values are SYNTHETIC (offline fakes). Six widths, both themes, axe on the new sections.
 */
const WIDTHS = [1440, 1280, 1024, 820, 390, 320] as const;
const MDV = { email: "mdv1@example.test", password: "mdv1-pass-123" };

test.describe("Integration Hub: provider readiness (R4)", () => {
  test("every provider is listed with what has actually been proven; past evidence is labelled as past; credential NAMES only", async ({ page }) => {
    const bodies: string[] = []; page.on("response", async (r) => { if (r.url().includes("/api/session/integrations/")) bodies.push(await r.text().catch(() => "")); });
    await signIn(page, { email: "readiness1@example.test", password: "readiness1-pass-123" }); await page.goto("/integrations#details");
    const t = page.getByRole("table", { name: "Provider readiness" });
    await expect(t.locator("tbody tr")).toHaveCount(11);
    await expect(t.getByRole("row", { name: /Zerodha Kite Connect/ })).toContainText("Past evidence only (not current)");
    await expect(t.getByRole("row", { name: /Upstox/ })).toContainText("data flow never proven");
    await page.getByTestId("readiness-upstox").locator("summary").click();
    const up = page.getByTestId("readiness-upstox");
    await expect(up.getByRole("row", { name: /Index instrument keys/ })).toContainText("UNKNOWN");
    await expect(up.getByRole("row", { name: /Orders/ })).toContainText("DISABLED");
    await expect(up).toContainText("read 2026-11-15");
    const all = bodies.join("\n"); expect(all).toContain("access_token"); // a field NAME
    expect(all).not.toMatch(/upstox\.[0-9a-f]{32}\.token|kite_access_[0-9a-f]{16}|dhan_[0-9a-f]{16}|tws_[A-Za-z0-9_-]{20}/); // no credential value of the capture run
  });
  test("a user with recorded facts sees them: provider-reported evidence and the last verification verdict", async ({ page }) => {
    await signIn(page, MDV); await page.goto("/integrations#details");
    const t = page.getByRole("table", { name: "Provider readiness" });
    await expect(t.getByRole("row", { name: /Zerodha Kite Connect/ }).locator("[data-verdict]")).toHaveCount(1);
    await page.getByTestId("readiness-kite").locator("summary").click();
    await expect(page.getByTestId("readiness-kite").getByTestId("provider-evidence")).toContainText("plan: connect");
    // full-platform audit: what depends on the provider (agents, AI agents, pipelines, screens), as the server's map says; a provider with no map shows no panel
    const deps = page.getByTestId("readiness-kite").getByTestId("dependents-kite");
    await expect(deps).toContainText("options-risk-v1");
    await expect(deps).toContainText("Opportunity scanner (opportunity_queue)");
    await expect(deps.getByRole("link", { name: "/paper" })).toHaveAttribute("href", "/paper");
    await expect(deps).toContainText("a paper order cannot fill");
    await page.getByTestId("readiness-upstox").locator("summary").click();
    await expect(page.getByTestId("readiness-upstox").getByTestId("dependents-upstox")).toHaveCount(0);
  });
});

test.describe("Integration Hub: market data verification (R4)", () => {
  test("a user without a market-data connection is told what to do and offered nothing to run", async ({ page }) => {
    await signIn(page, { email: "readiness2@example.test", password: "readiness2-pass-123" }); await page.goto("/integrations#details");
    await expect(page.getByText(/no market-data connection with a stored credential/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Run verification" })).toHaveCount(0);
  });
  test("compare two providers: the CONFLICT shows both prices, the tolerance and no winner; the run is recorded in the history", async ({ page }) => {
    const posts: string[] = []; page.on("request", (r) => { if (r.method() === "POST" && r.url().includes("/market-data/checks")) posts.push(r.postData() ?? ""); });
    await signIn(page, MDV); await page.goto("/integrations#details");
    const sec = page.locator('section[aria-labelledby="ih-v"]');
    await sec.getByLabel("Instrument").selectOption("NSE:NIFTY BANK");
    await sec.getByRole("checkbox", { name: /My Kite/ }).check(); await sec.getByRole("checkbox", { name: /My Upstox/ }).check();
    await sec.getByRole("button", { name: "Run verification" }).click();
    const res = sec.getByTestId("market-check-result");
    await expect(res).toContainText("Neither is chosen");
    await expect(res.getByRole("table")).toContainText("24350.15"); await expect(res.getByRole("table")).toContainText("24600");
    await expect(res).toContainText("tolerance 50 bps");
    expect(JSON.parse(posts[0] ?? "{}")).toEqual({ instrument: "NSE:NIFTY BANK", instanceIds: ["77770000-0000-4000-8000-000000000001", "77770000-0000-4000-8000-000000000002"] });
    await expect(sec.getByRole("table", { name: "Recent market data verifications" }).locator("tbody tr")).toHaveCount(1);
  });
});

for (const width of WIDTHS) for (const theme of ["light", "dark"] as const) {
  test.describe(`Integration Hub R4 sections at ${width}px ${theme}`, () => {
    test.use({ viewport: { width, height: width < 500 ? 844 : 900 }, reducedMotion: "reduce" });
    test("no horizontal page scroll and no accessibility violations (readiness, an open provider, a verification result)", async ({ page }) => {
      await setTheme(page, theme); await signIn(page, MDV); await page.goto("/integrations#details"); await page.waitForLoadState("networkidle");
      await expect(page.getByRole("table", { name: "Provider readiness" })).toBeVisible();
      for (const step of ["readiness", "details", "result"] as const) {
        if (step === "details") await page.getByTestId("readiness-kite").locator("summary").click();
        if (step === "result") { const sec = page.locator('section[aria-labelledby="ih-v"]'); await sec.getByRole("checkbox", { name: /My Kite/ }).check(); await sec.getByRole("button", { name: "Run verification" }).click(); await expect(sec.getByTestId("market-check-result")).toBeVisible(); }
        const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
        expect(o.sw, `${step}: page scroll width ${o.sw} > viewport ${o.iw}`).toBeLessThanOrEqual(o.iw);
        const r = await new AxeBuilder({ page }).include('section[aria-labelledby="ih-r"]').include('section[aria-labelledby="ih-v"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        expect(r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`), step).toEqual([]);
      }
    });
  });
}
