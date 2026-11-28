/**
 * The navigation and screen registry: the single source for what each role sees (docs/frontend/permissions-and-navigation.md, screen-map.md).
 * USER EXPERIENCE ONLY: it decides what to RENDER. The backend authorises every request; an ADMIN holds no private permission, so no private screen is ever offered to an ADMIN.
 */
import { roleHasPermission, type Role, type Permission } from "@twins/api-contracts";

/**
 * Two workspaces (owner directive "Complete product transformation", 19 November 2026, decision D25):
 *   TRADER   Home plus five screens: Signals, Trading, Portfolio, Performance, Settings. Nothing about sources, discovery, AI, Quant Lab or other traders.
 *   ADMIN    the platform in five groups: Intelligence, Quant & learning, Traders, Integrations, Monitoring (plus the Platform overview).
 * `workspace` places a screen for a TRADER, `adminWorkspace` for an ADMIN. `hidden` keeps a route out of the trader's rail (reached from a link or Settings); `audience: "ADMIN"` keeps a
 * shared screen's LIST out of a trader's reach altogether (its detail pages stay reachable from a signal: see `canViewDetail`).
 */
export const WORKSPACES = ["TRADE", "INTELLIGENCE", "RESEARCH", "TRADERS", "PLATFORM", "MONITORING"] as const;
export const WORKSPACE_LABEL: Record<Workspace, string> = { TRADE: "Trade", INTELLIGENCE: "Intelligence", RESEARCH: "Quant & learning", TRADERS: "Traders", PLATFORM: "Integrations", MONITORING: "Monitoring" };
export type Workspace = (typeof WORKSPACES)[number];
/** private = owner-scoped (TRADER only); shared = shared intelligence (both roles); admin = ADMIN only; account = any signed-in user. */
export type ScreenKind = "private" | "shared" | "admin" | "account";
export interface Screen {
  id: number; title: string; path: string; workspace: Workspace | null; kind: ScreenKind;
  /** The permission that gates the screen's main data (display logic only). */
  permission: Permission | null;
  /** What the screen is for, in one sentence (from docs/frontend/screen-map.md). */
  purpose: string;
  /** The stage in which the real screen is built. */
  arrivesIn: "09.3" | "09.3A" | "09.3B.2" | "09.3B.3" | "09.3B.4" | "09.4" | "09.5" | "09.6" | "10" | "10.2" | "10.4" | "10.6" | "10.7" | "10.8" | "R3" | "R5" | "foundation";
  /** A backend capability that does not exist, shown as UNAVAILABLE on the screen. */
  gap?: string;
  /** For ADMIN the shared screens are grouped under UNDERSTAND (an administrator has no DECIDE workspace). */
  adminWorkspace?: Workspace;
  /** In the routes and the search, but not in a TRADER's navigation rail (reached from Settings, the topbar or a link). */
  hidden?: true;
  /** Only an administrator sees this screen (a shared list a trader has no use for: their opportunities arrive as Signals). */
  audience?: "ADMIN";
  /** The icon key used by the shell. */
  icon: "desk" | "decide" | "understand" | "control" | "review" | "operate" | "bell" | "queue" | "audit" | "source";
}
export const SCREENS: readonly Screen[] = [
  { id: 1, title: "Home", path: "/", workspace: null, kind: "private", permission: "decisions:read", purpose: "One-glance desk state: what needs a decision, open paper positions, and how far each number can be trusted.", arrivesIn: "09.3A", icon: "desk" },
  { id: 3, title: "Opportunities", path: "/opportunities", workspace: "TRADE", adminWorkspace: "INTELLIGENCE", audience: "ADMIN", hidden: true, kind: "shared", permission: "opportunities:read", purpose: "Scanner candidates from the latest scans, with their evidence and skip reasons.", arrivesIn: "09.3A", icon: "decide" },
  { id: 5, title: "Research", path: "/research", workspace: "TRADE", adminWorkspace: "INTELLIGENCE", audience: "ADMIN", hidden: true, kind: "shared", permission: "research:read", purpose: "Research packages: agent verdicts, contradictions, evidence and coverage.", arrivesIn: "09.3B.3", icon: "understand" },
  { id: 2, title: "Approval Center", path: "/approvals", workspace: "TRADE", hidden: true, kind: "private", permission: "decisions:read", purpose: "The decision queue: read each proposal and approve, reject or cancel it (paper only).", arrivesIn: "09.5", gap: "Approving records the decision only: the paper order is a separate, explicit request made from the approved decision. Live trading stays disabled.", icon: "decide" },
  { id: 39, title: "Signals", path: "/signals", workspace: "TRADE", kind: "private", permission: "decisions:read", purpose: "Opportunities your administrator sent you, each sized for your own account, with its research summary and what to do next.", arrivesIn: "R5", icon: "decide" },
  { id: 9, title: "Trading", path: "/paper", workspace: "TRADE", kind: "private", permission: "orders:read", purpose: "Simulated orders, fills and positions with their status history.", arrivesIn: "09.4", gap: "A paper order is requested from an approved decision; positions can be exited, partly exited or have their stop tightened, and an open entry order cancelled. Target prices and exit-order cancellation have no safe contract and are not offered.", icon: "control" },
  { id: 10, title: "Portfolio", path: "/portfolio", workspace: "TRADE", kind: "private", permission: "positions:read", purpose: "Allocated notional, open positions, realised result and capital facts for the selected account.", arrivesIn: "09.4", gap: "No live broker balance exists (paper only). Open positions are valued only when a fresh price exists; the rest are counted, never valued.", icon: "control" },
  { id: 12, title: "Performance", path: "/performance", workspace: "TRADE", kind: "private", permission: "analytics:read", purpose: "Recorded outcomes and performance. All outcome data is fixture-backed today.", arrivesIn: "09.4", icon: "review" },
  { id: 44, title: "Learn", path: "/learn", workspace: "TRADE", kind: "private", permission: "decisions:read", purpose: "Trading education: the ideas behind every TWINS screen and how TWINS applies each one to your own recommendations.", arrivesIn: "R5", icon: "understand" },
  { id: 45, title: "What if", path: "/what-if", workspace: "TRADE", kind: "private", permission: "analytics:read", purpose: "Hypothetical: what the plans of the recommendations you did not take would have done on the bars that followed. Never part of your performance.", arrivesIn: "R5", hidden: true, icon: "review" },
  { id: 8, title: "Capital & Risk", path: "/capital-risk", workspace: "TRADE", kind: "private", permission: "capital:read", purpose: "Your capital profile, risk policy and active controls; set your own capital and set or tighten your risk limits.", arrivesIn: "09.5", gap: "Loosening a risk limit is an operator's act and has no screen; halts and controls are changed by the operator.", hidden: true, icon: "control" },
  { id: 38, title: "Settings", path: "/settings", workspace: "TRADE", kind: "private", permission: "capital:read", purpose: "Your account, paper account, capital, risk policy and data connections in one place.", arrivesIn: "R5", icon: "operate" },
  { id: 16, title: "Playbooks", path: "/strategies", workspace: "INTELLIGENCE", audience: "ADMIN", kind: "shared", permission: "strategies:read", purpose: "Versioned strategy playbooks, their lifecycle state and drift. Read-only: activation is never done here.", arrivesIn: "09.3B.4", icon: "understand" },
  { id: 43, title: "Telegram Channels", path: "/channels", workspace: "INTELLIGENCE", audience: "ADMIN", kind: "shared", permission: "channels:read", purpose: "The live Telegram channels: what each claimed, what the candidacy pipeline did with it, each claim compared with archived history known at its time, the Telegram candidates and the imported-history score tables. Read-only; no reliability is ranked.", arrivesIn: "R5", icon: "understand" },
  { id: 6, title: "Market Intelligence", path: "/market", workspace: "INTELLIGENCE", audience: "ADMIN", kind: "shared", permission: "market:read", purpose: "Channel, claim and playbook intelligence from the archive.", arrivesIn: "09.3A", gap: "Market regime and live quotes have no backend route (G-16, G-20).", icon: "understand" },
  { id: 22, title: "Data Providers", path: "/providers", workspace: "PLATFORM", audience: "ADMIN", kind: "shared", permission: "market:read", purpose: "Every data source TWINS can use: what it supplies, what it does not, its credentials (presence only), connection state, source timestamp, data age and whether values are LIVE, DELAYED, FIXTURE or UNAVAILABLE.", arrivesIn: "10", gap: "Nothing here proves a provider is delivering fresh data unless its label says LIVE; connectivity is verified only to the evidence level shown for each source.", icon: "source" },
  { id: 7, title: "Learning Insights", path: "/insights", workspace: "TRADE", hidden: true, kind: "private", permission: "analytics:read", purpose: "What the recorded evidence supports, with sample sizes, freshness and drift. Advisory only.", arrivesIn: "09.3B.2", icon: "understand" },
  { id: 29, title: "Quant Lab", path: "/quant", workspace: "RESEARCH", kind: "private", permission: "quant:read", purpose: "Historical data centre, strategy research lab and backtesting studio: import versioned datasets, record strategy hypotheses and versions, backtest them with realistic costs, and read the out-of-sample validation report. Research only: nothing here trades.", arrivesIn: "R3", icon: "understand" },
  { id: 42, title: "Historical Signal Intelligence", path: "/quant/knowledge", workspace: "INTELLIGENCE", kind: "private", permission: "quant:read", purpose: "What replayed channel histories teach: verified, failed and unverifiable signals, a chronological train, validation and out-of-sample split, channel fingerprints and performance by strategy and regime; publish a model so research agents can cite it.", arrivesIn: "R5", icon: "understand" },
  { id: 30, title: "Signal Intelligence", path: "/quant/signals", workspace: "INTELLIGENCE", kind: "private", permission: "quant:read", purpose: "Import a channel history you own, see every message reconstructed into signals and their updates, and replay the signals against market data with realistic fills and charges.", arrivesIn: "R5", icon: "understand" },
  { id: 31, title: "Historical Data Centre", path: "/quant/data", workspace: "RESEARCH", kind: "private", permission: "quant:read", purpose: "Import historical market data from CSV or JSON files or a connected provider, see what was checked and what is missing, and keep the dated instrument terms and fee schedules.", arrivesIn: "R5", icon: "source" },
  { id: 32, title: "Strategy Validation", path: "/quant/validation", workspace: "RESEARCH", kind: "private", permission: "quant:read", purpose: "Each research strategy's validation verdict criterion by criterion, the gates in force, how the verdict moves when a gate changes, and rollback to an earlier definition.", arrivesIn: "R5", icon: "understand" },
  { id: 33, title: "Opportunity Validation", path: "/quant/opportunities", workspace: "RESEARCH", kind: "private", permission: "quant:read", purpose: "For each independently found opportunity: the exact strategy version and validation report that made it eligible for the paper path, or why it stayed research-only.", arrivesIn: "R5", icon: "decide" },
  { id: 34, title: "Learning & Performance", path: "/quant/learning", workspace: "RESEARCH", kind: "private", permission: "quant:read", purpose: "Closed paper trades attributed to the exact strategy version behind them, judged as a sample against what that version's validation showed.", arrivesIn: "R5", icon: "review" },
  { id: 35, title: "Degradation Alerts", path: "/quant/alerts", workspace: "RESEARCH", kind: "private", permission: "quant:read", purpose: "Statistical degradation findings and the suspension or research proposals that follow; a proposal changes nothing until you accept it.", arrivesIn: "R5", icon: "bell" },
  { id: 36, title: "Options Data Coverage", path: "/quant/options", workspace: "RESEARCH", kind: "private", permission: "quant:read", purpose: "What historical options data is held (contracts, observations, field coverage) and what is blocked until a licensed historical dataset is supplied.", arrivesIn: "R5", icon: "source" },
  { id: 11, title: "Decision History", path: "/decisions", workspace: "TRADE", hidden: true, kind: "private", permission: "decisions:read", purpose: "Past decisions and how each ended.", arrivesIn: "09.3B.4", icon: "review" },
  { id: 15, title: "Account", path: "/account", workspace: null, kind: "account", permission: null, purpose: "Your sign-in and session.", arrivesIn: "foundation", hidden: true, icon: "operate" },
  { id: 23, title: "Integration Hub", path: "/integrations", workspace: "TRADE", adminWorkspace: "PLATFORM", hidden: true, kind: "private", permission: "integrations:read", purpose: "Connect, configure, test and manage external services: a catalogue of what TWINS can use, your own connections, write-only credentials and the full lifecycle of each.", arrivesIn: "10.2", gap: "A connection is only as verified as its last test: nothing is shown as verified without data received after the stored credential. Real connectivity needs your own provider credentials.", icon: "source" },
  { id: 17, title: "Alerts", path: "/alerts", workspace: null, kind: "private", permission: "decisions:read", purpose: "What needs your attention, from your own decisions, controls, orders and positions.", arrivesIn: "09.6", gap: "The backend has no per-user notification inbox, so these alerts are derived in the browser from your own records. Only the time you last marked them read is saved to your account.", hidden: true, icon: "bell" },
  { id: 13, title: "Platform overview", path: "/admin/system", workspace: null, kind: "admin", permission: "system:read", purpose: "Platform health and safety posture (administrators only; no private trader data).", arrivesIn: "09.5", gap: "This page summarises the API's own status, read-only. Process heartbeats, queue depth, schedules, provider health and audit history are on the Operations Centre.", icon: "desk" },
  { id: 40, title: "Trader Management", path: "/admin/traders", workspace: "TRADERS", kind: "admin", permission: "traders:manage", purpose: "Create traders, suspend or reactivate them, and set what each one receives and may risk.", arrivesIn: "R5", icon: "operate" },
  { id: 41, title: "Distribution", path: "/admin/distribution", workspace: "TRADERS", kind: "admin", permission: "distribution:manage", purpose: "Which opportunity reached which trader, and why another was withheld.", arrivesIn: "R5", icon: "queue" },
  { id: 14, title: "Users & Access", path: "/admin/users", workspace: "TRADERS", kind: "admin", permission: "users:manage", purpose: "Every account on the platform with its role and state. Traders are created and suspended on Trader Management; administrators are managed by the platform owner.", arrivesIn: "09.5", icon: "operate" },
  { id: 18, title: "Alerts & Notifications", path: "/admin/alerts", workspace: "MONITORING", kind: "admin", permission: "system:read", purpose: "Recent platform events from the audited tables: safety controls, circuit breakers, approvals, paper events and dead-lettered intake.", arrivesIn: "09.6", gap: "The feed is not the Telegram alert history and has no server-side read state; read state is kept in this browser only.", icon: "bell" },
  { id: 28, title: "Operations Centre", path: "/admin/operations", workspace: "MONITORING", kind: "admin", permission: "system:read", purpose: "Platform operations from recorded progress: API, database, Redis, queues and workers, scheduler, providers, AI and Apify spend, uncertain reservations, alerts, job history, recovery and audit.", arrivesIn: "R3", icon: "queue" },
  { id: 48, title: "Management policy", path: "/admin/management-policy", workspace: "MONITORING", kind: "admin", permission: "system:read", purpose: "What TWINS may do to an open paper position at each target's continuation review and on a thesis invalidation: the owner's versioned policy (none = the fixed rules only).", arrivesIn: "R5", icon: "control" },
  { id: 47, title: "Emergency policy", path: "/admin/emergency-policy", workspace: "MONITORING", kind: "admin", permission: "system:read", purpose: "What happens to open paper positions when the kill switch is on or a trader's loss halt is in force: the owner's versioned policy (none = nothing is changed).", arrivesIn: "R5", icon: "control" },
  { id: 46, title: "Message labels", path: "/admin/message-labels", workspace: "MONITORING", kind: "admin", permission: "system:read", purpose: "A person's blind labels of a reproducible sample of live Telegram messages, and how often the typing rules agree with them.", arrivesIn: "R5", icon: "review" },
  { id: 19, title: "Workers & Queues", path: "/admin/observability", workspace: "MONITORING", kind: "admin", permission: "system:read", purpose: "Queue depth, job status and connected workers for each queue.", arrivesIn: "09.6", gap: "Queue depth and job status are read from the queues themselves. Process heartbeats and loop progress are on the Operations Centre.", icon: "queue" },
  { id: 20, title: "Audit Trail", path: "/admin/audit", workspace: "MONITORING", kind: "admin", permission: "system:read", purpose: "The newest rows of the append-only audit log: event type, entity, actor and hash prefix.", arrivesIn: "09.6", gap: "Payloads are not shown, and chain verification is done by the operator audit tool, not in the browser.", icon: "audit" },
  { id: 21, title: "Data Sources", path: "/admin/data-sources", workspace: "PLATFORM", kind: "admin", permission: "system:read", purpose: "Freshness of the evidence the platform ingests: Telegram messages, the intake outbox and opportunity scans.", arrivesIn: "09.6", gap: "Only database-recorded ingestion is shown here. Provider health is on the Operations Centre.", icon: "source" },
  { id: 24, title: "News Source Approvals", path: "/admin/news-approvals", workspace: "INTELLIGENCE", kind: "admin", permission: "system:read", purpose: "Decide requests to use a news source whose licence is uncertain or to run a paid Apify actor, with the exact input and limits shown (administrators only; no private trader data).", arrivesIn: "10.4", icon: "source" },
  { id: 25, title: "AI control centre", path: "/admin/ai", workspace: "INTELLIGENCE", kind: "admin", permission: "system:read", purpose: "TWINS's own AI budget and OpenRouter, its single AI provider: budget and alerts, pause, per-agent budgets, approved models, agent routing, spend and model health (administrators; changes by the platform owner; no private trader data).", arrivesIn: "10.6", icon: "source" },
  { id: 26, title: "Integration Experts", path: "/admin/experts", workspace: "PLATFORM", kind: "admin", permission: "system:read", purpose: "Switch advisory integration specialists on or off, review their read-only tool allow-lists and see aggregate diagnostic usage (administrators only; no private trader data).", arrivesIn: "10.7", icon: "source" },
  { id: 27, title: "Marketplace Review", path: "/admin/marketplace", workspace: "PLATFORM", kind: "admin", permission: "system:read", purpose: "Review open-source module evidence and approve, reject or revoke exact artifact versions for the isolated marketplace runtime (administrators never install modules).", arrivesIn: "10.8", icon: "source" },
  { id: 37, title: "Platform Datasets", path: "/admin/datasets", workspace: "RESEARCH", kind: "admin", permission: "system:read", purpose: "Add licensed, shared market reference data (historical bars, instrument terms, fee schedules, option data) that every trader can read and none can change.", arrivesIn: "R5", icon: "source" },
];

/**
 * The role-based gate for DISPLAY. A TRADER never sees an admin screen or an ADMIN-audience list; an ADMIN sees a private screen only when it holds the permission (the intelligence tools,
 * D25), never a private TRADING screen. The backend decides every request regardless.
 */
export function canView(role: Role, s: Screen): boolean {
  if (s.kind === "account") return true;
  if (s.kind === "admin") return role === "ADMIN";
  if (s.audience === "ADMIN" && role !== "ADMIN") return false;
  return s.permission === null || roleHasPermission(role, s.permission);
}
/** The gate for a DETAIL page under a list (an opportunity, its research, a decision, a playbook): the permission alone. A trader opens the research behind a signal without seeing the list. */
export const canViewDetail = (role: Role, s: Screen): boolean => s.kind !== "admin" && (s.permission === null || roleHasPermission(role, s.permission));
export const screensFor = (role: Role): Screen[] => SCREENS.filter((s) => canView(role, s));
export const landingFor = (role: Role): string => (role === "ADMIN" ? "/admin/system" : "/");
/** Screen 4 (Opportunity Detail) is a dynamic route under Opportunities: it has no navigation entry of its own and shares that screen's gate. */
export const OPPORTUNITY_DETAIL = /^\/opportunities\/[0-9a-fA-F-]{36}$/;
/** The Research Workspace for one candidate is a dynamic route under Research (no navigation entry of its own, same gate). */
export const RESEARCH_DETAIL = /^\/research\/[0-9a-fA-F-]{36}$/;
/** Decision Detail and Playbook Detail are dynamic routes under Decision History and Playbooks (no navigation entry of their own, same gate). */
export const DECISION_DETAIL = /^\/decisions\/[0-9a-fA-F-]{36}$/;
export const PLAYBOOK_DETAIL = /^\/strategies\/[0-9a-fA-F-]{36}$/;
export const findScreen = (path: string): Screen | undefined => SCREENS.find((s) => s.path === path);

export interface NavGroup { workspace: Workspace | null; items: Screen[] }
export const workspaceFor = (role: Role, s: Screen): Workspace | null => (role === "ADMIN" && s.adminWorkspace ? s.adminWorkspace : s.workspace);
/** `hidden` is about the trader's rail; an administrator's rail lists every screen they can open. */
const inRail = (role: Role, s: Screen): boolean => role === "ADMIN" || !s.hidden;
export function navFor(role: Role): NavGroup[] {
  const mine = screensFor(role).filter((s) => inRail(role, s) && s.path !== "/account"), groups: NavGroup[] = [{ workspace: null, items: mine.filter((s) => workspaceFor(role, s) === null) }];
  for (const w of WORKSPACES) { const items = mine.filter((s) => workspaceFor(role, s) === w); if (items.length) groups.push({ workspace: w, items }); }
  return groups.filter((g) => g.items.length > 0);
}
/** Mobile bottom navigation: TRADER = Home and the four everyday screens; ADMIN = Platform, Intelligence, Quant, Traders. Everything else is in the menu. */
export function mobileNavFor(role: Role): Array<{ label: string; href: string; icon: Screen["icon"]; workspace: Workspace | null }> {
  if (role === "ADMIN") {
    const first = (w: Workspace): Screen | undefined => screensFor(role).find((s) => workspaceFor(role, s) === w);
    return [{ label: "Platform", href: "/admin/system", icon: "desk", workspace: null }, ...([["INTELLIGENCE", "Intelligence"], ["RESEARCH", "Quant"], ["TRADERS", "Traders"]] as const).flatMap(([w, label]) => { const s = first(w); return s ? [{ label, href: s.path, icon: s.icon, workspace: w }] : []; })];
  }
  const pick = (path: string, label: string): Array<{ label: string; href: string; icon: Screen["icon"]; workspace: Workspace | null }> => { const s = screensFor(role).find((x) => x.path === path); return s ? [{ label, href: s.path, icon: s.icon, workspace: s.workspace }] : []; };
  return [{ label: "Home", href: "/", icon: "desk", workspace: null }, ...pick("/signals", "Signals"), ...pick("/paper", "Trading"), ...pick("/portfolio", "Portfolio"), ...pick("/performance", "Results")];
}
export function breadcrumbFor(path: string, role: Role = "TRADER"): Array<{ label: string; href?: string }> {
  if (RESEARCH_DETAIL.test(path)) { const w = workspaceFor(role, findScreen("/research") as Screen); return [...(w ? [{ label: WORKSPACE_LABEL[w] }] : []), { label: "Research", href: "/research" }, { label: "Research workspace" }]; }
  for (const [re, base, title, leaf] of [[DECISION_DETAIL, "/decisions", "Decision History", "Decision detail"], [PLAYBOOK_DETAIL, "/strategies", "Playbooks", "Playbook detail"]] as const) {
    if (re.test(path)) { const w = workspaceFor(role, findScreen(base) as Screen); return [...(w ? [{ label: WORKSPACE_LABEL[w] }] : []), { label: title, href: base }, { label: leaf }]; }
  }
  const detail = OPPORTUNITY_DETAIL.test(path);
  if (detail) { const w = workspaceFor(role, findScreen("/opportunities") as Screen); return [...(w ? [{ label: WORKSPACE_LABEL[w] }] : []), { label: "Opportunities", href: "/opportunities" }, { label: "Opportunity detail" }]; }
  if (path === "/design-system") return [{ label: "Design system" }]; // the development/CI gallery is not a product screen
  const s = findScreen(path); if (!s) return [{ label: "Not found" }];
  const crumbs: Array<{ label: string; href?: string }> = [], w = workspaceFor(role, s);
  if (w) crumbs.push({ label: WORKSPACE_LABEL[w] });
  crumbs.push({ label: s.title }); return crumbs;
}
