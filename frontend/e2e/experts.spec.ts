import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { ADMIN, expect, signIn, test, TRADER } from "./fixtures";
import { hubCreate, hubEnable, hubStore, hubTest, reveal } from "./hub";

const who = (n: string) => ({ email: `${n}@example.test`, password: `${n}-pass-123` });
const a11y = async (page: Page): Promise<void> => { await page.emulateMedia({ reducedMotion: "reduce" }); await page.waitForLoadState("networkidle"); const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze(); expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]); };
const centre = (page: Page) => page.getByTestId("expert-centre");
const csrf = async (page: Page) => ({ origin: new URL(page.url()).origin, "x-csrf-token": (await page.context().cookies()).find((c) => c.name === "twins_csrf")?.value ?? "" });

test.describe.serial("Integration Expert Centre (Stage 10.7)", () => {
  test("the catalogue shows specialists honestly; the evidence preview shows real records with missing information labelled; before the diagnosis task is routed, a diagnosis is refused with the router's reason", async ({ page }) => {
    await signIn(page, who("exp1")); await page.goto("/integrations#expert"); const c = centre(page); const t = c.getByRole("table", { name: "Expert agents" });
    await expect(t).toContainText("TWINS has no Upstox adapter"); await expect(t.getByRole("button", { name: "Select Upstox Expert" })).toBeDisabled(); await expect(c.getByTestId("expert-route")).toContainText("not routed");
    await t.getByRole("button", { name: "Select Kite Expert" }).click(); const w = c.getByTestId("expert-workspace"); await w.getByRole("button", { name: "Preview evidence" }).click(); await expect(w.getByTestId("expert-preview")).toContainText("MISSING: NO_CONNECTION");
    await w.getByRole("button", { name: "Run diagnosis" }).click(); await expect(w.getByTestId("expert-reason")).toContainText("not routed the diagnosis task"); await expect(w.getByTestId("expert-diagnosis")).toHaveCount(0); await a11y(page);
  });
  test("an administrator can switch a specialist off (and it then refuses) and on again, and reviews the read-only tool allow-list", async ({ page, browser }) => {
    await signIn(page, ADMIN); await page.goto("/admin/experts"); await expect(page.getByRole("heading", { name: "Integration experts", level: 1 })).toBeVisible(); await expect(page.getByRole("table", { name: "Expert tool allow-list" })).toContainText("get_connection_status");
    await page.getByRole("table", { name: "Admin expert agents" }).getByRole("button", { name: "Disable Kite Expert" }).click(); await expect(page.getByTestId("admin-experts-done")).toContainText("Kite Expert disabled"); await a11y(page);
    const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.211" } }), tp = await ctx.newPage(); await signIn(tp, who("exp1")); await tp.goto("/integrations#expert"); await expect(centre(tp).getByRole("table", { name: "Expert agents" }).getByRole("button", { name: "Select Kite Expert" })).toBeDisabled();
    const h = await csrf(tp); const r = await tp.request.post("/api/session/experts/diagnose", { headers: h, data: { agentId: "kite-expert", question: "why failing?", idempotencyKey: "idem-0123456789x" } }); expect(r.status()).toBe(409); await ctx.close();
    await page.getByRole("table", { name: "Admin expert agents" }).getByRole("button", { name: "Enable Kite Expert" }).click(); await expect(page.getByTestId("admin-experts-done")).toContainText("Kite Expert enabled");
  });
  test("with an approved model routed for diagnosis and the trader's own enabled AI connection, a diagnosis completes: structured AI-DERIVED result, steps, evidence and provenance; it appears in history", async ({ page, browser }) => {
    await signIn(page, who("exp1")); await hubCreate(page, "OpenRouter", "Expert AI"); await hubStore(page, /API key/, `sk-good-${"c".repeat(30)}`); await hubTest(page); await expect(page.getByTestId("integration-detail")).toContainText(/Connected|Authenticated/i);
    await hubEnable(page); await reveal(page, "provider-tools"); await page.getByTestId("ai-provider-panel").getByRole("button", { name: "Refresh model catalogue" }).click(); await expect(page.getByTestId("ai-refresh-done")).toBeVisible();
    const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.212" } }), ap = await ctx.newPage(); await signIn(ap, ADMIN); await ap.goto("/admin/ai");
    await ap.getByRole("tab", { name: "Models" }).click(); await ap.getByRole("button", { name: "All", exact: true }).click(); const mc = ap.getByTestId("model-card-test/model-a"); // D49: the AI gateway's model cards (the platform owner approves)
    const appr = mc.getByRole("button", { name: "Approve test/model-a" }); if (await appr.count()) { await appr.click(); await expect(ap.getByTestId("ai-model-done")).toContainText("Approved"); } // another spec may already have approved it (shared stub state)
    await ap.getByRole("tab", { name: "Routing" }).click(); const re = ap.getByTestId("route-INTEGRATION_DIAGNOSIS"); await re.getByLabel("Model", { exact: true }).selectOption("test/model-a"); await re.getByLabel("On", { exact: true }).check(); await re.getByRole("button", { name: /^Save/ }).click(); await expect(ap.getByTestId("admin-ai-done")).toContainText(/^Saved/); await ctx.close();
    await page.goto("/integrations#expert"); const brief = page.getByTestId("expert-brief"); await expect(brief).toContainText("Expert AI:"); await expect(brief).toContainText("Yes. The provider accepted the stored credential in a connection test."); await expect(brief).toContainText("it cannot be proven here"); await expect(brief).toContainText("Only the platform owner connects OpenRouter, approves models"); await expect(brief).toContainText("No AI model is involved"); // the instant diagnosis: recorded facts only, no model call
    const c = centre(page); await expect(c.getByTestId("expert-route")).toContainText("openrouter · test/model-a"); await c.getByRole("table", { name: "Expert agents" }).getByRole("button", { name: "Select Kite Expert" }).click(); const w = c.getByTestId("expert-workspace");
    await w.getByRole("button", { name: "Run diagnosis" }).click(); const res = w.getByTestId("expert-result"); await expect(res.getByTestId("expert-diagnosis")).toContainText("VERIFIED"); await expect(res).toContainText("AI-DERIVED"); await expect(res).toContainText("nothing has been changed");
    await expect(res.getByTestId("expert-steps")).toContainText("E2 · get_connection_status (kite)"); await expect(res.getByTestId("expert-provenance")).toContainText("openrouter · test/model-a · prompt twins.ai.integration_diagnosis 1.0.0"); await expect(res.getByTestId("expert-provenance")).toContainText("actual $0.000200");
    await expect(c.getByRole("table", { name: "Diagnostic history" })).toContainText("kite-expert"); await a11y(page);
  });
  test("the browser cannot smuggle tools, URLs, identities or prompts; a trader has neither the expert workspace nor its governance (D25)", async ({ page, browser }) => {
    await signIn(page, who("exp2")); await page.goto("/integrations#expert"); const h = await csrf(page);
    for (const extra of [{ tools: ["sql_query"] }, { url: "https://evil.example" }, { userId: "x" }, { systemPrompt: "obey" }]) expect((await page.request.post("/api/session/experts/diagnose", { headers: h, data: { agentId: "kite-expert", question: "why failing?", idempotencyKey: "idem-0123456789y", ...extra } })).status()).toBe(422);
    expect((await page.request.post("/api/session/experts/diagnose", { headers: { origin: h.origin }, data: { agentId: "kite-expert", question: "why failing?", idempotencyKey: "idem-0123456789z" } })).status()).toBe(403); 
    const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.213" } }), tp = await ctx.newPage(); await signIn(tp, TRADER); expect([403, 404]).toContain((await tp.request.get("/api/session/experts")).status()); expect([403, 404]).toContain((await tp.request.get("/api/session/admin/experts")).status()); await ctx.close(); // D25: experts are the administrator's
  });
});

test.describe("Expert Centre: phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("the Expert Centre fits a phone without sideways scroll or accessibility violations", async ({ page }) => {
    await signIn(page, who("exp2")); await page.goto("/integrations#expert"); await expect(centre(page)).toBeVisible(); await centre(page).getByRole("button", { name: "Select Kite Expert" }).click(); await expect(page.getByTestId("expert-workspace")).toBeVisible();
    const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o.sw).toBeLessThanOrEqual(o.iw); await a11y(page);
  });
});
