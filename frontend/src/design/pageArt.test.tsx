// @vitest-environment jsdom
/**
 * The header illustration and its state (7 Dec 2026): a page's illustration is neutral until the screen that has a real state reports it, follows that state while the
 * screen is mounted, and returns to neutral when it leaves. Also: the pieces that carry an illustration stay clean for assistive technology (axe, structural rules).
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { violations } from "@/test/axe";
import { DataFlowArt, SignalArt } from "./art";
import { HeaderArt, headerArtState, useHeaderArt, type HeaderArtState } from "./pageArt";
import { Empty, Loading, PageHeader } from "./ui";

let path: string | null = "/signals";
vi.mock("next/navigation", () => ({ usePathname: () => path }));
afterEach(() => { cleanup(); path = "/signals"; });

function Screen(p: HeaderArtState) { useHeaderArt(p); return null; }
const art = (c: HTMLElement) => c.querySelector("svg.art");

describe("the header illustration", () => {
  it("is neutral until a screen reports a state", () => {
    const { container } = render(<HeaderArt />);
    const svg = art(container);
    expect(svg?.getAttribute("data-art")).toBe("signal");
    expect(svg?.hasAttribute("data-live")).toBe(false);
    expect(svg?.hasAttribute("data-tone")).toBe(false);
    expect(svg?.parentElement?.className).toBe("art-slot");
    expect(svg?.parentElement?.getAttribute("aria-hidden")).toBe("true");
  });
  it("renders nothing on a page without one", () => {
    path = "/account"; expect(render(<HeaderArt />).container.innerHTML).toBe("");
    cleanup(); path = null; expect(render(<HeaderArt />).container.innerHTML).toBe("");
  });
  it("pulses only while the screen says a signal waits, and stops when it no longer does", () => {
    const { container, rerender } = render(<><HeaderArt /><Screen live /></>);
    expect(art(container)?.hasAttribute("data-live")).toBe(true);
    rerender(<><HeaderArt /><Screen live={false} /></>);
    expect(art(container)?.hasAttribute("data-live")).toBe(false);
    expect(headerArtState()).toEqual({});
  });
  it("shows a connected broker green and flowing, a failed one red and still, and returns to neutral when the screen leaves", () => {
    path = "/brokers";
    const { container, rerender } = render(<><HeaderArt /><Screen tone="ok" /></>);
    expect(art(container)?.getAttribute("data-tone")).toBe("ok");
    expect(art(container)?.hasAttribute("data-live")).toBe(true);
    expect(container.querySelector(".l-flow")).not.toBeNull();
    rerender(<><HeaderArt /><Screen tone="bad" /></>);
    expect(art(container)?.getAttribute("data-tone")).toBe("bad");
    expect(art(container)?.hasAttribute("data-live")).toBe(false);
    expect(container.querySelector(".l-flow")).toBeNull();
    rerender(<><HeaderArt /></>);
    expect(art(container)?.hasAttribute("data-tone")).toBe(false);
    expect(headerArtState()).toEqual({});
  });
  it("ends the results graph the way the real result reads", () => {
    path = "/performance";
    const { container, rerender } = render(<><HeaderArt /><Screen trend="up" /></>);
    expect(art(container)?.getAttribute("data-trend")).toBe("up"); expect(art(container)?.getAttribute("data-tone")).toBe("ok");
    rerender(<><HeaderArt /><Screen trend="down" /></>);
    expect(art(container)?.getAttribute("data-trend")).toBe("down"); expect(art(container)?.getAttribute("data-tone")).toBe("bad");
    rerender(<><HeaderArt /><Screen /></>);
    expect(art(container)?.getAttribute("data-trend")).toBe("flat"); expect(art(container)?.hasAttribute("data-tone")).toBe(false);
  });
  it("a screen that knows nothing leaves another screen's state alone", () => {
    path = "/integrations";
    const { container, rerender } = render(<><HeaderArt /><Screen tone="off" /><Screen /></>);
    expect(art(container)?.getAttribute("data-tone")).toBe("off");
    act(() => rerender(<><HeaderArt /><Screen tone="off" /></>));
    expect(art(container)?.getAttribute("data-tone")).toBe("off");
  });
});

describe("accessibility of the pieces that carry an illustration", () => {
  it("a page header, an empty state and a loading placeholder have no structural violation and expose no image", async () => {
    path = "/integrations";
    const { container } = render(
      <main>
        <PageHeader title="Account" sub="Your own read-only data connections." />
        <h2>Your connections</h2>
        <Empty title="No connection yet" icon={<DataFlowArt tone="off" />}>Connect a source.</Empty>
        <Empty title="No signals yet" icon={<SignalArt />} />
        <Loading label="Loading your connections" />
      </main>,
    );
    expect(container.querySelectorAll("svg.art")).toHaveLength(4);
    for (const svg of container.querySelectorAll("svg.art")) {
      expect(svg.closest("[aria-hidden='true']")).not.toBeNull();
      expect(svg.getAttribute("focusable")).toBe("false");
      expect(svg.querySelectorAll("[tabindex], a, button, title, text, [role], [style]")).toHaveLength(0);
      expect(svg.hasAttribute("style")).toBe(false);
    }
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(container.querySelectorAll("[role='img'], img")).toHaveLength(0);
    expect(container.querySelector("header.page-head")?.textContent).toBe("AccountYour own read-only data connections.");
    expect(await violations(container)).toEqual([]);
  });
});
