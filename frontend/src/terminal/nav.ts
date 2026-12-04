/**
 * Terminal information architecture (final rebuild, Dec 2026). Role-specific areas; each area is ONE place in the navigation and may hold several former screens as tabs.
 * Areas point at existing registered paths, so permissions stay exactly those of src/nav/registry.ts (`canView` is applied to every item; a hidden item is never shown).
 * FE-19: no area label means two different screens across roles. "Opportunities" is only the ADMIN scanner (/opportunities); the TRADER's signal list is "Signals" (/signals,
 * the registry's own title). "Decisions" is only the TRADER's approval queue and history (/approvals); the ADMIN's playbooks and policies (/strategies) are "Playbooks & policy".
 * `absorbs` lists former routes that now live inside the area: visiting them in the terminal opens the area on the matching tab.
 */
import type { Role } from "@twins/api-contracts";
import { canView, findScreen } from "@/nav/registry";

export type AreaIcon = "command" | "intelligence" | "opportunities" | "research" | "decisions" | "trading" | "traders" | "integrations" | "agents" | "system" | "overview" | "performance" | "account" | "market";
export interface Area { id: string; label: string; path: string; icon: AreaIcon; absorbs?: string[] }
export interface AreaGroup { label: string; areas: Area[] }

const ADMIN: AreaGroup[] = [
  { label: "Operate", areas: [
    { id: "command", label: "Command Centre", path: "/admin/operations", icon: "command", absorbs: ["/admin/system", "/admin/observability", "/admin/alerts", "/alerts"] },
    { id: "intelligence", label: "Intelligence", path: "/market", icon: "intelligence", absorbs: ["/channels", "/quant/signals", "/quant/knowledge", "/admin/message-labels"] },
    { id: "opportunities", label: "Opportunities", path: "/opportunities", icon: "opportunities" },
    { id: "research", label: "Research", path: "/research", icon: "research", absorbs: ["/quant", "/quant/validation", "/quant/opportunities", "/quant/learning", "/quant/alerts", "/insights"] },
    { id: "decisions", label: "Playbooks & policy", path: "/strategies", icon: "decisions", absorbs: ["/admin/distribution", "/admin/emergency-policy", "/admin/management-policy"] },
  ] },
  { label: "Manage", areas: [
    { id: "traders", label: "Traders", path: "/admin/traders", icon: "traders", absorbs: ["/admin/users"] },
    { id: "integrations", label: "Integrations", path: "/integrations", icon: "integrations", absorbs: ["/providers", "/admin/data-sources", "/admin/news-approvals", "/admin/experts", "/admin/marketplace", "/admin/datasets", "/quant/options", "/quant/data"] },
    { id: "agents", label: "AI Agents", path: "/admin/ai", icon: "agents" },
    { id: "system", label: "System & Audit", path: "/admin/audit", icon: "system", absorbs: ["/settings", "/account"] },
  ] },
];
const TRADER: AreaGroup[] = [
  { label: "Trade", areas: [
    { id: "overview", label: "Overview", path: "/", icon: "overview" },
    { id: "opportunities", label: "Signals", path: "/signals", icon: "opportunities" },
    { id: "decisions", label: "Decisions", path: "/approvals", icon: "decisions", absorbs: ["/decisions"] },
    { id: "trading", label: "Trading", path: "/paper", icon: "trading", absorbs: ["/portfolio"] },
    { id: "performance", label: "Performance", path: "/performance", icon: "performance", absorbs: ["/what-if", "/insights", "/learn"] },
  ] },
  { label: "Research", areas: [
    { id: "research", label: "Research", path: "/quant", icon: "research", absorbs: ["/quant/data", "/quant/validation", "/quant/opportunities", "/quant/learning", "/quant/alerts", "/quant/options", "/quant/signals", "/quant/knowledge"] },
  ] },
  { label: "Account", areas: [
    { id: "account", label: "Account & Risk", path: "/capital-risk", icon: "account", absorbs: ["/settings", "/account", "/integrations", "/alerts"] },
  ] },
];

/** The areas this role may open: an area is listed only if its own path passes the registry's permission check. */
export function areasFor(role: Role): AreaGroup[] {
  const groups = role === "ADMIN" ? ADMIN : TRADER;
  return groups.map((g) => ({ ...g, areas: g.areas.filter((a) => { const s = findScreen(a.path); return !!s && canView(role, s); }) })).filter((g) => g.areas.length > 0);
}
/** The area a path belongs to (its own path or one it absorbs), for highlighting and breadcrumbs. */
export function areaOf(role: Role, path: string): Area | null {
  for (const g of areasFor(role)) for (const a of g.areas) if (a.path === path || a.absorbs?.includes(path)) return a;
  return null;
}
