import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { STUB, expect, signIn, test } from "./fixtures";

/**
 * 21 Nov 2026: a feed connection's lifecycle as the server derives it, rendered in News & research sources for EVERY state. The stub pins a state (TEST-ONLY control) or follows its own
 * approvals; the browser must show what succeeded, what failed, whether data was received, whether approval is needed and the next permitted action, and must never offer an action the
 * state does not permit (a blocked source has no approval button).
 */
const LC1 = { email: "lc1@example.test", password: "lc1-pass-123" };
const pin = async (page: Page, state: string | null): Promise<void> => { const r = await page.request.post(`${STUB}/__lifecycle?email=${encodeURIComponent(LC1.email)}&state=${state ?? ""}`); expect(r.ok()).toBe(true); };
const open = async (page: Page): Promise<ReturnType<Page["getByTestId"]>> => {
  // a full page load each time: the sources answer is cached for 10 s, and a hash change alone would reuse it
  await page.goto("about:blank"); await page.goto("/integrations#news"); await page.getByRole("button", { name: "Details of RSS / Atom feed (your own)" }).click(); await page.getByRole("button", { name: "Open My feed" }).click();
  const panel = page.getByTestId("source-connection"); await expect(panel.getByTestId("source-lifecycle")).toBeVisible(); return panel;
};
const STATES: Array<[string, string, RegExp, RegExp]> = [
  ["NOT_CONFIGURED", "Setup not finished", /A required setting is missing/, /Complete the connection's settings/],
  ["CONFIGURED", "Not tested yet", /has not been tested yet/, /Run the connection test/],
  ["CONNECTION_FAILED", "Needs attention", /redirects to www\.nseindia\.in, which is not this source's website\. TWINS never follows a redirect/, /Correct the address/],
  ["TEST_PASSED", "Connected", /did not count the feed's entries/, /Run the connection test/],
  ["WAITING_FOR_DATA", "Waiting for data", /10 entries, but 10 have a publication time with no time zone/, /declare the time format and zone the publisher documents/],
  ["WAITING_FOR_LICENCE_APPROVAL", "Waiting for approval", /verified, but its licence is not approved/, /Request licence approval/],
  ["LICENCE_PENDING", "Waiting for approval", /an administrator has not decided yet/, /Wait for an administrator's decision/],
  ["VERIFIED", "Verified", /Verified and approved\. It is not turned on/, /Turn it on/],
  ["ACTIVE", "Active", /Turned on\. Evidence was last stored/, /Collect now/],
  ["PAUSED", "Paused", /Verified and approved, but turned off/, /Turn it on/],
  ["BLOCKED", "Blocked by provider", /Blocked: The publisher refuses automated readers/, /written permission/],
  ["DISCONNECTED", "Disconnected", /You disconnected this connection/, /Reconnect it/],
];

test.describe("Source lifecycle (RSS / Atom, 21 Nov 2026)", () => {
  test.afterEach(async ({ page }) => { expect((await page.request.post(`${STUB}/__lifecycle?email=${encodeURIComponent(LC1.email)}&reset=1`)).ok()).toBe(true); }); // its own approvals never reach other tests' administrator queues
  test("every lifecycle state says what happened, each stage on its own, and the next permitted action", async ({ page }) => {
    await signIn(page, LC1);
    for (const [state, label, reason, next] of STATES) {
      await pin(page, state); const panel = await open(page), lc = panel.getByTestId("source-lifecycle");
      await expect(lc, state).toHaveAttribute("data-state", state === "LICENCE_PENDING" ? "WAITING_FOR_LICENCE_APPROVAL" : state);
      await expect(lc.getByText(label.toUpperCase(), { exact: true }), state).toBeVisible();
      await expect(lc.getByTestId("source-reason"), state).toHaveText(reason); await expect(lc.getByTestId("source-next"), state).toContainText(next);
      await expect(lc.getByTestId("stage-auth"), state).toContainText("not required");
      await expect(panel.getByTestId("source-state"), state).toHaveText(label);
      // an action is offered only when it is the next permitted one
      await expect(lc.getByRole("button", { name: "Request licence approval" }), state).toHaveCount(state === "WAITING_FOR_LICENCE_APPROVAL" ? 1 : 0);
      await expect(lc.getByTestId("declare-zone"), state).toHaveCount(state === "WAITING_FOR_DATA" ? 1 : 0);
    }
  });
  test("a test that saw data is not data received; active shows the publisher's answer to the last collection", async ({ page }) => {
    await signIn(page, LC1);
    await pin(page, "WAITING_FOR_LICENCE_APPROVAL"); let lc = (await open(page)).getByTestId("source-lifecycle");
    await expect(lc.getByTestId("stage-data")).toHaveText("20 entries listed · 20 acceptable as evidence"); await expect(lc.getByTestId("stage-verified")).toHaveText("yes");
    await expect(lc.getByTestId("stage-received")).toHaveText("no evidence stored yet"); await expect(lc.getByTestId("stage-active")).toHaveText("no");
    await pin(page, "ACTIVE"); lc = (await open(page)).getByTestId("source-lifecycle");
    await expect(lc.getByTestId("stage-received")).toContainText(/^yes, evidence last stored/); await expect(lc.getByTestId("stage-received")).toContainText("succeeded, HTTP 200, a feed with entries, 2 new");
  });
  test("requesting approval from the lifecycle panel, and declaring the publisher's time zone for zone-less times", async ({ page }) => {
    await signIn(page, LC1);
    await pin(page, "WAITING_FOR_DATA"); let panel = await open(page);
    await panel.getByLabel("The publisher's time format").fill("DD MMM YYYY HH:mm:ss"); await panel.getByLabel("The fixed UTC offset the publisher documents").fill("+05:30");
    await panel.getByRole("button", { name: "Request approval with this time zone" }).click();
    await expect(panel.getByRole("table", { name: "Approvals" })).toContainText(/pending/i);
    const calls = (await (await page.request.get(`${STUB}/__approvals`)).json()) as { news: Array<{ user: string; path: string; bodyKeys: string[] }> };
    expect(calls.news.filter((c) => c.user === LC1.email && c.path.endsWith("/licence-request")).at(-1)?.bodyKeys).toEqual(["dates"]);
    // the stub now follows its own approvals: pending
    panel = await open(page); await expect(panel.getByTestId("source-lifecycle")).toHaveAttribute("data-state", "WAITING_FOR_LICENCE_APPROVAL"); await expect(panel.getByTestId("source-reason")).toHaveText(/an administrator has not decided yet/);
  });
  test("a blocked source offers no approval anywhere on the page, and the page passes an accessibility check", async ({ page }) => {
    await signIn(page, LC1); await pin(page, "BLOCKED"); const panel = await open(page);
    await expect(panel.getByRole("button", { name: /Request licence approval|Request approval with this time zone/ })).toHaveCount(0);
    await expect(panel.getByTestId("stage-approval")).toHaveText("not possible (see why above)");
    await page.emulateMedia({ reducedMotion: "reduce" }); await page.waitForLoadState("networkidle");
    const r = await new AxeBuilder({ page }).include('[data-testid="source-connection"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze(); expect(r.violations).toEqual([]);
  });
});
