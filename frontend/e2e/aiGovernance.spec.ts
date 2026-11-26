import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { STUB, expect, signIn, test, TRADER } from "./fixtures";
import { goStep, hubCreate, hubEnable, hubStore, hubTest, reveal } from "./hub";

/**
 * D49 (OpenRouter central AI infrastructure) + D50 (TWINS owns the AI budget), in the browser against the stub backend (which mirrors the backend's rules; no real OpenRouter, no spend):
 * ONE OpenRouter connection held by the platform owner (ai1), the AI control centre (overview, budget, models, routing, spending, monitoring), owner-only changes, a second administrator (ai2)
 * who reads but changes nothing, a trader refused, the monthly hard stop, a month-scoped override, pause / resume, a switched-off agent, the budget history, a Telegram extraction shown as a
 * proposal beside the deterministic reading, and phone layout + accessibility.
 */
const who = (n: string) => ({ email: `${n}@example.test`, password: `${n}-pass-123` });
const a11y = async (page: Page): Promise<void> => { await page.emulateMedia({ reducedMotion: "reduce" }); await page.waitForLoadState("networkidle"); const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze(); expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]); };
const KEY_GOOD = `sk-good-${"a".repeat(30)}`, KEY_BAD = `sk-bad-${"b".repeat(30)}`;
const aiCalls = async (page: Page): Promise<Array<{ user: string; method: string; path: string; bodyKeys: string[] }>> => ((await (await page.request.get(`${STUB}/__approvals`)).json()) as { ai: Array<{ user: string; method: string; path: string; bodyKeys: string[] }> }).ai;
const csrf = async (page: Page) => ({ origin: new URL(page.url()).origin, "x-csrf-token": (await page.context().cookies()).find((c) => c.name === "twins_csrf")?.value ?? "" });
const tab = (page: Page, name: string) => page.getByRole("tab", { name }).click();
const card = (page: Page, id: string) => page.getByTestId(`model-card-${id}`);
const openTry = async (page: Page) => { const d = page.locator("details", { has: page.getByRole("heading", { name: "Try an agent" }) }); if (!(await d.evaluate((el) => (el as HTMLDetailsElement).open))) await d.locator("> summary").click(); await expect(d).toHaveAttribute("open", ""); };

test.describe.serial("THE OpenRouter gateway (D49)", () => {
  test("the platform owner connects OpenRouter once (a wrong key fails honestly), checks the key (no provider-side limit is required: TWINS owns the budget), discovers models, approves the preferred families and applies the recommended routing; the key never reaches the page, a URL or storage", async ({ page }) => {
    const urls: string[] = []; page.on("request", (r) => urls.push(r.url())); await signIn(page, who("ai1"));
    await hubCreate(page, "OpenRouter", "TWINS OpenRouter"); await hubStore(page, /API key/, KEY_BAD); await goStep(page, "Connect"); await hubTest(page); await expect(page.getByTestId("integration-done")).toContainText("Connection test failed.");
    await hubStore(page, /API key/, KEY_GOOD); await hubTest(page); await expect(page.getByTestId("connection-status")).toContainText("Connected"); await hubEnable(page);
    await reveal(page, "provider-tools"); await expect(page.getByTestId("ai-gateway-link")).toHaveAttribute("href", "/admin/ai");
    const second = await page.request.post("/api/session/integrations/instances", { headers: await csrf(page), data: { providerId: "openrouter", name: "Second", config: { label: "x" } } }); expect(second.status()).toBe(409); expect((await second.json()).reasons).toEqual(["openrouter_single_connection"]);
    for (const p of ["openai", "anthropic"]) expect((await page.request.post("/api/session/integrations/instances", { headers: await csrf(page), data: { providerId: p, name: p, config: { label: "x" } } })).status(), p).toBe(404); // retired direct providers

    await page.goto("/admin/ai"); await expect(page.getByRole("heading", { name: "AI control centre", level: 1 })).toBeVisible(); await expect(page.getByTestId("ai-connection").getByTestId("gateway-state")).toHaveText("Connected");
    await page.getByRole("button", { name: "Check key" }).click(); await expect(page.getByTestId("ai-gw-done")).toHaveText("Key checked."); await expect(page.getByTestId("ai-key-limit")).toHaveText("none (optional)");
    await page.getByRole("button", { name: "Refresh models" }).click(); await expect(page.getByTestId("ai-gw-done")).toHaveText("Models refreshed: 6 listed.");
    await expect(page.getByTestId("ai-month-spend")).toHaveText("$0.00"); await expect(page.getByTestId("ai-remaining")).toHaveText("$10.00"); await expect(page.getByTestId("ai-thresholds")).toHaveText("Warning at $7.00 (70%) · critical at $9.00 (90%) · AI stops at $10.00"); await a11y(page);

    await tab(page, "Models"); await expect(page.getByTestId("ai-models-empty")).toContainText("No model is approved yet"); await page.getByRole("button", { name: "Preferred families" }).click();
    await expect(card(page, "qwen/qwen3.5-flash:free")).toContainText("free variant (never used)");
    for (const id of ["deepseek/deepseek-v4-flash", "qwen/qwen3.5-flash", "deepseek/deepseek-v4-pro"]) { await card(page, id).getByRole("button", { name: `Approve ${id}` }).click(); await expect(page.getByTestId("ai-model-done")).toHaveText(`Approved ${id}.`); }
    await page.getByRole("button", { name: "Approved", exact: true }).click(); await expect(page.getByRole("list", { name: "AI models" }).getByRole("listitem")).toHaveCount(3); await a11y(page);

    await tab(page, "Routing"); const recs = page.getByTestId("ai-recommendations"); await expect(recs).toContainText("Telegram extraction"); await expect(recs).not.toContainText("approve first");
    await recs.getByRole("button", { name: "Apply recommended" }).click(); await expect(page.getByTestId("admin-ai-done")).toHaveText("Applied to 10 agents.");
    const ch = page.getByTestId("route-CHALLENGER_EXPLANATION"); await expect(ch.getByLabel("Model")).toHaveValue("qwen/qwen3.5-flash"); await expect(ch.getByLabel("If quality is low")).toHaveValue("deepseek/deepseek-v4-pro");
    await expect(page.getByTestId("route-SENTIMENT").getByLabel("If it fails")).toHaveValue(""); await expect(ch.getByLabel("Model").locator("option")).toHaveCount(4); // none + the three approved models only
    await a11y(page);
    const text = await page.locator("body").innerText(); for (const k of [KEY_GOOD, KEY_BAD]) { expect(text).not.toContain(k); expect(urls.join("\n")).not.toContain(k); } expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain("sk-good");
  });

  test("an agent run is advisory: a Telegram extraction is a PROPOSAL beside the TWINS parser's reading; it shows in monitoring and as actual cost in spending", async ({ page }) => {
    await signIn(page, who("ai1")); await page.goto("/admin/ai"); const t = page.getByTestId("ai-try"); await openTry(page);
    await t.getByLabel("Text").fill("BUY RELIANCE @ 2500 SL 2450 TGT 2600"); await t.getByRole("button", { name: "Run" }).click();
    const res = page.getByTestId("ai-try-result"); await expect(res).toContainText("AI_DERIVED · advisory"); await expect(res).toContainText("by deepseek/deepseek-v4-flash"); await expect(res).toContainText('"instrument": "RELIANCE"'); await expect(res).toContainText("TWINS parser: SIGNAL · agrees on isSignal, instrument, direction. A proposal never becomes a signal.");
    const calls = (await aiCalls(page)).filter((c) => c.path === "/admin/ai/agents/run"); expect(calls.at(-1)!.bodyKeys.sort()).toEqual(["agent", "idempotencyKey", "text"]);
    await tab(page, "Monitoring"); await expect(page.getByRole("table", { name: "Recent AI requests" })).toContainText("Telegram extraction"); await page.getByTestId("ai-failures-only").click(); await expect(page.getByText("No errors.")).toBeVisible();
    await tab(page, "Spending"); await expect(page.getByTestId("ai-actual")).toHaveText("$0.0001"); await expect(page.getByTestId("ai-daily-chart").locator("rect")).toHaveCount(1); await a11y(page);
  });

  test("the owner sets TWINS's budget (versioned, thresholds checked); a used-up month is a STOP banner that is never folded and a paid run is refused before anything is sent; an override for this month lets AI run again; pause, a switched-off agent and the history", async ({ page }) => {
    await signIn(page, who("ai1")); await page.goto("/admin/ai"); await tab(page, "Budget"); const f = page.getByTestId("ai-policy-form");
    await expect(f).toContainText("Calendar month (UTC)"); await f.getByLabel("Daily budget (USD)").fill("0.25"); await f.getByRole("button", { name: "Save budget" }).click(); await expect(page.getByTestId("ai-policy-done")).toHaveText("Budget saved.");
    await f.getByLabel("Warning at (%)", { exact: true }).fill("95"); await f.getByRole("button", { name: "Save budget" }).click(); await expect(f).toContainText(/warning threshold must be below the critical one/); // refused, with the reason
    await f.getByLabel("Warning at (%)", { exact: true }).fill("70");
    for (const [l, v] of [["Monthly budget (USD)", "0.0001"], ["Weekly budget (USD)", "0.0001"], ["Daily budget (USD)", "0.0001"], ["Per request (USD)", "0.0001"], ["Per complex request (USD)", "0.0001"]] as const) await f.getByLabel(l).fill(v); // a budget below what is already spent
    await f.getByRole("button", { name: "Save budget" }).click(); await expect(page.getByTestId("ai-policy-done")).toHaveText("Budget saved.");
    const stop = page.getByTestId("ai-alert-BUDGET_MONTHLY_EXHAUSTED"); await expect(stop).toBeVisible(); await expect(stop).toContainText("AI STOPPED"); await expect(stop).toContainText("Trading checks are not affected."); expect(await stop.evaluate((n) => n.closest("details") === null)).toBe(true);
    await expect(page.getByTestId("budget-state").first()).toHaveText("Budget used up");
    const tryRun = async (text: string) => { await tab(page, "Overview"); await openTry(page); const t = page.getByTestId("ai-try"); await t.getByLabel("Text").fill(text); await t.getByRole("button", { name: "Run" }).click(); return page.getByTestId("ai-try-result"); };
    await expect(await tryRun("SELL TCS now")).toContainText("This month's AI budget is used up: nothing was sent.");
    // an override for THIS month: AI runs again; removing it stops AI again
    await tab(page, "Budget"); const o = page.getByTestId("ai-override"); await o.getByLabel("Extra this month (USD)").fill("1"); await o.getByLabel("Reason").fill("month-end research burst"); await o.getByRole("button", { name: "Set override" }).click();
    await expect(page.getByTestId("ai-override-done")).toHaveText("Override set for this month."); await expect(stop).toHaveCount(0); await expect(page.getByTestId("ai-alert-BUDGET_OVERRIDE_ACTIVE")).toContainText("month-end research burst");
    await expect(await tryRun("SELL TCS now")).toContainText("by deepseek/deepseek-v4-flash");
    await tab(page, "Budget"); await page.getByTestId("ai-override").getByRole("button", { name: "Remove override" }).click(); await expect(page.getByTestId("ai-override-done")).toHaveText("Override removed."); await expect(stop).toBeVisible();
    for (const [l, v] of [["Monthly budget (USD)", "10"], ["Weekly budget (USD)", "2.25"], ["Daily budget (USD)", "0.3"], ["Per request (USD)", "0.02"], ["Per complex request (USD)", "0.05"]] as const) await f.getByLabel(l).fill(v);
    await f.getByRole("button", { name: "Save budget" }).click(); await expect(page.getByTestId("ai-policy-done")).toHaveText("Budget saved."); await expect(stop).toHaveCount(0); await a11y(page);
    // pause: every request refused; resume
    const sw = page.getByTestId("ai-switch"); await expect(sw.getByRole("button", { name: "Pause AI" })).toBeDisabled(); await sw.getByLabel("Reason").fill("provider incident"); await sw.getByRole("button", { name: "Pause AI" }).click();
    await expect(page.getByTestId("ai-alert-AI_PAUSED")).toContainText("provider incident"); await expect(await tryRun("BUY INFY now")).toContainText("AI is paused by the platform owner: nothing was sent.");
    await tab(page, "Budget"); await page.getByTestId("ai-switch").getByRole("button", { name: "Resume AI" }).click(); await expect(page.getByTestId("ai-switch-done")).toHaveText("AI resumed."); await expect(page.getByTestId("ai-alert-AI_PAUSED")).toHaveCount(0);
    // a switched-off agent gets no AI
    const ag = page.getByTestId("agent-budget-telegram-extraction"); await ag.getByRole("checkbox").uncheck(); await ag.getByRole("button", { name: "Save Telegram extraction" }).click(); await expect(page.getByTestId("ai-agent-budget-done")).toHaveText("Saved Telegram extraction.");
    await expect(await tryRun("BUY INFY now")).toContainText("This agent is switched off for AI: nothing was sent.");
    await tab(page, "Budget"); const ag2 = page.getByTestId("agent-budget-telegram-extraction"); await ag2.getByRole("checkbox").check(); await ag2.getByRole("button", { name: "Save Telegram extraction" }).click(); await expect(page.getByTestId("ai-agent-budget-done")).toHaveText("Saved Telegram extraction.");
    await expect(page.getByRole("table", { name: "Budget changes" }).getByRole("row")).not.toHaveCount(2); await expect(page.getByRole("table", { name: "Spend by month" })).toContainText("2026");
  });

  test("another administrator reads the gateway but cannot connect OpenRouter or change anything; a trader is refused everywhere", async ({ page, browser }) => {
    await signIn(page, who("ai2")); const own = await page.request.post("/api/session/integrations/instances", { headers: await csrf(page), data: { providerId: "openrouter", name: "Mine", config: { label: "x" } } });
    expect(own.status()).toBe(409); expect((await own.json()).reasons).toEqual(["openrouter_platform_owner_only"]);
    await page.goto("/admin/ai"); await expect(page.getByTestId("ai-connection").getByTestId("gateway-state")).toHaveText("Connected"); await expect(page.getByTestId("ai-manage-connection")).toHaveText("View connection");
    await tab(page, "Models"); await expect(page.getByRole("button", { name: /^(Approve|Disable) / })).toHaveCount(0);
    await tab(page, "Routing"); await expect(page.getByTestId("ai-recommendations")).toHaveCount(0); await expect(page.getByTestId("route-SENTIMENT").getByLabel("Model")).toBeDisabled();
    await tab(page, "Budget"); await expect(page.getByLabel("Daily budget (USD)")).toBeDisabled(); await expect(page.getByRole("button", { name: "Save budget" })).toHaveCount(0); await expect(page.getByRole("button", { name: "Pause AI" })).toHaveCount(0); await expect(page.getByRole("button", { name: "Set override" })).toHaveCount(0);
    const h = await csrf(page); expect((await page.request.post("/api/session/admin/ai/policy", { headers: h, data: { version: 99, dailyTargetUsd: 0.1 } })).status()).toBe(403);
    expect((await page.request.post("/api/session/admin/ai/models/approval", { headers: h, data: { provider: "openrouter", model: "google/gemini-2.5-flash-lite", approval: "APPROVED" } })).status()).toBe(403);
    for (const [path, data] of [["pause", { version: 99, paused: true, reason: "not mine" }], ["override", { version: 99, usd: 5, reason: "not mine" }], ["agent-budgets", { agent: "workspace", enabled: false }]] as const) expect((await page.request.post(`/api/session/admin/ai/${path}`, { headers: h, data })).status(), path).toBe(403);
    const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.241" } }), tp = await ctx.newPage(); await signIn(tp, TRADER);
    for (const u of ["/api/session/admin/ai/overview", "/api/session/admin/ai/policy", "/api/session/admin/ai/analytics", "/api/session/ai/models"]) expect([403, 404], u).toContain((await tp.request.get(u)).status());
    expect([403, 404]).toContain((await tp.request.post("/api/session/admin/ai/agents/run", { headers: await csrf(tp), data: { agent: "admin-assistant", idempotencyKey: "idem-0123456789", text: "hello there" } })).status());
    await ctx.close();
  });

  test("the BFF refuses malformed AI writes before the backend sees them: unknown fields, a retired provider, a non-OpenRouter route, no CSRF token", async ({ page }) => {
    await signIn(page, who("ai1")); await page.goto("/admin/ai"); const posts = async () => (await aiCalls(page)).filter((c) => c.method === "POST").length, h = await csrf(page), before = await posts();
    for (const [path, data] of [["routes", { task: "SENTIMENT", enabled: true, primary: { provider: "openai", model: "gpt-4o" } }], ["policy", { version: 1, monthlyInferenceUsd: 9, userId: "x" }], ["agents/run", { agent: "place-order", idempotencyKey: "idem-0123456789", text: "BUY" }], ["routes/apply-recommended", { tasks: ["PLACE_ORDER"], enable: true }], ["pause", { version: 1, paused: true, reason: "x", skipBudget: true }], ["override", { version: 1, usd: -1, reason: "negative" }], ["agent-budgets", { agent: "Not An Agent", enabled: true }], ["reconcile", { limit: 500 }]] as const)
      expect((await page.request.post(`/api/session/admin/ai/${path}`, { headers: h, data })).status(), path).toBe(422);
    expect((await page.request.post("/api/session/admin/ai/policy", { headers: { origin: h.origin }, data: { version: 1 } })).status()).toBe(403);
    expect(await posts()).toBe(before); // none reached the backend (the page's own background reads are not counted)
  });
});

test.describe("AI control centre: phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("every tab of the AI control centre fits a phone without sideways scroll or accessibility violations", async ({ page }) => {
    const fit = async () => { const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })); expect(o.sw).toBeLessThanOrEqual(o.iw); };
    await signIn(page, who("ai1")); await page.goto("/admin/ai"); await expect(page.getByRole("heading", { name: "AI control centre", level: 1 })).toBeVisible(); await fit(); await a11y(page);
    for (const t of ["Budget", "Models", "Routing", "Spending", "Monitoring"]) { await tab(page, t); await page.waitForLoadState("networkidle"); await fit(); await a11y(page); }
  });
});

test.afterAll(async ({ browser }) => { // THE gateway belongs to this suite while it runs: release it (the stub keeps state across specs)
  const p = await (await browser.newContext()).newPage(); await signIn(p, who("ai1")); const list = (await (await p.request.get("/api/session/integrations/instances")).json()) as { instances: Array<{ id: string; providerId: string }> };
  for (const i of list.instances.filter((x) => x.providerId === "openrouter")) await p.request.post(`/api/session/integrations/instances/${i.id}/disconnect`, { headers: await csrf(p), data: {} });
});
