/**
 * The information architecture of the rebuilt interface (docs/final-audit/REBUILD_PLAN.md). Each DESTINATION is one place in the menu and serves several registered paths
 * (its own and the ones it absorbs). Permissions are exactly the registry's (src/nav/registry.ts): a destination is listed only when its own path passes `canView`.
 * Labels never name two different things across roles (a trader's "Signals" is /signals; an administrator's record of what was sent is "Signals sent").
 */
import type { Role } from "@twins/api-contracts";
import { canView, findScreen } from "@/nav/registry";

export type DestIcon = "today" | "signals" | "trades" | "results" | "account" | "brokers" | "orders" | "dashboard" | "live" | "review" | "traders" | "rules" | "connections" | "market" | "research" | "ai" | "system";
export interface Destination { id: string; label: string; path: string; icon: DestIcon; paths: string[]; hint: string }
export interface DestGroup { label: string | null; items: Destination[] }

/**
 * The trader's top bar: five places, in the order a trader thinks (6 Dec 2026, owner feedback "the trader screens are not good either"): Dashboard, Signals, Positions, Results,
 * Account. Live orders folded into Positions (its "Live" section, /live) and Brokers into Account (its "Broker & live" section, /brokers); both addresses keep working.
 * 7 Dec 2026: "Data connections" (/integrations) left the trader's Account. Market data and the hub are the administrator's; a trader's own broker is "Broker & live".
 */
const TRADER: DestGroup[] = [{ label: null, items: [
  { id: "today", label: "Dashboard", path: "/", icon: "today", paths: ["/"], hint: "What needs you now, today's figures, what is open" },
  { id: "signals", label: "Signals", path: "/signals", icon: "signals", paths: ["/signals", "/approvals", "/decisions"], hint: "Decide on signals, see their history" },
  { id: "trades", label: "Positions", path: "/paper", icon: "trades", paths: ["/paper", "/portfolio", "/live"], hint: "Paper positions and orders, paper funds, live at your broker" },
  { id: "results", label: "Results", path: "/performance", icon: "results", paths: ["/performance", "/what-if", "/insights", "/learn"], hint: "Profit and loss by day, what if, learning" },
  { id: "account", label: "Account", path: "/capital-risk", icon: "account", paths: ["/capital-risk", "/brokers", "/settings", "/account", "/alerts"], hint: "Capital and risk, broker and live trading, alerts, sign-in" },
] }];
/**
 * The administrator's menu (owner feedback 5 Dec 2026, docs/final-audit/ADMIN_SCREEN_AUDIT.md): SIX places an owner running a signal desk uses every day. Every deeper tool (rules and
 * policies, AI agents, market intelligence, the research lab, the audit log) is one click away under Settings, on clearly labelled pages; none is removed from its address.
 */
const ADMIN: DestGroup[] = [
  { label: null, items: [
    { id: "dashboard", label: "Home", path: "/admin/operations", icon: "dashboard", paths: ["/admin/operations", "/admin/system", "/admin/alerts", "/alerts"], hint: "What needs you today and how signals are moving" },
    { id: "review", label: "Signals sent", path: "/opportunities", icon: "review", paths: ["/opportunities", "/admin/distribution"], hint: "What reached traders, what was held back and why" },
    { id: "traders", label: "Traders", path: "/admin/traders", icon: "traders", paths: ["/admin/traders", "/admin/users"], hint: "People, Access Codes, limits" },
    { id: "connections", label: "Connections", path: "/integrations", icon: "connections", paths: ["/integrations", "/integrations/kite/sign-in", "/admin/news-approvals", "/admin/data-sources", "/providers", "/quant/data"], hint: "Kite, Telegram, AI, e-mail, news sources" },
    { id: "live", label: "System health", path: "/admin/observability", icon: "live", paths: ["/admin/observability"], hint: "Every background job and whether it works" },
    { id: "system", label: "Settings", path: "/account", icon: "system", paths: ["/account", "/settings", "/admin/audit", "/strategies", "/admin/emergency-policy", "/admin/management-policy", "/admin/ai", "/admin/signal-history", "/market", "/channels", "/quant/signals", "/quant/knowledge", "/admin/message-labels", "/research", "/quant", "/quant/validation", "/quant/opportunities", "/quant/learning", "/quant/alerts", "/insights"], hint: "Rules, AI, research tools, audit log, your account" },
  ] },
];

const allowed = (role: Role, d: Destination): boolean => { const s = findScreen(d.path); return !!s && canView(role, s); };
/** The menu for a role: only destinations whose own page the role may open. */
export function menuFor(role: Role): DestGroup[] {
  return (role === "ADMIN" ? ADMIN : TRADER).map((g) => ({ ...g, items: g.items.filter((d) => allowed(role, d)) })).filter((g) => g.items.length > 0);
}
/** The destination a path belongs to (its own path, an absorbed path, or a detail page under one). */
export function destinationOf(role: Role, path: string): Destination | null {
  const all = menuFor(role).flatMap((g) => g.items);
  return all.find((d) => d.paths.includes(path)) ?? all.find((d) => d.paths.some((p) => p !== "/" && path.startsWith(`${p}/`))) ?? null;
}
