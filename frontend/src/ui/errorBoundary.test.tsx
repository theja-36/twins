// @vitest-environment jsdom
/**
 * FE-10: a throwing panel is contained. The fallback says "Something went wrong", offers Try again and Reload page, and never shows the error's message,
 * stack or any data from it. The route-level boundaries (app/error.tsx, app/(shell)/error.tsx, app/global-error.tsx) render the same safe notice.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Component, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { violations } from "@/test/axe";
import { ErrorBoundary, ErrorNotice, isNavigationSignal, safeDigest } from "./errorBoundary";
import ShellError from "@/app/(shell)/error";
import AppError from "@/app/error";
import GlobalError from "@/app/global-error";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

const SECRET = "position 4f1c... P&L 12,345.67 token tws_abc";
let shouldThrow = true;
function Panel() { if (shouldThrow) { const e = new Error(SECRET); e.stack = `Error: ${SECRET}\n    at Panel (secret.tsx:1:1)`; throw e; } return <p>panel content</p>; }

let errSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => { shouldThrow = true; errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { cleanup(); errSpy.mockRestore(); });

describe("ErrorBoundary (one panel)", () => {
  it("a throwing panel shows the safe notice, keeps the rest of the screen, and never shows the error text or stack", async () => {
    const { container } = render(<main><h1>Screen</h1><p>sibling stays</p><ErrorBoundary scope="The positions panel"><Panel /></ErrorBoundary></main>);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("Something went wrong")).toBeTruthy();
    expect(screen.getByText(/The positions panel could not be shown/)).toBeTruthy();
    expect(screen.getByText("sibling stays")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload page" })).toBeTruthy();
    const text = container.textContent ?? "";
    for (const leak of ["12,345.67", "tws_abc", "secret.tsx", "at Panel", "position 4f1c"]) expect(text).not.toContain(leak);
    expect(await violations(container)).toEqual([]);
    // the console gets the error NAME only
    const logged = (errSpy.mock.calls as unknown[][]).map((c) => c.map(String).join(" ")).filter((l: string) => l.includes("[twins]"));
    expect(logged.length).toBeGreaterThan(0); for (const l of logged) { expect(l).toContain("Error"); expect(l).not.toContain("12,345.67"); }
  });
  it("Try again renders the children again (and recovers when they no longer throw)", () => {
    render(<ErrorBoundary><Panel /></ErrorBoundary>);
    shouldThrow = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByText("panel content")).toBeTruthy();
    expect(screen.queryByText("Something went wrong")).toBeNull();
  });
  it("Reload page reloads the document", () => {
    const reload = vi.fn(), orig = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...orig, reload } });
    try { render(<ErrorBoundary><Panel /></ErrorBoundary>); fireEvent.click(screen.getByRole("button", { name: "Reload page" })); expect(reload).toHaveBeenCalledOnce(); }
    finally { Object.defineProperty(window, "location", { configurable: true, value: orig }); }
  });
  it("a Next.js navigation signal (notFound / redirect) is not swallowed: it passes to the boundary above", () => {
    function Nav(): never { throw Object.assign(new Error("NEXT_NOT_FOUND"), { digest: "NEXT_HTTP_ERROR_FALLBACK;404" }); }
    class Outer extends Component<{ children: ReactNode }, { caught: string | null }> { override state = { caught: null as string | null }; static getDerivedStateFromError(e: unknown) { return { caught: (e as { digest?: string }).digest ?? "?" }; } override render() { return this.state.caught ? <p>next handled {this.state.caught}</p> : this.props.children; } }
    render(<Outer><ErrorBoundary scope="inner"><Nav /></ErrorBoundary></Outer>);
    expect(screen.getByText("next handled NEXT_HTTP_ERROR_FALLBACK;404")).toBeTruthy();
    expect(screen.queryByText(/inner could not be shown/)).toBeNull();
  });
  it("children render normally when nothing throws", () => {
    shouldThrow = false; render(<ErrorBoundary><Panel /></ErrorBoundary>); expect(screen.getByText("panel content")).toBeTruthy(); expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("safe reference", () => {
  it("only a short opaque digest is shown; free text, long values and non-strings are not", () => {
    expect(safeDigest(Object.assign(new Error("x"), { digest: "1234567890" }))).toBe("1234567890");
    expect(safeDigest(Object.assign(new Error("x"), { digest: "has spaces and P&L 12,345" }))).toBeNull();
    expect(safeDigest(Object.assign(new Error("x"), { digest: "a".repeat(65) }))).toBeNull();
    expect(safeDigest(Object.assign(new Error("x"), { digest: 42 }))).toBeNull();
    expect(safeDigest(new Error("x"))).toBeNull(); expect(safeDigest(null)).toBeNull();
    expect(isNavigationSignal({ digest: "NEXT_REDIRECT;replace;/login;307;" })).toBe(true); expect(isNavigationSignal(new Error("NEXT_REDIRECT"))).toBe(false);
  });
  it("the notice shows the reference when given", () => {
    render(<ErrorNotice reference="abc123" />); expect(screen.getByText("abc123")).toBeTruthy(); expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});

describe("route boundaries", () => {
  const err = Object.assign(new Error(SECRET), { digest: "987654321" });
  it("app/(shell)/error.tsx: safe notice inside the shell with the digest as reference and a working Try again (reset)", async () => {
    const reset = vi.fn(), { container } = render(<ShellError error={err} reset={reset} />);
    expect(screen.getByText("Something went wrong")).toBeTruthy(); expect(screen.getByText("987654321")).toBeTruthy();
    expect(container.textContent).not.toContain("12,345.67");
    fireEvent.click(screen.getByRole("button", { name: "Try again" })); expect(reset).toHaveBeenCalledOnce();
    expect(await violations(container)).toEqual([]);
  });
  it("app/error.tsx (public pages): safe notice, Try again and a way back to the start", () => {
    const reset = vi.fn(), { container } = render(<AppError error={err} reset={reset} />);
    expect(screen.getByText("Something went wrong")).toBeTruthy(); expect(container.textContent).not.toContain("tws_abc");
    expect(screen.getByRole("link", { name: "Back to start" }).getAttribute("href")).toBe("/");
    fireEvent.click(screen.getByRole("button", { name: "Try again" })); expect(reset).toHaveBeenCalledOnce();
  });
  it("app/global-error.tsx (root layout failed): its own document with the safe notice, no error text", () => {
    const html = renderToStaticMarkup(<GlobalError error={err} reset={() => undefined} />);
    expect(html.startsWith("<html")).toBe(true); expect(html).toContain("Something went wrong"); expect(html).toContain("Reload page");
    for (const leak of ["12,345.67", "tws_abc", "position 4f1c"]) expect(html).not.toContain(leak);
  });
});
