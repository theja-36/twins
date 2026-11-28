import { expect, test } from "@playwright/test";
import { ADMIN, TRADER, signIn, openDetails } from "./fixtures";

const CAPITAL = { email: "capital@example.test", password: "capital-pass-123" };

test.describe("Alerts (trader): derived from the trader's own records", () => {
  test("lists what needs attention with severity, time and a link to the source; says plainly it is derived; offers no write action", async ({ page }) => {
    await signIn(page, CAPITAL); await page.goto("/alerts");
    await expect(page.getByRole("heading", { name: "Alerts", level: 1 })).toBeVisible();
    await expect(page.getByText(/no notification inbox in the backend for a user/i)).toBeVisible(); // Phase 4: the "DERIVED" banner is now a note strip with the same words
    await expect(page.getByText("Daily loss halt is in force")).toBeVisible(); await page.getByRole("button", { name: /Daily loss halt is in force/ }).click(); await expect(page.getByText("daily loss limit reached")).toBeVisible(); // Phase 4: an alert's detail is read in its review panel await expect(page.locator(".alert-row.critical").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Capital & Risk" }).first()).toHaveAttribute("href", "/capital-risk");
    await expect(page.getByRole("button", { name: /approve|reject|cancel|place|execute/i })).toHaveCount(0);
  });
  test("unread markers, severity filter and Mark all as read (saved to the account: it survives a reload and a new browser, and nothing is kept in browser storage)", async ({ page, browser }) => {
    await signIn(page, CAPITAL); await page.goto("/alerts");
    await expect(page.getByRole("status").filter({ hasText: /unread/ })).toBeVisible(); expect(await page.locator(".alert-row.unread").count()).toBeGreaterThan(0);
    await page.getByRole("button", { name: /^Critical/ }).click(); expect(await page.locator(".alert-row").count()).toBeGreaterThan(0); await expect(page.locator(".alert-row:not(.critical)")).toHaveCount(0);
    await page.getByRole("button", { name: /^All/ }).click();
    await page.getByRole("button", { name: "Mark all as read" }).click(); await expect(page.getByText("All read")).toBeVisible(); await expect(page.locator(".alert-row.unread")).toHaveCount(0);
    await expect(page.getByText("What you have read is saved to your account.")).toBeVisible();
    await page.reload(); await expect(page.getByText("All read")).toBeVisible(); // the marker survived the reload
    expect(await page.evaluate(() => Object.keys(window.localStorage).filter((k) => k.startsWith("twins-alerts-seen:")).length)).toBe(0); // the server keeps it; this browser stores nothing for it
    expect(await page.evaluate(() => JSON.stringify(window.localStorage))).not.toMatch(/tws_|token|decision|halt/i);
    // a second, clean browser signed in as the same user sees the same read state
    const other = await browser.newContext(), p2 = await other.newPage();
    await signIn(p2, CAPITAL); await p2.goto("/alerts"); await expect(p2.getByText("All read")).toBeVisible(); await expect(p2.locator(".alert-row.unread")).toHaveCount(0);
    await other.close();
  });
  test("an administrator cannot open the trader alerts (private screen)", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/alerts"); await expect(page.getByRole("heading", { name: "Not available to administrators" })).toBeVisible();
  });
});

test.describe("Administrator observability (read-only)", () => {
  test("Alerts & Notifications: the platform's events with severity and read state, links only where an administrator has a screen, unreadable sources named", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/admin/alerts");
    await expect(page.getByRole("heading", { name: "Alerts & Notifications", level: 1 })).toBeVisible();
    await expect(page.getByText("KILL_SWITCH_ACTIVE is ON (last change)")).toBeVisible(); await expect(page.getByText("e2e operator reason")).toBeVisible(); await expect(page.locator(".alert-row.critical")).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Platform overview" }).last()).toHaveAttribute("href", "/admin/system"); await expect(page.getByRole("link", { name: "Workers & Queues" }).last()).toHaveAttribute("href", "/admin/observability");
    await expect(page.getByText(/could not be read: paper_trade/)).toBeVisible(); await expect(page.getByText("never-shown")).toHaveCount(0);
    await expect(page.locator("main button:not(.rrow)").filter({ hasText: /approve|reject|cancel|delete|clear/i })).toHaveCount(0); // Phase 4: each alert row is a button named by its own title; only controls are checked
  });
  test("Workers & Queues: counts, connected workers, newest job and failure; an unreadable queue is named, a queue with 0 workers is flagged; says what the figures mean", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/admin/observability");
    await expect(page.getByRole("heading", { name: "Workers & Queues", level: 1 })).toBeVisible();
    const table = page.getByRole("table", { name: "Queues" }); await expect(table).toBeVisible(); await expect(table.getByText("signal_queue")).toBeVisible(); await expect(table.getByText("market_queue")).toBeVisible();
    await expect(page.getByText(/Not readable: opportunity_queue/)).toBeVisible();
    // R3: heartbeats now exist; the screen says a connected worker is not proof of health and where progress-based health is (it used to say there was no heartbeat)
    await expect(page.getByText(/A connected worker is not proof of health/).first()).toBeVisible(); await expect(page.getByText(/Operations Centre/).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /retry|remove|pause|clean|obliterate/i })).toHaveCount(0);
  });
  test("Audit Trail: the newest rows without payloads, a row-count selector that changes the request, and the verification caveat", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/admin/audit");
    await expect(page.getByRole("heading", { name: "Audit Trail", level: 1 })).toBeVisible(); await expect(page.getByRole("table", { name: "Audit events" })).toBeVisible(); await expect(page.getByText("auth.login").first()).toBeVisible(); await expect(page.getByText("metadata-must-not-leak")).toHaveCount(0);
    const req = page.waitForRequest((r) => r.url().includes("/api/session/admin/audit") && r.url().includes("limit=100")); await page.getByLabel("Rows to show").selectOption("100"); await req;
    await expect(page.getByText(/verified by the operator/i).first()).toBeVisible();
    // the verifier's last written result: a pass with the chains it covered; never a pass the page computed itself
    const v = page.getByTestId("audit-verification"); await expect(v).toHaveAttribute("data-state", "PASS"); await expect(v).toContainText("The last verification passed."); await expect(v).toContainText("audit_events 1313 rows");
  });
  test("Audit Trail: a failed verification is shown as a failure with its first problem and the last pass; an unconfigured installation claims nothing", async ({ page }) => {
    await signIn(page, ADMIN);
    await page.route("**/api/session/admin/audit**", async (route) => { const r = await route.fetch(), j = await r.json(); await route.fulfill({ response: r, json: { ...j, verification: { state: "FAIL", checkedAt: "2026-11-19T06:00:00.000Z", lastPassAt: "2026-11-18T06:00:00.000Z", firstFailure: "hash_mismatch", chains: [] } } }); });
    await page.goto("/admin/audit"); const v = page.getByTestId("audit-verification"); await expect(v).toHaveAttribute("data-state", "FAIL"); await expect(v).toContainText("FOUND AN INTEGRITY PROBLEM"); await expect(v).toContainText("First problem: hash_mismatch."); await expect(v).toContainText("Last pass");
    await page.unroute("**/api/session/admin/audit**"); await page.context().clearCookies(); await signIn(page, { email: "adminempty@example.test", password: "adminempty-pass-123" }); await page.goto("/admin/audit");
    await expect(page.getByTestId("audit-verification")).toHaveAttribute("data-state", "NOT_CONFIGURED"); await expect(page.getByTestId("audit-verification")).toContainText("has not been checked from here");
  });
  test("Data Sources: Telegram, outbox and scans as recorded with server-computed ages, FIXTURE labelled, no fresh/stale verdict, providers listed as unavailable", async ({ page }) => {
    await signIn(page, ADMIN); await page.goto("/admin/data-sources");
    await expect(page.getByRole("heading", { name: "Data Sources", level: 1 })).toBeVisible(); await expect(page.getByText("Telegram capture")).toBeVisible(); await expect(page.getByText("Intake outbox")).toBeVisible(); await expect(page.getByText("3,335 s ago")).toBeVisible();
    await expect(page.getByRole("table", { name: "Newest opportunity scans" })).toBeVisible(); await expect(page.getByText("FIXTURE").first()).toBeVisible(); await openDetails(page); await expect(page.getByText(/Market-data providers/)).toBeVisible();
    // the observability sections invent no fresh/stale verdict; since Phase 6 step 8 the ONLY verdicts on this page are the feed-quality panel's, computed by the SERVER (freshness-policy-v1) and tagged with their state
    const verdicts = page.getByText(/^(fresh|stale)$/i);
    expect(await verdicts.evaluateAll((els) => els.filter((e) => !e.closest("[data-testid='feed-quality']")).length)).toBe(0);
    expect(await verdicts.evaluateAll((els) => els.every((e) => e.hasAttribute("data-freshness")))).toBe(true);
  });
  test("a trader opening any administrator observability page is told it is not available (no data)", async ({ page }) => {
    await signIn(page, TRADER);
    for (const p of ["/admin/alerts", "/admin/observability", "/admin/audit", "/admin/data-sources"]) { await page.goto(p); await expect(page.getByRole("heading", { name: "Not available to you" }), p).toBeVisible(); }
  });
});
