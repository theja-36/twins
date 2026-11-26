import type { Locator, Page } from "@playwright/test";
import { expect } from "./fixtures";

/**
 * Steps of the Integration Hub's connection wizard, shared by every spec that connects a provider. Each helper waits for the server's answer before it moves on, so a spec never depends on which
 * step the wizard happens to show next. The wizard lists only the steps that apply to a provider, and once a connection is set up and on it shows no steps at all: `goStep` then goes through
 * "More options", as a person would.
 */
const KEY: Record<string, string> = { Start: "intro", Connect: "connect", Settings: "configure", Test: "test", Verify: "verify", "Turn on": "activate" };
export const wizStep = (page: Page, name: string): Locator => page.getByTestId("setup-steps").getByRole("tab", { name: new RegExp(` ${name} \\(`) });
/** Opens a disclosure ("View data details", "More options", a provider's tools…) by its summary, if it is closed. */
export async function reveal(page: Page, testId: string): Promise<Locator> {
  const d = page.getByTestId(testId); await expect(d).toHaveCount(1);
  if (!(await d.evaluate((el) => (el as HTMLDetailsElement).open))) await d.locator("> summary").click();
  await expect(d).toHaveAttribute("open", ""); return d;
}
export async function goStep(page: Page, name: string): Promise<void> {
  const key = KEY[name]; if (!key) throw new Error(`unknown wizard step ${name}`);
  await expect(page.getByTestId("integration-detail")).toBeVisible(); const tab = wizStep(page, name);
  if ((await tab.count()) > 0) { await tab.click(); await expect(tab).toHaveAttribute("aria-selected", "true"); }
  else if (!(await page.getByTestId(`wizard-${key}`).isVisible())) { const more = await reveal(page, "more-options"); await more.locator(`[data-goto="${key}"]`).click(); }
  await expect(page.getByTestId(`wizard-${key}`)).toBeVisible();
}
const fillAll = async (scope: Locator, fill: Record<string, string>, select: Record<string, string>): Promise<void> => { for (const [k, v] of Object.entries(fill)) await scope.getByLabel(new RegExp(k)).fill(v); for (const [k, v] of Object.entries(select)) await scope.getByLabel(new RegExp(k)).selectOption(v); };
/** Opens a provider's card (or, beside an existing connection, "Add another connection"), reads the Start step, and creates the connection in the Connect step. `connect` are the settings that step asks for. */
export async function hubCreate(page: Page, provider: string, name: string, connect: Record<string, string> = {}): Promise<void> {
  await page.goto("/integrations"); const esc = provider.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), first = page.getByRole("button", { name: `Connect ${provider}`, exact: true });
  await expect(page.getByTestId("integration-marketplace").locator(".pcard").first()).toBeVisible();
  if ((await first.count()) > 0) await first.click();
  else { await page.getByRole("button", { name: new RegExp(`^(Continue|Manage|Fix|Reconnect) ${esc}$`) }).click(); const more = await reveal(page, "more-options"); await more.getByRole("button", { name: "Add another connection" }).click(); } // one more beside an existing one
  const d = page.getByTestId("integration-detail"); await expect(d.getByTestId("wizard-intro")).toBeVisible(); await expect(d.getByRole("heading", { name: `Connect ${provider}` })).toBeVisible(); await d.getByRole("button", { name: "Get started" }).click();
  await expect(d.getByLabel(/Connection name/)).not.toHaveValue(""); await d.getByLabel(/Connection name/).fill(name); await fillAll(d, connect, {}); // a name is offered; the spec uses its own
  await d.getByRole("button", { name: "Create connection" }).click(); await expect(page.getByRole("heading", { name: `${name} · ${provider}` })).toBeVisible();
}
/** Saves the Settings step and waits for the server to accept it. */
export async function hubConfigure(page: Page, fill: Record<string, string>, select: Record<string, string> = {}): Promise<void> {
  await goStep(page, "Settings"); await fillAll(page.getByTestId("wizard-configure"), fill, select);
  await page.getByRole("button", { name: "Save settings" }).click(); await expect(page.getByTestId("integration-done")).toContainText("Settings saved");
}
/** Stores one secret field in the Connect step (the first credential, or a replacement behind "Replace the saved credential") and waits until the server has it. */
export async function hubStore(page: Page, field: RegExp | string, value: string): Promise<void> {
  await goStep(page, "Connect"); const f = page.getByLabel(field); if (!(await f.isVisible())) await reveal(page, "replace-credential");
  await f.fill(value); await page.getByRole("button", { name: /^(Save securely|Replace credential)$/ }).click(); await expect(page.getByTestId("integration-done")).toContainText(/saved securely/i);
}
/** Runs the connection test from the Test step and waits for its reported outcome. */
export async function hubTest(page: Page): Promise<void> { await goStep(page, "Test"); await page.getByRole("button", { name: "Test connection" }).click(); await expect(page.getByTestId("integration-done")).toContainText("Connection test"); }
export async function hubEnable(page: Page): Promise<void> { await goStep(page, "Turn on"); await page.getByRole("button", { name: "Turn on", exact: true }).click(); await expect(page.getByTestId("integration-done")).toContainText("Turned on"); }
