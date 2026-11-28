// @vitest-environment jsdom
/** Phase 10 step 43 (0101): the trader's Telegram link card. Bot off: no code can be asked for; not linked: one click asks for a code (an empty body) and shows how to send it; linked: unlink. SYNTHETIC values from the captured routes. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TelegramLinkCodeRelay, TelegramLinkRelay, TelegramUnlinkRelay } from "@/bff/schemas.telegramLink";
import { TelegramLinkCard, TelegramLinkSummary } from "./TelegramLinkCard";

const F = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/telegramLink.sample.json"), "utf8")) as Record<string, unknown>;
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function serve(get: unknown, post: Record<string, { status: number; body: unknown }> = {}, after?: unknown) {
  const sent: Array<{ url: string; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === "POST") { sent.push({ url, body: JSON.parse(init.body ?? "null") }); const r = Object.entries(post).find(([k]) => url.endsWith(k))![1]; return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } }); }
    return new Response(JSON.stringify(sent.length && after ? after : get), { status: 200, headers: { "content-type": "application/json" } });
  }));
  return sent;
}
const wrap = (el: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{el}</QueryClientProvider>);

describe("the trader's Telegram link", () => {
  it("the captured outputs parse", () => {
    for (const k of ["botOff", "notLinked", "linked"]) expect(TelegramLinkRelay.safeParse(F[k]).success, k).toBe(true);
    expect(TelegramLinkCodeRelay.safeParse(F["code"]).success).toBe(true); expect(TelegramUnlinkRelay.safeParse(F["unlinked"]).success).toBe(true);
  });
  it("bot off: says the signals stay in the app, and offers no code", async () => {
    serve(F["botOff"]); wrap(<TelegramLinkCard />);
    expect((await screen.findByTestId("tg-link")).textContent).toMatch(/Not available yet/); expect(screen.getByText(/has not connected the platform.s Telegram signals bot/)).toBeTruthy(); expect(screen.getByTestId("tg-whatsapp").textContent).toMatch(/WhatsApp is not available/); expect(screen.queryByRole("button")).toBeNull();
  });
  it("not linked: one click asks for a code with an empty body and shows the code, the bot link and the warning", async () => {
    const sent = serve(F["notLinked"], { "/telegram-link/code": { status: 200, body: F["code"] } }); wrap(<TelegramLinkCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Link Telegram: get a code" }));
    const code = (F["code"] as { code: string }).code;
    expect((await screen.findByTestId("tg-code-value")).textContent).toBe(code);
    expect(screen.getByTestId("tg-open").getAttribute("href")).toBe(`https://t.me/twins_signals_test_bot?start=${code}`); expect(screen.getByTestId("tg-open").getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getByText(/whoever sends it first links their chat/)).toBeTruthy();
    expect(sent).toEqual([{ url: "/api/session/telegram-link/code", body: {} }]);
  });
  it("too many codes is said in words", async () => {
    serve(F["notLinked"], { "/telegram-link/code": { status: 409, body: { error: "CONFLICT", message: "you have 5 unused codes", reasons: ["too_many_codes"] } } }); wrap(<TelegramLinkCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Link Telegram: get a code" }));
    expect((await screen.findByTestId("tg-code-error")).textContent).toMatch(/5 unused codes/);
  });
  it("linked: shows the username and time (never a chat id); unlinking sends an empty body and the card returns to 'not linked'", async () => {
    const sent = serve(F["linked"], { "/telegram-link/unlink": { status: 200, body: F["unlinked"] } }, F["notLinked"]); wrap(<TelegramLinkCard />);
    expect((await screen.findByTestId("tg-link")).textContent).toMatch(/Linked to @synthetic_trader/);
    fireEvent.click(screen.getByRole("button", { name: "Unlink Telegram" }));
    expect((await screen.findByTestId("tg-unlinked")).textContent).toMatch(/^Unlinked/);
    await waitFor(() => expect(screen.getByTestId("tg-link").textContent).toMatch(/Not linked/));
    expect(sent).toEqual([{ url: "/api/session/telegram-link/unlink", body: {} }]);
  });
  it("Settings shows the state and where to change it, with no button", async () => {
    serve(F["linked"]); wrap(<TelegramLinkSummary />);
    expect((await screen.findByTestId("tg-summary")).textContent).toMatch(/Linked to @synthetic_trader/);
    expect(screen.getByRole("link", { name: "Change it on Capital & Risk" }).getAttribute("href")).toBe("/capital-risk#cr-t"); expect(screen.queryByRole("button")).toBeNull();
  });
});
