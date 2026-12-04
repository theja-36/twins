"use client";
/**
 * ADMIN · Traders (terminal). Replaces the classic Trader Management (/admin/traders) and Users & Access (/admin/users) screens as two tabs. An administrator sees and manages ONLY their own
 * traders: account requests, the traders themselves (table with status badges; a detail drawer holds every action: Access Code issue/replace/revoke, suspend/reactivate/disable, end
 * sessions, rename, permissions and limits, read-only paper portfolio, activity), groups and, for the platform owner, administrators. Every read and write goes through the same hooks
 * (src/api/hooks.ts, adminHooks.ts, reassignHooks.ts) with the same bodies; the server and the database doors decide every action again. Nothing here touches risk, execution or paper/live.
 */
import "./traders.css";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { PublicUser } from "@twins/api-contracts";
import { useAccountProfile, useAccountRequests, useAdminTraders } from "@/api/hooks";
import { canView, findScreen } from "@/nav/registry";
import { formatIst } from "@/lib/format";
import { Async, Badge, Button, Callout, DataTable, Drawer, EmptyState, Freshness, Metric, Metrics, PageHeader, Panel, PermissionState, SearchInput, SelectField, TabPanel, Tabs, Toolbar } from "@/ds/components";
import { CopyId } from "./parts";
import { TraderDrawerBody } from "./TraderDrawer";
import { Administrators, CreateTrader, DecidedNote, DeliveryNotice, Groups, RecentActivity, RequestTable, type Decided } from "./Panels";
import { UsersTab } from "./UsersTab";
import { STATUS_TEXT, STATUS_TONE, canSignIn, codeOf, limits, nameOf, receives, statusOf, type Trader } from "./model";

export const PATHS: string[] = ["/admin/traders", "/admin/users"];
type Tab = "traders" | "users";
const TAB_PATH: Record<Tab, string> = { traders: "/admin/traders", users: "/admin/users" };
const tabOf = (path: string): Tab => (path === "/admin/users" ? "users" : "traders");

export function TradersArea({ user, path }: { user: PublicUser; path: string }) {
  const router = useRouter();
  const tabs = useMemo(() => ([{ id: "traders", label: "Traders" }, { id: "users", label: "Users & access" }] as Array<{ id: Tab; label: string }>).filter((t) => { const s = findScreen(TAB_PATH[t.id]); return !!s && canView(user.role, s); }), [user.role]);
  const [tab, setTab] = useState<Tab>(tabOf(path));
  useEffect(() => { setTab(tabOf(path)); }, [path]);
  const change = (t: Tab) => { setTab(t); router.replace(TAB_PATH[t]); };
  const allowed = tabs.some((t) => t.id === tab);
  return (
    <>
      <PageHeader title="Traders" subtitle="Create and approve the traders who work under you; manage their Access Codes, status and limits. Every account on the platform, with its role, is under Users & access."
        meta={<Badge tone="info">Paper trading only</Badge>} />
      {tabs.length > 0 && <Tabs label="Traders sections" value={tab} onChange={change} tabs={tabs} />}
      <TabPanel id={tab}>
        {!allowed ? <PermissionState what={tab === "users" ? "Users & access" : "Trader management"} /> : tab === "traders" ? <TradersTab /> : <UsersTab />}
      </TabPanel>
    </>
  );
}

type Show = "active" | "inactive" | "all";
type SignInFilter = "all" | "can" | "cannot";
const PAGE = 25;

function TradersTab() {
  const q = useAdminTraders(), rq = useAccountRequests(), profile = useAccountProfile();
  const list = useMemo(() => q.data?.traders ?? [], [q.data]), requests = rq.data?.requests ?? [], channel = rq.data?.delivery, myAdminId = profile.data?.adminId ?? null;
  const traderReqs = requests.filter((r) => r.kind === "TRADER"), pending = traderReqs.filter((r) => r.status === "PENDING_APPROVAL"), rejected = traderReqs.filter((r) => r.status === "REJECTED");
  const active = list.filter((t) => t.isActive), suspended = list.filter((t) => !t.isActive), disabled = list.filter((t) => statusOf(t) === "DISABLED");
  const cannot = list.filter((t) => !canSignIn(t)).length, noCode = active.filter((t) => codeOf(t) !== "ACTIVE").length;
  const [selected, setSelected] = useState<string | null>(null), [creating, setCreating] = useState(false), [decided, setDecided] = useState<Decided | null>(null);
  const [reqView, setReqView] = useState<"req-pending" | "req-rejected">("req-pending"), [show, setShow] = useState<Show>("active"), [search, setSearch] = useState(""), [signIn, setSignIn] = useState<SignInFilter>("all"), [limit, setLimit] = useState(PAGE);
  const needle = search.trim().toLowerCase();
  const base = show === "active" ? active : show === "inactive" ? suspended : list;
  const filtered = base.filter((t) => (!needle || [t.displayName ?? "", t.email, t.traderId ?? ""].some((v) => v.toLowerCase().includes(needle))) && (signIn === "all" || (signIn === "can") === canSignIn(t)));
  const rows = filtered.slice(0, limit), sel = list.find((t) => t.id === selected) ?? null, names = useMemo(() => new Map(list.map((t) => [t.id, nameOf(t)] as const)), [list]);
  const fig = (n: number) => (q.data ? String(n) : null), miss = q.isLoading ? "Loading" : "Traders not loaded";
  return (
    <div className="tr-stack">
      <Panel title="Sign-in values" actions={<Button variant="primary" onClick={() => setCreating(true)} disabled={channel === "NONE"}>Create trader</Button>}>
        <div className="tr-stack-tight">
          <div className="tr-row-center" role="group" aria-label="Your Admin ID"><span className="ds-label">Your Admin ID</span>{myAdminId ? <CopyId label="your Admin ID" value={myAdminId} testId="my-admin-id" /> : <span className="ds-small ds-muted">{profile.isLoading ? "Loading…" : "not available"}</span>}</div>
          <p className="ds-small ds-muted">Traders sign in with three values: your Admin ID (above), their Trader ID (generated when the account is created, shown in each trader&apos;s profile) and their Access Code (generated by the server when you issue it, shown to you once with a copy button, and e-mailed to them; TWINS keeps only its hash). A trader can also ask for an account themselves with your Admin ID; the request then waits here for you.</p>
        </div>
      </Panel>
      <Metrics label="Traders and requests">
        <Metric label="Total traders" source="Your traders (server)" value={fig(list.length)} missingReason={miss} />
        <Metric label="Active" source="Your traders (server)" value={fig(active.length)} missingReason={miss} />
        <Metric label="Pending requests" source="Account requests (server)" value={rq.data ? String(pending.length) : null} sub={pending.length ? "waiting for you" : undefined} missingReason={rq.isLoading ? "Loading" : "Requests not loaded"} />
        <Metric label="Suspended" source="Your traders (server)" value={fig(suspended.length - disabled.length)} sub="code kept" missingReason={miss} />
        <Metric label="Disabled" source="Your traders (server)" value={fig(disabled.length)} sub="no working code" missingReason={miss} />
        <Metric label="Cannot sign in" source="Your traders (server)" value={fig(cannot)} sub="inactive or no working code" missingReason={miss} />
      </Metrics>
      <DeliveryNotice channel={channel} />
      {noCode > 0 && <div data-testid="no-code-notice"><Callout tone="warn"><div><strong>Cannot sign in.</strong> {noCode} trader{noCode === 1 ? " has" : "s have"} no working Access Code (never issued, or revoked), so they cannot sign in. Traders sign in only with Admin ID, Trader ID and Access Code: open the trader and use Issue Access Code.</div></Callout></div>}
      <DecidedNote d={decided} onForget={() => setDecided((x) => (x ? { ...x, r: { ...x.r, accessCode: null } } : x))} />

      <Panel title="Account requests" meta={rq.data ? <Freshness at={new Date(rq.dataUpdatedAt).toISOString()} staleAfterSec={300} /> : null}
        actions={<Tabs label="Account requests" value={reqView} onChange={setReqView} tabs={[{ id: "req-pending", label: "Pending", count: rq.data ? pending.length : null }, { id: "req-rejected", label: "Rejected", count: rq.data ? rejected.length : null }]} />} flush>
        <TabPanel id={reqView}>
          <Async q={rq}>{() => {
            const rowsR = reqView === "req-pending" ? pending : rejected;
            return rowsR.length === 0
              ? <EmptyState title={reqView === "req-pending" ? "No request is waiting." : "No rejected request."}>{reqView === "req-pending" ? "Traders ask with your Admin ID on Create account, or you create them with Create trader." : null}</EmptyState>
              : <>
                <RequestTable caption={reqView === "req-pending" ? "Pending requests" : "Rejected requests"} rows={rowsR} channel={channel} decided={reqView === "req-rejected"} onDecided={setDecided} />
                {reqView === "req-pending" && <p className="ds-panel-body ds-small ds-muted">Approving creates the account, a new Trader ID and a new Access Code. You see the code once, right after approving; it is also e-mailed to the trader. Rejecting creates nothing.</p>}
              </>;
          }}</Async>
        </TabPanel>
      </Panel>

      <Panel title="Traders" meta={q.data ? <Freshness at={new Date(q.dataUpdatedAt).toISOString()} staleAfterSec={300} /> : null} flush>
        <div className="ds-panel-body">
          <Toolbar>
            <SearchInput label="Search traders: name, e-mail or Trader ID" value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }} />
            <SelectField id="tr-show" label="Status" value={show} onChange={(e) => { setShow(e.target.value as Show); setLimit(PAGE); }} options={[{ value: "active", label: `Active (${active.length})` }, { value: "inactive", label: `Suspended or disabled (${suspended.length})` }, { value: "all", label: `Everyone (${list.length})` }]} />
            <SelectField id="tr-si" label="Sign-in" value={signIn} onChange={(e) => { setSignIn(e.target.value as SignInFilter); setLimit(PAGE); }} options={[{ value: "all", label: "Everyone" }, { value: "can", label: "Can sign in" }, { value: "cannot", label: "Cannot sign in" }]} />
            <span className="ds-small ds-muted" role="status">{rows.length === base.length ? `${base.length} trader${base.length === 1 ? "" : "s"}` : `${rows.length} of ${base.length} shown`}</span>
          </Toolbar>
        </div>
        <Async q={q}>{() => (
          <>
            <DataTable<Trader> caption={show === "active" ? "Active traders" : show === "inactive" ? "Suspended traders" : "All traders"} rows={rows} rowKey={(t) => t.id} onOpen={(t) => setSelected(t.id)} selected={selected}
              empty={<EmptyState title={needle || signIn !== "all" ? "No trader matches." : show === "active" ? "No active trader yet." : show === "inactive" ? "No suspended or disabled trader." : "No trader yet."} action={show === "active" && !needle && signIn === "all" ? <Button onClick={() => setCreating(true)} disabled={channel === "NONE"}>Create your first trader</Button> : undefined} />}
              columns={[
                { key: "w", header: "Trader", sort: (t) => nameOf(t).toLowerCase(), render: (t) => <><div className="ds-strong">{nameOf(t)}</div>{t.displayName && <div className="ds-xsmall ds-muted">{t.email}</div>}{t.traderId && <code className="ds-mono ds-xsmall">{t.traderId}</code>}</> },
                { key: "s", header: "Status", sort: (t) => statusOf(t), render: (t) => <Badge tone={STATUS_TONE[statusOf(t)]}>{STATUS_TEXT[statusOf(t)]}</Badge> },
                { key: "k", header: "Sign-in", render: (t) => codeOf(t) === "ACTIVE" ? <span className="ds-small">Access Code<span className="ds-xsmall ds-muted"> · issued {t.accessCodeIssuedAt ? formatIst(t.accessCodeIssuedAt) : ""}{t.accessCodeExpiresAt ? ` · until ${formatIst(t.accessCodeExpiresAt)}` : ""}</span></span> : <span className="ds-small ds-error-text">{codeOf(t) === "EXPIRED" ? "Access Code expired: cannot sign in" : codeOf(t) === "REVOKED" ? "Access Code revoked: cannot sign in" : "No Access Code yet: cannot sign in"}</span> },
                { key: "l", header: "Last sign-in", sort: (t) => t.lastSignInAt ?? null, render: (t) => <span className="ds-small ds-muted">{t.lastSignInAt ? formatIst(t.lastSignInAt) : "never"}</span> },
                { key: "r", header: "Receives", render: (t) => <span className="ds-small">{receives(t)}</span> },
                { key: "x", header: "Limits", render: (t) => <span className="ds-small">{limits(t)}</span> },
                { key: "a", header: "Actions", render: (t) => <Button size="sm" variant={selected === t.id ? "primary" : undefined} aria-label={`Manage ${nameOf(t)}`} onClick={(e) => { e.stopPropagation(); setSelected(t.id); }}>Manage</Button> },
              ]} />
            {filtered.length > rows.length && <div className="ds-panel-body"><Button onClick={() => setLimit(limit + PAGE)}>Show {PAGE} more</Button></div>}
          </>
        )}</Async>
      </Panel>

      <Panel title="Groups" meta="one policy for many traders"><Groups traders={list} /></Panel>
      {profile.data?.superAdmin && <Panel title="Administrators" meta="platform owner only"><Administrators requests={requests} /></Panel>}
      <Panel title="Recent activity" meta="onboarding and Access Codes"><RecentActivity /></Panel>

      <CreateTrader open={creating} onClose={() => setCreating(false)} channel={channel} myAdminId={myAdminId} onOpenProfile={(id) => { setShow("all"); setSelected(id); }} />
      <Drawer open={!!sel} title={sel ? `Trader profile: ${nameOf(sel)}` : ""} onClose={() => setSelected(null)}>
        {sel && <TraderDrawerBody key={sel.id} t={sel} channel={channel} names={names} />}
      </Drawer>
    </div>
  );
}
