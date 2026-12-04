import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page, Request } from "@playwright/test";
import { STUB, WEB_ORIGIN, expect, signIn } from "./fixtures";

/**
 * Shared helpers for the terminal-interface specs (e2e/terminal-*.spec.ts). The terminal is chosen per browser by the `twins_ui` cookie (src/lib/uiMode.ts); every terminal spec sets it
 * for the web origin BEFORE signing in, exactly as GET /ui-mode?to=terminal leaves it.
 */
export type Role = "ADMIN" | "TRADER";

/** Selects the terminal interface for this browser (the cookie GET /ui-mode?to=terminal sets). */
export async function useTerminal(page: Page): Promise<void> {
  await page.context().addCookies([{ name: "twins_ui", value: "terminal", url: WEB_ORIGIN, sameSite: "Lax" }]);
}
/** Terminal cookie, then sign-in (an administrator by e-mail and password, a trader by Admin ID + Trader ID + Access Code). */
export async function signInTerminal(page: Page, who: { email: string; password: string }): Promise<void> {
  await useTerminal(page); await signIn(page, who);
}

/**
 * Who may open each registered route: the access table (e2e/fixtures/routeAccess.json), which src/nav/registry.test.ts (registryAccess) keeps equal to the registry's `canView`.
 * `ids` are the detail-route ids the stub serves (decision 500, candidate 1, playbook 700).
 */
export const ACCESS = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/routeAccess.json"), "utf8")) as { ids: Record<string, string>; routes: Record<string, Record<Role, boolean>> };
export const DETAIL_ROUTES = ["/decisions/[id]", "/opportunities/[id]", "/research/[id]", "/strategies/[id]"] as const;
export const LIST_ROUTES = Object.keys(ACCESS.routes).filter((r) => !r.includes("[id]"));
/** Every path registered in src/nav/registry.ts SCREENS (read from the source, so a new screen without an access-table row fails the permission spec). */
export const REGISTERED_PATHS: string[] = [...readFileSync(join(process.cwd(), "src/nav/registry.ts"), "utf8").split("export const SCREENS")[1]!.split("];")[0]!.matchAll(/path: "([^"]+)"/g)].map((m) => m[1]!);
export const pathOf = (route: string): string => route.replace("[id]", ACCESS.ids[route] ?? "00000000-0000-4000-8000-000000000000");
export const mayOpen = (role: Role, route: string): boolean => ACCESS.routes[route]?.[role] === true;
/** The routes a role may open, as visitable paths (detail routes with the stub's ids). */
export const openableBy = (role: Role): string[] => Object.keys(ACCESS.routes).filter((r) => mayOpen(role, r)).map(pathOf);

/** The terminal frame and the explanation panel a refused route shows (src/components/ScreenFoundation.tsx BlockedPanel, rendered inside the terminal frame). */
export const FRAME = ".tw-ds .ds-app";
export const BLOCKED_HEADING = /^Not available to (you|administrators)$/;

/** The stub's request log (method + backend path of every call the BFF made; test-control calls are not logged). */
export async function stubLog(page: Page): Promise<Array<{ method: string; path: string }>> {
  return ((await (await page.request.get(`${STUB}/__log`)).json()) as { log: Array<{ method: string; path: string }> }).log;
}
/** The stub's per-feature write records (decisions, traders, AI, ...): GET /__approvals. */
export async function stubCalls<T = Record<string, unknown>>(page: Page, key: string): Promise<T[]> {
  return ((await (await page.request.get(`${STUB}/__approvals`)).json()) as Record<string, T[]>)[key] ?? [];
}
export async function resetStub(page: Page): Promise<void> { await page.request.post(`${STUB}/__reset`); }

/** The next POST the page sends to this BFF path (/api/session/...). Start waiting BEFORE the click that sends it. */
export function nextPost(page: Page, path: string): Promise<Request> {
  return page.waitForRequest((r) => r.method() === "POST" && new URL(r.url()).pathname === path, { timeout: 15_000 });
}
/** Waits until the stub has received `method path` (the relay forwarded the write). */
export async function expectStubReceived(page: Page, method: string, path: string): Promise<void> {
  await expect.poll(async () => (await stubLog(page)).some((e) => e.method === method && e.path === path), { message: `the stub received ${method} ${path}`, timeout: 10_000 }).toBe(true);
}
/** Waits for the page's data: no request in flight and no loading placeholder in the main region. */
export async function loaded(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle");
  await expect(page.locator("main [aria-busy='true']")).toHaveCount(0, { timeout: 15_000 });
}
