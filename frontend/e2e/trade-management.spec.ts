import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { ADMIN, STUB, expect, signIn, test } from "./fixtures";

const SHOTS = process.env["CAPTURE_DIR"];
const who = (n: string) => ({ email: `${n}@example.test`, password: `${n}-pass-123` });
const shot = async (page: Page, name: string): Promise<void> => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
const a11y = async (page: Page): Promise<void> => { await page.emulateMedia({ reducedMotion: "reduce" }); await page.waitForLoadState("networkidle"); const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze(); expect(r.violations.map((x) => `${x.id}: ${x.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]); };
const csrf = async (page: Page): Promise<string> => (await page.context().cookies()).find((x) => x.name === "twins_csrf")?.value ?? "";
const POS = "00000000-0000-4000-8000-000000000600", ORD_PARTIAL = "00000000-0000-4000-8000-000000000621";
const manage = async (page: Page): Promise<void> => { await page.goto("/paper"); await page.getByRole("button", { name: "Manage INDCO2 position" }).click(); await expect(page.getByTestId("manage-panel")).toBeVisible(); };
const calls = async (page: Page) => ((await (await page.request.get(`${STUB}/__approvals`)).json()) as { manage: Array<{ user: string; kind: string; id: string; verb: string; body: Record<string, unknown> }> }).manage;

test.describe("Paper trade management", () => {
  test("exit part (validated), then exit all: realised and unrealised are separate, a closed position cannot be exited again", async ({ page }) => {
    await signIn(page, who("mg1")); await manage(page); const panel = page.getByTestId("manage-panel");
    await expect(panel).toContainText("Realised result"); await expect(panel).toContainText("Unrealised result"); await expect(panel).toContainText("no fresh price: no mark, no unrealised figure"); await a11y(page); await shot(page, "09.9-manage-open");
    await page.getByRole("button", { name: "Exit part" }).click(); const dlg = page.getByRole("dialog", { name: "Exit part of the position?" }); const ok = dlg.getByRole("button", { name: "Confirm exit" });
    await dlg.getByLabel("Quantity to exit").fill("abc"); await expect(ok).toBeDisabled(); await expect(dlg.getByRole("alert")).toContainText("positive number");
    await dlg.getByLabel("Quantity to exit").fill("15"); await ok.click(); await expect(dlg.getByRole("alert")).toContainText("whole number of lots"); await shot(page, "09.9-invalid-quantity");
    expect((await calls(page)).filter((c) => c.user === "mg1@example.test" && c.verb === "exit")).toHaveLength(1); // only the server-validated request reached the backend; "abc" never left the browser
    await dlg.getByLabel("Quantity to exit").fill("20"); await ok.click(); await expect(page.getByTestId("manage-done")).toContainText("Exit filled (simulated)"); await expect(page.getByTestId("manage-done")).toContainText("30 remain open"); await expect(panel).toContainText("30"); await shot(page, "09.9-partial-exit");
    await page.getByRole("button", { name: "Exit all" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Confirm exit" }).click(); await expect(page.getByTestId("manage-done")).toContainText("The position is closed");
    await expect(page.getByRole("button", { name: "Exit all" })).toHaveCount(0); await expect(panel).toContainText("cannot be exited again"); await expect(panel).toContainText("closed: everything is realised"); await shot(page, "09.9-closed");
    const exits = (await calls(page)).filter((c) => c.user === "mg1@example.test" && c.verb === "exit" && c.body["quantity"] !== "15"); expect(exits.map((c) => c.body["quantity"] ?? "all")).toEqual(["20", "all"]);
    expect(new Set(exits.map((c) => c.body["idempotencyKey"])).size).toBe(2); // a fresh key per attempt
    const h = { origin: new URL(page.url()).origin, "x-csrf-token": await csrf(page) }; const again = await page.request.post(`/api/session/execution/positions/${POS}/exit`, { headers: h, data: { idempotencyKey: "exit-again-0001" } }); expect(again.status()).toBe(409); expect((await again.json()).reasons).toContain("position_closed");
  });
  test("tighten the stop: looser or invalid is refused with a reason, a valid tighter stop is applied, the same stop is a no-op", async ({ page }) => {
    await signIn(page, who("mg2")); await manage(page); await page.getByRole("button", { name: "Tighten stop" }).click(); const dlg = page.getByRole("dialog", { name: "Tighten the stop?" }); const ok = dlg.getByRole("button", { name: "Confirm new stop" });
    await dlg.getByLabel("New stop-loss").fill("90"); await ok.click(); await expect(dlg.getByRole("alert")).toContainText("closer to the price"); await shot(page, "09.9-stop-refused");
    await dlg.getByLabel("New stop-loss").fill("101"); await ok.click(); await expect(dlg.getByRole("alert")).toContainText("not a valid protective stop");
    await dlg.getByLabel("New stop-loss").fill("99"); await ok.click(); await expect(page.getByTestId("manage-done")).toContainText("Stop moved from 95.00 to 99.00"); await expect(page.getByTestId("manage-panel")).toContainText("99");
    await page.getByRole("button", { name: "Tighten stop" }).click(); await page.getByRole("dialog").getByLabel("New stop-loss").fill("99"); await page.getByRole("dialog").getByRole("button", { name: "Confirm new stop" }).click(); await expect(page.getByTestId("manage-done")).toContainText("nothing changed");
  });
  test("an open entry order can be cancelled with a reason; exit orders offer no cancel", async ({ page }) => {
    await signIn(page, who("mg2")); await page.goto("/paper"); const ot = page.getByRole("table", { name: "Simulated orders" });
    await expect(ot.getByRole("button", { name: /Cancel order: open .* entry/ })).toHaveCount(1); await shot(page, "09.9-orders-cancel");
    await ot.getByRole("button", { name: /Cancel order: open .* entry/ }).click(); const dlg = page.getByRole("dialog", { name: "Cancel this entry order?" }); const ok = dlg.getByRole("button", { name: "Confirm cancel" });
    await expect(ok).toBeDisabled(); await dlg.getByLabel("Reason (required)").fill("no longer wanted"); await a11y(page); await ok.click();
    await expect(page.getByTestId("cancel-done")).toContainText("The part already filled stays as a position"); await expect(ot.getByRole("button", { name: /Cancel order: open/ })).toHaveCount(0); await expect(ot.locator(".badge", { hasText: "CANCELLED" })).toBeVisible(); await shot(page, "09.9-order-cancelled");
    expect((await calls(page)).filter((c) => c.verb === "cancel" && c.user === "mg2@example.test")[0]!.id).toBe(ORD_PARTIAL);
  });
  test("with no fresh price an exit and a stop move are refused and say so: nothing is invented", async ({ page }) => {
    await signIn(page, who("mg3")); await manage(page);
    await page.getByRole("button", { name: "Exit all" }).click(); const d1 = page.getByRole("dialog"); await d1.getByRole("button", { name: "Confirm exit" }).click(); await expect(d1.getByRole("alert")).toContainText("No fresh price"); await expect(page.getByTestId("manage-done")).toHaveCount(0); await shot(page, "09.9-no-price");
    await d1.getByRole("button", { name: "Close" }).click(); await page.getByRole("button", { name: "Tighten stop" }).click(); await page.getByRole("dialog").getByLabel("New stop-loss").fill("99"); await page.getByRole("dialog").getByRole("button", { name: "Confirm new stop" }).click(); await expect(page.getByRole("dialog").getByRole("alert")).toContainText("No fresh price");
  });
  test("through the BFF: CSRF, strict bodies (no price, side, number-typed quantity), unknown routes and an administrator are all refused before the backend", async ({ page }) => {
    await signIn(page, who("mg2")); const h = { origin: new URL(page.url()).origin, "x-csrf-token": await csrf(page) }, u = (p: string) => `/api/session${p}`, before = (await calls(page)).length;
    expect((await page.request.post(u(`/execution/positions/${POS}/exit`), { headers: { origin: h.origin }, data: { idempotencyKey: "probe-key-0001" } })).status()).toBe(403);
    for (const data of [{}, { idempotencyKey: "probe-key-0001", price: "1" }, { idempotencyKey: "probe-key-0001", side: "BUY" }, { idempotencyKey: "probe-key-0001", quantity: 20 }, { idempotencyKey: "probe-key-0001", quantity: "-1" }, { idempotencyKey: "short" }]) expect((await page.request.post(u(`/execution/positions/${POS}/exit`), { headers: h, data })).status()).toBe(422);
    for (const data of [{}, { stopLoss: 99 }, { stopLoss: "99", extra: 1 }]) expect((await page.request.post(u(`/execution/positions/${POS}/stop`), { headers: h, data })).status()).toBe(422);
    expect((await page.request.post(u(`/execution/orders/${ORD_PARTIAL}/cancel`), { headers: h, data: { reason: "no" } })).status()).toBe(422);
    for (const p of [`/execution/positions/${POS}/close`, `/execution/positions/${POS}/target`, `/execution/orders/${ORD_PARTIAL}/modify`, `/execution/positions/not-a-uuid/exit`]) expect([404, 405]).toContain((await page.request.post(u(p), { headers: h, data: { idempotencyKey: "probe-key-0001" } })).status());
    expect((await calls(page)).length).toBe(before); // none of those reached the backend
  });
  test("an administrator cannot reach the trade-management routes", async ({ page }) => {
    await signIn(page, ADMIN); const r = await page.request.post(`/api/session/execution/positions/${POS}/exit`, { headers: { "x-csrf-token": await csrf(page), origin: new URL(page.url()).origin }, data: { idempotencyKey: "admin-exit-0001" } }); expect([403, 404]).toContain(r.status());
  });
});

test.describe("Paper trade management: phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("the manage panel and its dialogs fit a phone without sideways scroll or accessibility violations", async ({ page }) => {
    await signIn(page, who("mg3")); await manage(page); const fit = async () => { const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o.sw).toBeLessThanOrEqual(o.iw); };
    await fit(); await a11y(page); await shot(page, "09.9-phone-manage"); await page.getByRole("button", { name: "Exit part" }).click(); await expect(page.getByRole("dialog")).toBeVisible(); await fit(); await a11y(page); await shot(page, "09.9-phone-dialog");
  });
});
