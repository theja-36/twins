import { A11Y_MATRIX, ADMIN, STUB, TRADER, expect, expectAccessible, openDetails, setTheme, signIn, test } from "./fixtures";
import type { Page } from "@playwright/test";

/**
 * Step 45 data screens, walked in the browser against the stub (Phase C, FE-12):
 * - the stored CONTRACT MASTER on Platform datasets (MD-03): a dry run that stores nothing, then the apply that carries the dry run's checksum; the master then shows what the provider
 *   listed beside the sizing terms. The stub's answers are SYNTHETIC (e2e/fixtures/contractMaster.synthetic.json; no real output has been captured yet) and are parsed by the relay
 *   schemas in src/bff/stubFidelity.test.ts. The file below is MADE UP, in the layout of Kite's instruments dump; nothing is downloaded.
 * - the reconciliation of STORED observations on Data Sources (GR-01), switched on in the stub with the TEST-ONLY POST /__stored-recon (e2e/fixtures/storedReconciliation.synthetic.json).
 */
const CSV = "instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange\n9000001,1,NIFTYFIXTURE24500CE,\"NIFTY\",0,2026-12-29,24500.0,0.05,65,CE,NFO-OPT,NFO\n";
const openImport = async (page: Page) => {
  await page.goto("/admin/datasets"); await expect(page.getByRole("heading", { name: "Platform datasets", level: 1 })).toBeVisible();
  await page.getByRole("heading", { name: "Update the contract master" }).click(); const form = page.getByTestId("cm-form"); await expect(form).toBeVisible(); return form;
};
const fillForm = async (page: Page, day = "2026-12-03") => {
  await page.getByLabel("Instruments file (.csv, or the snapshot .json)").setInputFiles({ name: "instruments.csv", mimeType: "text/csv", buffer: Buffer.from(CSV) });
  await expect(page.getByTestId("cm-ready")).toContainText("instruments.csv");
  await page.getByLabel("Day the file describes").fill(day); await page.getByLabel("When you downloaded it").fill(`${day}T08:40`);
};
const kinds = async (page: Page) => ((await (await page.request.get(`${STUB}/__approvals`)).json()) as { quant: Array<{ path: string; kind?: string }> }).quant.filter((c) => c.path === "/admin/quant/platform").map((c) => c.kind);

test.describe("Step 45: contract master and stored reconciliation", () => {
  test.beforeEach(async ({ request }) => { await request.post(`${STUB}/__reset`); });
  test.afterEach(async ({ request }) => { await request.post(`${STUB}/__reset`); }); // the stored master and the reconciliation switch must not leak into later files

  test("contract master: empty at first; an incomplete form sends nothing; a dry run stores nothing; the apply stores it and the master shows it beside the sizing terms; the same day again is 'already stored'", async ({ page }) => {
    await signIn(page, ADMIN); const form = await openImport(page);
    await expect(page.getByTestId("cm-empty")).toContainText("the contract master is empty");
    await form.getByRole("button", { name: "Compare with the stored master (dry run)" }).click();
    await expect(page.getByTestId("cm-problem")).toHaveText("Choose the instruments file."); expect(await kinds(page)).toEqual([]);
    await fillForm(page); await form.getByRole("button", { name: "Compare with the stored master (dry run)" }).click();
    const diff = page.getByTestId("cm-diff"); await expect(diff).toContainText("Dry run. Nothing has been stored."); await expect(diff).toContainText("an empty master");
    await expect(page.getByTestId("cm-counts")).toContainText("5 added"); await expect(page.getByTestId("cm-empty")).toBeVisible(); // still empty: a dry run writes nothing
    const apply = page.getByTestId("cm-apply"); await expect(apply).toHaveText("Apply: append 5 row(s) from 2026-12-03"); await apply.click();
    await expect(page.getByTestId("cm-done")).toHaveText("Stored: 5 row(s) appended from 2026-12-03. Earlier rows were not changed.");
    expect(await kinds(page)).toEqual(["CONTRACT_MASTER_DIFF", "CONTRACT_MASTER"]);
    const kite = page.getByTestId("cm-kite"); await expect(kite).toContainText("Kite: last file describes 2026-12-03 (today)"); await expect(page.getByTestId("cm-empty")).toHaveCount(0);
    await openDetails(page); await expect(page.getByText(/It is not an exchange circular and it sizes nothing/).locator("visible=true").first()).toBeVisible(); // the explanation is folded ("less to read"): open it first, as other specs do
    const listed = page.getByRole("table", { name: "What Kite lists, beside the sizing terms" }); await expect(listed).toContainText("Differs from the sizing term"); await expect(listed).toContainText("Sizing keeps using the sizing term");
    await fillForm(page); await form.getByRole("button", { name: "Compare with the stored master (dry run)" }).click();
    await expect(page.getByTestId("cm-done")).toContainText("This exact file is already stored"); await expect(page.getByTestId("cm-apply")).toHaveCount(0);
  });

  test("contract master: changing the form after a dry run discards it (only the diff on screen can be applied)", async ({ page }) => {
    await signIn(page, ADMIN); const form = await openImport(page); await fillForm(page);
    await form.getByRole("button", { name: "Compare with the stored master (dry run)" }).click(); await expect(page.getByTestId("cm-apply")).toBeVisible();
    await page.getByLabel("Day the file describes").fill("2026-12-04"); await expect(page.getByTestId("cm-apply")).toHaveCount(0); await expect(page.getByTestId("cm-diff")).toHaveCount(0);
    expect(await kinds(page)).toEqual(["CONTRACT_MASTER_DIFF"]);
  });

  test("a trader reaches neither the screen nor the import route", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/admin/datasets"); await expect(page.getByRole("heading", { name: "Platform datasets", level: 1 })).toHaveCount(0);
    expect([403, 404]).toContain((await page.request.get("/api/session/admin/quant/platform")).status());
  });

  test("stored reconciliation: absent by default; with one provider it reads NOT AVAILABLE (never a pass); a divergent pair names both providers and calls neither correct", async ({ page, request }) => {
    await signIn(page, ADMIN); await page.goto("/admin/data-sources");
    await expect(page.getByTestId("reconciliation")).toContainText("needs a second provider's data"); await expect(page.getByTestId("reconciliation-stored")).toHaveCount(0);
    await request.post(`${STUB}/__stored-recon?state=NOT_AVAILABLE`); await page.reload();
    const s = page.getByTestId("reconciliation-stored"); await expect(s).toContainText("NOT AVAILABLE Stored observations (provider-reconciliation-v1): only one provider is connected");
    await expect(s).toContainText("Providers with stored data: yahoo-finance."); await expect(s.locator("li")).toHaveCount(0); await expect(s).not.toContainText("MATCH");
    await request.post(`${STUB}/__stored-recon?state=DIVERGENT`); await page.reload();
    await expect(s).toContainText("neither provider is taken as the truth"); await expect(s.locator("li")).toHaveCount(1);
    await expect(s.locator("li")).toContainText(/DIVERGENT NSE:NIFTY BANK: kite 52000 at .+ and upstox 52700 at .+ \(close_beyond_tolerance\)/);
  });

  for (const { theme, width } of A11Y_MATRIX) test(`${theme} ${width}px: the stored contract master, its import form with a dry run, and the stored reconciliation pass axe`, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 }); await setTheme(page, theme); await signIn(page, ADMIN);
    const form = await openImport(page); await fillForm(page); await form.getByRole("button", { name: "Compare with the stored master (dry run)" }).click(); await expect(page.getByTestId("cm-diff")).toBeVisible();
    await expectAccessible(page, "[data-testid='cm-form']");
    await page.getByTestId("cm-apply").click(); await expect(page.getByTestId("cm-kite")).toBeVisible();
    await expectAccessible(page, "section[aria-labelledby='pd-cm']");
    await request.post(`${STUB}/__stored-recon?state=DIVERGENT`); await page.goto("/admin/data-sources"); await expect(page.getByTestId("reconciliation-stored")).toBeVisible();
    await expectAccessible(page, "[data-testid='feed-quality']");
  });
});
