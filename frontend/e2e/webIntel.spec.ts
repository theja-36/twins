import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { STUB, expect, signIn, test, TRADER } from "./fixtures";

/** Web Intelligence (Crawlee) in the Integration Hub, through the real frontend and BFF against the e2e STUB backend (stub users web1/web2 are administrators). The real crawl path is proven in tests/integration/webintel. */
const who = (n: string) => ({ email: `${n}@example.test`, password: `${n}-pass-123` });
const a11y = async (page: Page): Promise<void> => { await page.emulateMedia({ reducedMotion: "reduce" }); await page.waitForLoadState("networkidle"); const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze(); expect(r.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]); };
const calls = async (page: Page): Promise<Array<{ user: string; method: string; path: string; bodyKeys: string[] }>> => ((await (await page.request.get(`${STUB}/__approvals`)).json()) as { web: Array<{ user: string; method: string; path: string; bodyKeys: string[] }> }).web;
const openSource = async (page: Page, name: string): Promise<void> => { await page.getByRole("button", { name: `Open ${name}` }).click(); await expect(page.getByTestId("web-source")).toBeVisible(); };

test.describe("Web intelligence (Integration Hub → Advanced)", () => {
  test("simple list; a held source shows its hold in full and resumes only by an administrator's action", async ({ page }) => {
    await signIn(page, who("web1")); await page.goto("/integrations#advanced"); await page.getByRole("button", { name: /Web intelligence/ }).click(); await expect(page).toHaveURL(/#web$/);
    const list = page.getByRole("table", { name: "Websites" }); await expect(list).toContainText("Exchange notices"); await expect(list).toContainText("On hold");
    await expect(page.getByTestId("web-queue")).toContainText("1 failed for good");
    await openSource(page, "Regulator circulars");
    await expect(page.getByTestId("web-hold")).toBeVisible(); await expect(page.getByTestId("web-hold")).toContainText(/site changed shape.*listing page has no article links.*approved rules were not changed/i);
    await expect(page.getByRole("button", { name: "Crawl now" })).toHaveCount(0);
    await page.getByRole("button", { name: "Resume after review" }).click(); await page.getByLabel("What you checked (required, at least 10 characters)").fill("listing restored"); await page.getByRole("button", { name: "Resume", exact: true }).click();
    await expect(page.getByTestId("web-hold")).toHaveCount(0); await expect(list.getByText("On hold")).toHaveCount(0);
    expect((await calls(page)).filter((c) => c.path.endsWith("/resume")).map((c) => c.bodyKeys.join())).toEqual(["note"]);
    await a11y(page);
  });
  test("evidence class (Phase 3 / 3.1): decided by the website's domain, never by its name; unverified items never support, caution or stop a trade", async ({ page }) => {
    await signIn(page, who("web1")); await page.goto("/integrations#advanced"); await page.getByRole("button", { name: /Web intelligence/ }).click(); await expect(page).toHaveURL(/#web$/);
    await openSource(page, "Exchange notices"); // named like an exchange, hosted on example.org: unverified
    const line = page.getByTestId("web-evidence-class"); await expect(line).toBeVisible();
    await expect(line).toContainText("Evidence class: unverified"); await expect(line).toContainText("never support, caution or stop a trade"); await expect(line).not.toContainText("official source");
    expect(await line.evaluate((el) => !!el.closest("details"))).toBe(false); // shown, never folded
  });
  test("rules: the server's validation is shown; a working preview shows the extracted articles and the site's feed; save as a version; a second administrator approves it", async ({ page, browser }) => {
    await signIn(page, who("web1")); await page.goto("/integrations#web"); await openSource(page, "Exchange notices"); await page.getByRole("tab", { name: "Rules" }).click();
    const ed = page.getByTestId("web-rule-editor"); const link = ed.getByLabel("Links to follow (CSS selector)");
    await link.fill("a.story["); await ed.getByRole("button", { name: "Preview on the live site" }).click(); await expect(page.getByTestId("web-rule-issues")).toContainText("this is not a valid CSS selector");
    await link.fill("a.story"); await ed.getByRole("button", { name: "Preview on the live site" }).click();
    const pv = page.getByTestId("web-preview"); await expect(pv.getByRole("table", { name: "Extracted articles" })).toContainText("Notice 1 on settlement holidays"); await expect(pv).toContainText(/publishes a feed/);
    await ed.getByLabel("Note for the history (optional)").fill("narrower link selector"); await ed.getByRole("button", { name: "Save as a new version" }).click();
    await expect(page.getByTestId("web-proposed")).toContainText("Version 2 saved as a draft");
    // 0080: the proposer cannot approve their own rules (the owner's default policy); a second administrator decides them in News Source Approvals
    await expect(page.getByTestId("web-rules-second-admin")).toContainText("second administrator"); await expect(page.getByTestId("web-draft").getByRole("button", { name: "Approve version 2" })).toBeDisabled();
    const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.241" } }), p2 = await ctx.newPage(); await signIn(p2, who("web2")); await p2.goto("/admin/news-approvals");
    const queue = p2.getByRole("table", { name: "Extraction rules waiting" }); await expect(queue).toContainText("Exchange notices"); await expect(queue).toContainText("written for https://www.example.org/notices/");
    await queue.getByRole("button", { name: "Approve rules version 2 of Exchange notices" }).click(); await expect(p2.getByText("No extraction rules are waiting.")).toBeVisible(); await ctx.close();
    await page.reload(); await openSource(page, "Exchange notices"); await page.getByRole("tab", { name: "Rules" }).click();
    const versions = page.getByRole("table", { name: "Rule versions" }); await expect(versions.locator("tbody tr").first()).toContainText("approved"); await expect(versions).toContainText("superseded");
    const sent = (await calls(page)).filter((c) => c.method === "POST"); expect(sent.find((c) => c.path.endsWith("/versions"))?.bodyKeys.sort()).toEqual(["basedOnVersion", "note", "rules"]);
    await a11y(page);
  });
  test("crawls: Crawl now queues one job; a dead-lettered crawl can be replayed; every fetched page is one click away", async ({ page }) => {
    await signIn(page, who("web1")); await page.goto("/integrations#web"); await openSource(page, "Exchange notices");
    await page.getByRole("button", { name: "Crawl now" }).click(); await expect(page.getByTestId("web-crawl-done")).toContainText("Crawl queued");
    const jobs = page.getByTestId("web-jobs"); await expect(jobs).toContainText(/slow down/);
    await jobs.getByRole("button", { name: "Replay crawl" }).first().click();
    await expect.poll(async () => (await calls(page)).filter((c) => c.path.endsWith("/replay")).length).toBe(1);
    await jobs.getByRole("button", { name: /^Details/ }).first().click(); const d = page.getByTestId("web-job-detail"); await expect(d.getByRole("table", { name: "Pages fetched" })).toContainText("https://www.example.org/notices/item-1.html"); await expect(d).toContainText("New evidence");
    expect((await calls(page)).filter((c) => c.path.endsWith("/crawl")).map((c) => c.bodyKeys.join())).toEqual(["idempotencyKey"]);
  });
  test("website terms: a failed test hides nothing and says which check failed; the request names the terms page; a second administrator approves it with a note; a revocation keeps who approved", async ({ page, browser }) => {
    await signIn(page, who("web1")); await page.goto("/integrations#web");
    await expect(page.getByRole("table", { name: "Websites" })).toContainText("Needs terms approval"); await openSource(page, "Market news");
    const setup = page.getByTestId("web-setup"); await expect(setup.getByTestId("web-test-why")).toHaveText("The last test failed: the site refused to serve its robots.txt, and TWINS then treats the site as not to be crawled (HTTP 403).");
    // Phase 2.1: the terms come first; until they are approved TWINS contacts the website for nothing (no test, no preview, no new rules)
    await expect(setup.getByRole("button", { name: "Test connection" })).toBeDisabled(); await expect(setup.getByRole("button", { name: "Open the rules" })).toBeEnabled(); await expect(setup.getByRole("button", { name: "Turn on" })).toBeDisabled();
    await expect(page.getByTestId("web-fetch-refusal")).toContainText("only after an administrator approves its terms");
    await page.getByRole("tab", { name: "Rules" }).click(); await expect(page.getByTestId("web-rules-fetch-blocked")).toBeVisible(); await expect(page.getByTestId("web-rule-editor").getByRole("button", { name: "Preview on the live site" })).toBeDisabled(); await page.getByRole("tab", { name: "Overview" }).click();
    await setup.getByRole("button", { name: "Review the terms" }).click(); await expect(page.locator("#wi-terms-h")).toBeFocused();
    const card = page.getByTestId("web-terms"); await expect(card.getByTestId("web-terms-status")).toHaveText("Not requested"); await expect(card).toContainText("https://www.example.com/markets/");
    await card.getByLabel("Terms page of this website (https)").fill("https://www.example.com/terms-of-use"); await card.getByRole("button", { name: "Request terms review" }).click();
    await expect(card.getByTestId("web-terms-status")).toHaveText("Waiting for an administrator"); await expect(page.getByRole("table", { name: "Websites" })).toContainText("Terms review waiting");
    // 0080: the requester cannot approve their own request; a second administrator decides it, seeing the website as it is now
    await expect(card.getByRole("button", { name: "Approve the terms…" })).toHaveCount(0); await expect(card.getByTestId("web-terms-second-admin")).toContainText("second administrator");
    const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.242" } }), p2 = await ctx.newPage(); await signIn(p2, who("web2")); await p2.goto("/admin/news-approvals");
    const pending = p2.getByRole("table", { name: "Pending approval requests" }), row = pending.getByRole("row").filter({ hasText: "Market news" });
    await expect(row.getByTestId("na-website")).toContainText("terms page: https://www.example.com/terms-of-use"); await expect(row.getByTestId("na-website-now")).toContainText("now: https://www.example.com/markets/");
    const approve = row.getByRole("button", { name: "Approve web-crawl" }); await expect(approve).toBeDisabled(); // a note is needed
    await p2.getByLabel("Note (recorded with the decision)").fill("section 4 allows headline aggregation"); await approve.click();
    // 0081: the approval records what was reviewed: the terms text as read on the terms page, the version it shows, when it was read
    const dlg = p2.getByRole("dialog", { name: "Approve the website terms" }), go = dlg.getByRole("button", { name: "Approve" }); await expect(go).toBeDisabled();
    await dlg.getByLabel("Terms text you reviewed (200 to 200 000 characters)").fill(`${"TERMS OF USE. Section 4: automated collection of headlines, links and short excerpts for research is permitted. ".repeat(3)}`);
    await dlg.getByLabel("Terms version or date, as the page shows it (or “not stated”)").fill("Last updated 1 Jan 2031"); await expect(dlg.getByTestId("na-terms-sha")).toHaveText(/^[0-9a-f]{16}…$/);
    await dlg.getByRole("checkbox").check(); await go.click(); await expect(pending.getByRole("row").filter({ hasText: "Market news" })).toHaveCount(0);
    await expect(p2.getByRole("table", { name: "Website terms decisions" })).toContainText("section 4 allows headline aggregation"); await ctx.close();
    await page.reload(); await openSource(page, "Market news"); const card2 = page.getByTestId("web-terms");
    await expect(card2.getByTestId("web-terms-status")).toHaveText("Approved"); await expect(card2).toContainText("by another administrator"); await expect(card2).toContainText("“section 4 allows headline aggregation”");
    await expect(card2.getByTestId("terms-evidence")).toContainText("version “Last updated 1 Jan 2031”"); await card2.getByRole("button", { name: "Show the reviewed text" }).click(); await expect(card2.getByTestId("terms-evidence-text")).toContainText("Section 4: automated collection");
    await expect(page.getByTestId("web-setup").getByRole("button", { name: "Test connection" })).toBeEnabled(); // now TWINS may contact the website
    await expect(page.getByTestId("web-setup").getByRole("button", { name: "Turn on" })).toBeDisabled(); // the test and the rules are still missing
    // revoking records who and why, and keeps who approved
    await card2.getByRole("button", { name: "Revoke the approval…" }).click(); const rdlg = page.getByRole("dialog", { name: "Revoke the terms approval" });
    await rdlg.getByLabel("Why (recorded with the revocation)").fill("the site's terms changed"); await rdlg.getByRole("button", { name: "Revoke" }).click();
    await expect(card2.getByTestId("web-terms-status")).toHaveText("Revoked"); await expect(card2.getByTestId("web-terms-revoked")).toContainText("by you · the site's terms changed"); await expect(card2).toContainText("by another administrator");
    const sent = ((await (await page.request.get(`${STUB}/__approvals`)).json()) as { news: Array<{ user: string; method: string; path: string; bodyKeys: string[] }> }).news.filter((c) => c.method === "POST"); // the stub's call log is shared by every spec
    expect(sent.find((c) => c.user === who("web1").email && c.path.endsWith("/licence-request"))?.bodyKeys).toEqual(["termsUrl"]); expect(sent.find((c) => c.user === who("web2").email && c.path.endsWith("/decide"))?.bodyKeys.sort()).toEqual(["decision", "note", "reviewedAt", "termsText", "termsVersion"]);
    expect(sent.find((c) => c.user === who("web1").email && c.path.endsWith("/revoke"))?.bodyKeys).toEqual(["reason"]);
    await a11y(page);
  });
  test("the website approval policy: only the platform owner changes it, with a reason; another administrator only reads it", async ({ page, browser }) => {
    await signIn(page, who("web1")); await page.goto("/admin/news-approvals"); const pol = page.getByTestId("na-policy");
    await expect(pol).toContainText("A second administrator must approve"); const btn = pol.getByRole("button", { name: "Allow the requester to approve" }); await expect(btn).toBeDisabled();
    await pol.getByLabel("Why the policy changes (10 to 500 characters)").fill("single operator this week"); await btn.click(); await expect(pol).toContainText("The requesting administrator may approve"); await expect(pol).toContainText("“single operator this week”");
    await pol.getByLabel("Why the policy changes (10 to 500 characters)").fill("second administrator again"); await pol.getByRole("button", { name: "Require a second administrator" }).click(); await expect(pol).toContainText("A second administrator must approve");
    const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.243" } }), p2 = await ctx.newPage(); await signIn(p2, who("web2")); await p2.goto("/admin/news-approvals");
    await expect(p2.getByTestId("na-policy")).toContainText("Only the platform owner changes this."); await expect(p2.getByTestId("na-policy").getByRole("button")).toHaveCount(0); await ctx.close();
    await a11y(page);
  });
  test("a trader cannot reach it, and the screen fits a phone without sideways scrolling", async ({ page, browser }) => {
    const tc = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.231" } }), tp = await tc.newPage(); await signIn(tp, TRADER);
    expect((await tp.request.get("/api/session/web/sources")).status()).toBe(404); await tc.close();
    await page.setViewportSize({ width: 360, height: 800 }); await signIn(page, who("web2")); await page.goto("/integrations#web"); await openSource(page, "Exchange notices");
    const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o.sw).toBeLessThanOrEqual(o.iw);
  });
});
