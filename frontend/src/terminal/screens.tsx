/**
 * Terminal screens by registered path (final rebuild). Each area maps its own path and the paths it absorbs (src/terminal/nav.ts) to one component, which opens on the
 * matching tab. Shared paths resolve by role (an ADMIN's /settings is System & Audit, a TRADER's is Account & Risk). Permissions are still decided by the page's
 * `canView` check BEFORE this map is consulted, and every area filters its own tabs with `canView`. A path not mapped here renders its classic screen in the terminal frame.
 */
import type { ComponentType } from "react";
import type { PublicUser, Role } from "@twins/api-contracts";
import { CommandCentre } from "./areas/admin/CommandCentre";
import { TraderOverview } from "./areas/trader/TraderOverview";
import { IntelligenceArea, PATHS as INTELLIGENCE } from "./areas/intelligence/Intelligence";
import { OpportunitiesArea, PATHS as OPPORTUNITIES } from "./areas/opportunities/OpportunitiesArea";
import { ResearchArea, PATHS as RESEARCH } from "./areas/research/ResearchArea";
import { DecisionsArea, PATHS as DECISIONS } from "./areas/decisions/DecisionsArea";
import { TradersArea, PATHS as TRADERS } from "./areas/traders/TradersArea";
import { SystemArea, PATHS as SYSTEM } from "./areas/system/SystemArea";
import { IntegrationsArea, PATHS as INTEGRATIONS } from "./areas/integrations/Integrations";
import { AgentsArea, PATHS as AGENTS } from "./areas/agents/AgentsArea";
import { SignalsArea, PATHS as SIGNALS } from "./areas/signals/SignalsArea";
import { ApprovalsArea, PATHS as APPROVALS } from "./areas/approvals/ApprovalsArea";
import { TradingArea, PATHS as TRADING } from "./areas/trading/TradingArea";
import { PerformanceArea, PATHS as PERFORMANCE } from "./areas/performance/PerformanceArea";
import { AccountArea, PATHS as ACCOUNT } from "./areas/account/AccountArea";

export type TerminalScreen = ComponentType<{ user: PublicUser; path: string }>;
const COMMAND = ["/admin/operations", "/admin/system", "/admin/observability", "/admin/alerts"];

function map(entries: Array<[readonly string[], TerminalScreen]>): Record<string, TerminalScreen> {
  const m: Record<string, TerminalScreen> = {};
  for (const [paths, C] of entries) for (const p of paths) m[p] = C;
  return m;
}
/** Shared by both roles (later entries win). */
const COMMON = map([[RESEARCH, ResearchArea], [INTEGRATIONS, IntegrationsArea], [SIGNALS, SignalsArea], [APPROVALS, ApprovalsArea], [TRADING, TradingArea], [PERFORMANCE, PerformanceArea]]);
const BY_ROLE: Record<Role, Record<string, TerminalScreen>> = {
  ADMIN: { ...COMMON, ...map([[COMMAND, CommandCentre], [["/alerts"], CommandCentre], [INTELLIGENCE, IntelligenceArea], [OPPORTUNITIES, OpportunitiesArea], [DECISIONS, DecisionsArea], [TRADERS, TradersArea], [AGENTS, AgentsArea], [SYSTEM, SystemArea]]) },
  TRADER: { ...COMMON, ...map([[["/"], TraderOverview], [["/insights"], PerformanceArea], [ACCOUNT, AccountArea]]) },
} as Record<Role, Record<string, TerminalScreen>>;

export function terminalScreen(path: string, role: Role): TerminalScreen | null { return BY_ROLE[role]?.[path] ?? null; }
/** Every path that has a terminal screen for this role (used by the route-coverage test). */
export function terminalPaths(role: Role): string[] { return Object.keys(BY_ROLE[role] ?? {}); }
