// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { violations } from "@/test/axe";
import { AlertList, type AlertItem } from "./AlertList";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
const ITEMS: AlertItem[] = [
  { id: "a", at: "2026-11-13T10:00:00.000Z", severity: "info", kind: "order", title: "Paper order filled", detail: null, href: "/paper", hrefLabel: "Paper Trading" },
  { id: "b", at: "2026-11-13T12:00:00.000Z", severity: "critical", kind: "control", title: "Kill switch is in force", detail: "operator reason" },
  { id: "c", at: "2026-11-13T11:00:00.000Z", severity: "warning", kind: "order", title: "Paper order rejected", detail: null },
];
beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe("AlertList", () => {
  it("shows newest first, with severity, kind, a link only where given, and every item unread before any acknowledgement", () => {
    render(<AlertList items={ITEMS} scope="u1" />);
    const rows = screen.getAllByRole("listitem"); expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.querySelector(".rrow-t")?.textContent)).toEqual(["Kill switch is in force", "Paper order rejected", "Paper order filled"]);
    expect(screen.getByRole("status", { name: "" }).textContent).toMatch(/3 unread/); expect(rows.every((r) => r.className.includes("unread"))).toBe(true);
    // Phase 4 (reference layout): the selected alert opens in the review panel, which carries its link; the newest (no link) is selected first
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: /Paper order rejected/ })); expect(screen.queryAllByRole("link")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: /Paper order filled/ })); expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/paper"]);
  });
  it("Mark all as read stores ONE timestamp for this user, clears the unread state and a later item is unread again", () => {
    const { rerender } = render(<AlertList items={ITEMS} scope="u1" />);
    fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));
    expect(window.localStorage.getItem("twins-alerts-seen:u1")).toBe(String(Date.parse("2026-11-13T12:00:00.000Z"))); expect(window.localStorage.length).toBe(1);
    expect(screen.getByText("All read")).toBeTruthy(); expect(screen.getAllByRole("listitem").some((r) => r.className.includes("unread"))).toBe(false);
    rerender(<AlertList items={[...ITEMS, { id: "d", at: "2026-11-13T13:00:00.000Z", severity: "info", kind: "order", title: "A new one", detail: null }]} scope="u1" />);
    expect(screen.getByText("1 unread")).toBeTruthy();
  });
  it("read state is per user: another user's marker does not mark these as read", () => {
    window.localStorage.setItem("twins-alerts-seen:someone-else", String(Date.parse("2030-01-01T00:00:00.000Z")));
    render(<AlertList items={ITEMS} scope="u2" />); expect(screen.getByText("3 unread")).toBeTruthy();
  });
  it("filters by severity with counts, and says so when a filter matches nothing", () => {
    render(<AlertList items={ITEMS.filter((i) => i.severity !== "warning")} scope="u1" />);
    fireEvent.click(screen.getByRole("button", { name: /^Warning/ })); expect(screen.getByText(/No warning alerts/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Critical/ })); expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });
  it("works without storage: everything simply shows as unread", () => {
    const spy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    render(<AlertList items={ITEMS} scope="u1" />); expect(screen.getByText("3 unread")).toBeTruthy(); spy.mockRestore();
  });
  it("has no serious accessibility violations", async () => { const { container } = render(<AlertList items={ITEMS} scope="u1" />); expect(await violations(container)).toEqual([]); });
});

describe("AlertList with the server-kept marker (WS-5)", () => {
  const server = (seenThrough: number | null, o: Partial<{ saving: boolean; failed: boolean }> = {}) => ({ seenThrough, markRead: vi.fn(), saving: false, failed: false, ...o });
  it("unread follows the server's marker, and the browser's own marker is neither read nor written", () => {
    window.localStorage.setItem("twins-alerts-seen:u1", String(Date.parse("2026-11-13T23:00:00.000Z"))); // a stale browser marker that would hide everything
    const s = server(Date.parse("2026-11-13T10:30:00.000Z"));
    render(<AlertList items={ITEMS} scope="u1" server={s} />);
    expect(screen.getByRole("status", { name: "" }).textContent).toMatch(/2 unread/); // 11:00 and 12:00 are newer than the marker; 10:00 is not
    fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));
    expect(s.markRead).toHaveBeenCalledTimes(1); expect(s.markRead).toHaveBeenCalledWith(Date.parse("2026-11-13T12:00:00.000Z")); // the newest alert's own time: nothing else is sent
    expect(window.localStorage.getItem("twins-alerts-seen:u1")).toBe(String(Date.parse("2026-11-13T23:00:00.000Z"))); // untouched
    expect(screen.getByRole("status", { name: "" }).textContent).toMatch(/2 unread/); // nothing is shown as read until the server's answer arrives
  });
  it("with nothing acknowledged on the server everything is unread; once the marker covers the newest alert, all are read", async () => {
    const { rerender, container } = render(<AlertList items={ITEMS} scope="u1" server={server(null)} />);
    expect(screen.getByRole("status", { name: "" }).textContent).toMatch(/3 unread/);
    rerender(<AlertList items={ITEMS} scope="u1" server={server(Date.parse("2026-11-13T12:00:00.000Z"))} />);
    expect(screen.getByRole("status", { name: "" }).textContent).toBe("All read"); expect((screen.getByRole("button", { name: "Mark all as read" }) as HTMLButtonElement).disabled).toBe(true);
    expect(await violations(container)).toEqual([]);
  });
  it("while saving the button is disabled, and a failed save is said so (the alerts stay unread)", () => {
    const { rerender } = render(<AlertList items={ITEMS} scope="u1" server={server(null, { saving: true })} />);
    expect((screen.getByRole("button", { name: "Mark all as read" }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<AlertList items={ITEMS} scope="u1" server={server(null, { failed: true })} />);
    expect(screen.getByRole("alert").textContent).toBe("Could not save. Try again."); expect(screen.getByRole("status", { name: "" }).textContent).toMatch(/3 unread/);
  });
});
