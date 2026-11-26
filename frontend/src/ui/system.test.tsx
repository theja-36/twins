// @vitest-environment jsdom
/** Design system v2: the shared pieces every screen is built from. These tests pin behaviour and accessibility, not appearance. */
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { violations } from "@/test/axe";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
import { Drawer } from "./dialog";
import { Icon, iconFor } from "./icons";
import { SectionPanel, Stat } from "./primitives";
import { Skeleton } from "./state";
import { FractionBar, RangeMark, SplitBar } from "./viz";

afterEach(cleanup);
beforeAll(() => { HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.setAttribute("open", ""); }; HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) { this.removeAttribute("open"); }; });

describe("section panel and key figures", () => {
  it("a section is a region named by its own heading, with the aside in the header", async () => {
    const { container } = render(<SectionPanel id="s-h" title="Positions" aside={<span>Loaded now</span>}><p>body</p></SectionPanel>);
    const region = screen.getByRole("region", { name: "Positions" });
    expect(within(region).getByRole("heading", { level: 2, name: "Positions" })).toBeTruthy(); expect(within(region).getByText("Loaded now")).toBeTruthy(); expect(within(region).getByText("body")).toBeTruthy();
    expect(region.querySelector(".phead")?.contains(screen.getByText("Loaded now"))).toBe(true);
    expect(await violations(container)).toEqual([]);
  });
  it("a key figure shows exactly the value it was given; as a link it is one named link, otherwise a labelled group", async () => {
    const { container } = render(<><Stat label="Pending decisions" value="3" sub="open the Approval Center" href="/approvals" hot /><Stat label="Net result" value="not available" missing /></>);
    const link = screen.getByRole("link", { name: /Pending decisions/ }); expect(link.getAttribute("href")).toBe("/approvals"); expect(link.textContent).toContain("3"); expect(link.className).toContain("hot");
    const group = screen.getByRole("group", { name: "Net result" }); expect(group.textContent).toContain("not available"); expect(group.querySelector(".val.na")).not.toBeNull();
    expect(await violations(container)).toEqual([]);
  });
});

describe("loading shapes", () => {
  it.each(["lines", "rows", "tiles"] as const)("the %s skeleton is one polite, busy status that says Loading and shows no content", (shape) => {
    render(<Skeleton shape={shape} rows={3} />);
    const s = screen.getByRole("status"); expect(s.getAttribute("aria-busy")).toBe("true"); expect(s.getAttribute("aria-live")).toBe("polite"); expect(s.textContent).toBe("Loading");
    expect(s.querySelectorAll(".skel").length).toBeGreaterThanOrEqual(3);
  });
});

describe("data visualisation: drawn from supplied values, never calculated", () => {
  it("a split names every part with its own count, draws only the parts that have one, and never shows a total", async () => {
    const { container } = render(<SplitBar label="Outcomes" parts={[{ name: "Wins", count: 14, tone: "gain" }, { name: "Losses", count: 9, tone: "loss" }, { name: "Breakeven", count: 0, tone: "flat" }]} />);
    const fig = screen.getByRole("figure", { name: "Outcomes: Wins 14, Losses 9, Breakeven 0" });
    const segs = [...fig.querySelectorAll<HTMLElement>(".viz-split i")]; expect(segs.map((e) => e.style.getPropertyValue("--n"))).toEqual(["14", "9"]);
    expect(fig.querySelector(".viz-split")?.getAttribute("aria-hidden")).toBe("true");
    expect(within(fig).getByText("Breakeven")).toBeTruthy(); expect(fig.textContent).not.toContain("23");
    expect(await violations(container)).toEqual([]);
  });
  it("a fraction bar and a range mark hand the exact numbers to the stylesheet and carry a text label", async () => {
    const { container } = render(<><FractionBar value={0.206543} label="Win rate 0.206543" /><RangeMark value={0.5} lower={0.2} upper={0.8} label="0.5, interval 0.2 to 0.8" /></>);
    const bar = screen.getByRole("img", { name: "Win rate 0.206543" }); expect(bar.querySelector<HTMLElement>("i")?.style.getPropertyValue("--v")).toBe("0.206543");
    const range = screen.getByRole("img", { name: "0.5, interval 0.2 to 0.8" }); expect([range.style.getPropertyValue("--v"), range.style.getPropertyValue("--lo"), range.style.getPropertyValue("--hi")]).toEqual(["0.5", "0.2", "0.8"]);
    expect(await violations(container)).toEqual([]);
  });
});

describe("icons and the drawer", () => {
  it("every destination has its own icon; an unknown path keeps its workspace icon; an unknown name still renders a decorative icon", () => {
    expect(iconFor("/paper", "control")).toBe("candles"); expect(iconFor("/admin/users", "operate")).toBe("key"); expect(iconFor("/admin/traders", "operate")).toBe("users"); expect(iconFor("/somewhere/new", "review")).toBe("review");
    const seen = ["/", "/signals", "/settings", "/approvals", "/opportunities", "/research", "/strategies", "/market", "/providers", "/insights", "/quant", "/capital-risk", "/paper", "/portfolio", "/decisions", "/performance", "/integrations", "/alerts", "/account"].map((p) => iconFor(p, "x"));
    expect(new Set(seen).size).toBe(seen.length); // no two trader destinations share an icon
    const { container } = render(<Icon name="no-such-icon" />); const svg = container.querySelector("svg"); expect(svg?.getAttribute("aria-hidden")).toBe("true"); expect(svg?.childElementCount).toBeGreaterThan(0);
  });
  it("the drawer renders its content only while open, is a labelled dialog and reports closing", () => {
    const onClose = vi.fn(), { rerender } = render(<Drawer open={false} onClose={onClose} label="Menu"><span>Somewhere</span></Drawer>);
    expect(screen.queryByText("Somewhere")).toBeNull();
    rerender(<Drawer open onClose={onClose} label="Menu"><span>Somewhere</span></Drawer>);
    const dlg = screen.getByRole("dialog", { name: "Menu" }); expect(dlg.hasAttribute("open")).toBe(true); expect(within(dlg).getByText("Somewhere")).toBeTruthy();
    dlg.dispatchEvent(new Event("close")); expect(onClose).toHaveBeenCalled();
  });
});
