"use client";
/**
 * The signed-in frame, terminal edition (5 Dec 2026). A thin top bar: the TWINS mark on the left, the role's destinations as text links, and on the right search (⌘K), the one
 * working entry (a trader's open approval requests; an administrator's open alerts), the trader's Paper / Live mode chip and the person's menu (account pages, theme, sign out).
 * Below it, for a TRADER, the persistent market watch on the left (MarketWatch.tsx; a drawer on narrow screens) and the page; an ADMINISTRATOR gets the page at full width.
 * Under 1100 px the links move into a menu drawer. The session stays live (useSession) and one user's cache never reaches the next.
 * A refused page requests no data: on it the entry, the mode chip and the market watch are not rendered. A count or a mode that could not be read says so, never 0 or "Paper".
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Bell, ChevronDown, LogOut, Menu, Moon, PanelLeft, Search, Sun, X } from "lucide-react";
import type { PublicUser } from "@twins/api-contracts";
import { signOut, useSession } from "@/api/hooks";
import { useInbox } from "@/api/inboxHooks";
import { useOpsOverview } from "@/api/opsHooks";
import { useTradingMode } from "@/api/tradingModeHooks";
import { applyTheme } from "@/lib/theme";
import { useTheme } from "@/lib/useTheme";
import { landingFor, pathAccess } from "@/nav/registry";
import { Drawer } from "@/design/ui";
import { UserCacheGuard } from "./Providers";
import { Logo } from "./Logo";
import { CommandPalette } from "./CommandPalette";
import { MarketWatch } from "./MarketWatch";
import { destinationOf, menuFor, type Destination } from "./nav";
import { ICON } from "./icons";

const initials = (name: string | null, email: string): string => (name ?? email).trim().split(/[\s@.]+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("") || "TW";

export function AppShell({ initialUser, children }: { initialUser: PublicUser; children: ReactNode }) {
  const user = useSession(initialUser), path = usePathname() ?? "/", [menu, setMenu] = useState(false), [watchOpen, setWatchOpen] = useState(false), [palette, setPalette] = useState(false);
  const groups = menuFor(user.role), here = destinationOf(user.role, path), admin = user.role === "ADMIN", mayOpen = pathAccess(user.role, path) !== false, watch = !admin && mayOpen;
  const [main, ...more] = groups;
  useEffect(() => { setMenu(false); setPalette(false); setWatchOpen(false); }, [path]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName));
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); }
      else if (e.key === "/" && !typing) { e.preventDefault(); setPalette(true); }
      else if (e.key === "Escape") setWatchOpen(false);
    };
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="app" data-watch={watch ? "" : undefined}>
      <UserCacheGuard userId={user.id} />
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="top">
        <div className="top-left">
          <button type="button" className="icon-btn top-menu" aria-label="Open the menu" aria-expanded={menu} onClick={() => setMenu(true)}><Menu /></button>
          <Link href={admin ? landingFor(user.role) : "/"} className="brand" aria-label="TWINS: home"><Logo size={22} /><span className="brand-name" aria-hidden>TWINS</span></Link>
          {admin && <span className="top-role">Admin</span>}
        </div>
        <nav className="top-nav" aria-label="Main">
          {main?.items.map((d) => <NavLink key={d.id} d={d} current={here?.id === d.id} />)}
          {more.map((g) => <NavMenu key={g.label ?? "more"} label={g.label ?? "More"} items={g.items} current={here ? g.items.some((d) => d.id === here.id) : false} hereId={here?.id ?? null} />)}
        </nav>
        <div className="top-right">
          <button type="button" className="icon-btn top-search" onClick={() => setPalette(true)} aria-haspopup="dialog" aria-label="Search or jump to (⌘K)" title="Search or jump to (⌘K)"><Search /></button>
          {watch && <button type="button" className="icon-btn top-watch" aria-label={watchOpen ? "Close the market watch" : "Open the market watch"} aria-expanded={watchOpen} aria-controls="watch" onClick={() => setWatchOpen((o) => !o)}><PanelLeft /></button>}
          {mayOpen && (admin ? <AlertsEntry /> : <InboxEntry />)}
          {watch && <ModeChip />}
          <UserMenu user={user} admin={admin} />
        </div>
      </header>
      <div className="frame">
        {watch && (
          <aside id="watch" className="watch" data-open={watchOpen ? "" : undefined} aria-label="Market watch">
            <div className="watch-top"><span>Market watch</span><button type="button" className="icon-btn" aria-label="Close the market watch" onClick={() => setWatchOpen(false)}><X /></button></div>
            <MarketWatch role={user.role} />
          </aside>
        )}
        {watch && watchOpen && <div className="scrim watch-scrim" onClick={() => setWatchOpen(false)} aria-hidden />}
        <main id="main" className="content" tabIndex={-1}>{children}</main>
      </div>
      <Drawer open={menu} label="Menu" onClose={() => setMenu(false)}>
        <div className="drawer-head"><span className="brand"><Logo size={22} /><span className="brand-name">TWINS</span></span><button type="button" className="icon-btn" aria-label="Close the menu" onClick={() => setMenu(false)}><X /></button></div>
        <nav className="drawer-nav" aria-label="Menu">
          {groups.map((g) => (
            <div className="drawer-group" key={g.label ?? "main"}>
              {g.label && <div className="drawer-label">{g.label}</div>}
              {g.items.map((d) => { const I = ICON[d.icon]; return <Link key={d.id} href={d.path} className="drawer-item" aria-current={here?.id === d.id ? "page" : undefined}><I aria-hidden />{d.label}</Link>; })}
            </div>
          ))}
          <button type="button" className="drawer-item" onClick={() => { setMenu(false); setPalette(true); }}><Search aria-hidden />Search or jump to</button>
        </nav>
        <div className="drawer-foot">
          <div className="drawer-user"><span className="avatar" aria-hidden>{initials(user.displayName, user.email)}</span><span className="drawer-user-text"><b>{user.displayName ?? user.email}</b><span>{user.email}</span></span></div>
          <ThemeItem className="drawer-item" />
          <button type="button" className="drawer-item" onClick={() => void signOut()}><LogOut aria-hidden />Sign out</button>
        </div>
      </Drawer>
      <CommandPalette open={palette} onClose={() => setPalette(false)} role={user.role} />
    </div>
  );
}

function NavLink({ d, current }: { d: Destination; current: boolean }) {
  return <Link href={d.path} className="top-link" aria-current={current ? "page" : undefined}>{d.label}</Link>;
}

/** Opens and closes a small panel under a top-bar button (a disclosure: the panel holds ordinary links and buttons). Closes on Escape, a click outside, or navigation. */
function usePopover() {
  const [open, setOpen] = useState(false), ref = useRef<HTMLDivElement>(null), btn = useRef<HTMLButtonElement>(null), path = usePathname();
  useEffect(() => { setOpen(false); }, [path]);
  useEffect(() => {
    if (!open) return;
    const click = (e: MouseEvent) => { if (ref.current && e.target instanceof Node && !ref.current.contains(e.target)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); btn.current?.focus(); } };
    document.addEventListener("mousedown", click); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", click); document.removeEventListener("keydown", key); };
  }, [open]);
  return { open, setOpen, ref, btn };
}

/** A group of destinations behind one top-bar button (an administrator's "Intelligence"). */
function NavMenu({ label, items, current, hereId }: { label: string; items: Destination[]; current: boolean; hereId: string | null }) {
  const p = usePopover(), id = useId();
  return (
    <div className="pop-wrap" ref={p.ref}>
      <button ref={p.btn} type="button" className="top-link" data-current={current ? "" : undefined} aria-expanded={p.open} aria-controls={id} onClick={() => p.setOpen((o) => !o)}>{label}<ChevronDown aria-hidden className="chev" /></button>
      {p.open && <div className="pop" id={id}><ul className="pop-list">{items.map((d) => { const I = ICON[d.icon]; return <li key={d.id}><Link href={d.path} className="pop-item" aria-current={hereId === d.id ? "page" : undefined}><I aria-hidden /><span><b>{d.label}</b><span>{d.hint}</span></span></Link></li>; })}</ul></div>}
    </div>
  );
}

/** The person's menu: who is signed in, their account pages (only those the role may open), the theme and sign out. */
function UserMenu({ user, admin }: { user: PublicUser; admin: boolean }) {
  const p = usePopover(), id = useId();
  const links = (admin ? [["/account", "Your account and sessions"], ["/admin/audit", "Audit log"]] : [["/capital-risk", "Capital and risk limits"], ["/brokers", "Broker and live trading"], ["/alerts", "Alerts and Telegram"], ["/account", "Sign-in and sessions"]]).filter(([h]) => pathAccess(user.role, h as string) === true) as Array<[string, string]>;
  return (
    <div className="pop-wrap" ref={p.ref}>
      <button ref={p.btn} type="button" className="user-btn" aria-expanded={p.open} aria-controls={id} onClick={() => p.setOpen((o) => !o)}>
        {/* the name is text (not aria-label), so the visible initials never contradict it (WCAG 2.5.3 label in name) */}
        <span className="avatar" aria-hidden>{initials(user.displayName, user.email)}</span><span className="sr-only">Your account: {user.displayName ?? user.email}</span><ChevronDown aria-hidden className="chev" />
      </button>
      {p.open && (
        <div className="pop pop-right" id={id}>
          <div className="pop-who"><b>{user.displayName ?? user.email}</b><span>{user.email}</span><span className="pop-role">{admin ? "Administrator" : "Trader"}</span></div>
          <ul className="pop-list">
            {links.map(([h, t]) => <li key={h}><Link href={h} className="pop-item">{t}</Link></li>)}
            <li><ThemeItem className="pop-item" /></li>
            <li><button type="button" className="pop-item pop-out" onClick={() => void signOut()}><LogOut aria-hidden />Sign out</button></li>
          </ul>
        </div>
      )}
    </div>
  );
}

/** Switches between the light and the dark theme (kept in this browser's `twins_theme` cookie). */
function ThemeItem({ className }: { className: string }) {
  const dark = useTheme() === "dark";
  return <button type="button" className={className} onClick={() => applyTheme(dark ? "light" : "dark")}>{dark ? <Sun aria-hidden /> : <Moon aria-hidden />}{dark ? "Light theme" : "Dark theme"}</button>;
}

/**
 * The trader's trading mode, from their own mode selection (GET /trading-mode, the same effective mode as /brokers): "Paper" or "Live", linking to Account › Broker & live where it is set. While it loads it reads "Mode…"; a read that failed
 * says "Mode unknown" (it is never assumed to be paper or live).
 */
function ModeChip() {
  const q = useTradingMode(), d = q.data, live = d ? (d.effective as string) === "LIVE" : false;
  const text = d ? (live ? "Live" : "Paper") : q.isError ? "Mode unknown" : "Mode…";
  const why = d ? (live ? "Live trading: orders go to your broker." : "Paper trading: simulated orders only, no broker order is placed.") : q.isError ? "Your trading mode could not be read." : "Reading your trading mode.";
  return <Link className="mode-chip" data-mode={d ? (live ? "live" : "paper") : q.isError ? "unknown" : "loading"} href="/brokers" title={why} aria-label={`${text}: ${why}`} data-testid="mode-chip"><span className="mode-dot" aria-hidden />{text}</Link>;
}

const PAGE = 50;
/** A trader's open approval requests (GET /inbox?open=true), refreshed every 30 s. A full page reads "50+". */
function InboxEntry() {
  const q = useInbox(true), items = q.data?.items ?? null, n = items ? items.length : null, shown = n === null ? null : n >= PAGE ? `${PAGE}+` : String(n);
  const label = shown === null ? (q.isError ? "Inbox (the open count could not be read)" : "Inbox") : `Inbox ${shown} waiting`;
  return <Link className="top-entry" href="/signals" aria-label={label} title={label} data-testid="top-inbox"><Bell aria-hidden /><span className="top-entry-text">Inbox</span>{shown !== null && <>{" "}<span className="top-count" data-on={n ? "" : undefined}>{shown}</span></>}</Link>;
}
/** An administrator's open operational alerts (the Dashboard overview read, shared cache). */
function AlertsEntry() {
  const q = useOpsOverview(), a = q.data?.tiles.alerts ?? null;
  const label = a ? `Alerts ${a.open} open${a.critical > 0 ? `, ${a.critical} critical` : ""}` : q.isError ? "Alerts (the open count could not be read)" : "Alerts";
  return <Link className="top-entry" href="/admin/alerts" aria-label={label} title={label} data-testid="top-alerts"><Bell aria-hidden /><span className="top-entry-text">Alerts</span>{a && <>{" "}<span className="top-count" data-on={a.open ? "" : undefined} data-bad={a.critical ? "" : undefined}>{a.open}</span></>}</Link>;
}
