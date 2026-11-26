import AxeBuilder from "@axe-core/playwright";
import { STUB, TRADER, expect, setTheme, signIn, test } from "./fixtures";

/**
 * D32 Historical signal intelligence through the REAL frontend and BFF (strict relay schemas, CSRF-protected writes) against the stub backend, which serves REAL service output captured in
 * e2e/fixtures/r5k.knowledge.json (a synthetic history, labelled FIXTURE). The second history is the same synthetic content labelled REAL only so the publish path can be exercised:
 * nothing here is a real channel, market data or the performance of any strategy.
 */
const who = (n: string) => ({ email: `${n}@example.test`, password: `${n}-pass-123` });
const seed = async (request: import("@playwright/test").APIRequestContext, email: string) => { await request.post(`${STUB}/__intel/seed?email=${encodeURIComponent(email)}`); };

test.describe("Historical signal intelligence (D32)", () => {
  test.beforeEach(async ({ request }) => { await request.post(`${STUB}/__reset`); });

  test("from replayed histories to a published model: a model needs a completed replay, fixture evidence never reaches the agents, a real-labelled model is published and withdrawn with reasons", async ({ page, request }) => {
    await signIn(page, who("intel1")); await page.goto("/quant/knowledge");
    await expect(page.getByRole("heading", { name: "Historical signal intelligence", level: 1 })).toBeVisible();
    await expect(page.getByText("No model is published: the research agents report historical evidence as unavailable.")).toBeVisible();
    await expect(page.getByText("No model yet. Build one from your replayed histories: nothing is learned until then.")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Quant sections" }).locator('[aria-current="page"]')).toHaveText("Historical learning");
    await seed(request, "intel1@example.test"); await page.reload();
    const form = page.getByRole("form", { name: "Build a model" }), build = form.getByRole("button", { name: "Build model" });
    await expect(build).toBeDisabled();
    // a history whose replay has not completed cannot be learned from: the refusal says so and nothing is stored
    await form.getByRole("checkbox", { name: /Labelled history/ }).check(); await form.getByLabel("Name for this model").fill("Too early"); await build.click();
    await expect(page.getByRole("alert").filter({ hasText: "has no completed replay yet" })).toBeVisible(); await expect(page.getByRole("table", { name: "Models" })).toHaveCount(0);
    // the fixture history: built, every setup short of evidence, and never publishable
    await form.getByRole("checkbox", { name: /Labelled history/ }).uncheck(); await form.getByRole("checkbox", { name: /Fixture history/ }).check(); await form.getByLabel("Name for this model").fill("Fixture model");
    const sent = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/api/session/quant/knowledge")); await build.click();
    expect(Object.keys((await sent).postDataJSON() as object).sort()).toEqual(["name", "setIds"]);
    await expect(page.getByTestId("kn-built")).toContainText('Built "Fixture model" from 18 scored signals.');
    const models = page.getByRole("table", { name: "Models" }); await expect(models.locator("tbody tr")).toHaveCount(1); await expect(models.locator("[data-provenance='FIXTURE']")).toBeVisible();
    await expect(models.locator("tbody tr").first()).toContainText("0 of 14");
    await page.getByRole("button", { name: "Open Fixture model" }).click(); const det = page.getByTestId("kn-detail");
    await expect(det.getByTestId("kn-not-real")).toContainText("Only a model built entirely from real channel histories can reach the research agents.");
    await expect(det.getByRole("button", { name: "Publish to research agents" })).toHaveCount(0);
    await expect(det).toContainText("training 10 · validation 4 · out-of-sample 4");
    // the tables are folded by default and open on request
    await det.locator("summary", { hasText: /Performance by channel, strategy and market regime/ }).click(); await expect(det.getByRole("table", { name: "Channel, strategy and regime" }).locator("tbody tr")).toHaveCount(6);
    await det.locator("summary", { hasText: /Channel fingerprints/ }).click(); await expect(det.getByRole("table", { name: "Channel fingerprints" })).toContainText("none clear");
    await det.locator("summary", { hasText: /Setups learned/ }).click(); await expect(det.getByRole("table", { name: "Setups" }).locator('[data-code="INSUFFICIENT_EVIDENCE"]')).toHaveCount(14);
    // the real-labelled history once its replay completed (the stub moves a replay one step per build request): publish needs a reason, then withdraw
    await form.getByRole("checkbox", { name: /Fixture history/ }).uncheck(); await form.getByLabel("Name for this model").fill("Labelled model");
    await form.getByRole("checkbox", { name: /Labelled history/ }).check(); await build.click(); await expect(page.getByTestId("kn-built")).toContainText('Built "Labelled model"');
    await page.getByRole("button", { name: "Open Labelled model" }).click(); const d2 = page.getByTestId("kn-detail");
    const pub = d2.getByRole("button", { name: "Publish to research agents" }); await expect(pub).toBeDisabled();
    await d2.getByLabel(/Your reason/).fill("Out-of-sample table reviewed."); const decided = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/publish")); await pub.click();
    expect((await decided).postDataJSON()).toEqual({ reason: "Out-of-sample table reviewed." });
    await expect(page.getByTestId("kn-live")).toContainText("Research agents cite Labelled model.");
    await expect(page.getByRole("table", { name: "Models" }).locator('[data-code="PUBLISHED"]')).toHaveCount(1);
    await d2.getByLabel(/Your reason/).fill("Pausing while the data is checked."); await d2.getByRole("button", { name: "Withdraw from research agents" }).click();
    await expect(page.getByText("No model is published: the research agents report historical evidence as unavailable.")).toBeVisible();
    await page.locator("summary", { hasText: /Publication history/ }).click(); await expect(page.getByRole("table", { name: "Publication history" }).locator("tbody tr")).toHaveCount(2);
  });

  test("a trader never reaches it: the page is not in their navigation and the routes answer 404", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/quant/knowledge");
    await expect(page.getByRole("heading", { name: "Historical signal intelligence", level: 1 })).toHaveCount(0);
    const r = await page.request.get("/api/session/quant/knowledge"); expect(r.status()).toBe(404);
  });

  for (const theme of ["light", "dark"] as const) test(`accessible with a model open (${theme})`, async ({ page, request }) => {
    await setTheme(page, theme); await signIn(page, who("intel2")); await seed(request, "intel2@example.test");
    await page.goto("/quant/knowledge"); const form = page.getByRole("form", { name: "Build a model" });
    await form.getByRole("checkbox", { name: /Fixture history/ }).check(); await form.getByLabel("Name for this model").fill("Fixture model"); await form.getByRole("button", { name: "Build model" }).click();
    await page.getByRole("button", { name: "Open Fixture model" }).click(); await page.locator("summary", { hasText: /Performance by channel/ }).click();
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running")); // the fold fades in: scan the settled page, not a frame of the animation
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze(); expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target.join(" ")} ${n.any[0]?.message ?? ""}`).join(" | ")}`)).toEqual([]);
  });
});
