"use client";
/**
 * The terminal application frame: role-specific areas (src/terminal/nav.ts), the trading mode always visible, the session kept live (useSession) and the per-user
 * cache guard (UserCacheGuard: one user's cached data is never shown to the next). Sign-out and the switch back to the classic interface are one click away.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Activity, BarChart3, Bot, Boxes, Briefcase, Compass, FileCheck2, Gauge, LayoutGrid, LineChart, LogOut, Menu, Plug, Radar, ShieldCheck, Telescope, UserCog, Users, X } from "lucide-react";
import type { PublicUser } from "@twins/api-contracts";
import { signOut, useSession } from "@/api/hooks";
import { UserCacheGuard } from "@/components/Providers";
import { ModePill } from "@/ds/components";
import { areaOf, areasFor, type AreaIcon } from "./nav";
import "@/ds/tokens.css";
import "@/ds/components.css";

const ICONS: Record<AreaIcon, typeof Gauge> = { command: Gauge, intelligence: Radar, opportunities: Compass, research: Telescope, decisions: FileCheck2, trading: Briefcase, traders: Users, integrations: Plug, agents: Bot, system: ShieldCheck, overview: LayoutGrid, performance: LineChart, account: UserCog, market: BarChart3 };

export function TerminalShell({ initialUser, children }: { initialUser: PublicUser; children: ReactNode }) {
  const user = useSession(initialUser), path = usePathname() ?? "/", [open, setOpen] = useState(false);
  const groups = areasFor(user.role), area = areaOf(user.role, path), admin = user.role === "ADMIN";
  useEffect(() => { setOpen(false); }, [path]);
  return (
    <div className="ds">
      <UserCacheGuard userId={user.id} />
      <a className="ds-sr" href="#main" style={{ position: "absolute" }}>Skip to content</a>
      <div className="ds-app">
        <aside className="ds-side" data-open={open ? "true" : "false"} aria-label="Primary">
          <div className="ds-brand"><span className="ds-brand-mark" aria-hidden>TW</span>TWINS<span className="ds-faint" style={{ fontWeight: 500, fontSize: 12, marginLeft: "auto" }}>{admin ? "Admin" : "Trader"}</span></div>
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
            <div style={{ fontWeight: 600, color: "var(--ds-text)" }}>{user.displayName}</div>
            <div className="ds-faint" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{user.email}</div>
          </div>
        </aside>
        {open && <div className="ds-scrim" onClick={() => setOpen(false)} aria-hidden />}
        <div className="ds-main">
          <header className="ds-top">
            <button type="button" className="ds-btn ds-btn-ghost ds-btn-icon ds-menu-button" aria-label={open ? "Close navigation" : "Open navigation"} aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? <X size={16} /> : <Menu size={16} />}</button>
            <div className="ds-crumbs"><Activity size={14} aria-hidden /><span>{admin ? "Administration" : "Workspace"}</span><span aria-hidden>/</span><strong>{area?.label ?? "TWINS"}</strong></div>
            <div className="ds-top-spacer" />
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
