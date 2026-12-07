import type { Page } from "@playwright/test";
import { ADMIN, STUB, TRADER, expect, signIn, test } from "./fixtures";

/**
 * Real user flows end to end against the stub backend (5 Dec 2026 rebuild: Kite-style trader shell, Console-style admin pages, the trader's own brokers and live orders;
 * 6 Dec 2026: the trader's five places, Live orders folded into Positions › Live and Brokers into Account › Broker & live, the four steps to live trading).
 * Every step is what a person does: click the menu, read the page, fill a field, confirm a dialog. The stub is SYNTHETIC and never contacts a broker; its live MASTER SWITCH is off,
 * so Live can be selected but is never in effect. Each test starts from a clean stub state (/__reset) so the flows do not depend on each other or on the order they run in.
 */
const LIVE_PHRASE = "I UNDERSTAND LIVE ORDERS USE REAL MONEY";
const nav = (page: Page) => page.getByRole("navigation", { name: "Main" });
async function fresh(page: Page): Promise<void> { expect((await page.request.post(`${STUB}/__reset`)).ok()).toBe(true); }

test.describe("trader workflows", () => {
  test.beforeEach(async ({ page }) => { await fresh(page); await signIn(page, TRADER); });

  test("dashboard shows the waiting signal; approving it asks for confirmation and then it is done", async ({ page }) => {
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("1 signal is waiting for your");
    const card = page.getByRole("article", { name: "Waiting for you: BUY NIFTY (PAPER)" });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Approve" }).click();
    const dlg = page.getByRole("dialog", { name: "Approve this signal?" });
    await expect(dlg).toBeVisible(); await expect(dlg.getByTestId("waiting-confirm")).toContainText("1 lot(s)");
    await dlg.getByRole("button", { name: "Confirm approval" }).click();
    await expect(dlg).toBeHidden();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Nothing waits for you");
    await expect(card).toHaveCount(0);
    const calls = (await (await page.request.get(`${STUB}/__approvals`)).json()) as { inbox: Array<{ verb: string; user: string }> };
    expect(calls.inbox.filter((c) => c.user === TRADER.email).map((c) => c.verb)).toEqual(["approve"]);
    // the approval request is closed on the Signals page too
    await nav(page).getByRole("link", { name: "Signals" }).click();
    await expect(page.getByRole("heading", { name: "Signals", level: 1 })).toBeVisible();
    await expect(page.getByRole("region", { name: "Waiting for your decision" })).toHaveCount(0);
  });

  test("rejecting a signal needs a reason of at least five characters", async ({ page }) => {
    await nav(page).getByRole("link", { name: "Signals" }).click();
    const waiting = page.getByRole("region", { name: "Waiting for your decision" });
    await waiting.getByRole("button", { name: "Reject" }).click();
    const dlg = page.getByRole("dialog", { name: "Reject this signal?" }), go = dlg.getByRole("button", { name: "Reject" });
    await expect(go).toBeDisabled();
    await dlg.getByLabel("Why? (5 to 300 characters)").fill("no");
    await expect(go).toBeDisabled();
    await dlg.getByLabel("Why? (5 to 300 characters)").fill("Stop is too far from entry");
    await expect(go).toBeEnabled(); await go.click();
    await expect(dlg).toBeHidden();
    await expect(waiting).toHaveCount(0);
    const calls = (await (await page.request.get(`${STUB}/__approvals`)).json()) as { inbox: Array<{ verb: string; user: string; reason: string | null }> };
    expect(calls.inbox.filter((c) => c.user === TRADER.email)).toEqual([expect.objectContaining({ verb: "reject", reason: "Stop is too far from entry" })]);
  });

  test("Positions, Results (with the P&L calendar) and Account open from the five-place menu; the mode chip says Paper", async ({ page }) => {
    // 6 Dec 2026: five places; Live orders is Positions › Live and Brokers is Account › Broker & live
    for (const l of ["Dashboard", "Signals", "Positions", "Results", "Account"]) await expect(nav(page).getByRole("link", { name: l, exact: true })).toHaveCount(1);
    for (const l of ["Brokers", "Live orders"]) await expect(nav(page).getByRole("link", { name: l, exact: true })).toHaveCount(0);
    const chip = page.getByTestId("mode-chip");
    await expect(chip).toHaveText("Paper"); await expect(chip).toHaveAttribute("data-mode", "paper");
    await nav(page).getByRole("link", { name: "Positions" }).click();
    await expect(page).toHaveURL(/\/paper$/); await expect(page.getByRole("heading", { name: "Positions", level: 1 })).toBeVisible();
    await expect(page.getByRole("tab", { name: /^Paper( \d+)?$/ })).toHaveAttribute("aria-selected", "true");
    await nav(page).getByRole("link", { name: "Results" }).click();
    await expect(page).toHaveURL(/\/performance$/); await expect(page.getByRole("heading", { name: "Results", level: 1 })).toBeVisible();
    const cal = page.getByTestId("pnl-calendar");
    await expect(cal).toBeVisible(); await expect(cal.getByRole("list", { name: "Days" })).toBeVisible();
    expect(await cal.getByRole("listitem").count()).toBeGreaterThanOrEqual(28);
    await expect(page.getByTestId("pnl-error")).toHaveCount(0);
    await nav(page).getByRole("link", { name: "Account" }).click();
    await expect(page).toHaveURL(/\/capital-risk$/); await expect(page.getByRole("heading", { name: "Account", level: 1 })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Capital & risk" })).toHaveAttribute("aria-selected", "true");
    await expect(chip).toHaveText("Paper");
  });

  test("Positions › Live is one quiet sentence before any broker is connected; /live still opens it", async ({ page }) => {
    await nav(page).getByRole("link", { name: "Positions" }).click();
    await page.getByRole("tab", { name: "Live" }).click();
    await expect(page).toHaveURL(/\/live$/); await expect(page.getByRole("heading", { name: "Positions", level: 1 })).toBeVisible();
    await expect(page.getByText("Live trading is not set up")).toBeVisible();
    await expect(page.getByRole("button", { name: "New live order" })).toHaveCount(0); // nothing to look at, nothing to press
    await page.getByRole("link", { name: "Set up live trading" }).click();
    await expect(page).toHaveURL(/\/brokers$/); await expect(page.getByRole("tab", { name: "Broker & live" })).toHaveAttribute("aria-selected", "true");
    await page.goto("/live");
    await expect(page.getByRole("tab", { name: "Live" })).toHaveAttribute("aria-selected", "true");
  });

  test("Account › Broker & live: one sentence, four steps; connect, sign in, set limits, choose Live (not in effect while the master switch is off), back to Paper", async ({ page }) => {
    await nav(page).getByRole("link", { name: "Account" }).click();
    await page.getByRole("tab", { name: "Broker & live" }).click();
    await expect(page).toHaveURL(/\/brokers$/); await expect(page.getByRole("heading", { name: "Account", level: 1 })).toBeVisible();
    await expect(page.getByTestId("live-status")).toHaveText("You trade on Paper. To trade live: connect your broker → sign in today → set limits → switch.");
    await expect(page.getByText("Live trading is switched off on this server")).toBeVisible();
    const steps = page.getByRole("list", { name: "Steps to trade live" }), current = () => steps.locator("[aria-current='step']");
    await expect(current()).toContainText("Connect your broker");
    await expect(page.getByRole("button", { name: "Switch to Live…" })).toHaveCount(0); // not the next step yet
    // the technical checklist is folded under Details
    const details = page.getByTestId("live-details"), conditions = page.getByRole("list", { name: "Live trading conditions" });
    await details.locator("summary").click();
    await expect(conditions.getByRole("listitem").filter({ hasText: "Live trading switched on for this server" })).toContainText("Not met");

    // 1. connect (Dhan: the trader pastes a token; nothing reaches a broker)
    await page.getByRole("button", { name: "Connect your broker" }).click();
    let dlg = page.getByRole("dialog", { name: "Connect a broker" });
    await dlg.getByLabel("Broker", { exact: true }).selectOption({ label: "Dhan" });
    await dlg.getByLabel("Name for this connection").fill("My Dhan");
    await dlg.getByLabel("Dhan client ID").fill("1234567");
    await dlg.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(dlg).toBeHidden();
    const table = page.getByRole("table", { name: "Broker connections" }), row = table.getByRole("row").filter({ hasText: "My Dhan" });
    await expect(row).toContainText("Connected");
    // the form moves on to a broker that is still free (Dhan is connected now)
    await page.getByRole("button", { name: "Add a broker" }).click();
    dlg = page.getByRole("dialog", { name: "Connect a broker" });
    await expect(dlg.getByLabel("Broker", { exact: true }).locator("option", { hasText: "Dhan" })).toHaveCount(0);
    await expect(dlg.getByLabel("Broker", { exact: true })).not.toHaveValue("dhan");
    await dlg.getByRole("button", { name: "Cancel" }).click(); await expect(dlg).toBeHidden();

    // 2. sign in today
    await expect(current()).toContainText("Sign in today");
    await row.getByRole("button", { name: "Paste token" }).click();
    const paste = page.getByRole("dialog", { name: "Paste your Dhan access token" });
    await paste.getByLabel("Access token", { exact: true }).fill("synthetic-token-0123456789abcdef");
    await paste.getByRole("button", { name: "Save and verify" }).click();
    await expect(paste).toBeHidden(); await expect(row).toContainText("Verified");
    await expect(conditions.getByRole("listitem").filter({ hasText: "Your broker is connected and verified" })).toContainText("Met");

    // 3. live limits
    await expect(current()).toContainText("Set your live limits");
    await expect(page.getByText("Not set", { exact: true })).toBeVisible();
    await page.getByLabel("Daily loss limit (₹)").fill("5000");
    await page.getByLabel("Maximum value of one order (₹)").fill("100000");
    await page.getByLabel("Maximum open live positions").fill("2");
    await page.getByLabel("Lots per automatic order").fill("1");
    await page.getByRole("button", { name: "Save limits" }).click();
    await expect(page.getByText("Version 1", { exact: true })).toBeVisible();
    await expect(conditions.getByRole("listitem").filter({ hasText: "Your live limits are set" })).toContainText("Met");

    // 4. choose Live: the typed phrase is required; the selection is recorded but Live is NOT in effect, because the server's master switch is off
    await expect(current()).toContainText("Switch to Live");
    await page.getByRole("button", { name: "Switch to Live…" }).click();
    const live = page.getByRole("dialog", { name: "Switch to Live trading" }), confirm = live.getByRole("button", { name: "Switch to Live", exact: true });
    await expect(live.getByText("Real money", { exact: true })).toBeVisible();
    await expect(confirm).toBeDisabled();
    await live.getByLabel(`Type: ${LIVE_PHRASE}`).fill("I understand");
    await expect(confirm).toBeDisabled();
    await live.getByLabel(`Type: ${LIVE_PHRASE}`).fill(LIVE_PHRASE);
    await confirm.click(); await expect(live).toBeHidden();
    const mode = (k: string) => page.locator("dl[aria-label='Mode'] .kv-row").filter({ has: page.locator("dt", { hasText: k }) }).locator("dd");
    await expect(mode("You selected")).toHaveText("Live"); await expect(mode("In effect now")).toHaveText("Paper");
    await expect(page.getByTestId("live-status")).toContainText("You chose Live, but you still trade on Paper");
    await expect(page.getByTestId("live-status")).toContainText("live trading is switched off on this server");
    await expect(conditions.getByRole("listitem").filter({ hasText: "Live trading switched on for this server" })).toContainText("Not met");
    await expect(page.getByTestId("mode-chip")).toHaveText("Paper");

    // back to Paper is one click
    await page.getByRole("button", { name: "Switch to Paper now" }).click();
    await expect(mode("You selected")).toHaveText("Paper"); await expect(mode("In effect now")).toHaveText("Paper");
    await expect(page.getByRole("button", { name: "Switch to Paper now" })).toHaveCount(0);

    // Positions › Live now reads the broker funds, still refuses new live orders, and Cancel all is never blocked (with nothing open it answers 0 of 0)
    await nav(page).getByRole("link", { name: "Positions" }).click();
    await page.getByRole("tab", { name: "Live" }).click();
    await expect(page.getByText("Available at your broker")).toBeVisible();
    await expect(page.getByTestId("live-paper-note")).toContainText("You are on Paper");
    await expect(page.getByRole("button", { name: "New live order" })).toBeDisabled();
    await expect(page.getByText("No live order yet.")).toBeVisible();
    await page.getByRole("button", { name: "Cancel all" }).click();
    const all = page.getByRole("dialog", { name: "Cancel every open live order?" });
    await all.getByRole("button", { name: "Cancel all" }).click();
    await expect(all).toBeHidden(); await expect(page.getByText("0 of 0 cancelled.")).toBeVisible();
  });
});

test.describe("administrator workflows", () => {
  test.beforeEach(async ({ page }) => { await fresh(page); await signIn(page, ADMIN); });

  test("dashboard shows key figures and the signal flow; System health lists jobs and the filter works", async ({ page }) => {
    await expect(page).toHaveURL(/\/admin\/(system|operations)$/); // the administrator's landing page is the Dashboard
    await expect(page.getByRole("heading", { name: "Home", level: 1 })).toBeVisible();
    const figs = page.getByRole("list", { name: "Key figures" });
    await expect(figs.getByRole("listitem").filter({ hasText: "Active traders" })).toBeVisible();
    await expect(figs.getByRole("listitem").filter({ hasText: "Open alerts" })).toBeVisible();
    const flow = page.getByRole("list", { name: "How a signal flows through TWINS" });
    await expect(flow.getByRole("listitem")).toHaveCount(6);
    for (const s of ["capture", "read", "research", "review", "send", "paper"]) await expect(flow.getByTestId(`flow-${s}`)).toBeVisible();

    await nav(page).getByRole("link", { name: "System health" }).click();
    await expect(page).toHaveURL(/\/admin\/observability$/); await expect(page.getByRole("heading", { name: "System health", level: 1 })).toBeVisible();
    const rows = page.locator("[data-testid^='sys-']");
    await expect(rows.first()).toBeVisible();
    const total = await rows.count(); expect(total).toBeGreaterThan(5);
    const show = page.getByRole("group", { name: "Show" });
    for (const [chip, runs] of [["Switched off", ["off"]], ["Working", ["working"]], ["Needs a look", ["failing", "attention", "unknown"]]] as const) {
      const b = show.getByRole("button", { name: new RegExp(`^${chip}`) });
      const expected = Number((await b.locator(".count").textContent()) ?? "NaN");
      await b.click(); await expect(b).toHaveAttribute("aria-pressed", "true");
      await expect(rows).toHaveCount(expected);
      for (const r of await rows.all()) expect(runs as readonly string[]).toContain(await r.getAttribute("data-run"));
    }
    await show.getByRole("button", { name: /^All/ }).click();
    await expect(rows).toHaveCount(total);
  });

  test("Signals sent: the rule banner, what was sent automatically and what was held back; Release anyway asks for confirmation", async ({ page }) => {
    await nav(page).getByRole("link", { name: "Signals sent" }).click();
    await expect(page.getByRole("heading", { name: "Signals sent", level: 1 })).toBeVisible();
    await expect(page.getByTestId("auto-release-banner")).toContainText("Automatic release ON: score ≥ 75 (platform default)");
    const sent = page.getByTestId("sent-auto");
    await expect(sent.getByRole("table", { name: "Signals sent automatically" }).getByRole("row")).toHaveCount(3); // header + the two automatic releases
    await expect(sent).toContainText("Strength 82/100 (not a win probability");
    await expect(sent).toContainText("platform default");
    await expect(page.getByTestId("kpi-sent-auto")).toContainText("2");
    const held = page.getByRole("region", { name: "Candidates held back" }), cards = held.getByTestId("review-card");
    await expect(cards.first()).toBeVisible();
    const before = await cards.count();
    await expect(page.getByTestId("kpi-review-waiting")).toContainText(String(before)); // the count is the held-back list's length
    const first = cards.first(), label = ((await first.getAttribute("aria-label")) ?? "").replace("Held back: ", "");
    await expect(first.getByTestId("held-reason")).toContainText(/held back \(score \d+ < 75\)/);
    await first.getByRole("button", { name: `Release anyway ${label}` }).click();
    const dlg = page.getByRole("dialog", { name: "Release this signal anyway?" });
    await expect(dlg).toContainText("A review is final");
    await dlg.getByRole("button", { name: "Release anyway", exact: true }).click();
    await expect(dlg).toBeHidden();
    await expect(page.getByTestId("review-done")).toBeVisible();
    await expect(cards).toHaveCount(before - 1);
  });

  test("Signal history: Telegram sign-in banner, start an import, evaluate, learn and activate a rule set", async ({ page }) => {
    // a verified signal channel, added the way the administrator does it
    await nav(page).getByRole("link", { name: "Connections" }).click();
    const tg = page.getByTestId("conn-telegram");
    await tg.getByRole("button", { name: "Add a channel" }).click();
    const add = page.getByRole("dialog", { name: "Add a Telegram channel" });
    await add.getByLabel("Channel", { exact: true }).fill("@signaldesk");
    await add.getByRole("button", { name: "Add the channel" }).click();
    await page.getByRole("dialog", { name: "Channel added" }).getByRole("button", { name: "Close" }).click();
    await tg.getByTestId("conn-telegram-history").click();
    await expect(page).toHaveURL(/\/admin\/signal-history$/);
    await expect(page.getByRole("heading", { name: "Signal history", level: 1 })).toBeVisible();
    await expect(page.getByTestId("sh-telegram-banner")).toContainText("Telegram is not signed in.");
    // the capture client signs in and confirms the channel (test control; the owner does this on the server)
    expect((await page.request.post(`${STUB}/__telegram/capture`)).ok()).toBe(true);
    await page.reload();
    await expect(page.getByTestId("sh-telegram-banner")).toHaveCount(0);
    await page.getByLabel("Signal channel").selectOption({ label: "@signaldesk" });
    await page.getByLabel("How far back").selectOption({ label: "2 years" });
    await page.getByRole("button", { name: "Start import" }).click();
    const start = page.getByRole("dialog", { name: "Start this import?" });
    await expect(start).toContainText("2 years");
    await start.getByRole("button", { name: "Start import" }).click();
    await expect(start).toBeHidden();
    const imports = page.getByTestId("sh-imports");
    await expect(imports.getByRole("row").filter({ hasText: "@signaldesk" })).toContainText("Importing");
    await expect(imports.getByTestId("sh-progress").first()).toHaveText("25%");

    await page.getByTestId("sh-performance").getByRole("button", { name: "Evaluate" }).click();
    await page.getByRole("dialog", { name: "Evaluate the imported calls?" }).getByRole("button", { name: "Evaluate" }).click();
    await expect(page.getByTestId("sh-evaluate-done")).toContainText("Evaluated 120 calls");
    await page.getByTestId("sh-performance").getByRole("button", { name: "Direction" }).click();
    await expect(page.getByTestId("sh-performance").getByRole("table", { name: "Performance by direction" })).toContainText("Bullish");

    await page.getByTestId("sh-rules").getByRole("button", { name: "Learn" }).click();
    await page.getByRole("dialog", { name: "Learn a new rule set?" }).getByRole("button", { name: "Learn" }).click();
    await expect(page.getByTestId("sh-learn-done")).toContainText("Rule set version 1 made: 2 validated, 2 rejected");
    const set = page.getByTestId("sh-rule-set");
    await expect(set).toContainText("Rule set version 1"); await expect(set).toContainText("Proposed");
    await expect(set.getByRole("table", { name: "Rejected rules and why" })).toContainText("Too few held-out calls to confirm it.");
    await set.getByRole("button", { name: "Activate" }).click();
    const act = page.getByRole("dialog", { name: "Activate this rule set?" });
    await act.getByLabel("Why (10 to 300 characters)").fill("Both rules held up on the held-out period.");
    await act.getByRole("button", { name: "Activate" }).click();
    await expect(act).toBeHidden();
    await expect(set).toContainText("Active: used by the scanner");
    await expect(page.getByTestId("sh-rules")).toContainText("The scanner uses rule set version 1 (2 validated rules).");
  });

  test("Signal history: the evaluated channel's track record, a rebuild, and the owner uses its measured playbook after a confirmation", async ({ page }) => {
    await nav(page).getByRole("link", { name: "Connections" }).click();
    const tg = page.getByTestId("conn-telegram");
    await tg.getByRole("button", { name: "Add a channel" }).click();
    const add = page.getByRole("dialog", { name: "Add a Telegram channel" });
    await add.getByLabel("Channel", { exact: true }).fill("@signaldesk");
    await add.getByRole("button", { name: "Add the channel" }).click();
    await page.getByRole("dialog", { name: "Channel added" }).getByRole("button", { name: "Close" }).click();
    expect((await page.request.post(`${STUB}/__telegram/capture`)).ok()).toBe(true);
    await tg.getByTestId("conn-telegram-history").click();
    await expect(page).toHaveURL(/\/admin\/signal-history$/);
    const tr = page.getByTestId("sh-track-records");
    await expect(tr).toContainText("No imported channel yet");
    // the evaluation builds the channel's track record
    await page.getByTestId("sh-performance").getByRole("button", { name: "Evaluate" }).click();
    await page.getByRole("dialog", { name: "Evaluate the imported calls?" }).getByRole("button", { name: "Evaluate" }).click();
    await expect(page.getByTestId("sh-evaluate-done")).toContainText("Evaluated 120 calls");
    const row = tr.getByRole("row").filter({ hasText: "@signaldesk" });
    await expect(row).toContainText("A · high trust");
    await expect(row.getByTestId("sh-track-sample")).toHaveText("96");
    await expect(row.getByTestId("sh-track-playbook")).toHaveText("None");
    // a manual rebuild, confirmed
    await row.getByRole("button", { name: "Rebuild track record" }).click();
    await page.getByRole("dialog", { name: "Rebuild this track record?" }).getByRole("button", { name: "Rebuild", exact: true }).click();
    await expect(page.getByTestId("sh-track-done")).toContainText("Track record of @signaldesk rebuilt: A · high trust, 96 calls behind it.");
    // the platform owner uses the measured playbook: the dialog says it changes signal strength and needs a reason
    await row.getByRole("button", { name: "Use this channel's measured playbook" }).click();
    const dlg = page.getByRole("dialog", { name: "Use this channel's measured playbook?" });
    await expect(dlg).toContainText("This changes signal strength.");
    await expect(dlg).toContainText("68 later calls it was not built from");
    const use = dlg.getByRole("button", { name: "Use the playbook" });
    await expect(use).toBeDisabled();
    await dlg.getByLabel("Why (10 to 300 characters)").fill("Held up on two years of calls it never saw.");
    await use.click();
    await expect(dlg).toBeHidden();
    await expect(page.getByTestId("sh-track-done")).toContainText("@signaldesk now uses its measured playbook, version 1");
    await expect(row.getByTestId("sh-track-playbook")).toContainText("Measured playbook, version 1: 68 calls, +0.21R each");
  });

  test("Settings lists Signal history among the tools", async ({ page }) => {
    await nav(page).getByRole("link", { name: "Settings" }).click();
    await page.getByTestId("settings-tools").getByRole("link", { name: "Signal history" }).click();
    await expect(page).toHaveURL(/\/admin\/signal-history$/);
    await expect(nav(page).getByRole("link", { name: "Settings" })).toHaveAttribute("aria-current", "page");
  });

  test("Traders: creating a trader shows the one-time Access Code", async ({ page }) => {
    await nav(page).getByRole("link", { name: "Traders" }).click();
    await expect(page).toHaveURL(/\/admin\/traders$/);
    await page.getByRole("button", { name: "New trader" }).first().click();
    const form = page.getByRole("dialog", { name: "New trader" });
    await form.getByLabel("Name").fill("Workflow Trader");
    await form.getByLabel("E-mail").fill(`workflow-${Date.now()}@example.test`);
    await form.getByRole("button", { name: "Review" }).click();
    const confirm = page.getByRole("dialog", { name: "Create Workflow Trader?" });
    await confirm.getByRole("button", { name: "Create trader" }).click();
    const done = page.getByRole("dialog", { name: "Trader created" });
    await expect(done.getByTestId("access-code")).toHaveText(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){3,5}$/);
    await expect(done.getByText("Shown only once.")).toBeVisible();
    await done.getByRole("button", { name: "Done" }).click();
    await expect(done).toBeHidden();
    await expect(page.getByTestId("access-code")).toHaveCount(0); // closing hides it for good
  });

  test("the administrator's menu is six places", async ({ page }) => {
    const links = nav(page).getByRole("link");
    await expect(links.filter({ hasText: /^(Home|Signals sent|Traders|Connections|System health|Settings)$/ })).toHaveCount(6);
    await nav(page).getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/account$/); await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
    await expect(page.getByTestId("settings-tools").getByRole("link", { name: "AI agents" })).toBeVisible();
  });

  test("Connections: one card per connection; adding a Telegram channel and connecting OpenRouter work end to end", async ({ page }) => {
    await nav(page).getByRole("link", { name: "Connections" }).click();
    await expect(page).toHaveURL(/\/integrations$/); await expect(page.getByRole("heading", { name: "Connections", level: 1 })).toBeVisible();
    for (const c of ["kite", "telegram", "ai", "email", "news"]) await expect(page.getByTestId(`conn-${c}`)).toBeVisible();
    await expect(page.getByTestId("conn-kite-ends")).toContainText("06:00 IST");
    await expect(page.getByTestId("conn-email")).toContainText("TWINS_SMTP_HOST"); // the stub keeps mail in a local outbox

    const tg = page.getByTestId("conn-telegram");
    await tg.getByRole("button", { name: "Add a channel" }).click();
    const add = page.getByRole("dialog", { name: "Add a Telegram channel" });
    await add.getByLabel("Channel", { exact: true }).fill("@wfsignals");
    await add.getByRole("button", { name: "Add the channel" }).click();
    const added = page.getByRole("dialog", { name: "Channel added" });
    await expect(added).toContainText("@wfsignals"); await added.getByRole("button", { name: "Close" }).click();
    await expect(tg).toContainText("0 active of 1 (1 signal, 0 news)");

    const ai = page.getByTestId("conn-ai");
    await expect(ai).toContainText("Not connected");
    await ai.getByRole("button", { name: "Connect OpenRouter" }).click();
    const conn = page.getByRole("dialog", { name: "Connect OpenRouter" });
    await conn.getByLabel("API key").fill("sk-good-workflow-key-0123456789");
    await conn.getByRole("button", { name: "Store the key and test it" }).click();
    const on = page.getByRole("dialog", { name: "Turn on OpenRouter?" });
    await expect(on).toContainText("The key works."); await expect(on).toContainText("This may cost money.");
    await on.getByRole("button", { name: "Turn on" }).click();
    const done = page.getByRole("dialog", { name: "OpenRouter is on" });
    await done.getByRole("button", { name: "Close" }).click();
    await expect(ai.getByText("Connected", { exact: true })).toBeVisible();
  });

  test("Connections: any ONE of three market-data sources; Dhan is pasted (Client ID and token in one dialog), checked, switched on and then chosen", async ({ page }) => {
    await page.goto("/integrations");
    const source = page.getByTestId("conn-source"), choices = source.getByRole("group", { name: "Market data source" }), dhan = page.getByTestId("conn-dhan");
    for (const label of ["Kite (sign in every morning)", "Upstox (one token, valid 1 year)", "Dhan (token renewed by TWINS each day; needs Dhan's Data API plan)"]) await expect(choices.getByRole("button", { name: label, exact: true })).toBeVisible();
    await expect(source).not.toContainText("₹"); // no prices on the card: they change
    await expect(dhan).toContainText("Not connected"); await expect(dhan).toContainText("No: Kite is chosen");

    // Dhan cannot be chosen before a working Dhan connection exists (TWINS would be left without data)
    await choices.getByRole("button", { name: /^Dhan / }).click();
    const early = page.getByRole("dialog", { name: "Use Dhan for market data?" });
    await early.getByRole("button", { name: "Use Dhan" }).click();
    await expect(early.getByRole("alert")).toContainText("Dhan can be chosen only once your Dhan access token is pasted, checked and switched on.");
    await early.getByRole("button", { name: "Cancel" }).click();

    await dhan.getByRole("button", { name: "Paste Dhan token" }).click();
    const paste = page.getByRole("dialog", { name: "Paste the Dhan token" });
    await expect(paste).toContainText("never asks for your Dhan password, PIN or TOTP");
    await paste.getByLabel("Dhan Client ID").fill("1000000001");
    await paste.getByLabel("Access token", { exact: true }).fill("valid-dhan-token-0123456789abcdef");
    await paste.getByRole("button", { name: "Save and check the token" }).click();
    const works = page.getByRole("dialog", { name: "The Dhan token works" });
    await expect(works).toContainText("TWINS renews it by itself"); await expect(works).toContainText("choose Dhan under Market data source");
    await works.getByRole("button", { name: "Close" }).click();
    await expect(dhan.getByText("Connected", { exact: true })).toBeVisible();
    await expect(dhan.getByTestId("conn-dhan-expires")).toBeVisible(); await expect(dhan).toContainText("Not yet: the token was pasted");
    await expect(dhan.getByTestId("conn-dhan-indices")).toHaveCount(0); // NIFTY, BANKNIFTY and SENSEX are all confirmed for Dhan: no index is left unread
    await expect(dhan.getByTestId("conn-dhan-lots")).toHaveText("With Dhan chosen, option lot sizes still come from the last Kite or Upstox refresh."); // the known gap, said plainly
    await expect(dhan.getByRole("button", { name: "Paste a new token" })).toBeVisible();

    await choices.getByRole("button", { name: /^Dhan / }).click();
    const use = page.getByRole("dialog", { name: "Use Dhan for market data?" });
    await expect(use).toContainText("No daily Kite sign-in reminder is sent"); await expect(use).toContainText("lot sizes: those still come from the last Kite or Upstox refresh"); await expect(use).not.toContainText("not read until");
    await use.getByRole("button", { name: "Use Dhan" }).click();
    await expect(use).toHaveCount(0);
    await expect(source.getByText("Dhan", { exact: true })).toBeVisible(); await expect(dhan).toContainText("Feeding TWINS"); await expect(dhan).not.toContainText("No: Kite is chosen");
    await expect(page.getByTestId("conn-kite-not-chosen")).toContainText("Dhan is feeding TWINS now");
    await expect(page.getByTestId("conn-upstox")).toContainText("No: Dhan is chosen");
  });

  test("Connections: the Kite card's button goes to Zerodha's own sign-in page", async ({ page }) => {
    await page.route("https://kite.zerodha.com/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>Kite (intercepted)</title><p>intercepted</p>" }));
    await page.goto("/integrations");
    const kite = page.getByTestId("conn-kite");
    await expect(kite).toContainText("Sign-in needed");
    await kite.getByRole("button", { name: "Sign in on Zerodha" }).click();
    await page.waitForURL((u) => u.hostname === "kite.zerodha.com" && u.pathname === "/connect/login");
  });

  test("Kite sign-in says when the session ends and its button goes to Zerodha's own page", async ({ page }) => {
    // the stub's login start answers Zerodha's sign-in address; the navigation is answered here, so nothing is contacted
    await page.route("https://kite.zerodha.com/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>Kite (intercepted)</title><p>intercepted</p>" }));
    await page.goto("/integrations/kite/sign-in");
    await expect(page.getByRole("heading", { name: "Kite sign-in", level: 1 })).toBeVisible();
    await expect(page.getByTestId("kite-session-ends")).toContainText(/Your session ends at 06:00 IST on \w{3}, \d{1,2} \w{3},? \d{4}\./);
    await expect(page.getByText("Sign-in needed")).toBeVisible();
    await page.getByRole("button", { name: "Sign in on Zerodha" }).click();
    await page.waitForURL((u) => u.hostname === "kite.zerodha.com" && u.pathname === "/connect/login");
  });
});

test.describe("each role stays in its own area", () => {
  test.beforeEach(async ({ page }) => { await fresh(page); });

  test("a trader is refused an administrator page and clicks back to their Dashboard", async ({ page }) => {
    await signIn(page, TRADER);
    for (const l of ["System health", "Signals sent", "Traders"]) await expect(nav(page).getByRole("link", { name: l, exact: true })).toHaveCount(0);
    await page.goto("/admin/traders");
    await expect(page.getByRole("heading", { name: "Not available to you", level: 1 })).toBeVisible();
    await nav(page).getByRole("link", { name: "Dashboard" }).click();
    await expect(page).toHaveURL(/\/$/); await expect(page.getByText("Hi, Alex")).toBeVisible();
  });

  test("a trader has no Data connections: the section is gone and /integrations leads to their own Broker & live", async ({ page }) => {
    await signIn(page, TRADER);
    await page.goto("/capital-risk");
    const sections = page.getByRole("tablist", { name: "Account sections" });
    await expect(sections.getByRole("tab")).toHaveText(["Capital & risk", "Broker & live", "Alerts", "Sign-in"]); // 7 Dec 2026: market data and the hub are the administrator's
    for (const to of ["/integrations", "/integrations?view=all", "/integrations/kite/sign-in"]) {
      await page.goto(to);
      await expect(page).toHaveURL(/\/brokers$/); await expect(page.getByRole("tab", { name: "Broker & live" })).toHaveAttribute("aria-selected", "true");
    }
  });

  test("an administrator is refused a trader page and clicks back to Home (the Dashboard)", async ({ page }) => {
    await signIn(page, ADMIN);
    for (const l of ["Brokers", "Live orders", "Positions"]) await expect(nav(page).getByRole("link", { name: l, exact: true })).toHaveCount(0);
    await page.goto("/brokers");
    await expect(page.getByRole("heading", { name: "Not available to administrators", level: 1 })).toBeVisible();
    await nav(page).getByRole("link", { name: "Home" }).click(); // the administrator's menu calls the Dashboard "Home"
    await expect(page).toHaveURL(/\/admin\/operations$/); await expect(page.getByRole("heading", { name: "Home", level: 1 })).toBeVisible();
  });
});
