// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { violations } from "@/test/axe";
import { findScreen } from "@/nav/registry";
import { WorkflowStrip } from "./WorkflowStrip";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
afterEach(cleanup);

describe("WorkflowStrip (the product pipeline on the Overview)", () => {
  it("shows the twelve stages in order, numbered, each linking to a screen that exists in the registry", () => {
    render(<WorkflowStrip />);
    const items = within(screen.getByRole("navigation", { name: "How TWINS works" })).getAllByRole("listitem");
    expect(items).toHaveLength(12);
    expect(items.map((li) => li.querySelector(".nm")?.textContent)).toEqual(["Signals", "Evidence", "Claims", "Research", "Validation", "Risk & sizing", "Decision", "Approval", "Paper trading", "Portfolio", "Outcomes", "Learning"]);
    expect(items.map((li) => li.querySelector(".ix b")?.textContent)).toEqual(["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"]);
    for (const li of items) expect(findScreen(li.querySelector("a")!.getAttribute("href")!), li.textContent ?? "").toBeDefined();
  });
  it("shows a count ONLY where the caller passes one the backend reported; nothing is shown otherwise (never an invented zero)", () => {
    const { container, rerender } = render(<WorkflowStrip />);
    expect(container.querySelectorAll(".ct")).toHaveLength(0);
    rerender(<WorkflowStrip counts={{ approvals: 1, positions: 0 }} />);
    expect([...container.querySelectorAll(".ct")].map((n) => n.textContent)).toEqual(["1", "0"]); // a reported zero is shown; a missing figure is not
  });
  it("has no serious accessibility violations", async () => { const { container } = render(<WorkflowStrip counts={{ opportunities: 5 }} />); expect(await violations(container)).toEqual([]); });
});
