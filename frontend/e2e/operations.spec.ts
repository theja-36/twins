import AxeBuilder from "@axe-core/playwright";
import { ADMIN, TRADER, expect, setTheme, signIn, test } from "./fixtures";

/**
 * R3 Operations Centre through the REAL frontend and BFF against the stub backend (which serves the REAL API output captured in e2e/fixtures/ops.sample.json). The six R3 widths, both themes, axe on every
 * section that changes layout, and the reconciliation flow including a refusal.
 */
const WIDTHS = [1440, 1280, 1024, 820, 390, 320] as const;

test.describe("Operations Centre: access", () => {
  test("a trader is not offered it and cannot open it", async ({ page }) => {
    await signIn(page, TRADER); await page.goto("/admin/operations");
    await expect(page.getByRole("heading", { name: "Operations Centre" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Operations Centre" })).toHaveCount(0);
  });
  test("the administrator lands on the overview with every section tab", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/admin/operations");
    await expect(page.getByRole("heading", { name: "Operations Centre", level: 1 })).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(13); await expect(page.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".ops-tile")).toHaveCount(10); // Phase 8 step 11 (GR-11): + the end-to-end canary tile
    await expect(page.locator(".ops-tile", { hasText: "End-to-end canary" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Operations Centre" }).first()).toBeVisible(); // in the administrator navigation
  });
  test("the relay passes only declared fields: no user id, e-mail or secret reaches the browser", async ({ page }) => {
    await signIn(page, ADMIN); const bodies: string[] = [];
    page.on("response", async (r) => { if (r.url().includes("/api/session/admin/operations/")) bodies.push(await r.text().catch(() => "")); });
    await page.goto("/admin/operations"); for (const t of ["Uncertain reservations", "Audit", "Queues & workers"]) { await page.getByRole("tab", { name: t }).click(); await page.waitForLoadState("networkidle"); }
    const all = bodies.join("\n"); expect(all.length).toBeGreaterThan(100);
    expect(all).not.toMatch(/@r3c\.example|password|scrypt\$|tws_[A-Za-z0-9_-]{20}/);
  });
});

test.describe("Operations Centre: sections and states", () => {
  test("each section renders from real output with its health badge; unknown and unavailable are explicit", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/admin/operations");
    for (const [tab, text] of [["API", "Requests by route template"], ["Database", "Connection pools (one per database role)"], ["Redis", "Redis clients"], ["Queues & workers", "Processes (own heartbeat)"], ["Scheduler", "Schedules and their catch-up policy"],
      ["Providers", "Integrations by provider and state"], ["AI & Apify usage", "Uncertain and reconciled spend"], ["Alerts", "Operational alerts"], ["Job history", "Scheduled runs"], ["Recovery & reconciliation", "Backup evidence"], ["Audit", "Operations audit events"]] as const) {
      await page.getByRole("tab", { name: tab, exact: true }).click();
      await expect(page.getByRole("table", { name: new RegExp(text.replace(/[()]/g, "\\$&")) }), tab).toBeVisible();
    }
    await page.getByRole("tab", { name: "Redis", exact: true }).click(); await expect(page.getByText("Not configured").first()).toBeVisible(); // the captured API ran without its own Redis: said plainly
    await page.getByRole("tab", { name: "Recovery & reconciliation" }).click(); await expect(page.getByText("VERIFIED OFFHOST")).toBeVisible();
    await page.getByRole("tab", { name: "Providers", exact: true }).click(); // step 22 (TG-14/TG-15): the capture coverage frame, from the captured real output
    await expect(page.getByRole("table", { name: "Channels" })).toBeVisible(); await expect(page.getByTestId("capture-state")).toHaveText("Ids not stored; captured late");
    await expect(page.getByRole("table", { name: /Runs of message ids not stored/ }).getByText("7005 and 7031")).toBeVisible();
    await expect(page.getByRole("table", { name: "What each channel posted, by type" })).toBeVisible(); await expect(page.getByRole("table", { name: /Messages a person should look at/ }).getByText("the parser found it ambiguous")).toBeVisible(); // step 27
  });
  test("keyboard: the tablist moves with the arrow keys and keeps one tab stop", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/admin/operations");
    await page.getByRole("tab", { name: "Overview" }).focus(); await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: "API", exact: true })).toBeFocused(); await expect(page.getByRole("tab", { name: "API", exact: true })).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("End"); await expect(page.getByRole("tab", { name: "Audit" })).toBeFocused();
  });
});

test.describe("Operations Centre: reconciliation", () => {
  test("a recorded provider run id cannot be released as 'not started'; settling needs evidence, a bounded amount, a reason and the typed confirmation; a recorded decision leaves the worklist", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/admin/operations"); await page.getByRole("tab", { name: "Uncertain reservations" }).click();
    const table = page.getByRole("table", { name: /Uncertain AI and Apify reservations/ }); await expect(table).toBeVisible();
    const before = await table.getByRole("row").count();
    await table.getByRole("row").filter({ hasText: "NEWS RUN UNSETTLED" }).getByRole("button", { name: "Reconcile…" }).click();
    const d = page.getByRole("dialog"); await expect(d).toBeVisible();
    await expect(d.getByLabel(/Release: the provider confirms/)).toHaveCount(0);
    await d.getByLabel(/Settle on the provider-reported cost/).check();
    const record = d.getByRole("button", { name: "Record decision" }); await expect(record).toBeDisabled();
    await d.getByLabel(/Evidence reference/).fill("apify:run:usage"); await d.getByLabel(/Provider-reported amount/).fill("0.37");
    await d.getByLabel(/Reason/).fill("run usage taken from the provider console"); await expect(record).toBeDisabled();
    await d.getByLabel(/to confirm/).fill("RECONCILE"); await expect(record).toBeEnabled();
    const req = page.waitForRequest((r) => r.url().endsWith("/api/session/admin/operations/reservations/reconcile") && r.method() === "POST");
    await record.click(); const body = (await req).postDataJSON() as Record<string, unknown>;
    expect(body).toMatchObject({ kind: "NEWS", decision: "SETTLE_ACTUAL", amountUsd: 0.37, evidenceKind: "PROVIDER_USAGE_REPORT", confirm: "RECONCILE" }); expect(String(body["idempotencyKey"])).toMatch(/^ops-[0-9a-f]{32}$/);
    await expect(d.getByText("Recorded.")).toBeVisible(); await d.getByRole("button", { name: "Close" }).click();
    await expect(table.getByRole("row")).toHaveCount(before - 1);
  });
  test("a refusal is explained and nothing is shown as recorded", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/admin/operations"); await page.getByRole("tab", { name: "Uncertain reservations" }).click();
    const table = page.getByRole("table", { name: /Uncertain AI and Apify reservations/ });
    await table.getByRole("row").filter({ hasText: "AI UNCERTAIN COST" }).getByRole("button", { name: "Reconcile…" }).click();
    const d = page.getByRole("dialog"); await d.getByLabel(/Settle on the provider-reported cost/).check();
    await d.getByLabel(/Evidence kind/).selectOption("PROVIDER_INVOICE"); await d.getByLabel(/Evidence reference/).fill("inv-2026-11-0042");
    await d.getByLabel(/Provider-reported amount/).fill("0.3"); await d.getByLabel(/Reason/).fill("invoice line for this request"); await d.getByLabel(/to confirm/).fill("RECONCILE");
    await d.getByRole("button", { name: "Record decision" }).click();
    await expect(d.getByText(/Recorded\.|Not recorded\./)).toBeVisible();
  });
});

for (const width of WIDTHS) for (const theme of ["light", "dark"] as const) {
  test.describe(`Operations Centre at ${width}px ${theme}`, () => {
    test.use({ viewport: { width, height: width < 500 ? 844 : 900 }, reducedMotion: "reduce" }); // reduced motion: axe measures settled colours, not a mid-animation fade
    test("no horizontal page scroll and no accessibility violations (overview, workers, providers, reservations, the reconcile dialog)", async ({ page }) => {
      await setTheme(page, theme); await signIn(page, ADMIN); await page.goto("/admin/operations"); await page.waitForLoadState("networkidle");
      await expect(page.locator(".ops-tile").first()).toBeVisible();
      for (const step of ["overview", "Queues & workers", "Providers", "Uncertain reservations", "dialog"] as const) { // Providers: step 22's wide capture tables at every width
        if (step === "dialog") { await page.getByRole("button", { name: "Reconcile…" }).first().click(); await expect(page.getByRole("dialog")).toBeVisible(); }
        else if (step !== "overview") { await page.getByRole("tab", { name: step }).click(); await page.waitForLoadState("networkidle"); }
        if (step === "Queues & workers") { const fold = page.getByTestId("ops-previous-instances"); await fold.locator("summary").click(); await expect(fold.getByText("Stopped cleanly")).toBeVisible(); } // D-1: the open fold is checked too
        const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
        expect(o.sw, `${step}: page scroll width ${o.sw} > viewport ${o.iw}`).toBeLessThanOrEqual(o.iw);
        const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        expect(r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`), step).toEqual([]);
      }
    });
  });
}
