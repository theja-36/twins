import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { STUB, expect, signIn, test, TRADER } from "./fixtures";

/**
 * ADR-030: Telegram channels and Source monitoring in the Integration Hub, through the real frontend and BFF against the e2e STUB backend (web1/web2 are administrators). The stub plays
 * the capture client (`/__telegram/capture`): the real registry, control channel and worker routing are proven in tests/integration/telegram/dataPlatform.test.ts. No Telegram is contacted.
 */
const who = (n: string) => ({ email: `${n}@example.test`, password: `${n}-pass-123` });
const a11y = async (page: Page): Promise<void> => { await page.emulateMedia({ reducedMotion: "reduce" }); await page.waitForLoadState("networkidle"); const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze(); expect(r.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]); };
const calls = async (page: Page) => ((await (await page.request.get(`${STUB}/__telegram`)).json()) as { calls: Array<{ method: string; path: string; bodyKeys: string[] }> }).calls;
const open = async (page: Page): Promise<void> => { await page.goto("/integrations#advanced"); await page.getByRole("button", { name: /Telegram channels/ }).click(); await expect(page).toHaveURL(/#telegram$/); await expect(page.getByTestId("tg-channels")).toBeVisible(); };

test.describe("Telegram channels (Integration Hub → Advanced)", () => {
  test.beforeEach(async ({ page }) => { await page.request.post(`${STUB}/__reset`); });

  test("the capture client's real status is shown; signal and news channels are added separately, checked by the capture client, and a refused channel says why", async ({ page }) => {
    await signIn(page, who("web1")); await open(page);
    await expect(page.getByTestId("tg-capture")).toContainText(/never contacted TWINS/);
    await page.getByRole("button", { name: "Add a signal channel" }).click();
    await page.getByLabel(/Channel \(-100/).fill("RBI official"); await expect(page.getByRole("dialog").getByRole("button", { name: "Add" })).toBeDisabled();
    await page.getByLabel(/Channel \(-100/).fill("@desk_signals"); await page.getByRole("dialog").getByRole("button", { name: "Add" }).click();
    const signals = page.getByRole("table", { name: "Signal channels" }); await expect(signals).toContainText("@desk_signals"); await expect(signals).toContainText(/Waiting for the capture client/);
    await page.getByRole("tab", { name: /News channels/ }).click();
    await page.getByRole("button", { name: "Add a news channel" }).click(); await page.getByLabel(/Channel \(-100/).fill("https://t.me/nomember_wire"); await page.getByRole("dialog").getByRole("button", { name: "Add" }).click();
    await expect(page.getByRole("table", { name: "News channels" })).toContainText("@nomember_wire");
    await page.request.get(`${STUB}/__telegram/capture`); await page.reload(); await expect(page.getByTestId("tg-channels")).toBeVisible();
    await expect(page.getByTestId("tg-capture")).toContainText(/signed in and reading/);
    await expect(page.getByRole("table", { name: "Signal channels" })).toContainText("Active");
    await page.getByRole("tab", { name: /News channels/ }).click(); await expect(page.getByRole("table", { name: "News channels" })).toContainText(/No access: verify not a member/);
    expect((await calls(page)).filter((c) => c.method === "POST").map((c) => `${c.path}:${c.bodyKeys.join(",")}`)).toEqual(["/integrations/telegram/channels:channel,purpose", "/integrations/telegram/channels:channel,purpose"]);
    await a11y(page);
  });

  test("inside a channel: pause and resume, history import, and removal with a reason; the history shows who did what", async ({ page }) => {
    await signIn(page, who("web1")); await open(page);
    await page.getByRole("button", { name: "Add a signal channel" }).click(); await page.getByLabel(/Channel \(-100/).fill("-1001234567890"); await page.getByRole("dialog").getByRole("button", { name: "Add" }).click();
    await expect(page.getByRole("table", { name: "Signal channels" })).toContainText("-1001234567890"); // the registration reached the server
    await page.request.get(`${STUB}/__telegram/capture`); await page.reload(); await expect(page.getByTestId("tg-channels")).toBeVisible();
    await page.getByRole("button", { name: "Open Channel", exact: true }).click(); const d = page.getByTestId("tg-detail"); await expect(d).toBeVisible();
    await d.getByRole("button", { name: "Pause" }).click(); await expect(d.getByRole("button", { name: "Resume" })).toBeVisible();
    await d.getByRole("button", { name: "Resume" }).click(); await expect(d.getByRole("button", { name: "Pause" })).toBeVisible();
    await d.getByLabel(/Import at most/).fill("200"); await d.getByLabel(/From the last/).fill("14"); await d.getByRole("button", { name: "Import history" }).click();
    await expect(d).toContainText(/requested \(200 messages, 14 days\)/i);
    await expect(d.getByRole("table", { name: "Channel history" })).toContainText(/BACKFILL REQUESTED/);
    await d.getByRole("button", { name: "Remove" }).click();
    const dialog = page.getByRole("dialog", { name: /Remove/ }); await expect(dialog.getByRole("button", { name: "Remove" })).toBeDisabled();
    await dialog.getByLabel(/Why \(required/).fill("registered by mistake"); await dialog.getByRole("button", { name: "Remove" }).click();
    await expect(page.getByTestId("tg-empty")).toBeVisible();
    const posts = (await calls(page)).filter((c) => c.method === "POST" && /\/state$|\/backfill$/.test(c.path)).map((c) => c.bodyKeys.join(","));
    expect(posts).toEqual(["action", "action", "maxMessages,maxDays", "action,note"]);
  });

  test("source monitoring shows the real counts and says reliability is not available; a trader reaches neither screen; both fit a phone", async ({ page, browser }) => {
    const tc = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.232" } }), tp = await tc.newPage(); await signIn(tp, TRADER);
    expect((await tp.request.get("/api/session/integrations/telegram/channels")).status()).toBe(404);
    expect((await tp.request.get("/api/session/integrations/monitoring")).status()).toBe(404); await tc.close();
    await page.setViewportSize({ width: 360, height: 800 }); await signIn(page, who("web2"));
    await page.goto("/integrations#monitoring"); const mon = page.getByTestId("mon"); await expect(mon).toBeVisible();
    await expect(page.getByTestId("mon-reliability")).toContainText(/not available/);
    await expect(mon).toContainText(/Registered/);
    let o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o.sw).toBeLessThanOrEqual(o.iw);
    await page.goto("/integrations#telegram"); await expect(page.getByTestId("tg-channels")).toBeVisible();
    o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o.sw).toBeLessThanOrEqual(o.iw);
    await a11y(page);
  });
});
