import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { ADMIN, STUB, expect, setTheme, signIn, test } from "./fixtures";
import { goStep, reveal, wizStep } from "./hub";

/**
 * The Integration Hub experience: simple statuses on the cards that never overstate, the wizard's Verify and Turn on steps, contextual help, the hub's two primary views and Advanced, and isolation between users and roles, through the REAL
 * frontend and BFF against the stub backend. `mdv2` owns a Kite and an Upstox connection whose sign-in a test has already proven; every provider value is SYNTHETIC and nothing external is contacted.
 */
const MDV2 = { email: "mdv2@example.test", password: "mdv2-pass-123" }, HUB2 = { email: "hub2@example.test", password: "hub2-pass-123" };
const KITE_ID = "77770000-0000-4000-8000-000000000001", SHOTS = process.env["CAPTURE_DIR"];
const shot = async (page: Page, name: string): Promise<void> => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
const csrf = async (page: Page): Promise<string> => (await page.context().cookies()).find((x) => x.name === "twins_csrf")?.value ?? "";
const card = (page: Page, id: string) => page.getByTestId(`provider-card-${id}`);
const axe = async (page: Page): Promise<string[]> => (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);

test.describe.configure({ mode: "serial" });
test.describe("Integration Hub experience", () => {
  test("a proven sign-in is not a verified connection: Kite reads Verification needed, Upstox cannot be verified and says why in its details, and no card claims more", async ({ page }) => {
    await signIn(page, MDV2); await page.goto("/integrations"); const m = page.getByTestId("integration-marketplace");
    await expect(card(page, "kite")).toHaveAttribute("data-status", "VERIFICATION_REQUIRED"); await expect(card(page, "kite")).toHaveAttribute("data-simple", "VERIFICATION_NEEDED"); await expect(card(page, "kite")).toContainText("Verification needed"); await expect(card(page, "kite").getByRole("button")).toHaveText("Continue");
    await expect(card(page, "upstox")).toHaveAttribute("data-status", "CONNECTED"); await expect(card(page, "upstox")).toContainText("Connected"); await expect(card(page, "upstox").getByRole("button")).toHaveText("Manage"); await expect(m.locator('.pcard[data-status="VERIFIED"]')).toHaveCount(0); await expect(m.locator('[data-simple-status="VERIFIED"]')).toHaveCount(0);
    await expect(m.locator(".pcard").nth(0)).not.toHaveAttribute("data-status", "NOT_CONNECTED"); await expect(m.locator(".pcard").nth(1)).not.toHaveAttribute("data-status", "NOT_CONNECTED"); await expect(m.locator(".pcard").nth(2)).toHaveAttribute("data-status", "NOT_CONNECTED"); // your own connections come first
    await m.getByRole("button", { name: "Brokers" }).click(); await expect(m.locator(".pcard")).toHaveCount(2); await m.getByRole("button", { name: "All", exact: true }).click(); expect(await axe(page)).toEqual([]); await shot(page, "hub-cards-connected");

    await card(page, "upstox").getByRole("button", { name: "Manage Upstox" }).click(); await expect(page.getByTestId("integration-detail")).toBeVisible(); await expect(page.getByTestId("connection-status")).toContainText("Connected"); await expect(wizStep(page, "Verify")).toHaveCount(0); // no step is offered that TWINS cannot honour
    await expect(page.getByTestId("verify-unavailable")).toBeHidden(); await reveal(page, "data-details"); await expect(page.getByTestId("verify-unavailable")).toBeVisible(); await expect(page.getByTestId("verify-unavailable")).toContainText("TWINS cannot verify data for Upstox, so this connection is never shown as verified."); await expect(page.getByTestId("verify-unavailable")).toContainText("index instrument keys are not confirmed"); await expect(page.getByTestId("verify-state")).toContainText("NOT VERIFIED");
    await expect(page.getByRole("button", { name: "Run data check" })).toHaveCount(0); await shot(page, "hub-wizard-verify-unavailable"); await page.getByRole("button", { name: /^(Close|Done)$/ }).click(); await expect(m).toBeVisible();
  });

  test("the Verify step runs the real data check; only its VALID result, recorded by the server, turns the connection and its card to Verified", async ({ page }) => {
    const posts: string[] = []; page.on("request", (r) => { if (r.method() === "POST" && r.url().includes("/market-data/checks")) posts.push(r.postData() ?? ""); });
    await signIn(page, MDV2); await page.goto("/integrations"); await card(page, "kite").getByRole("button", { name: "Continue Zerodha Kite Connect" }).click();
    await expect(wizStep(page, "Test")).toHaveAttribute("data-state", "done"); await expect(wizStep(page, "Verify")).toHaveAttribute("aria-current", "step"); await expect(page.getByTestId("connection-status")).toContainText("Verification needed"); await expect(page.getByTestId("status-detail")).toContainText("Verification required"); await expect(page.getByTestId("wizard-verify")).toContainText("Step 5 of 6");
    await page.getByRole("button", { name: "Explain this connection" }).click(); const brief = page.getByTestId("expert-brief"); await expect(page.getByTestId("brief-short")).toContainText("Open the Verify step and run the data check."); await expect(page.getByTestId("brief-all")).toBeVisible(); await expect(brief).toContainText("Yes. The provider accepted the stored credential in a connection test."); await expect(brief).toContainText("Not proven."); await expect(brief).toContainText("Step 5, Verify."); await shot(page, "hub-wizard-expert");
    await page.getByRole("button", { name: "Hide the explanation" }).click(); await expect(page.getByTestId("verify-state")).toContainText("NOT VERIFIED");
    await page.getByTestId("wizard-verify").getByLabel("Instrument").selectOption("NSE:NIFTY BANK"); await page.getByTestId("wizard-verify").getByRole("button", { name: "Run data check" }).click();
    await expect(page.getByTestId("verify-result")).toHaveText("Verified: a fresh quote with an exchange timestamp arrived from your account."); await expect(page.getByTestId("market-check-result")).toBeHidden(); await reveal(page, "check-details"); await expect(page.getByTestId("market-check-result")).toBeVisible(); expect(JSON.parse(posts[0] ?? "{}")).toEqual({ instrument: "NSE:NIFTY BANK", instanceIds: [KITE_ID] });
    await expect(page.getByTestId("verify-state")).toContainText("VERIFIED Real data was recorded on"); await expect(page.getByTestId("connection-status")).toContainText("Verified"); await expect(wizStep(page, "Verify")).toHaveAttribute("data-state", "done"); await expect(page.getByTestId("last-data")).toContainText("IST"); await shot(page, "hub-wizard-verified");
    await goStep(page, "Turn on"); await reveal(page, "data-details"); const uses = page.getByTestId("wizard-uses"); await expect(uses.locator("li", { hasText: "Integration Hub: connection health" })).toContainText("USED"); await expect(uses.locator("li", { hasText: "Market Intelligence" })).toContainText("NOT USED YET"); await shot(page, "hub-wizard-activate");
    await page.getByRole("button", { name: "Close" }).click(); await expect(card(page, "kite")).toHaveAttribute("data-status", "VERIFIED"); await expect(card(page, "kite").locator('[data-simple-status="VERIFIED"]')).toHaveText("Verified"); await expect(page.getByTestId("integration-marketplace").locator('[data-simple-status="VERIFIED"]')).toHaveCount(1);
  });

  test("two primary views and Advanced: every tool stays addressable by its #name, one panel is on screen at a time, and the Expert answers from recorded facts without calling a model", async ({ page }) => {
    const calls = async () => ((await (await page.request.get(`${STUB}/__approvals`)).json()) as { hub: Array<{ user: string; method: string; path: string }> }).hub.filter((c) => c.user === MDV2.email && c.method === "POST").length;
    await signIn(page, MDV2); await page.goto("/integrations#expert"); await expect(page.getByRole("tab")).toHaveText(["Integrations", "Connection activity", "Advanced"]); await expect(page.getByRole("tab", { name: "Advanced" })).toHaveAttribute("aria-selected", "true"); await expect(page.getByTestId("integration-marketplace")).toHaveCount(0);
    const before = await calls(), brief = page.getByTestId("expert-brief"); await expect(brief).toContainText("My Kite:"); await page.getByLabel("Connection", { exact: true }).selectOption({ label: "My Upstox · Upstox" });
    await expect(brief).toContainText("My Upstox: Connected."); await expect(brief).toContainText("Not proven, and it cannot be proven here."); await expect(brief).toContainText("No. Everything here is yours to do."); expect(await calls()).toBe(before); // reading a diagnosis changes nothing on the server
    // 26 Nov 2026 (admin/trader correction): MDV2 is a TRADER, so the administrator's tools (news, websites, Telegram, monitoring, AI, modules, Kite platform policy) are not offered at all (D25: their routes answer a trader 404)
    await page.getByRole("button", { name: "Back to Advanced" }).click(); await expect(page.getByTestId("advanced-tools").getByRole("button")).toHaveCount(3);
    for (const admin of ["News sources", "Web intelligence", "Telegram channels", "Source monitoring", "AI workspace", "Open-source modules", "Kite platform policy"]) await expect(page.getByTestId("advanced-tools").getByRole("button", { name: new RegExp(`^${admin}`) })).toHaveCount(0);
    await page.getByTestId("advanced-tools").getByRole("button", { name: /^Integration Expert/ }).click(); await expect(page).toHaveURL(/#expert$/);
    for (const [tool, hash, mark] of [["Technical details", "details", ""], ["Platform feeds", "feeds", "platform-feeds"]] as const) {
      await page.getByRole("button", { name: "Back to Advanced" }).click(); await expect(page).toHaveURL(/#advanced$/); await page.getByTestId("advanced-tools").getByRole("button", { name: new RegExp(`^${tool}`) }).click(); await expect(page).toHaveURL(new RegExp(`#${hash}$`));
      await expect(page.getByRole("tab", { name: "Advanced" })).toHaveAttribute("aria-selected", "true"); await expect(page.getByRole("tabpanel")).toHaveCount(1); await expect(brief).toHaveCount(0); if (mark) await expect(page.getByTestId(mark)).toBeVisible();
    }
    await page.goto("/integrations#details"); await expect(page.getByRole("table", { name: "Provider readiness" })).toBeVisible(); await page.goto("/integrations#modules"); await expect(page.getByTestId("hub-admin-only")).toBeVisible(); await expect(page.getByRole("heading", { name: "Open-source marketplace" })).toHaveCount(0); // 26 Nov: a TRADER following an old link to an administrator tool is told so; nothing is requested
    await page.getByRole("tab", { name: "Connection activity" }).click(); await expect(page).toHaveURL(/#activity$/); await expect(page.getByTestId("connection-activity")).toBeVisible(); await expect(page.getByLabel("Show")).toHaveValue(""); expect(await axe(page)).toEqual([]);
    await page.getByRole("tab", { name: "Integrations", exact: true }).click(); await expect(page).toHaveURL(/\/integrations$/); await expect(page.getByTestId("integration-marketplace")).toBeVisible();
  });

  test("one user's connection does not exist for another user or for an administrator: reads, history and every action answer 404, and nothing about it is revealed", async ({ page }) => {
    await signIn(page, HUB2); const h = { origin: new URL(page.url()).origin, "x-csrf-token": await csrf(page) }, u = (p: string) => `/api/session/integrations/instances/${KITE_ID}${p}`;
    for (const p of ["", "/history"]) { const r = await page.request.get(u(p)); expect(r.status(), `GET ${p}`).toBe(404); expect(await r.text()).not.toMatch(/My Kite|kite/i); }
    for (const p of ["/test", "/enable", "/disconnect", "/credentials/revoke", "/login/start"]) expect((await page.request.post(u(p), { headers: h, data: {} })).status(), `POST ${p}`).toBe(404);
    expect((await page.request.post(u("/credentials"), { headers: h, data: { secret: { access_token: ["synthetic", "token", "0123456789"].join("-") }, idempotencyKey: "isolation-key-0001" } })).status()).toBe(404);
    expect((await page.request.post("/api/session/integrations/market-data/checks", { headers: h, data: { instrument: "NSE:NIFTY 50", instanceIds: [KITE_ID] } })).status()).toBe(404);
    await page.goto("/integrations"); await expect(page.getByTestId("integration-marketplace")).toBeVisible(); await expect(page.locator("body")).not.toContainText("My Kite");
    await page.goto("/integrations#activity"); await expect(page.getByRole("tab", { name: "Connection activity" })).toHaveAttribute("aria-selected", "true"); await page.waitForLoadState("networkidle"); await expect(page.locator("body")).not.toContainText("My Kite"); // another user's activity is not listed either
    await page.context().clearCookies(); await signIn(page, ADMIN); const ha = { origin: new URL(page.url()).origin, "x-csrf-token": await csrf(page) };
    for (const p of [u(""), u("/history")]) expect([403, 404], p).toContain((await page.request.get(p)).status()); // D25: an administrator has their own hub, never another user's connection
    expect((await page.request.post(u("/test"), { headers: ha, data: {} })).status()).toBe(404);
    expect(((await (await page.request.get("/api/session/integrations/instances")).json()) as { instances: Array<{ id: string }> }).instances.some((i) => i.id === KITE_ID)).toBe(false);
  });
});

for (const width of [1440, 1024, 820, 320] as const) for (const theme of ["light", "dark"] as const) {
  test.describe(`Integration Hub wizard at ${width}px ${theme}`, () => {
    test.use({ viewport: { width, height: width < 500 ? 844 : 900 }, reducedMotion: "reduce" });
    test("the cards, every wizard step, every opened detail, the activity and Advanced: no horizontal page scroll and no accessibility violations", async ({ page }) => {
      await setTheme(page, theme); await signIn(page, MDV2); await page.goto("/integrations"); await expect(page.getByTestId("integration-marketplace")).toBeVisible(); await page.waitForLoadState("networkidle");
      const fit = async (what: string) => { const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o.sw, `${what}: page scroll width ${o.sw} > viewport ${o.iw}`).toBeLessThanOrEqual(o.iw); };
      await fit("cards"); expect(await axe(page), "cards").toEqual([]); if (width === 1440 || width === 320) await shot(page, `hub-marketplace-${width}-${theme}`);
      const heights = await page.locator(".pcard").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height)); if (width === 1440) expect(new Set(heights.slice(0, 3).map((x) => x.toFixed(0))).size, "cards in a row share one height").toBe(1);
      await card(page, "kite").getByRole("button", { name: /^(Continue|Manage) Zerodha Kite Connect$/ }).click();
      for (const step of ["Start", "Connect", "Settings", "Test", "Verify", "Turn on"]) { await goStep(page, step); await page.waitForLoadState("networkidle"); await fit(step); expect(await axe(page), step).toEqual([]); await expect(page.getByTestId("integration-detail").locator(".wbody .btn.primary"), `${step}: one primary action`).toHaveCount(1); if ((width === 1440 || width === 320) && theme === "light") await shot(page, `hub-step-${step.toLowerCase().replace(" ", "-")}-${width}`); }
      for (const id of ["learn-more", "provider-facts", "data-details", "more-options"]) await reveal(page, id); await page.getByRole("button", { name: /^(Explain this connection|Show troubleshooting)$/ }).click(); await expect(page.getByTestId("expert-brief")).toBeVisible();
      await page.waitForLoadState("networkidle"); await fit("details open"); expect(await axe(page), "details open").toEqual([]); if (width === 1440 && theme === "light") await shot(page, "hub-wizard-details-open");
      for (const hash of ["#activity", "#advanced"]) { await page.goto(`/integrations${hash}`); await expect(page.getByRole("tab", { name: "Advanced" })).toBeVisible(); await page.waitForLoadState("networkidle"); await fit(hash); expect(await axe(page), hash).toEqual([]); }
    });
  });
}
