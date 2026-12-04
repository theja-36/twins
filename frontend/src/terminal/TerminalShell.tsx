"use client";
/**
 * The terminal application frame: role-specific areas (src/terminal/nav.ts), the trading mode always visible, the session kept live (useSession) and the per-user
 * cache guard (UserCacheGuard: one user's cached data is never shown to the next). Sign-out and the switch back to the classic interface are one click away.
 *
 * FE-04: the top bar carries ONE working inbox entry, never a dead control. A TRADER's links to their approval inbox (/signals#approval-inbox) with the count of OPEN requests from the
 * same inbox read the inbox itself uses (useInbox(true), GET /inbox?open=true&limit=50, refreshed every 30 s); an ADMIN's links to the Command Centre (/admin/operations, whose Overview leads with the
 * same "Open alerts" figure and a "Go to alerts" step; an ADMIN may not open /alerts) with the open operational-alert count from the Command Centre overview (useOpsOverview, shared cache, no polling). Each is shown only when the role may open its target (registry `canView`).
 * A count that could not be read is said to be unavailable, never shown as zero.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Activity, BarChart3, Bell, Bot, Boxes, Briefcase, Compass, FileCheck2, Gauge, LayoutGrid, LineChart, LogOut, Menu, Plug, Radar, ShieldCheck, Telescope, UserCog, Users, X } from "lucide-react";
import type { PublicUser } from "@twins/api-contracts";
import { signOut, useSession } from "@/api/hooks";
import { useInbox } from "@/api/inboxHooks";
import { useOpsOverview } from "@/api/opsHooks";
import { canView, findScreen } from "@/nav/registry";
import { UserCacheGuard } from "@/components/Providers";
import { Badge, ModePill } from "@/ds/components";
import { areaOf, areasFor, type AreaIcon } from "./nav";
import "@/ds/tokens.css";
import "@/ds/components.css";

const ICONS: Record<AreaIcon, typeof Gauge> = { command: Gauge, intelligence: Radar, opportunities: Compass, research: Telescope, decisions: FileCheck2, trading: Briefcase, traders: Users, integrations: Plug, agents: Bot, system: ShieldCheck, overview: LayoutGrid, performance: LineChart, account: UserCog, market: BarChart3 };

export function TerminalShell({ initialUser, children }: { initialUser: PublicUser; children: ReactNode }) {
  const user = useSession(initialUser), path = usePathname() ?? "/", [open, setOpen] = useState(false);
  const groups = areasFor(user.role), area = areaOf(user.role, path), admin = user.role === "ADMIN";
  useEffect(() => { setOpen(false); }, [path]);
  return (
    <div className="tw-ds">
      <UserCacheGuard userId={user.id} />
      <a className="ds-sr ds-skip" href="#main">Skip to content</a>
      <div className="ds-app">
        <aside className="ds-side" data-open={open ? "true" : "false"} aria-label="Primary">
          <div className="ds-brand"><span className="ds-brand-mark" aria-hidden>TW</span>TWINS<span className="ds-brand-role">{admin ? "Admin" : "Trader"}</span></div>
          <nav className="ds-nav">
            {groups.map((g) => (
              <div className="ds-nav-group" key={g.label}>
                <div className="ds-nav-label">{g.label}</div>
                {g.areas.map((a) => { const I = ICONS[a.icon] ?? Boxes; const here = area?.id === a.id; return (
                  <Link key={a.id} href={a.path} className="ds-nav-item" aria-current={here ? "page" : undefined}><I aria-hidden />{a.label}</Link>
                ); })}
              </div>
            ))}
          </nav>
          <div className="ds-side-foot">
            <div className="ds-side-user">{user.displayName}</div>
            <div className="ds-faint ds-ellipsis">{user.email}</div>
          </div>
        </aside>
        {open && <div className="ds-scrim" onClick={() => setOpen(false)} aria-hidden />}
        <div className="ds-main">
          <header className="ds-top">
            <button type="button" className="ds-btn ds-btn-ghost ds-btn-icon ds-menu-button" aria-label={open ? "Close navigation" : "Open navigation"} aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? <X size={16} /> : <Menu size={16} />}</button>
            <div className="ds-crumbs"><Activity size={14} aria-hidden /><span>{admin ? "Administration" : "Workspace"}</span><span aria-hidden>/</span><strong>{area?.label ?? "TWINS"}</strong></div>
            <div className="ds-top-spacer" />
            {admin ? (mayOpen(user.role, "/admin/operations") && <AdminAlertsEntry />) : (mayOpen(user.role, "/signals") && <TraderInboxEntry />)}
            <ModePill mode="PAPER" />
            <a className="ds-btn ds-btn-ghost ds-btn-sm ds-hide-narrow" href={`/ui-mode?to=classic&back=${encodeURIComponent(path)}`} title="Switch this browser back to the classic interface">Classic interface</a>
            <button type="button" className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => void signOut()}><LogOut size={14} aria-hidden />Sign out</button>
          </header>
          <main id="main" className="ds-content" tabIndex={-1}>{children}</main>
        </div>
      </div>
    </div>
  );
}

const mayOpen = (role: PublicUser["role"], path: string): boolean => { const s = findScreen(path); return !!s && canView(role, s); };
/** The inbox read returns at most 50 items; a full page is shown as "50+", never as an exact count. */
const INBOX_PAGE = 50;

export function TraderInboxEntry() {
  const q = useInbox(true), items = q.data?.items ?? null;
  const open = items ? items.length : null, fresh = items ? items.filter((i) => i.status === "DELIVERED").length : 0;
  const shown = open === null ? null : open >= INBOX_PAGE ? `${INBOX_PAGE}+` : String(open);
  const label = shown === null ? (q.isError ? "Approval inbox (the open count could not be read)" : "Approval inbox") : `Approval inbox: ${shown} open${fresh > 0 ? `, ${fresh} not yet seen` : ""}`;
  return (
    <Link className="ds-btn ds-btn-ghost ds-btn-sm" href="/signals#approval-inbox" aria-label={label} title={label} data-testid="top-inbox">
      <Bell size={14} aria-hidden /><span className="ds-hide-narrow">Inbox</span>{shown !== null && <Badge tone={open ? "warn" : "off"}>{shown}</Badge>}
    </Link>
  );
}

export function AdminAlertsEntry() {
  const q = useOpsOverview(), a = q.data?.tiles.alerts ?? null;
  const label = a ? `Operational alerts: ${a.open} open${a.critical > 0 ? `, ${a.critical} critical` : ""}` : q.isError ? "Operational alerts (the open count could not be read)" : "Operational alerts";
  return (
    <Link className="ds-btn ds-btn-ghost ds-btn-sm" href="/admin/operations" aria-label={label} title={label} data-testid="top-alerts">
      <Bell size={14} aria-hidden /><span className="ds-hide-narrow">Alerts</span>{a && <Badge tone={a.critical > 0 ? "bad" : a.open > 0 ? "warn" : "off"}>{String(a.open)}</Badge>}
    </Link>
  );
}
