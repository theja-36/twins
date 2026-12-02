"use client";
/**
 * The application shell (design system v5): a white sidebar with the TWINS mark, grouped navigation and a quiet status card; a top bar with screen search (⌘K), the standing
 * paper-trading statement, the market session by the clock, the IST clock, notifications and the account menu; breadcrumbs above the page; and the phone bar and menu drawer.
 * Navigation comes from the role registry; the role is shown, never trusted for access (the backend authorises every request).
 */
import Link from "next/link";
import { ErrorBoundary } from "@/ui/errorBoundary";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Suspense, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { Role } from "@twins/api-contracts";
import type { PublicUser } from "@twins/api-contracts";
import { signOut, useSession } from "@/api/hooks";
import { breadcrumbFor, mobileNavFor, navFor, screensFor, workspaceFor, WORKSPACE_LABEL } from "@/nav/registry";
import { istClock, marketByClock } from "@/lib/marketClock";
import { applyTheme } from "@/lib/theme";
import { useTheme } from "@/lib/useTheme";
import { Logo, RailWave } from "@/ui/art";
import { Artwork } from "@/ui/artLibrary";
import { TabIndicator } from "@/ui/motion";
import { Dialog, Drawer } from "@/ui/dialog";
import { Icon, iconFor } from "@/ui/icons";
import { IconButton } from "@/ui/primitives";
import { PlannedPanel } from "@/ui/state";
import { AccountSelector } from "./AccountSelector";
import { UserCacheGuard } from "./Providers";

/** The current destination. A section's own page (the Quant Lab) is not "current" while one of its listed child screens is open. */
const isCurrent = (path: string, href: string, siblings: readonly string[] = []): boolean => {
  if (href === "/") return path === "/";
  if (path === href) return true;
  return path.startsWith(`${href}/`) && !siblings.some((x) => x !== href && x.startsWith(`${href}/`) && (path === x || path.startsWith(`${x}/`)));
};
/** A screen listed under a section's own page (the Quant Lab's pages) is drawn as an indented child of it. */
const isChild = (path: string, all: readonly string[]): boolean => all.some((x) => x !== "/" && x !== path && path.startsWith(`${x}/`));
const initials = (name: string): string => name.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join("") || "?";
const SAFETY_REST = " · live trading disabled · no broker connected · FIXTURE marks synthetic data";

/** One icon per sidebar group (the group header is a row like any destination). */
const GROUP_ICON: Record<string, string> = { TRADE: "candles", INTELLIGENCE: "bulb", RESEARCH: "flask", TRADERS: "users", PLATFORM: "blocks", MONITORING: "pulse" };
/**
 * The role's navigation, grouped by workspace. Used by the desktop rail and by the phone drawer, so both always offer exactly the same destinations.
 * Design v6: an administrator's five groups (and a trader's Research tools) are an accordion. The group that holds the open screen is expanded, the others are one row each, and
 * opening a group closes the one before it; the icon rail (collapsed or tablet) always shows every destination's icon, and the phone menu lists every group open.
 */
function NavGroups({ role, path, onNavigate, accordion = true }: { role: Role; path: string; onNavigate?: () => void; accordion?: boolean }) {
  // every destination is listed (the phone menu must hold all of them, and rail and menu match); a section's own pages are indented under it
  const groups = navFor(role), all = groups.flatMap((g) => g.items.map((s) => s.path));
  const folds = (w: string | null): boolean => accordion && w !== null && (role === "ADMIN" || w === "RESEARCH"); // the phone menu is one scrolling list: every group open
  const here = groups.find((g) => g.workspace && g.items.some((s) => isCurrent(path, s.path, all)))?.workspace ?? null;
  const [openWs, setOpenWs] = useState<string | null>(here), foldId = useId(); // one id per instance: the rail and the phone menu both render these groups
  useEffect(() => { if (here) setOpenWs(here); }, [here]);
  return (
    <>
      {groups.map((g) => {
        const fold = folds(g.workspace), label = g.workspace ? WORKSPACE_LABEL[g.workspace] : role === "ADMIN" ? "Overview" : "Home", open = fold && openWs === g.workspace, nid = `${foldId}-${g.workspace ?? "home"}`;
        return (
          <div className={fold ? "ws fold" : "ws"} key={g.workspace ?? "home"} data-here={fold && here === g.workspace ? "true" : undefined}>
            {g.workspace && (fold
              ? <button type="button" className="up foldbtn" aria-expanded={open} aria-controls={nid} onClick={() => setOpenWs(open ? null : g.workspace)}><Icon name={GROUP_ICON[g.workspace] ?? "understand"} /><span className="fb-l">{label}</span><svg className="chev" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 6l6 6-6 6" /></svg></button>
              : <span className="up">{label}</span>)}
            <nav className="nav" id={fold ? nid : undefined} aria-label={label} data-folded={fold && !open ? "true" : undefined}>
              {g.items.map((s) => <Link key={s.path} href={s.path} title={s.title} className={isChild(s.path, g.items.map((x) => x.path)) ? "sub" : undefined} aria-current={isCurrent(path, s.path, all) ? "page" : undefined} onClick={onNavigate}><Icon name={iconFor(s.path, s.icon)} /><span>{s.title}</span></Link>)}
            </nav>
          </div>
        );
      })}
    </>
  );
}

/**
 * Screen search: every destination this role can open, filtered as you type (navigation only; it searches screen names and their groups, never data). Opens with ⌘K / Ctrl+K;
 * Enter opens the first match.
 */
function JumpMenu({ role, open, onClose }: { role: Role; open: boolean; onClose: () => void }) {
  const router = useRouter(), [q, setQ] = useState(""), all = useMemo(() => screensFor(role).map((s) => ({ s, w: workspaceFor(role, s) })), [role]);
  const hits = all.filter(({ s, w }) => `${s.title} ${w ? WORKSPACE_LABEL[w] : ""} ${s.purpose}`.toLowerCase().includes(q.trim().toLowerCase()));
  useEffect(() => { if (!open) setQ(""); }, [open]);
  return (
    <Dialog open={open} onClose={onClose} title="Search screens">
      <div className="jumpbox">
        <label className="sr" htmlFor="jump-q">Search screens</label>
        <div className="searchfield"><Icon name="search" /><input id="jump-q" className="input" type="search" autoComplete="off" placeholder="Type a screen name" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { const first = hits[0]; if (e.key === "Enter" && first) { e.preventDefault(); onClose(); router.push(first.s.path); } }} /></div>
        {hits.length ? <ul className="jumplist" aria-label="Destinations">{hits.map(({ s, w }) => <li key={s.path}><Link href={s.path} onClick={onClose}><span className="jl-ic"><Icon name={iconFor(s.path, s.icon)} /></span><span>{s.title}</span>{w && <small>{WORKSPACE_LABEL[w]}</small>}</Link></li>)}</ul> : <p className="none small" role="status">No screen matches “{q}”.</p>}
        <p className="xs muted m-0 jl-hint"><kbd>Enter</kbd> opens the first match · <kbd>Esc</kbd> closes</p>
      </div>
    </Dialog>
  );
}

/** The current minute, refreshed every 30 seconds; null before the first client render (so the server and the browser never disagree about the time). */
function useNow(): Date | null {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => { setNow(new Date()); const t = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(t); }, []);
  return now;
}
/** The exchange session by the clock (holidays are not known) and the IST time. Orientation only: nothing trades on it. */
function MarketAndClock() {
  const now = useNow(), m = now ? marketByClock(now) : null, c = now ? istClock(now) : null;
  return (
    <>
      <span className={`mkt ${m?.open ? "open" : ""}`.trim()} title={m ? `${m.text} · by the clock: exchange holidays are not checked` : undefined} data-testid="market-status">
        <i aria-hidden="true" />{m ? (m.open ? "Market open" : "Market closed") : "Market"}{m && <span className="sr"> · {m.text} · by the clock</span>}
      </span>
      <span className="clock" aria-label={c ? `${c.time} IST, ${c.date}` : undefined}><b>{c ? `${c.time} IST` : "—"}</b><small>{c?.date ?? ""}</small></span>
    </>
  );
}

/** The theme switch (light is the default): a toggle button, pressed while the dark theme is on. The choice is kept in this browser (see lib/theme.ts). */
function ThemeToggle() {
  const dark = useTheme() === "dark";
  return <button type="button" className="themetog" aria-pressed={dark} aria-label="Dark theme" title={dark ? "Dark theme on: switch to light" : "Switch to the dark theme"} onClick={() => applyTheme(dark ? "light" : "dark")}><Icon name={dark ? "sun" : "moon"} /></button>;
}

/** The account menu: who is signed in and their role in words; Account, Settings and sign-out. A disclosure (button and panel), closed by Escape or a click outside. */
function AccountMenu({ user, admin }: { user: PublicUser; admin: boolean }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), box = useRef<HTMLDivElement>(null), btn = useRef<HTMLButtonElement>(null), pid = useId();
  const qc = useQueryClient(), router = useRouter(), name = user.displayName ?? user.email;
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); btn.current?.focus(); } };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  async function out() { setBusy(true); setErr(null); try { await signOut(); qc.clear(); router.replace("/login"); router.refresh(); } catch { setErr("Sign-out did not complete. You are still signed in."); setBusy(false); } }
  return (
    <div className="acct" ref={box}>
      <button ref={btn} type="button" className="userchip" aria-expanded={open} aria-controls={pid} onClick={() => setOpen((o) => !o)}>
        <span className="av" aria-hidden="true">{initials(name)}</span>
        <span className="who"><span className="nm">{name}</span><span className="rolechip" data-testid="role-chip">{admin ? "Administrator" : "Trader"}</span></span>
        <span className="sr"> · account menu</span>
        <svg className="chev" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 10l5 5 5-5" /></svg>
      </button>
      {open && (
        <div className="acct-pop" id={pid}>
          <div className="acct-id"><span className="av lg" aria-hidden="true">{initials(name)}</span><div className="min-w-0"><b>{name}</b><span className="xs muted">{user.email}</span></div></div>
          <div className="acct-links">
            <Link href="/account" onClick={() => setOpen(false)}><Icon name="user" />Account</Link>
            {!admin && <Link href="/settings" onClick={() => setOpen(false)}><Icon name="operate" />Settings</Link>}
          </div>
          <div className="acct-links acct-out"><button type="button" onClick={() => void out()} disabled={busy} aria-busy={busy || undefined}><Icon name="logout" />{busy ? "Signing out…" : "Sign out of this device"}</button></div>
          {err && <p role="alert" className="xs t-alert m-0 acct-err">{err}</p>}
        </div>
      )}
    </div>
  );
}

export function Shell({ initialUser, children }: { initialUser: PublicUser; children: ReactNode }) {
  const user = useSession(initialUser), path = usePathname(), [bell, setBell] = useState(false), [menu, setMenu] = useState(false), [rail, setRail] = useState<"collapsed" | "expanded" | null>(null), collapsed = rail === "collapsed";
  const [jump, setJump] = useState(false), admin = user.role === "ADMIN", crumbs = breadcrumbFor(path, user.role);
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setJump(true); } }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, []);
  useEffect(() => { document.documentElement.dataset["role"] = admin ? "admin" : "trader"; return () => { delete document.documentElement.dataset["role"]; }; }, [admin]);
  const brand = <div className="brand"><Logo /><div><b>TWINS</b><small>{admin ? "Administration console" : "Trader workspace"}</small></div></div>;
  return (
    <>
      <UserCacheGuard userId={user.id} />
      <TabIndicator />
      <a className="skip" href="#main">Skip to content</a>
      <div className="app" data-rail={rail ?? undefined}>
        <aside className="rail" aria-label="Primary">
          {brand}
          <NavGroups role={user.role} path={path} />
          <div className="foot">
            <RailWave />
            <div className="railcard">
              <span className="rc-mark" aria-hidden="true"><Logo size={22} /></span>
              <div className="rc-txt"><b>TWINS</b><span className="rc-st"><i aria-hidden="true" />{admin ? "Paper platform" : "Paper mode"}</span></div>
              <button type="button" className="railbtn" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!collapsed} onClick={() => setRail(collapsed ? "expanded" : "collapsed")}><Icon name="collapse" /></button>
            </div>
          </div>
        </aside>
        <div className="main">
          <header className="top">
            <IconButton className="menu" label="Open menu" aria-haspopup="dialog" onClick={() => setMenu(true)}><Icon name="menu" /></IconButton>
            <button type="button" className="jump" aria-haspopup="dialog" title="Search screens (⌘K or Ctrl+K)" onClick={() => setJump(true)}><Icon name="search" /><span className="jl">Search screens…</span><kbd aria-hidden="true">⌘K</kbd></button>
            <span className="sp" />
            <div className="safety" role="status" tabIndex={0} data-tip={`Paper trading only${SAFETY_REST}`}><span className="dot" aria-hidden="true" /><b>Paper trading only</b><span className="sr">{SAFETY_REST}</span></div>
            <span className="livepill" title="Live trading is disabled: no broker order is ever placed"><Icon name="info" />Live: Disabled</span>
            <MarketAndClock />
            {!admin && <Suspense fallback={null}><span className="acctsel"><AccountSelector /></span></Suspense>}
            <ThemeToggle />
            <IconButton className="bell" label="Notifications" onClick={() => setBell(true)}><Icon name="bell" /></IconButton>
            <AccountMenu user={user} admin={admin} />
          </header>
          <div className="pagewrap">
            <nav aria-label="Breadcrumb" className={`crumbbar ${crumbs.length < 2 ? "single" : ""}`.trim()}><ol className="crumbs crumb">{crumbs.map((c, i) => <li key={c.label} aria-current={i === crumbs.length - 1 ? "page" : undefined}>{i === crumbs.length - 1 ? <b>{c.label}</b> : c.href ? <Link href={c.href}>{c.label}</Link> : c.label}</li>)}</ol></nav>
            <main id="main" className="page" tabIndex={-1}><div key={path} className="pagefx"><ErrorBoundary scope="This screen">{children}</ErrorBoundary></div></main>
          </div>
        </div>
      </div>
      <nav className="mobnav" aria-label="Workspaces">
        {mobileNavFor(user.role).map((m) => <Link key={m.label} href={m.href} aria-current={isCurrent(path, m.href) ? "page" : undefined}><Icon name={iconFor(m.href, m.icon)} />{m.label}</Link>)}
      </nav>
      <Drawer open={menu} onClose={() => setMenu(false)} label="Menu">
        <div className="drawer-head">{brand}<IconButton label="Close menu" onClick={() => setMenu(false)}><Icon name="close" /></IconButton></div>
        <NavGroups role={user.role} path={path} onNavigate={() => setMenu(false)} accordion={false} />
      </Drawer>
      <JumpMenu role={user.role} open={jump} onClose={() => setJump(false)} />
      <Dialog open={bell} onClose={() => setBell(false)} title="Notifications">
        <Artwork name="empty-notifications" className="notif-art" />
        <PlannedPanel title="Notification inbox" kind="UNAVAILABLE">There is no per-user notification inbox in the backend yet. Messages from actions you take appear briefly at the bottom of the screen.</PlannedPanel>
        <p className="small m-0 mt-3"><Link className="btn" href={admin ? "/admin/alerts" : "/alerts"} onClick={() => setBell(false)}>{admin ? "Open platform alerts" : "Open your alerts"}</Link></p>
      </Dialog>
    </>
  );
}
