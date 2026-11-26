import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { ADMIN, STUB, expect, signIn, test } from "./fixtures";
import { goStep, hubConfigure, hubCreate, hubEnable, hubStore, hubTest, reveal, wizStep } from "./hub";

const who = (n: string) => ({ email: `${n}@example.test`, password: `${n}-pass-123` });
const a11y = async (page: Page): Promise<void> => { await page.emulateMedia({ reducedMotion: "reduce" }); await page.waitForLoadState("networkidle"); const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze(); expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]); };
const GOOD_BOT = `111111111:${"A".repeat(35)}`, EXPIRED_BOT = `222222222:${"B".repeat(35)}`, GOOD_FRED = `a${"1".repeat(31)}`;
const panel = async (page: Page): Promise<Array<{ user: string; method: string; path: string; bodyKeys: string[] }>> => ((await (await page.request.get(`${STUB}/__approvals`)).json()) as { panel: Array<{ user: string; method: string; path: string; bodyKeys: string[] }> }).panel;
const store = async (page: Page, field: RegExp, secret: string): Promise<void> => { await goStep(page, "Connect"); const f = page.getByLabel(field); await expect(f).toHaveAttribute("type", "password"); await hubStore(page, field, secret); await goStep(page, "Connect"); await expect(f).toHaveValue(""); await goStep(page, "Test"); await expect(page.getByTestId("credential-state")).toContainText("stored"); };
/** Creates the connection through the wizard (the label is the connection name), then saves the provider's own settings in the Configure step. */
const open = async (page: Page, provider: string, name: string, fill: Record<string, string>): Promise<void> => { const rest = Object.fromEntries(Object.entries(fill).filter(([k]) => k !== "Connection label")); await hubCreate(page, provider, name); if (Object.keys(rest).length > 0) await hubConfigure(page, rest); await expect(page.getByTestId("integration-detail")).toBeVisible(); };

test.describe("Telegram connection (Stage 10.5)", () => {
  test("configure, store the token write-only, test (an expired token fails honestly), then register the webhook, see its status, check with Telegram and remove it; nothing secret reaches the page, a URL or storage", async ({ page }) => {
    const urls: string[] = []; page.on("request", (r) => urls.push(r.url())); await signIn(page, who("tgf1"));
    await open(page, "Telegram bot (message intake)", "E2E bot", { "Connection label": "E2E bot", "Approved chat ids": "-1001234567890" });
    const tg = page.getByTestId("telegram-panel"); await expect(tg).toBeHidden(); /* the provider's own tools are one click away, not on screen by default */ await reveal(page, "provider-tools"); await expect(tg).toBeVisible(); await expect(tg.getByTestId("telegram-status")).toContainText(/Not receiving/i); await expect(tg.getByRole("button", { name: "Register webhook" })).toBeDisabled(); await expect(tg).toContainText("can never place an order");
    await store(page, /Bot token/, EXPIRED_BOT); await hubTest(page); await expect(page.getByTestId("integration-done")).toContainText("Connection test failed."); await expect(page.getByTestId("connection-status")).toContainText("Needs attention"); await expect(page.getByTestId("last-test")).toContainText("failed (CREDENTIAL_EXPIRED)"); await expect(tg.getByRole("button", { name: "Register webhook" })).toBeDisabled();
    await store(page, /Bot token/, GOOD_BOT); await hubTest(page); await expect(wizStep(page, "Test")).toHaveAttribute("data-state", "done"); await expect(page.getByTestId("connection-status")).toContainText("Verification needed"); await expect(page.getByTestId("status-detail")).toContainText("Verification required"); /* a bot token that works proves the sign-in, not that messages arrive */ await reveal(page, "data-details"); await expect(page.getByTestId("technical-state")).toContainText(/Connectivity\s*CONNECTED/); await expect(tg.getByRole("button", { name: "Register webhook" })).toBeEnabled();
    await tg.getByRole("button", { name: "Register webhook" }).click(); await expect(tg.getByTestId("telegram-done")).toContainText("Webhook registered with a new secret."); await expect(tg.getByTestId("telegram-status")).toContainText(/Registered/i); await expect(tg.getByTestId("telegram-status")).toContainText(/Waiting for the first message/i); await expect(tg.getByTestId("telegram-status")).toContainText("hooks.example.test");
    await tg.getByRole("button", { name: "Check with Telegram" }).click(); await expect(tg.getByTestId("telegram-provider")).toContainText("webhook points here"); await a11y(page);
    await tg.getByRole("button", { name: "Remove webhook" }).click(); await expect(tg.getByTestId("telegram-done")).toContainText("Webhook removed"); await expect(tg.getByTestId("telegram-status")).toContainText(/Removed/i);
    const text = await page.locator("body").innerText(); for (const bad of [GOOD_BOT, EXPIRED_BOT, "webhooks/telegram"]) { expect(text).not.toContain(bad); expect(urls.join("\n")).not.toContain(bad); }
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain("111111111"); expect((await panel(page)).map((c) => c.path.split("/").slice(-2).join("/"))).toEqual(expect.arrayContaining(["webhook/register", "webhook/remove"]));
  });
  test("the browser cannot register a webhook without the CSRF token or from another origin, cannot send extra fields, and an administrator has no Telegram panel (404)", async ({ page }) => {
    await signIn(page, who("tgf1")); await open(page, "Telegram bot (message intake)", "E2E bot 2", { "Connection label": "E2E bot 2", "Approved chat ids": "-100" }); const id = (await (await page.request.get("/api/session/integrations/instances")).json()).instances[0].id as string;
    const h = { origin: new URL(page.url()).origin, "x-csrf-token": (await page.context().cookies()).find((c) => c.name === "twins_csrf")?.value ?? "" }; const u = `/api/session/telegram-connections/${id}/webhook/register`;
    expect([403]).toContain((await page.request.post(u, { headers: { origin: h.origin }, data: {} })).status()); expect([403]).toContain((await page.request.post(u, { headers: { ...h, origin: "https://evil.example" }, data: {} })).status());
    for (const data of [{ url: "https://evil.example/hook" }, { userId: id }, { secret: "x" }]) expect((await page.request.post(u, { headers: h, data })).status()).toBe(422);
    expect([404, 405]).toContain((await page.request.post(`/api/session/telegram-connections/not-a-uuid/webhook/register`, { headers: h, data: {} })).status()); expect([404, 405]).toContain((await page.request.post(`/api/session/telegram-connections/${id}/webhook/setsecret`, { headers: h, data: {} })).status());
    const ctx = await page.context().browser()!.newContext({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.230" } }), ap = await ctx.newPage(); await signIn(ap, ADMIN); expect([403, 404]).toContain((await ap.request.get(`/api/session/telegram-connections/${id}/status`)).status()); expect([403, 404]).toContain((await ap.request.get(`/api/session/fred-connections/${id}/runs`)).status()); await ctx.close();
  });
});

test.describe("FRED connection (Stage 10.5)", () => {
  test("configure, store the key write-only, test, enable, search the catalogue, view a series with freshness and a MISSING value, track it, collect, and read the evidence with provenance, runs and errors", async ({ page }) => {
    const urls: string[] = []; page.on("request", (r) => urls.push(r.url())); await signIn(page, who("tgf2"));
    await open(page, "FRED economic data (St. Louis Fed)", "E2E FRED", { "Connection label": "E2E FRED", "Tracked series": "DEXINUS", "Region tag": "US" });
    const fp = page.getByTestId("fred-panel"); await reveal(page, "provider-tools"); await expect(fp).toBeVisible(); await expect(fp.getByRole("button", { name: "Collect now" })).toBeDisabled();
    await store(page, /FRED API key/, GOOD_FRED); await hubTest(page); await expect(wizStep(page, "Test")).toHaveAttribute("data-state", "done"); await expect(page.getByTestId("connection-status")).toContainText("Verified"); await hubEnable(page); await expect(fp.getByRole("button", { name: "Collect now" })).toBeEnabled();
    await fp.getByLabel("Search the FRED catalogue").fill("10-year treasury"); await fp.getByRole("button", { name: "Search" }).click(); const t = fp.getByRole("table", { name: "FRED search results" }); await expect(t).toContainText("DGS10"); await t.getByRole("button", { name: "View DGS10" }).click();
    const sd = fp.getByTestId("fred-series"); await expect(sd.getByTestId("fred-freshness")).toContainText(/Fresh/); await expect(sd.getByText("MISSING")).toBeVisible(); await expect(sd.getByTestId("fred-provenance")).toHaveCount(0); await expect(sd).toContainText("Nothing stored yet");
    await t.getByRole("button", { name: "Track DGS10" }).click(); await expect(fp.getByTestId("fred-done")).toContainText("Tracked series updated"); await expect(fp).toContainText("DEXINUS"); await expect(fp.getByRole("button", { name: "Collect now" })).toBeDisabled(); // a configuration change drops the proven connection: test and enable again
    await hubTest(page); await expect(wizStep(page, "Test")).toHaveAttribute("data-state", "done"); await expect(page.getByTestId("connection-status")).toContainText("Verified"); await hubEnable(page); await expect(fp.getByRole("button", { name: "Collect now" })).toBeEnabled();
    await fp.getByRole("button", { name: "Collect now" }).click(); await expect(fp.getByTestId("fred-done")).toContainText(/Collection partial/i); await expect(fp.getByRole("table", { name: "FRED collection runs" })).toContainText("6 fetched · 5 new · 0 already held · 1 rejected"); await expect(fp.getByRole("table", { name: "FRED ingestion errors" })).toContainText("kept missing, never filled");
    await fp.getByRole("button", { name: "View DGS10" }).click(); await expect(sd.getByTestId("fred-provenance")).toContainText("Provenance: LIVE"); await a11y(page);
    const text = await page.locator("body").innerText(); expect(text).not.toContain(GOOD_FRED); expect(urls.join("\n")).not.toContain(GOOD_FRED); expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain("a111");
    const calls = await panel(page); expect(calls.filter((c) => c.path.endsWith("/collect")).every((c) => c.bodyKeys.join() === "idempotencyKey")).toBe(true);
  });
  test("the browser cannot smuggle input: bad search text, bad series ids, extra collect fields and non-UUID ids never reach a handler", async ({ page }) => {
    await signIn(page, who("tgf2")); await open(page, "FRED economic data (St. Louis Fed)", "E2E FRED 2", { "Connection label": "E2E FRED 2", "Tracked series": "DEXINUS", "Region tag": "US" }); const id = (await (await page.request.get("/api/session/integrations/instances")).json()).instances[0].id as string;
    const before = (await panel(page)).length, g = (p: string) => page.request.get(`/api/session/fred-connections/${id}/${p}`);
    for (const p of ["search?q=a", "search?q=%3Cscript%3E", "search", "search?q=ok&bogus=1", "series", "observations?series=A%20B", "observations?series=DGS10&limit=1;2"]) expect((await g(p)).status(), p).toBeGreaterThanOrEqual(400);
    expect((await g("series?series=dgs10")).status()).toBe(422); // the relay checks only the character set; the BACKEND refuses a lower-case id (it did reach the stub: counted below)
    const h = { origin: new URL(page.url()).origin, "x-csrf-token": (await page.context().cookies()).find((c) => c.name === "twins_csrf")?.value ?? "" };
    for (const data of [{}, { idempotencyKey: "short" }, { idempotencyKey: "idem-0123456789", series: "X" }]) expect((await page.request.post(`/api/session/fred-connections/${id}/collect`, { headers: h, data })).status()).toBe(422);
    expect((await panel(page)).length).toBe(before + 1); // only the lower-case series id reached the backend, which refused it
  });
});

test.describe("Provider panels: phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("the Telegram and FRED panels fit a phone without sideways scroll or accessibility violations", async ({ page }) => {
    await signIn(page, who("tgf1")); await open(page, "Telegram bot (message intake)", "Phone bot", { "Connection label": "Phone bot", "Approved chat ids": "-100" }); await reveal(page, "provider-tools"); await expect(page.getByTestId("telegram-panel")).toBeVisible();
    const fit = async () => { const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o.sw).toBeLessThanOrEqual(o.iw); }; await fit(); await a11y(page);
    await open(page, "FRED economic data (St. Louis Fed)", "Phone fred", { "Tracked series": "DEXINUS", "Region tag": "US" }); await reveal(page, "provider-tools"); await expect(page.getByTestId("fred-panel")).toBeVisible(); await fit(); await a11y(page);
  });
});
