/** The server-side path lists in screens.tsx must equal each area's own PATHS, and every registered route must resolve for each role that may view it. */
import { describe, expect, it } from "vitest";
import { AREA_PATHS, terminalPaths, terminalScreen } from "./screens";
import { PATHS as INTELLIGENCE } from "./areas/intelligence/Intelligence";
import { PATHS as OPPORTUNITIES } from "./areas/opportunities/OpportunitiesArea";
import { PATHS as RESEARCH } from "./areas/research/ResearchArea";
import { PATHS as DECISIONS } from "./areas/decisions/DecisionsArea";
import { PATHS as TRADERS } from "./areas/traders/TradersArea";
import { PATHS as SYSTEM } from "./areas/system/SystemArea";
import { PATHS as INTEGRATIONS } from "./areas/integrations/Integrations";
import { PATHS as AGENTS } from "./areas/agents/AgentsArea";
import { PATHS as SIGNALS } from "./areas/signals/SignalsArea";
import { PATHS as APPROVALS } from "./areas/approvals/ApprovalsArea";
import { PATHS as TRADING } from "./areas/trading/TradingArea";
import { PATHS as PERFORMANCE } from "./areas/performance/PerformanceArea";
import { PATHS as ACCOUNT } from "./areas/account/AccountArea";
import { SCREENS, canView } from "@/nav/registry";

describe("terminal screen map", () => {
  it("keeps the server-side path lists equal to each area's PATHS", () => {
    expect(AREA_PATHS).toEqual({ INTELLIGENCE, OPPORTUNITIES, RESEARCH, DECISIONS, TRADERS, SYSTEM, INTEGRATIONS, AGENTS, SIGNALS, APPROVALS, TRADING, PERFORMANCE, ACCOUNT });
  });
  it.each(["ADMIN", "TRADER"] as const)("gives every route a %s may view a terminal screen", (role) => {
    const missing = SCREENS.filter((s) => canView(role, s) && !(role === "ADMIN" && s.path === "/")).filter((s) => !terminalScreen(s.path, role)).map((s) => s.path);
    expect(missing).toEqual([]);
    expect(terminalPaths(role).length).toBeGreaterThan(0);
  });
});
