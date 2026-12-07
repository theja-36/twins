import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_PERMISSIONS, roleHasPermission } from "@twins/api-contracts";
import { SCREENS, WORKSPACES, breadcrumbFor, canView, canViewDetail, findScreen, landingFor, mobileNavFor, navFor, screensFor } from "./registry";

/** Two workspaces (D25, 19 November 2026): a TRADER sees Home and five screens; an ADMIN sees the platform in five groups. Display only: the backend authorises every request. */
describe("screen registry", () => {
  it("has the documented screens with unique ids and paths, each with a purpose, and permissions that exist", () => {
    expect(new Set(SCREENS.map((s) => s.id)).size).toBe(SCREENS.length); expect(new Set(SCREENS.map((s) => s.path)).size).toBe(SCREENS.length);
    expect(SCREENS.map((s) => s.id).sort((a, b) => a - b)).toEqual([1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 28, 29, 30, 31, 32, 33, 34, 35, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52]); // 52 Signal history (5 Dec 2026: the administrator's signal channel history, evaluation and learned rules, hidden, Settings › Tools); 5 Dec 2026 admin audit (docs/final-audit/ADMIN_SCREEN_AUDIT.md): 26 Integration Experts, 27 Marketplace Review, 36 Options Data Coverage and 37 Platform Datasets left the admin interface (their API routes stay); // 49 Brokers and 50 Live orders (5 Dec 2026, T3: the trader's own broker accounts and live orders); 51 Kite sign-in (T4: the administrator's one-click Kite sign-in, hidden); 48 Management policy (Phase 9 step 38: the owner's management policy, administrator, Monitoring); 47 Emergency policy (Phase 9 step 37: the owner's emergency-position policy, administrator, Monitoring); 46 Message labels (Phase 9 step 32: the human-labelled accuracy check, administrator, Monitoring); 45 What if (Phase 9 step 30: hypothetical results of decisions not taken, hidden, reached from Performance); 44 Learn (Phase 2, trading education); 39 Signals, 40 Trader Management, 41 Distribution (D27), 42 Historical Signal Intelligence (D32), 43 Telegram Channels
    for (const s of SCREENS) { expect(s.purpose.length).toBeGreaterThan(20); if (s.permission) expect(ALL_PERMISSIONS).toContain(s.permission); }
  });
  it("ADMIN sees the platform: intelligence, quant and learning, traders, integrations and monitoring; never a private TRADING screen", () => {
    const admin = screensFor("ADMIN").map((s) => s.title);
    expect(admin).toEqual(expect.arrayContaining(["Platform overview", "Signal Intelligence", "Opportunities", "Research", "AI control centre", "Quant Lab", "Historical Data Centre", "Strategy Validation", "Learning & Performance", "Trader Management", "Distribution", "Users & Access", "Integration Hub", "Operations Centre", "Audit Trail"]));
    for (const p of ["/", "/signals", "/approvals", "/paper", "/portfolio", "/performance", "/capital-risk", "/settings", "/decisions", "/insights", "/alerts"]) expect(canView("ADMIN", findScreen(p)!), p).toBe(false);
  });
  it("TRADER sees only their own trading screens: no administration, no intelligence tools, no raw platform lists", () => {
    const t = screensFor("TRADER").map((s) => s.path);
    for (const p of ["/", "/signals", "/paper", "/portfolio", "/performance", "/settings"]) expect(t, p).toContain(p);
    for (const p of ["/admin/system", "/admin/traders", "/quant", "/quant/signals", "/admin/ai", "/opportunities", "/research", "/strategies", "/market", "/providers"]) expect(canView("TRADER", findScreen(p)!), p).toBe(false);
    expect(screensFor("TRADER").some((s) => s.kind === "admin")).toBe(false);
  });
  it("a trader still opens the research and decision behind a signal (detail gate = the permission alone), never an admin page", () => {
    expect(canViewDetail("TRADER", findScreen("/research")!)).toBe(true); expect(canViewDetail("TRADER", findScreen("/opportunities")!)).toBe(true); expect(canViewDetail("TRADER", findScreen("/decisions")!)).toBe(true);
    expect(canViewDetail("ADMIN", findScreen("/decisions")!)).toBe(false); expect(canViewDetail("TRADER", findScreen("/admin/traders")!)).toBe(false);
  });
  it("landing pages: TRADER -> Home, ADMIN -> Platform overview", () => { expect(landingFor("TRADER")).toBe("/"); expect(landingFor("ADMIN")).toBe("/admin/system"); });
  it("the TRADER rail is Home and six screens (Phase 2: + Learn); the ADMIN rail is the overview and five groups", () => {
    expect(WORKSPACES).toEqual(["TRADE", "INTELLIGENCE", "RESEARCH", "TRADERS", "PLATFORM", "MONITORING"]);
    const t = navFor("TRADER"); expect(t.map((g) => g.workspace)).toEqual([null, "TRADE"]);
    expect(t.flatMap((g) => g.items).map((s) => s.title)).toEqual(["Home", "Signals", "Trading", "Portfolio", "Performance", "Learn", "Settings"]); // Phase 2: + Learn (trading education); 6 Dec 2026: Brokers and Live orders are sections (hidden), not rail entries
    const a = navFor("ADMIN"); expect(a.map((g) => g.workspace)).toEqual([null, "INTELLIGENCE", "RESEARCH", "TRADERS", "PLATFORM", "MONITORING"]);
    expect(a[0]!.items.map((s) => s.title)).toEqual(["Platform overview"]);
    expect(a.find((g) => g.workspace === "TRADERS")!.items.map((s) => s.title)).toEqual(["Trader Management", "Distribution", "Users & Access"]);
    expect(a.find((g) => g.workspace === "RESEARCH")!.items.map((s) => s.title)).toEqual(expect.arrayContaining(["Quant Lab", "Historical Data Centre"]));
    expect(a.find((g) => g.workspace === "PLATFORM")!.items.map((s) => s.title)).toEqual(expect.arrayContaining(["Integration Hub", "Data Providers"]));
  });
  it("hidden screens keep their routes and gates but are not in the trader's rail (reached from Settings, Signals or a link)", () => {
    { const hub = findScreen("/integrations")!; expect(hub.hidden).toBe(true); expect(canView("TRADER", hub)).toBe(false); expect(canView("ADMIN", hub)).toBe(true); } // 7 Dec 2026: market data and the Integration Hub are the administrator's; a trader's own broker is /brokers
    for (const path of ["/capital-risk", "/account", "/alerts", "/approvals", "/decisions", "/what-if", "/brokers", "/live"]) { const s = findScreen(path)!; expect(s.hidden, path).toBe(true); expect(canView("TRADER", s), path).toBe(true); expect(navFor("TRADER").flatMap((g) => g.items).some((x) => x.path === path), path).toBe(false); }
  });
  it("mobile bottom navigation: five items for a TRADER, four for an ADMIN, none leading to a screen the role cannot view", () => {
    const t = mobileNavFor("TRADER"), a = mobileNavFor("ADMIN"); expect(t.map((m) => m.label)).toEqual(["Home", "Signals", "Trading", "Portfolio", "Results"]); expect(a.map((m) => m.label)).toEqual(["Platform", "Intelligence", "Quant", "Traders"]);
    for (const [role, items] of [["TRADER", t], ["ADMIN", a]] as const) for (const m of items) expect(canView(role, findScreen(m.href)!), `${role} ${m.href}`).toBe(true);
  });
  it("FE-16: every screen has a real screen in the rebuilt route map (no placeholder exists: an unmapped screen would be a 404), and the stale stage/gap metadata is gone", () => {
    const map = readFileSync(join(process.cwd(), "src/screens/index.ts"), "utf8");
    for (const s of SCREENS) expect(map.includes(`"${s.path}"`), `${s.path} has no screen in src/screens/index.ts`).toBe(true);
    expect(existsSync(join(process.cwd(), "src/screens/shared/Rebuilding.tsx"))).toBe(false); for (const s of SCREENS) { expect(s).not.toHaveProperty("gap"); expect(s).not.toHaveProperty("arrivesIn"); }
  });
  it("breadcrumbs name the workspace and the screen; unknown paths say so", () => {
    expect(breadcrumbFor("/paper")).toEqual([{ label: "Trade" }, { label: "Trading" }]); expect(breadcrumbFor("/")).toEqual([{ label: "Home" }]); expect(breadcrumbFor("/nope")).toEqual([{ label: "Not found" }]); expect(breadcrumbFor("/design-system")).toEqual([{ label: "Design system" }]);
    expect(breadcrumbFor("/opportunities", "ADMIN")).toEqual([{ label: "Intelligence" }, { label: "Opportunities" }]); expect(breadcrumbFor("/admin/traders", "ADMIN")).toEqual([{ label: "Traders" }, { label: "Trader Management" }]);
  });
});

describe("Stage 09.3B.4 screens", () => {
  it("Decision History is private (TRADER only); Playbooks are the administrator's; their detail routes have breadcrumbs", () => {
    expect(canView("TRADER", findScreen("/decisions")!)).toBe(true); expect(canView("ADMIN", findScreen("/decisions")!)).toBe(false);
    expect(canView("TRADER", findScreen("/strategies")!)).toBe(false); expect(canView("ADMIN", findScreen("/strategies")!)).toBe(true); expect(roleHasPermission("TRADER", "strategies:read")).toBe(true); // the shared read stays; the list is not the trader's
    const id = "00000000-0000-4000-8000-000000000500";
    expect(breadcrumbFor(`/decisions/${id}`)).toEqual([{ label: "Trade" }, { label: "Decision History", href: "/decisions" }, { label: "Decision detail" }]);
    expect(breadcrumbFor(`/strategies/${id}`, "ADMIN")).toEqual([{ label: "Intelligence" }, { label: "Playbooks", href: "/strategies" }, { label: "Playbook detail" }]);
  });
});
