"use client";
/**
 * ADMIN · Traders (paths /admin/traders and /admin/users), D51-D53 trader management.
 *  - /admin/traders: account requests (approve / reject), the trader list (search, filters; a row opens the trader's own page at ?trader=<id>), groups (a group opens at ?group=<id>)
 *    and recent activity. The trader page holds the facts, the one-time Access Code, rename, revoke, disable / reactivate, ending sessions, permissions and limits (a new version each
 *    save), group membership, the read-only paper portfolio (opened on request: the server records each read) and the activity.
 *  - /admin/users: every account on the platform (read-only) and, for the platform owner only, administrators and their invitations.
 * Every write is an existing hook; each is confirmed in a Dialog that says what changes, and a refusal is shown in plain words. The Access Code is shown ONCE, from the answer that issued it,
 * and is kept in memory only until the dialog is closed. Figures are the server's strings; nothing is calculated here. Paper only.
 */
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, KeyRound, RefreshCw, UserPlus } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { UUID_PATTERN, type PublicUser } from "@twins/api-contracts";
import { useAdminUsers } from "@/api/adminHooks";
import { useAccountProfile, useAccountRequests, useAdminTraders, useAdministrators, useCreateGroup, useCreateTrader, useDecideRequest, useDisableTrader, useGroupMember, useGroupPolicy, useInviteAdministrator, useRecentTraderActivity, useReissueAccessCode, useRenameTrader, useRevokeAccessCode, useRevokeInvitation, useRevokeSessions, useSetTraderActive, useSetTraderPolicy, useTraderActivity, useTraderGroups, useTraderPortfolio } from "@/api/hooks";
import type { AccountRequestT, AdminTradersT, AdministratorT, DeliveryT, InvitationT, TraderActivityT, TraderGroupT, TraderPolicyBodyT } from "@/api/traderTypes";
import { ApiError } from "@/state/dataState";
import { formatIst, formatMoney, formatPrice, formatQty } from "@/lib/format";
import { Badge, Button, Card, Chips, CopyButton, Dialog, Dot, Empty, KeyValue, Notice, Region, SearchBox, SelectField, Switch, Table, TextArea, TextField, type Tone } from "@/design/ui";
import { AreaTabs, BackLink, ConsolePage, ConsoleRoot, Fig, FilterBar, ReportHead, Rows, Summary } from "./console";
import { PortfolioArt } from "@/design/art";
import { words } from "../shared/parts";
import { APPROVED_VIA, INVITE_STATUS, REQUEST_STATUS, activityText } from "./traderText";

type Trader = AdminTradersT["traders"][number];
type Policy = NonNullable<Trader["policy"]>;
const SECTIONS = [{ path: "/admin/traders", label: "Traders" }, { path: "/admin/users", label: "People & access" }];
const nameOf = (t: { displayName: string | null; email: string }): string => t.displayName?.trim() || t.email;

/* ── plain words for a refusal ─────────────────────────────────────────────── */
const cap = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
function refusal(e: unknown): string {
  if (!(e instanceof ApiError)) return "That did not work. Reload to see the current state.";
  const why = e.reasons.length ? ` ${e.reasons.map(cap).join(". ")}.` : "";
  switch (e.status) {
    case 400: case 422: return `The server refused the input.${why || ` ${cap(e.message)}.`} Nothing was changed.`;
    case 401: return "Your session has ended. Sign in again.";
    case 403: return `Not allowed for your account: ${e.message}. Nothing was changed.`;
    case 404: return "Not found, or not yours to change. Nothing was changed.";
    case 409: return `This changed since you opened it, so nothing was written. Reload and try again.${why}`;
    case 429: return "Too many attempts in a short time. Wait a minute and try again.";
    case 503: return "The service is not available right now. Nothing was changed.";
    default: return `The request failed (${cap(e.message)}). Reload to see the current state.`;
  }
}
const Refusal = ({ e }: { e: unknown }) => (e ? <p role="alert" className="error-text">{refusal(e)}</p> : null);

/** A write's confirmation: what changes, Back, and the one action. */
function Confirm({ title, children, confirm, variant = "primary", ok = true, pending, error, onConfirm, onClose }: { title: string; children: ReactNode; confirm: string; variant?: "primary" | "danger" | "approve"; ok?: boolean; pending: boolean; error: unknown; onConfirm: () => void; onClose: () => void }) {
  return <Dialog open title={title} onClose={onClose} actions={<><Button onClick={onClose}>Back</Button><Button variant={variant} disabled={!ok || pending} onClick={onConfirm}>{pending ? "Working…" : confirm}</Button></>}><div className="stack">{children}<Refusal e={error} /></div></Dialog>;
}
const Done = ({ title, children, onClose, extra }: { title: string; children: ReactNode; onClose: () => void; extra?: ReactNode }) => <Dialog open title={title} onClose={onClose} actions={<>{extra}<Button variant="primary" onClick={onClose}>Done</Button></>}><div className="stack">{children}</div></Dialog>;

function deliveryText(d: DeliveryT | null | undefined): string {
  if (!d) return "No message was sent.";
  if (d.channel === "NONE") return "No e-mail is configured on this server, so nothing was sent.";
  if (d.channel === "LOCAL_OUTBOX") return "The message was written to the server's local outbox. It did not reach the person's inbox.";
  if (d.sent) return d.codeIncluded === false ? "An e-mail was sent, without the Access Code." : d.codeIncluded ? "An e-mail was sent, with the Access Code." : "An e-mail was sent.";
  return d.queued ? "The e-mail is queued to be sent." : "The e-mail could not be sent.";
}
const channelText = (c: DeliveryT["channel"]): string => (c === "SMTP" ? "by e-mail" : c === "LOCAL_OUTBOX" ? "to the server's local outbox only (not the person's inbox)" : "nowhere: no e-mail is configured");

/** The one-time Access Code from the answer that issued it. It is never stored; closing the dialog hides it for good. */
function OneTimeCode({ code, expiresAt, traderId, adminId, delivery, note }: { code: string | null | undefined; expiresAt?: string | null; traderId?: string | null; adminId?: string | null; delivery: DeliveryT | null | undefined; note?: string }) {
  const rows: Array<[ReactNode, ReactNode]> = [];
  if (traderId) rows.push(["Trader ID", <span key="t" className="row"><code>{traderId}</code><CopyButton value={traderId} label="the Trader ID" /></span>]);
  if (adminId) rows.push(["Admin ID", <code key="a">{adminId}</code>]);
  if (code) rows.push(["Access Code", <span key="c" className="row"><code className="strong" data-testid="access-code">{code}</code><CopyButton value={code} label="the Access Code" /></span>]);
  if (code && expiresAt !== undefined) rows.push(["Valid until", expiresAt ? formatIst(expiresAt) : "Until it is replaced or revoked"]);
  return (
    <div className="stack">
      {code ? <Notice tone="warn" title="Shown only once.">Copy the Access Code now and give it to the trader yourself, by a channel you trust. TWINS will not show it again, and closing this hides it for good.</Notice>
        : <p className="muted small">No Access Code was returned to this screen.</p>}
      {rows.length > 0 && <KeyValue rows={rows} />}
      <p className="small muted">{deliveryText(delivery)}</p>
      {note && <p className="faint small">{note}</p>}
    </div>
  );
}

const CODE: Record<string, { text: string; tone: Tone }> = { ACTIVE: { text: "Working", tone: "ok" }, EXPIRED: { text: "Expired", tone: "warn" }, REVOKED: { text: "Revoked", tone: "bad" }, NONE: { text: "None issued", tone: "off" } };
const CodeBadge = ({ t }: { t: Trader }) => { const c = t.accessCodeState ? CODE[t.accessCodeState] : undefined; return <Badge tone={c?.tone ?? "off"} title={t.accessCodeExpiresAt ? `Valid until ${formatIst(t.accessCodeExpiresAt)}` : undefined}>{c?.text ?? "Not reported"}</Badge>; };
const ActiveBadge = ({ on }: { on: boolean }) => <Badge tone={on ? "ok" : "warn"}>{on ? "Active" : "Suspended"}</Badge>;
/** Why a figure has no value: still loading, the read failed, or the server did not report it. */
const why = (q: { isLoading: boolean; error: unknown }, none = "Not reported by the server"): string => (q.isLoading ? "Loading" : q.error ? "Could not be read" : none);
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const noCode = (t: Trader): boolean => t.accessCodeState !== "ACTIVE";
/** The one thing to do next for a trader, in plain words (the trader's page holds the action). */
function nextFor(t: Trader): { text: string; tone: Tone } {
  if (!t.isActive) return { text: "Reactivate, if they should trade again", tone: "warn" };
  if (t.accessCodeState && noCode(t)) return { text: "Issue an Access Code so they can sign in", tone: "warn" };
  if (!t.policy) return { text: "Set their permissions and limits", tone: "warn" };
  if (!t.lastSignInAt) return { text: "Waiting for their first sign-in", tone: "off" };
  return { text: "Nothing to do", tone: "ok" };
}

/* ── the screen ────────────────────────────────────────────────────────────── */
export function TradersScreen({ user, path }: { user: PublicUser; path: string }) {
  const sp = useSearchParams(), trader = sp?.get("trader") ?? null, group = sp?.get("group") ?? null;
  if (path === "/admin/traders" && trader) return <TraderPage id={trader} />;
  if (path === "/admin/traders" && group) return <GroupPage id={group} />;
  const people = path === "/admin/users";
  return (
    <ConsolePage path={path} title={people ? "People & access" : "Traders"} purpose={people ? "Everyone who can sign in to TWINS, what they are, and whether they can get in. Administrators and their invitations are kept here too."
        : "The people you look after: who is waiting for an account, who can sign in, and what signals and limits each one has. Open a trader to change anything about them."}
      tabs={<AreaTabs label="Traders sections" role={user.role} current={people ? "/admin/users" : "/admin/traders"} items={SECTIONS.map((x) => ({ href: x.path, label: x.label }))} />}>
      {people ? <PeopleKpis /> : <TraderKpis />}
      {people ? <People me={user.id} /> : <TraderList />}
    </ConsolePage>
  );
}

/* ── key figures (each opens the section that explains it) ───────────────── */
function TraderKpis() {
  const tr = useAdminTraders(), req = useAccountRequests(), gr = useTraderGroups();
  const all = tr.data?.traders, reqs = req.data?.requests, groups = gr.data?.groups;
  const active = all ? all.filter((t) => t.isActive).length : null, suspended = all ? all.filter((t) => !t.isActive).length : null;
  const withoutCode = all && all.some((t) => t.accessCodeState !== undefined) ? all.filter(noCode).length : null;
  const waiting = reqs ? reqs.filter((r) => r.status === "PENDING_APPROVAL").length : null, confirming = reqs ? reqs.filter((r) => r.status === "PENDING_VERIFICATION").length : 0;
  const grouped = groups ? new Set(groups.flatMap((g) => g.members)).size : null;
  const loaded = tr.data && tr.data.total > tr.data.traders.length ? `; the first ${tr.data.traders.length} are counted` : "";
  return (
    <Summary label="Traders at a glance">
      <Fig href="#traders-list" label="Active traders" value={active === null ? null : String(active)} sub={tr.data ? `of ${plural(tr.data.total, "trader")}${loaded}` : undefined} missing={why(tr)} tone="info" testId="kpi-traders-active" />
      <Fig href="#traders-list" label="Suspended" value={suspended === null ? null : String(suspended)} sub={suspended ? "cannot sign in until reactivated" : "nobody is suspended"} missing={why(tr)} tone={suspended ? "warn" : "ok"} testId="kpi-traders-suspended" />
      <Fig href="#traders-list" label="No working Access Code" value={withoutCode === null ? null : String(withoutCode)} sub={withoutCode ? "cannot sign in until you issue a code" : "everyone has a working code"} missing={why(tr, "The server does not report Access Code states")} tone={withoutCode ? "warn" : "ok"} testId="kpi-traders-nocode" />
      <Fig href="#traders-requests" label="Requests to decide" value={waiting === null ? null : String(waiting)} sub={confirming ? `and ${confirming} still confirming their e-mail` : "people asking for an account"} missing={why(req)} tone={waiting ? "warn" : "ok"} testId="kpi-traders-requests" />
      <Fig href="#traders-groups" label="Groups" value={groups ? String(groups.length) : null} sub={grouped === null ? undefined : `${plural(grouped, "trader")} in at least one group`} missing={why(gr)} tone="info" testId="kpi-traders-groups" />
    </Summary>
  );
}
function PeopleKpis() {
  const users = useAdminUsers(), prof = useAccountProfile(), owner = prof.data?.superAdmin === true, adm = useAdministrators(owner), d = users.data, u = d?.users;
  const admins = u ? u.filter((x) => x.role === "ADMIN").length : null, traders = u ? u.filter((x) => x.role === "TRADER").length : null, suspended = u ? u.filter((x) => !x.isActive).length : null;
  const open = owner && adm.data ? adm.data.invitations.filter((i) => i.status === "OPEN").length : null;
  const total = d ? (d.total >= d.users.length ? d.total : d.users.length) : null, loaded = d?.truncated ? `; the first ${d.users.length} are counted` : "";
  return (
    <Summary label="People at a glance">
      <Fig href="#people-accounts" label="Accounts" value={total === null ? null : String(total)} sub="everyone who can sign in" missing={why(users)} tone="info" testId="kpi-people-accounts" />
      <Fig href={owner ? "#people-admins" : "#people-accounts"} label="Administrators" value={admins === null ? null : String(admins)} sub={`run the platform and look after traders${loaded}`} missing={why(users)} tone="info" />
      <Fig href="/admin/traders" label="Traders" value={traders === null ? null : String(traders)} sub="managed on the Traders page" missing={why(users)} tone="info" />
      <Fig href="#people-accounts" label="Suspended" value={suspended === null ? null : String(suspended)} sub={suspended ? "cannot sign in" : "every account can sign in"} missing={why(users)} tone={suspended ? "warn" : "ok"} />
      <Fig href={owner ? "#people-invitations" : undefined} label="Open invitations" value={open === null ? null : String(open)} sub="administrator invitations not yet accepted" missing={prof.data && !owner ? "Only the platform owner manages invitations" : why(owner ? adm : prof)} tone={open ? "warn" : "off"} />
    </Summary>
  );
}

type Filter = "all" | "active" | "suspended" | "nocode" | "nopolicy";
function TraderList() {
  const q = useAdminTraders(), reqs = useAccountRequests(), qc = useQueryClient(), router = useRouter(), [text, setText] = useState(""), [f, setF] = useState<Filter>("all"), [creating, setCreating] = useState(false);
  const refresh = () => { for (const k of ["admin-traders", "admin-account-requests", "admin-trader-groups", "admin-trader-activity"]) void qc.invalidateQueries({ queryKey: [k] }); };
  const all = useMemo(() => q.data?.traders ?? [], [q.data]);
  const match = (t: Trader) => f === "all" || (f === "active" ? t.isActive : f === "suspended" ? !t.isActive : f === "nopolicy" ? !t.policy : noCode(t));
  const needle = text.trim().toLowerCase(), rows = all.filter((t) => match(t) && (!needle || [t.displayName ?? "", t.email, t.traderId ?? ""].some((s) => s.toLowerCase().includes(needle))));
  return (
    <>
      <div className="row"><Button variant="primary" onClick={() => setCreating(true)}><UserPlus aria-hidden />New trader</Button><Button onClick={refresh}><RefreshCw aria-hidden />Refresh</Button></div>
      {q.data && <NeedsYou traders={all} waiting={reqs.data ? reqs.data.requests.filter((r) => r.status === "PENDING_APPROVAL").length : null} show={(x) => { setF(x); document.getElementById("traders-list")?.scrollIntoView({ block: "start" }); }} />}
      <Requests />
      <Card id="traders-list" title="Your traders" aside={q.data ? <Badge tone="info">{plural(q.data.total, "trader")}</Badge> : undefined} flush testId="trader-list">
        <p className="muted small card-body">Everyone who signs in with your Admin ID. Each row says whether they can sign in and what to do next; click a row to open the trader.</p>
        <Region q={q} what="your traders" isEmpty={(d) => d.traders.length === 0} empty={<Empty title="No trader yet" action={<Button variant="primary" onClick={() => setCreating(true)}><UserPlus aria-hidden />New trader</Button>}>Your traders appear here. Create one with New trader (you get their Access Code to hand over), or approve an account request above.</Empty>}>{(d) => (<>
          <div className="card-body"><FilterBar label="Filter your traders" meta={<Rows n={rows.length} of={`of ${all.length}`} />}>
            <SearchBox label="Search by name, e-mail or Trader ID" value={text} onChange={(e) => setText(e.target.value)} />
            <Chips label="Show" value={f} onChange={setF} items={[{ id: "all", label: "All", count: all.length }, { id: "active", label: "Active", count: all.filter((t) => t.isActive).length }, { id: "suspended", label: "Suspended", count: all.filter((t) => !t.isActive).length }, { id: "nocode", label: "No working code", count: all.filter(noCode).length }, { id: "nopolicy", label: "No limits set", count: all.filter((t) => !t.policy).length }]} />
          </FilterBar></div>
          <Table caption="Your traders (a row opens the trader's page)" rows={rows} rowKey={(t) => t.id} onOpen={(t) => router.push(`/admin/traders?trader=${t.id}`)} empty={<Empty title="No trader matches" action={<Button size="sm" onClick={() => { setF("all"); setText(""); }}>Show every trader</Button>}>Nobody matches this search and filter.</Empty>} columns={[
            { key: "n", header: "Trader", render: (t) => <span><span className="strong">{nameOf(t)}</span><br /><span className="faint small">{t.email}</span></span>, sort: (t) => nameOf(t).toLowerCase() },
            { key: "i", header: "Trader ID", render: (t) => (t.traderId ? <code>{t.traderId}</code> : <span className="faint">—</span>) },
            { key: "s", header: "State", render: (t) => <ActiveBadge on={t.isActive} />, sort: (t) => (t.isActive ? 0 : 1) },
            { key: "c", header: "Access Code", render: (t) => <CodeBadge t={t} />, sort: (t) => t.accessCodeState ?? "" },
            { key: "g", header: "Signals", render: (t) => (t.policy ? <Badge tone={t.policy.signalsEnabled ? "ok" : "off"}>{t.policy.signalsEnabled ? "Receives signals" : "Signals off"}</Badge> : <Badge tone="warn">No limits set</Badge>) },
            { key: "l", header: "Last sign-in", render: (t) => (t.lastSignInAt ? formatIst(t.lastSignInAt) : <span className="faint">Never</span>), sort: (t) => t.lastSignInAt ?? "" },
            { key: "u", header: "Last change", render: (t) => (t.updatedAt ? formatIst(t.updatedAt) : <span className="faint">Not reported</span>), sort: (t) => t.updatedAt ?? "" },
            { key: "x", header: "Next step", render: (t) => { const n = nextFor(t); return <Link href={`/admin/traders?trader=${t.id}`} onClick={(e) => e.stopPropagation()} className={n.tone === "ok" ? "faint small" : "small"}>{n.text}</Link>; } },
          ]} />
          {d.total > d.traders.length && <p className="faint small card-body">Showing {d.traders.length} of {d.total} traders.</p>}
        </>)}</Region>
      </Card>
      <Groups />
      <Card id="traders-activity" title="Recent activity" fold flush>
        <p className="muted small card-body">The latest things that happened to your traders: sign-ins, new codes, suspensions and limit changes, newest first.</p>
        <RecentActivity />
      </Card>
      {creating && <CreateTrader onClose={() => setCreating(false)} />}
    </>
  );
}

/** What needs the administrator now, from the figures already on this page. Each line says why it matters and offers the next step. */
function NeedsYou({ traders, waiting, show }: { traders: Trader[]; waiting: number | null; show: (f: Filter) => void }) {
  const stuck = traders.filter((t) => t.isActive && t.accessCodeState !== undefined && noCode(t)).length, bare = traders.filter((t) => !t.policy).length;
  const items: Array<{ key: string; tone: Tone; title: string; sub: string; action: ReactNode }> = [];
  if (waiting) items.push({ key: "req", tone: "warn", title: `${plural(waiting, "account request")} waiting for your decision`, sub: "These people cannot sign in until you approve them.", action: <Link className="btn" data-size="sm" href="#traders-requests">Decide<ArrowRight aria-hidden /></Link> });
  if (stuck) items.push({ key: "code", tone: "warn", title: `${plural(stuck, "active trader")} without a working Access Code`, sub: "Their account is on, but they cannot sign in until you issue a new code.", action: <Button size="sm" onClick={() => show("nocode")}>Show them</Button> });
  if (bare) items.push({ key: "pol", tone: "info", title: `${plural(bare, "trader")} with no permissions or limits set`, sub: "Set what signals they receive and how much they may risk on their page.", action: <Button size="sm" onClick={() => show("nopolicy")}>Show them</Button> });
  return (
    <Card title="Needs you" aside={<Badge tone={items.length ? "warn" : "ok"}>{items.length ? plural(items.length, "item") : "All clear"}</Badge>} flush testId="traders-needs-you">
      {items.length === 0 ? <p className="muted small card-body">Nothing needs you right now: no request is waiting, every active trader has a working Access Code, and every trader has limits set.</p> : (
        <ul className="list" aria-label="Things that need you">{items.map((i) => (
          <li key={i.key}><Dot tone={i.tone} /><div className="li-main"><div className="li-title">{i.title}</div><div className="li-sub">{i.sub}</div></div><div className="li-aside">{i.action}</div></li>
        ))}</ul>
      )}
    </Card>
  );
}

function RecentActivity() {
  const q = useRecentTraderActivity();
  return <Region q={q} what="the recent activity" isEmpty={(d) => d.events.length === 0} empty={<Empty title="No activity yet">Sign-ins, new Access Codes, suspensions and limit changes appear here as soon as they happen.</Empty>}>{(d) => <ActivityList events={d.events} withName />}</Region>;
}
const ACTOR: Record<TraderActivityT["actor"], string> = { YOU: "You", TRADER: "The trader", ADMIN: "Another administrator", SYSTEM: "TWINS" };
const DOT: Record<string, Tone> = { neutral: "off", accent: "info", warn: "warn", alert: "bad" };
function ActivityList({ events, withName }: { events: TraderActivityT[]; withName?: boolean }) {
  return (
    <ul className="list" aria-label="Activity">{events.map((e, i) => { const a = activityText(e); return (
      <li key={`${e.at}-${i}`}><Dot tone={DOT[a.tone] ?? "off"} /><div className="li-main"><div className="li-title">{withName && e.name ? <>{e.name}: </> : null}{a.title}</div><div className="li-sub">{ACTOR[e.actor]}</div></div><div className="li-aside faint xsmall">{formatIst(e.at)}</div></li>
    ); })}</ul>
  );
}

/* ── account requests ──────────────────────────────────────────────────────── */
function Requests() {
  const q = useAccountRequests(), [act, setAct] = useState<{ r: AccountRequestT; approve: boolean } | null>(null);
  const waiting = (q.data?.requests ?? []).filter((r) => r.status === "PENDING_APPROVAL" || r.status === "PENDING_VERIFICATION"), decided = (q.data?.requests ?? []).filter((r) => r.status !== "PENDING_APPROVAL" && r.status !== "PENDING_VERIFICATION");
  const n = waiting.filter((r) => r.status === "PENDING_APPROVAL").length;
  return (
    <>
      <Card id="traders-requests" title="Account requests" aside={q.data ? <Badge tone={n ? "warn" : "off"}>{n} to decide</Badge> : undefined} flush testId="account-requests">
        <p className="muted small card-body">People who asked for an account on the sign-up page with your Admin ID. Nobody gets in until you approve them; approving a trader gives you their one-time Access Code.</p>
        <Region q={q} what="the account requests">{(d) => (<>
          {waiting.length === 0 ? <Empty title="No request is waiting">When someone signs up with your Admin ID and confirms their e-mail, their request appears here for you to approve or reject. Share your Admin ID (shown on <Link href="/account">Your account</Link>) with the people you want to invite.</Empty> : (
            <ul className="list" aria-label="Waiting requests">{waiting.map((r) => { const st = REQUEST_STATUS[r.status]; return (
              <li key={r.id}>
                <Dot tone={st?.tone ?? "off"} />
                <div className="li-main"><div className="li-title">{r.displayName} <span className="faint small">{r.email}</span> <Badge tone={st?.tone ?? "off"}>{st?.text ?? words(r.status)}</Badge></div><div className="li-sub">Wants {r.kind === "ADMIN" ? "an administrator" : "a trader"} account · asked {formatIst(r.createdAt)}{r.status === "PENDING_VERIFICATION" ? " · you can decide once they confirm their e-mail" : ""}</div></div>
                {r.status === "PENDING_APPROVAL" && <div className="li-aside"><Button size="sm" variant="approve" onClick={() => setAct({ r, approve: true })}>Approve</Button><Button size="sm" variant="danger" onClick={() => setAct({ r, approve: false })}>Reject</Button></div>}
              </li>
            ); })}</ul>
          )}
          <p className="faint small card-body">Approval messages go out {channelText(d.delivery)}.</p>
        </>)}</Region>
      </Card>
      {decided.length > 0 && <Card title="Decided requests" aside={<span className="faint small">{decided.length}</span>} fold flush>
        <p className="muted small card-body">Requests already answered, kept as a record of who was let in or turned away, and why.</p>
        <Table caption="Decided account requests" rows={decided} rowKey={(r) => r.id} columns={[
          { key: "n", header: "Person", render: (r) => <span><span className="strong">{r.displayName}</span><br /><span className="faint small">{r.email}</span></span> },
          { key: "k", header: "For", render: (r) => (r.kind === "ADMIN" ? "Administrator" : "Trader") },
          { key: "s", header: "Result", render: (r) => { const st = REQUEST_STATUS[r.status]; return <span><Badge tone={st?.tone ?? "off"}>{st?.text ?? words(r.status)}</Badge>{r.approvedVia ? <><br /><span className="faint xsmall">{APPROVED_VIA[r.approvedVia] ?? words(r.approvedVia)}</span></> : null}</span>; }, sort: (r) => r.status },
          { key: "w", header: "Reason", render: (r) => r.reason ?? <span className="faint">—</span> },
          { key: "d", header: "Decided", render: (r) => formatIst(r.decidedAt), sort: (r) => r.decidedAt ?? "" },
        ]} />
      </Card>}
      {act && <Decide r={act.r} approve={act.approve} onClose={() => setAct(null)} />}
    </>
  );
}
function Decide({ r, approve, onClose }: { r: AccountRequestT; approve: boolean; onClose: () => void }) {
  const m = useDecideRequest(), [reason, setReason] = useState(""), ok = approve || (reason.trim().length >= 3 && reason.trim().length <= 300);
  const close = () => { m.reset(); onClose(); };
  if (m.data) return <Done title={m.data.status === "APPROVED" ? "Request approved" : "Request rejected"} onClose={close}>{m.data.status === "APPROVED" ? <OneTimeCode code={m.data.accessCode} traderId={m.data.traderId} adminId={m.data.adminId} delivery={m.data.delivery} note={m.data.note} /> : <p>No account was created for {r.displayName}. {m.data.note}</p>}</Done>;
  return (
    <Confirm title={approve ? `Approve ${r.displayName}?` : `Reject ${r.displayName}?`} confirm={approve ? "Approve" : "Reject"} variant={approve ? "approve" : "danger"} ok={ok} pending={m.isPending} error={m.error} onClose={close}
      onConfirm={() => m.mutate(approve ? { id: r.id, kind: r.kind, approve: true } : { id: r.id, kind: r.kind, approve: false, reason: reason.trim() })}>
      {approve ? <p>This creates {r.kind === "ADMIN" ? "an administrator" : "a trader"} account for <b>{r.displayName}</b> ({r.email}).{r.kind === "TRADER" ? " They will belong to you and sign in with your Admin ID, their Trader ID and an Access Code." : ""}</p>
        : <><p>No account is created for <b>{r.displayName}</b> ({r.email}). The reason is recorded with the request.</p><TextArea id={`rej-${r.id}`} label="Reason (3 to 300 characters)" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></>}
    </Confirm>
  );
}

/* ── create a trader ───────────────────────────────────────────────────────── */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const days = (s: string): number | null => (/^\d{1,3}$/.test(s) && Number(s) >= 1 && Number(s) <= 365 ? Number(s) : null);
function CreateTrader({ onClose }: { onClose: () => void }) {
  const m = useCreateTrader(), router = useRouter(), [step, setStep] = useState<"form" | "confirm">("form"), [name, setName] = useState(""), [email, setEmail] = useState(""), [valid, setValid] = useState(""), [active, setActive] = useState(true);
  const okName = name.trim().length >= 1 && name.trim().length <= 80, okEmail = EMAIL.test(email.trim()) && email.trim().length <= 254, okDays = valid === "" || days(valid) !== null, ok = okName && okEmail && okDays;
  const close = () => { m.reset(); onClose(); };
  if (m.data) { const r = m.data; return <Done title="Trader created" onClose={close} extra={<Button onClick={() => { close(); router.push(`/admin/traders?trader=${r.id}`); }}>Open their page</Button>}><OneTimeCode code={r.accessCode} expiresAt={r.expiresAt ?? null} traderId={r.traderId} adminId={r.adminId} delivery={r.delivery} note={r.note} /></Done>; }
  if (step === "confirm") return (
    <Confirm title={`Create ${name.trim()}?`} confirm="Create trader" pending={m.isPending} error={m.error} onClose={() => setStep("form")}
      onConfirm={() => m.mutate({ email: email.trim(), displayName: name.trim(), active, codeValidDays: valid === "" ? null : days(valid) })}>
      <p>A trader account for <b>{name.trim()}</b> ({email.trim()}) is created under your Admin ID, with a new Trader ID and an Access Code valid {valid === "" ? "until it is replaced or revoked" : `for ${valid} day${valid === "1" ? "" : "s"}`}.</p>
      <p>{active ? "The account is active: they can sign in as soon as they have the code." : "The account starts suspended: they cannot sign in until you reactivate it."} No permissions or limits are set yet; set them on the trader&apos;s page.</p>
    </Confirm>
  );
  const next = (e: FormEvent) => { e.preventDefault(); if (ok) setStep("confirm"); };
  return (
    <Dialog open title="New trader" onClose={close} actions={<><Button onClick={close}>Cancel</Button><Button variant="primary" type="submit" form="new-trader" disabled={!ok}>Review</Button></>}>
      <form id="new-trader" className="stack" onSubmit={next} aria-label="New trader">
        <TextField id="nt-name" label="Name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        <TextField id="nt-email" label="E-mail" type="email" value={email} maxLength={254} onChange={(e) => setEmail(e.target.value)} autoComplete="off" error={email && !okEmail ? "Enter a valid e-mail address." : null} />
        <TextField id="nt-days" label="Access Code valid for (days, optional)" inputMode="numeric" value={valid} onChange={(e) => setValid(e.target.value.trim())} hint="1 to 365. Leave empty for a code that works until it is replaced or revoked." error={okDays ? null : "A whole number from 1 to 365."} />
        <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />Active from the start</label>
      </form>
    </Dialog>
  );
}

/* ── one trader's page ─────────────────────────────────────────────────────── */
function TraderPage({ id }: { id: string }) {
  const q = useAdminTraders();
  return (
    <ConsoleRoot path="/admin/traders">
      <BackLink href="/admin/traders" label="Traders" />
      {!UUID_PATTERN.test(id) ? <Empty title="This trader was not found" /> : <Region q={q} what="this trader">{(d) => { const t = d.traders.find((x) => x.id === id); return t ? <TraderBody t={t} /> : <Empty title="This trader was not found">They may belong to another administrator.</Empty>; }}</Region>}
    </ConsoleRoot>
  );
}

type Act = "code" | "rename" | "revoke" | "disable" | "reactivate" | "sessions";
function TraderBody({ t }: { t: Trader }) {
  const [act, setAct] = useState<Act | null>(null), close = () => setAct(null), name = nameOf(t), gr = useTraderGroups();
  const code = t.accessCodeState ? CODE[t.accessCodeState] : undefined, groups = gr.data ? gr.data.groups.filter((g) => g.members.includes(t.id)).length : null, next = nextFor(t);
  const nextAction: ReactNode = !t.isActive ? <Button size="sm" variant="approve" onClick={() => setAct("reactivate")}>Reactivate</Button>
    : t.accessCodeState && noCode(t) ? <Button size="sm" variant="primary" onClick={() => setAct("code")}><KeyRound aria-hidden />New Access Code</Button>
    : !t.policy ? <Link className="btn" data-size="sm" href="#trader-policy">Set limits<ArrowRight aria-hidden /></Link> : null;
  return (
    <>
      <ReportHead art={null} eyebrow="Trader" title={name} purpose={<>{t.email} · one of your traders. Everything about their access, their signals and their limits is on this page.</>} meta={<div className="row"><ActiveBadge on={t.isActive} /><CodeBadge t={t} /></div>}
        actions={<><Button variant="primary" onClick={() => setAct("code")}><KeyRound aria-hidden />New Access Code</Button><Button onClick={() => setAct("rename")}>Rename</Button></>} />
      <Summary label={`${name} at a glance`}>
        <Fig href="#trader-access" label="Account" value={t.isActive ? "Active" : "Suspended"} sub={t.isActive ? "may sign in" : "cannot sign in until reactivated"} tone={t.isActive ? "ok" : "warn"} />
        <Fig href="#trader-access" label="Access Code" value={code?.text ?? null} sub={t.accessCodeState === "ACTIVE" ? (t.accessCodeExpiresAt ? `valid until ${formatIst(t.accessCodeExpiresAt)}` : "valid until replaced or revoked") : "they cannot sign in without one"} missing="Not reported by the server" tone={code?.tone ?? "off"} />
        <Fig href="#trader-activity" label="Last sign-in" value={t.lastSignInAt ? formatIst(t.lastSignInAt) : t.lastSignInAt === null ? "Never" : null} sub="their most recent successful sign-in" missing="Not reported by the server" tone={t.lastSignInAt ? "info" : "off"} />
        <Fig href="#trader-policy" label="Permissions and limits" value={t.policy ? `Version ${t.policy.version}` : "Not set"} sub={t.policy ? `set ${formatIst(t.policy.createdAt)}; signals ${t.policy.signalsEnabled ? "on" : "off"}` : "no signals or limits chosen yet"} tone={t.policy ? "ok" : "warn"} />
        <Fig href="#trader-groups" label="Groups" value={groups === null ? null : String(groups)} sub="groups this trader belongs to" missing={why(gr)} tone="info" />
      </Summary>
      <Notice tone={next.tone === "ok" ? "ok" : next.tone === "off" ? "info" : "warn"} title="Next step.">
        <span className="row">{next.text}.{nextAction}</span>
      </Notice>
      <div className="grid grid-2">
        <Card title="Account">
          <p className="muted small">Who this trader is and how they sign in: your Admin ID, their Trader ID and an Access Code.</p>
          <KeyValue rows={[
            ["Trader ID", t.traderId ? <span key="t" className="row"><code>{t.traderId}</code><CopyButton value={t.traderId} label="the Trader ID" /></span> : null],
            ["Admin ID", t.adminId ? <code key="a">{t.adminId}</code> : null],
            ["E-mail", <span key="e">{t.email}{t.emailVerified === true ? <span className="faint"> · confirmed</span> : t.emailVerified === false ? <span className="faint"> · not confirmed</span> : null}</span>],
            ["Created", formatIst(t.createdAt)], ["Last sign-in", t.lastSignInAt ? formatIst(t.lastSignInAt) : "Never"], ["Last change", t.updatedAt ? formatIst(t.updatedAt) : null],
          ]} />
        </Card>
        <Card id="trader-access" title="Access">
          <div className="stack">
            <p className="muted small">Whether they can get in right now. Stop access here if a code leaks or they should no longer trade.</p>
            <KeyValue rows={[["Access Code", <CodeBadge key="c" t={t} />], ["Issued", t.accessCodeIssuedAt ? formatIst(t.accessCodeIssuedAt) : "Never"], ["Valid until", t.accessCodeState === "ACTIVE" ? (t.accessCodeExpiresAt ? formatIst(t.accessCodeExpiresAt) : "Until replaced or revoked") : "—"]]} />
            <p className="faint small">The code itself is never shown again after it is issued. Issue a new one if it was lost.</p>
            <div className="row">
              {t.accessCodeState === "ACTIVE" && <Button size="sm" onClick={() => setAct("revoke")}>Revoke the code</Button>}
              <Button size="sm" onClick={() => setAct("sessions")}>End their sessions</Button>
              {t.isActive ? <Button size="sm" variant="danger" onClick={() => setAct("disable")}>Disable</Button> : <Button size="sm" variant="approve" onClick={() => setAct("reactivate")}>Reactivate</Button>}
            </div>
          </div>
        </Card>
      </div>
      <PolicyCard t={t} />
      <Memberships id={t.id} />
      <Portfolio id={t.id} />
      <Card id="trader-activity" title="Activity" flush><p className="muted small card-body">Everything that happened to this trader&apos;s account, newest first: sign-ins, codes, suspensions, limit changes and portfolio views.</p><TraderActivity id={t.id} /></Card>
      {act === "code" && <CodeDialog t={t} onClose={close} />}
      {act === "rename" && <RenameDialog t={t} onClose={close} />}
      {(act === "revoke" || act === "disable") && <ReasonDialog t={t} kind={act} onClose={close} />}
      {act === "reactivate" && <ReactivateDialog t={t} onClose={close} />}
      {act === "sessions" && <SessionsDialog id={t.id} name={name} who="trader" onClose={close} />}
    </>
  );
}

function CodeDialog({ t, onClose }: { t: Trader; onClose: () => void }) {
  const m = useReissueAccessCode(), [valid, setValid] = useState(""), okDays = valid === "" || days(valid) !== null, close = () => { m.reset(); onClose(); };
  if (m.data) return <Done title="New Access Code issued" onClose={close}><OneTimeCode code={m.data.accessCode} expiresAt={m.data.expiresAt ?? null} traderId={m.data.traderId} delivery={m.data.delivery} note={m.data.note} /></Done>;
  return (
    <Confirm title={`New Access Code for ${nameOf(t)}?`} confirm="Issue the code" ok={okDays} pending={m.isPending} error={m.error} onClose={close} onConfirm={() => m.mutate({ id: t.id, validDays: valid === "" ? null : days(valid) })}>
      <p>{t.accessCodeState === "ACTIVE" ? "Their current code stops working and their open sessions end. " : ""}The new code is shown to you once, here, and is valid {valid === "" ? "until it is replaced or revoked" : `for ${valid} day${valid === "1" ? "" : "s"}`}.</p>
      <TextField id="code-days" label="Valid for (days, optional)" inputMode="numeric" value={valid} onChange={(e) => setValid(e.target.value.trim())} hint="1 to 365. Leave empty for no expiry." error={okDays ? null : "A whole number from 1 to 365."} />
    </Confirm>
  );
}
function RenameDialog({ t, onClose }: { t: Trader; onClose: () => void }) {
  const m = useRenameTrader(), [name, setName] = useState(t.displayName ?? ""), v = name.trim(), ok = v.length >= 1 && v.length <= 80, close = () => { m.reset(); onClose(); };
  if (m.data) return <Done title={m.data.changed ? "Name changed" : "Nothing to change"} onClose={close}><p>{m.data.changed ? `The trader is now called ${m.data.displayName}.` : `The name was already ${m.data.displayName}.`}</p></Done>;
  return (
    <Confirm title="Rename this trader?" confirm="Save the name" ok={ok} pending={m.isPending} error={m.error} onClose={close} onConfirm={() => m.mutate({ id: t.id, displayName: v })}>
      <TextField id="rename" label="Name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoComplete="off" />
      <p className="small muted">Only the name shown in TWINS changes, from <b>{t.displayName ?? "(none)"}</b> to <b>{v || "…"}</b>. Their e-mail, Trader ID and Access Code stay the same.</p>
    </Confirm>
  );
}
function ReasonDialog({ t, kind, onClose }: { t: Trader; kind: "revoke" | "disable"; onClose: () => void }) {
  const revoke = useRevokeAccessCode(), disable = useDisableTrader(), m = kind === "revoke" ? revoke : disable, [reason, setReason] = useState(""), r = reason.trim(), ok = r.length >= 3 && r.length <= 300;
  const close = () => { revoke.reset(); disable.reset(); onClose(); }, name = nameOf(t);
  if (revoke.data) return <Done title="Access Code revoked" onClose={close}><p>{revoke.data.sessionsRevoked} session{revoke.data.sessionsRevoked === 1 ? "" : "s"} ended. {revoke.data.note}</p></Done>;
  if (disable.data) return <Done title="Trader disabled" onClose={close}><p>{disable.data.codeRevoked ? "Their Access Code was revoked. " : ""}{disable.data.sessionsRevoked} session{disable.data.sessionsRevoked === 1 ? "" : "s"} ended. {disable.data.note}</p></Done>;
  return (
    <Confirm title={kind === "revoke" ? `Revoke ${name}'s Access Code?` : `Disable ${name}?`} confirm={kind === "revoke" ? "Revoke the code" : "Disable"} variant="danger" ok={ok} pending={m.isPending} error={m.error} onClose={close}
      onConfirm={() => (kind === "revoke" ? revoke.mutate({ id: t.id, reason: r }) : disable.mutate({ id: t.id, reason: r }))}>
      <p>{kind === "revoke" ? "Their code stops working and their open sessions end. The account stays active; they can sign in again once you issue a new code." : "Their Access Code is revoked, their open sessions end and the account is suspended. Reactivate it later to let them back in."}</p>
      <TextArea id="act-reason" label="Reason (3 to 300 characters, recorded)" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
    </Confirm>
  );
}
function ReactivateDialog({ t, onClose }: { t: Trader; onClose: () => void }) {
  const m = useSetTraderActive(t.id), close = () => { m.reset(); onClose(); };
  if (m.data) return <Done title={m.data.isActive ? "Trader reactivated" : "Not reactivated"} onClose={close}><p>{m.data.isActive ? `${nameOf(t)} is active again.` : "The account is still suspended."}{t.accessCodeState !== "ACTIVE" ? " They have no working Access Code: issue one so they can sign in." : ""}</p></Done>;
  return (
    <Confirm title={`Reactivate ${nameOf(t)}?`} confirm="Reactivate" variant="approve" pending={m.isPending} error={m.error} onClose={close} onConfirm={() => m.mutate({ active: true })}>
      <p>The account becomes active again.{t.accessCodeState !== "ACTIVE" ? " Their Access Code is not working, so they also need a new one to sign in." : ""}</p>
    </Confirm>
  );
}
function SessionsDialog({ id, name, who, onClose }: { id: string; name: string; who: "trader" | "administrator"; onClose: () => void }) {
  const m = useRevokeSessions(), close = () => { m.reset(); onClose(); };
  if (m.data) return <Done title="Sessions ended" onClose={close}><p>{m.data.revoked} session{m.data.revoked === 1 ? "" : "s"} ended.</p></Done>;
  return (
    <Confirm title={`End every session of ${name}?`} confirm="End sessions" variant="danger" pending={m.isPending} error={m.error} onClose={close} onConfirm={() => m.mutate(id)}>
      <p>They are signed out everywhere and must sign in again.{who === "trader" ? " Their Access Code keeps working." : ""}</p>
    </Confirm>
  );
}

function TraderActivity({ id }: { id: string }) {
  const q = useTraderActivity(id);
  return <Region q={q} what="the activity" isEmpty={(d) => d.events.length === 0} empty={<Empty title="No activity yet">Their sign-ins and every change you make to this account will be listed here.</Empty>}>{(d) => <ActivityList events={d.events} />}</Region>;
}

/** D53: read-only. The server records each read in the trader's activity, so it loads only when asked. */
function Portfolio({ id }: { id: string }) {
  const [show, setShow] = useState(false), q = useTraderPortfolio(show ? id : null);
  return (
    <Card id="trader-portfolio" title="Paper portfolio" aside={<Badge tone="info">Read-only</Badge>} flush>
      {!show ? <div className="card-body stack"><p className="muted small">What they are practising with: their paper accounts and open positions (no real money). It stays closed until you ask, because opening it is recorded in the trader&apos;s activity.</p><div><Button onClick={() => setShow(true)}>Show the portfolio</Button></div></div> : (
        <Region q={q} what="the trader's portfolio">{(d) => (<>
          <Table caption="The trader's paper accounts" rows={d.accounts} rowKey={(a) => a.id} preview={null} empty={<Empty title="No paper account yet">A paper account appears here once the trader opens one from their own Paper page.</Empty>} columns={[
            { key: "n", header: "Account", render: (a) => <span className="strong">{a.name}</span> }, { key: "m", header: "Mode", render: (a) => words(a.tradingMode) },
            { key: "s", header: "State", render: (a) => <Badge tone={a.isActive ? "ok" : "off"}>{a.isActive ? "Active" : "Inactive"}</Badge> },
            { key: "o", header: "Open trades", num: true, render: (a) => a.openPositions }, { key: "c", header: "Closed trades", num: true, render: (a) => a.closedPositions }, { key: "r", header: "Open orders", num: true, render: (a) => a.openOrders },
            { key: "l", header: "Last activity", render: (a) => (a.lastActivityAt ? formatIst(a.lastActivityAt) : <span className="faint">None yet</span>), sort: (a) => a.lastActivityAt ?? "" },
          ]} />
          <Table caption="Open paper positions" rows={d.openPositions} rowKey={(p) => `${p.accountId}-${p.symbol ?? ""}-${p.openedAt}`} empty={<Empty title="No open position" icon={<PortfolioArt />}>Trades the trader opens on paper are listed here until they close them.</Empty>} columns={[
            { key: "s", header: "Instrument", render: (p) => <span className="strong">{p.symbol ?? "—"}</span> }, { key: "e", header: "Exchange", render: (p) => p.exchange ?? "—" },
            { key: "q", header: "Quantity", num: true, render: (p) => formatQty(p.quantity) }, { key: "a", header: "Average price", num: true, render: (p) => formatPrice(p.averagePrice) },
            { key: "o", header: "Opened", render: (p) => formatIst(p.openedAt), sort: (p) => p.openedAt },
          ]} />
          {d.note && <p className="faint small card-body">{d.note}</p>}
        </>)}</Region>
      )}
    </Card>
  );
}

function Memberships({ id }: { id: string }) {
  const q = useTraderGroups();
  return (
    <Card id="trader-groups" title="Groups" fold flush>
      <p className="muted small card-body">Groups let you set the same permissions and limits for several traders at once.</p>
      <Region q={q} what="the groups">{(d) => { const mine = d.groups.filter((g) => g.members.includes(id)); return mine.length === 0 ? <Empty title="Not in any group">Open a group from the Traders page and add this trader there; the group then appears here.</Empty> : (
        <ul className="list" aria-label="Groups this trader is in">{mine.map((g) => <li key={g.id}><Dot tone="info" /><div className="li-main"><div className="li-title"><Link href={`/admin/traders?group=${g.id}`}>{g.name}</Link></div><div className="li-sub">{g.description ? `${g.description} · ` : ""}{plural(g.members.length, "member")} · created {formatIst(g.createdAt)}</div></div><div className="li-aside"><Link className="small" href={`/admin/traders?group=${g.id}`}>Open<ArrowRight aria-hidden /></Link></div></li>)}</ul>
      ); }}</Region>
    </Card>
  );
}

/* ── permissions and limits (a new version on each save) ──────────────────── */
const DEC = /^\d{1,12}(\.\d{1,6})?$/, SYM = /^[A-Z0-9&._-]{1,30}$/;
type Src = "ANY" | "BOTH" | "TELEGRAM" | "INDEPENDENT";
const SRC: Record<Src, string> = { ANY: "Every source", BOTH: "Telegram and the scanner", TELEGRAM: "Telegram only", INDEPENDENT: "The scanner only" };
interface Form { signalsEnabled: boolean; paperAllowed: boolean; sources: Src; underlyings: string; maxRiskPct: string; maxDailyLoss: string; maxLots: string; maxCapital: string; note: string }
const toForm = (p: Policy | null): Form => ({
  signalsEnabled: p?.signalsEnabled ?? false, paperAllowed: p?.paperAllowed ?? false, sources: !p?.sources ? "ANY" : p.sources.length === 2 ? "BOTH" : (p.sources[0] ?? "ANY"),
  underlyings: (p?.underlyings ?? []).join(", "), maxRiskPct: p?.maxRiskPct === null || p?.maxRiskPct === undefined ? "" : String(p.maxRiskPct), maxDailyLoss: p?.maxDailyLoss === null || p?.maxDailyLoss === undefined ? "" : String(p.maxDailyLoss),
  maxLots: p?.maxLots === null || p?.maxLots === undefined ? "" : String(p.maxLots), maxCapital: p?.maxCapital === null || p?.maxCapital === undefined ? "" : String(p.maxCapital), note: "",
});
const symbols = (s: string): string[] => s.split(/[\s,]+/).map((x) => x.trim().toUpperCase()).filter(Boolean);
const describe = (f: Form): Array<[string, string]> => [
  ["Receives signals", f.signalsEnabled ? "Yes" : "No"], ["Sources", SRC[f.sources]], ["Instruments", symbols(f.underlyings).length ? symbols(f.underlyings).join(", ") : "All"],
  ["Risk per trade, at most", f.maxRiskPct ? `${f.maxRiskPct}%` : "Not set"], ["Daily loss, at most", f.maxDailyLoss ? formatMoney(f.maxDailyLoss) : "Not set"], ["Lots per trade, at most", f.maxLots || "Not set"],
  ["Declared capital, at most", f.maxCapital ? formatMoney(f.maxCapital) : "Not set"], ["Paper trading", f.paperAllowed ? "Allowed" : "Not allowed"],
];
function toBody(f: Form, withCapital: boolean): TraderPolicyBodyT {
  const list = symbols(f.underlyings);
  return { signalsEnabled: f.signalsEnabled, sources: f.sources === "ANY" ? null : f.sources === "BOTH" ? ["TELEGRAM", "INDEPENDENT"] : [f.sources], underlyings: list.length ? list : null,
    maxRiskPct: f.maxRiskPct || null, maxDailyLoss: f.maxDailyLoss || null, maxLots: f.maxLots ? Number(f.maxLots) : null, paperAllowed: f.paperAllowed, note: f.note.trim(),
    ...(withCapital || f.maxCapital ? { maxCapital: f.maxCapital || null } : {}) };
}

function PolicyCard({ t }: { t: Trader }) {
  const set = useSetTraderPolicy(t.id), p = t.policy;
  return (
    <Card id="trader-policy" title="Permissions and limits" aside={p ? <span className="faint">version {p.version}</span> : <Badge tone="warn">Not set</Badge>}>
      <div className="stack">
        <p className="muted small">What this trader receives and how much they may risk. Each save is kept as a new version, so earlier settings are never lost.</p>
        {p ? <><KeyValue rows={describe(toForm(p))} /><p className="faint small">Set {formatIst(p.createdAt)}{p.note ? ` · “${p.note}”` : ""}</p></> : <p className="muted">No permissions or limits are set for this trader yet.</p>}
        <PolicyEditor key={p?.version ?? 0} idp={`pol-${t.id}`} current={p} subject={nameOf(t)} pending={set.isPending} error={set.error} saved={set.data ? `Saved as version ${set.data.version}.` : null}
          onSave={(b, done) => set.mutate(b, { onSuccess: done })} />
      </div>
    </Card>
  );
}

function PolicyEditor({ idp, current, subject, pending, error, saved, onSave, group }: { idp: string; current: Policy | null; subject: string; pending: boolean; error: unknown; saved: string | null; onSave: (b: TraderPolicyBodyT, done: () => void) => void; group?: boolean }) {
  const [f, setF] = useState<Form>(() => toForm(current)), [open, setOpen] = useState(false), set = (x: Partial<Form>) => setF((y) => ({ ...y, ...x }));
  const bad = { underlyings: symbols(f.underlyings).some((s) => !SYM.test(s)), maxRiskPct: f.maxRiskPct !== "" && !DEC.test(f.maxRiskPct), maxDailyLoss: f.maxDailyLoss !== "" && !DEC.test(f.maxDailyLoss), maxCapital: f.maxCapital !== "" && !DEC.test(f.maxCapital),
    maxLots: f.maxLots !== "" && !(/^\d{1,6}$/.test(f.maxLots) && Number(f.maxLots) >= 1 && Number(f.maxLots) <= 100_000), note: f.note.trim().length < 3 || f.note.trim().length > 400 };
  const ok = !Object.values(bad).some(Boolean), withCapital = current?.maxCapital !== undefined && current?.maxCapital !== null;
  const before = current ? describe(toForm(current)) : null, after = describe(f), changes = after.filter(([, v], i) => !before || before[i]?.[1] !== v);
  return (
    <Card title={group ? "Set for every member" : "Change permissions and limits"} fold={group ? "open" : true}>
      <form className="stack" aria-label="Permissions and limits" onSubmit={(e) => { e.preventDefault(); if (ok) setOpen(true); }}>
        <div className="row"><Switch checked={f.signalsEnabled} onChange={(v) => set({ signalsEnabled: v })} label="Receives signals" /><span>Receives signals</span></div>
        <div className="row"><Switch checked={f.paperAllowed} onChange={(v) => set({ paperAllowed: v })} label="Paper trading allowed" /><span>Paper trading allowed</span></div>
        <SelectField id={`${idp}-src`} label="Sources" value={f.sources} onChange={(e) => set({ sources: e.target.value as Src })} options={(Object.keys(SRC) as Src[]).map((k) => ({ value: k, label: SRC[k] }))} />
        <TextField id={`${idp}-und`} label="Instruments (symbols, separated by commas)" value={f.underlyings} onChange={(e) => set({ underlyings: e.target.value })} hint="Leave empty for every instrument." error={bad.underlyings ? "Use symbols such as NIFTY or BANKNIFTY (letters, digits and & . _ -)." : null} />
        <div className="grid grid-2">
          <TextField id={`${idp}-risk`} label="Risk per trade, at most (% of capital)" inputMode="decimal" value={f.maxRiskPct} onChange={(e) => set({ maxRiskPct: e.target.value.trim() })} hint="Empty: not set." error={bad.maxRiskPct ? "A plain number, such as 1 or 0.5." : null} />
          <TextField id={`${idp}-loss`} label="Daily loss, at most (₹)" inputMode="decimal" value={f.maxDailyLoss} onChange={(e) => set({ maxDailyLoss: e.target.value.trim() })} hint="Empty: not set." error={bad.maxDailyLoss ? "A plain amount, such as 5000." : null} />
          <TextField id={`${idp}-lots`} label="Lots per trade, at most" inputMode="numeric" value={f.maxLots} onChange={(e) => set({ maxLots: e.target.value.trim() })} hint="Empty: not set." error={bad.maxLots ? "A whole number from 1 to 100000." : null} />
          <TextField id={`${idp}-cap`} label="Declared capital, at most (₹)" inputMode="decimal" value={f.maxCapital} onChange={(e) => set({ maxCapital: e.target.value.trim() })} hint="The most paper capital they may declare. Empty: not set." error={bad.maxCapital ? "A plain amount, such as 500000." : null} />
        </div>
        <TextArea id={`${idp}-note`} label="Why (3 to 400 characters, kept with the version)" rows={2} maxLength={400} value={f.note} onChange={(e) => set({ note: e.target.value })} />
        {saved && !error && <p role="status" className="small up">{saved}</p>}
        <div><Button type="submit" variant="primary" disabled={!ok}>Review the change</Button></div>
      </form>
      {open && (
        <Confirm title={group ? "Apply to every member?" : `Save new limits for ${subject}?`} confirm={group ? "Apply to every member" : "Save as a new version"} pending={pending} error={error} onClose={() => setOpen(false)} onConfirm={() => onSave(toBody(f, withCapital), () => { setOpen(false); set({ note: "" }); })}>
          <p>{group ? <>Each member of <b>{subject}</b> gets these settings as a new version of their own permissions and limits, replacing what each has now.</> : <>This is saved as a new version for <b>{subject}</b> and applies to the signals they receive from now on.</>}</p>
          {changes.length === 0 ? <p className="muted small">No setting changes; a new version with your note is recorded.</p>
            : <KeyValue rows={changes.map(([k, v], i) => [k, <span key={i}>{before ? <><span className="faint">{before.find(([bk]) => bk === k)?.[1]}</span> → </> : null}<b>{v}</b></span>])} />}
          <p className="faint small">Why: {f.note.trim()}</p>
        </Confirm>
      )}
    </Card>
  );
}

/* ── groups ────────────────────────────────────────────────────────────────── */
function Groups() {
  const q = useTraderGroups(), router = useRouter(), [open, setOpen] = useState(false);
  return (
    <>
      <Card id="traders-groups" title="Groups" aside={<Button size="sm" onClick={() => setOpen(true)}>New group</Button>} flush>
        <p className="muted small card-body">Groups let you set the same permissions and limits for several traders at once. Click a group to add members or apply settings.</p>
        <Region q={q} what="the groups" isEmpty={(d) => d.groups.length === 0} empty={<Empty title="No group yet" action={<Button size="sm" onClick={() => setOpen(true)}>New group</Button>}>Your groups appear here. Create one with New group, add traders on its page, then set their permissions and limits in one go.</Empty>}>{(d) => (
          <Table caption="Trader groups (a row opens the group)" rows={d.groups} rowKey={(g) => g.id} onOpen={(g) => router.push(`/admin/traders?group=${g.id}`)} columns={[
            { key: "n", header: "Group", render: (g) => <span><span className="strong">{g.name}</span>{g.description ? <><br /><span className="faint small">{g.description}</span></> : null}</span>, sort: (g) => g.name.toLowerCase() },
            { key: "s", header: "State", render: (g) => <Badge tone={g.members.length ? "ok" : "warn"}>{g.members.length ? "In use" : "Empty"}</Badge>, sort: (g) => (g.members.length ? 0 : 1) },
            { key: "m", header: "Members", num: true, render: (g) => g.members.length, sort: (g) => g.members.length }, { key: "c", header: "Created", render: (g) => formatIst(g.createdAt), sort: (g) => g.createdAt },
            { key: "x", header: "Next step", render: (g) => <Link className="small" href={`/admin/traders?group=${g.id}`} onClick={(e) => e.stopPropagation()}>{g.members.length ? "Open the group" : "Add members"}</Link> },
          ]} />
        )}</Region>
      </Card>
      {open && <CreateGroup onClose={() => setOpen(false)} />}
    </>
  );
}
function CreateGroup({ onClose }: { onClose: () => void }) {
  const m = useCreateGroup(), router = useRouter(), [name, setName] = useState(""), [desc, setDesc] = useState(""), n = name.trim(), ok = n.length >= 2 && n.length <= 60 && desc.trim().length <= 200;
  const close = () => { m.reset(); onClose(); };
  return (
    <Confirm title="New group" confirm="Create the group" ok={ok} pending={m.isPending} error={m.error} onClose={close}
      onConfirm={() => m.mutate({ name: n, ...(desc.trim() ? { description: desc.trim() } : {}) }, { onSuccess: (r) => { close(); router.push(`/admin/traders?group=${r.id}`); } })}>
      <TextField id="g-name" label="Name (2 to 60 characters)" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} autoComplete="off" />
      <TextField id="g-desc" label="Description (optional)" value={desc} maxLength={200} onChange={(e) => setDesc(e.target.value)} autoComplete="off" />
      <p className="small muted">This creates an empty group. Nobody&apos;s permissions or limits change until you set them on the group&apos;s page.</p>
    </Confirm>
  );
}
function GroupPage({ id }: { id: string }) {
  const q = useTraderGroups();
  return (
    <ConsoleRoot path="/admin/traders">
      <BackLink href="/admin/traders" label="Traders" />
      {!UUID_PATTERN.test(id) ? <Empty title="This group was not found" /> : <Region q={q} what="this group">{(d) => { const g = d.groups.find((x) => x.id === id); return g ? <GroupBody g={g} /> : <Empty title="This group was not found" />; }}</Region>}
    </ConsoleRoot>
  );
}
function GroupBody({ g }: { g: TraderGroupT }) {
  const tr = useAdminTraders(), member = useGroupMember(g.id), pol = useGroupPolicy(g.id), [act, setAct] = useState<{ id: string; add: boolean } | null>(null), [pick, setPick] = useState("");
  const byId = new Map((tr.data?.traders ?? []).map((t) => [t.id, t])), label = (id: string) => { const t = byId.get(id); return t ? nameOf(t) : "A trader who is not yours"; };
  const others = (tr.data?.traders ?? []).filter((t) => !g.members.includes(t.id)), close = () => { member.reset(); setAct(null); };
  const mine = tr.data ? g.members.flatMap((m) => { const t = byId.get(m); return t ? [t] : []; }) : null;
  return (
    <>
      <ReportHead art={null} eyebrow="Trader group" title={g.name} purpose={<>{g.description ? `${g.description}. ` : ""}A group lets you give all its members the same permissions and limits in one save.</>} meta={<Badge tone="info">{g.members.length} member{g.members.length === 1 ? "" : "s"}</Badge>} />
      <Summary label={`${g.name} at a glance`}>
        <Fig href="#group-members" label="Members" value={String(g.members.length)} sub={g.members.length ? "traders in this group" : "add traders to use the group"} tone={g.members.length ? "info" : "warn"} />
        <Fig href="#group-members" label="Suspended members" value={mine === null ? null : String(mine.filter((t) => !t.isActive).length)} sub="cannot sign in until reactivated" missing={why(tr)} tone={mine && mine.some((t) => !t.isActive) ? "warn" : "ok"} />
        <Fig href="#group-members" label="Without a working code" value={mine === null || !mine.some((t) => t.accessCodeState !== undefined) ? null : String(mine.filter(noCode).length)} sub="cannot sign in until you issue one" missing={mine === null ? why(tr) : "Not reported by the server"} tone={mine && mine.some((t) => t.accessCodeState !== undefined && noCode(t)) ? "warn" : "ok"} />
        <Fig label="Created" value={formatIst(g.createdAt)} sub="when this group was made" tone="off" />
      </Summary>
      <Card id="group-members" title="Members" flush>
        <p className="muted small card-body">The traders in this group. Adding or removing someone does not change their limits; only a group-wide save below does.</p>
        <Region q={tr} what="your traders">{() => (<>
          <Table caption="Group members" rows={g.members} rowKey={(m) => m} preview={null} empty={<Empty title="No member yet">Choose a trader under Add a trader to put them in this group.</Empty>} columns={[
            { key: "n", header: "Trader", render: (m) => (byId.get(m) ? <Link className="strong" href={`/admin/traders?trader=${m}`}>{label(m)}</Link> : <span className="strong">{label(m)}</span>) }, { key: "i", header: "Trader ID", render: (m) => (byId.get(m)?.traderId ? <code>{byId.get(m)?.traderId}</code> : "—") },
            { key: "s", header: "State", render: (m) => { const t = byId.get(m); return t ? <span className="row"><ActiveBadge on={t.isActive} /><CodeBadge t={t} /></span> : <span className="faint">Not reported</span>; } },
            { key: "a", header: "", render: (m) => <Button size="sm" onClick={() => setAct({ id: m, add: false })}>Remove</Button> },
          ]} />
          {others.length > 0 && <div className="toolbar card-body">
            <SelectField id="g-add" label="Add a trader" value={pick} onChange={(e) => setPick(e.target.value)} options={[{ value: "", label: "Choose a trader" }, ...others.map((t) => ({ value: t.id, label: `${nameOf(t)}${t.traderId ? ` (${t.traderId})` : ""}` }))]} />
            <Button disabled={!pick} onClick={() => setAct({ id: pick, add: true })}>Add</Button>
          </div>}
        </>)}</Region>
      </Card>
      {g.members.length > 0 ? <PolicyEditor key={g.id} idp={`gpol-${g.id}`} current={null} subject={g.name} group pending={pol.isPending} error={pol.error}
        saved={pol.data ? `Applied to ${pol.data.applied.length} member${pol.data.applied.length === 1 ? "" : "s"}: ${pol.data.applied.map((a) => `${label(a.userId)} (version ${a.version})`).join(", ")}.` : null} onSave={(b, done) => pol.mutate(b, { onSuccess: done })} />
        : <Notice title="No member yet.">Add traders before setting permissions and limits for the group.</Notice>}
      {act && (
        <Confirm title={act.add ? `Add ${label(act.id)}?` : `Remove ${label(act.id)}?`} confirm={act.add ? "Add to the group" : "Remove from the group"} variant={act.add ? "primary" : "danger"} pending={member.isPending} error={member.error} onClose={close}
          onConfirm={() => member.mutate({ memberId: act.id, add: act.add }, { onSuccess: () => { close(); setPick(""); } })}>
          <p>{act.add ? `${label(act.id)} joins ${g.name}.` : `${label(act.id)} leaves ${g.name}.`} Their own permissions and limits do not change now; only a later group-wide save applies to the members at that time.</p>
        </Confirm>
      )}
    </>
  );
}

/* ── people and access (/admin/users) ──────────────────────────────────────── */
function People({ me }: { me: string }) {
  const all = useAdminUsers(), prof = useAccountProfile(), router = useRouter(), owner = prof.data?.superAdmin === true;
  return (
    <>
      <Card id="people-accounts" title="Every account" flush>
        <p className="muted small card-body">Everyone who can sign in to TWINS, whether they run the platform (administrators) or trade (traders). This list is for reading; click a trader to manage them.</p>
        <Region q={all} what="the accounts" isEmpty={(d) => d.users.length === 0} empty={<Empty title="No account yet">Accounts appear here as soon as an administrator creates a trader, approves a request, or an invitation is accepted.</Empty>}>{(d) => (<>
          <Table caption="Every account on the platform (a trader row opens their page)" rows={d.users} rowKey={(u) => u.id} onOpen={(u) => { if (u.role === "TRADER") router.push(`/admin/traders?trader=${u.id}`); }} columns={[
            { key: "n", header: "Person", render: (u) => <span><span className="strong">{nameOf(u)}</span><br /><span className="faint small">{u.email}</span></span>, sort: (u) => nameOf(u).toLowerCase() },
            { key: "r", header: "Role", render: (u) => <Badge tone={u.role === "ADMIN" ? "info" : "off"}>{u.role === "ADMIN" ? "Administrator" : "Trader"}</Badge>, sort: (u) => u.role },
            { key: "s", header: "State", render: (u) => <ActiveBadge on={u.isActive} />, sort: (u) => (u.isActive ? 0 : 1) }, { key: "c", header: "Created", render: (u) => formatIst(u.createdAt), sort: (u) => u.createdAt },
            { key: "x", header: "Next step", render: (u) => (u.id === me ? <span className="faint small">This is you</span> : u.role === "TRADER" ? <Link className="small" href={`/admin/traders?trader=${u.id}`} onClick={(e) => e.stopPropagation()}>Manage this trader</Link> : <span className="faint small">{owner ? "See Administrators below" : "Managed by the platform owner"}</span>) },
          ]} />
          {d.truncated && <p className="faint small card-body">Showing {d.users.length} of {d.total} accounts.</p>}
        </>)}</Region>
      </Card>
      {owner ? <Administrators me={me} /> : prof.data ? <Card title="Administrators"><p className="muted">Administrators and their invitations are managed by the platform owner. Ask them if someone needs administrator access.</p></Card> : null}
    </>
  );
}
function Administrators({ me }: { me: string }) {
  const q = useAdministrators(true), [inv, setInv] = useState(false), [end, setEnd] = useState<AdministratorT | null>(null), [rev, setRev] = useState<InvitationT | null>(null);
  return (
    <Region q={q} what="the administrators">{(d) => (<>
      <Card id="people-admins" title="Administrators" aside={<Button size="sm" variant="primary" onClick={() => setInv(true)}>Invite an administrator</Button>} flush>
        <p className="muted small card-body">The people who run TWINS. Each one has their own Admin ID and their own traders. Only you, the platform owner, see and manage this list.</p>
        <Table caption="Administrators" rows={d.administrators} rowKey={(a) => a.id} preview={null} empty={<Empty title="No administrator listed">Administrators appear here once they accept an invitation.</Empty>} columns={[
          { key: "n", header: "Administrator", render: (a) => <span><span className="strong">{nameOf(a)}</span>{a.superAdmin ? <> <Badge tone="info">Platform owner</Badge></> : null}<br /><span className="faint small">{a.email}</span></span> },
          { key: "i", header: "Admin ID", render: (a) => (a.adminId ? <code>{a.adminId}</code> : "—") }, { key: "s", header: "State", render: (a) => <ActiveBadge on={a.isActive} /> },
          { key: "c", header: "Since", render: (a) => formatIst(a.createdAt) },
          { key: "x", header: "Next step", render: (a) => (a.id === me ? <span className="faint small">You</span> : <Button size="sm" onClick={() => setEnd(a)}>End sessions</Button>) },
        ]} />
      </Card>
      <Card id="people-invitations" title="Invitations" flush>
        <p className="muted small card-body">People you have invited to become administrators. An invitation works once, when they confirm the invited e-mail address, and stops working when it expires.</p>
        <Table caption="Administrator invitations" rows={d.invitations} rowKey={(i) => i.id} empty={<Empty title="No invitation" action={<Button size="sm" onClick={() => setInv(true)}>Invite an administrator</Button>}>Invitations you send appear here with their state until they are accepted, revoked or expire.</Empty>} columns={[
          { key: "e", header: "E-mail", render: (i) => <span><span className="strong">{i.email}</span>{i.displayName ? <><br /><span className="faint small">{i.displayName}</span></> : null}</span> },
          { key: "s", header: "State", render: (i) => { const st = INVITE_STATUS[i.status]; return <span><Badge tone={st?.tone ?? "off"}>{st?.text ?? words(i.status)}</Badge>{st ? <><br /><span className="faint xsmall">{st.next}</span></> : null}</span>; }, sort: (i) => i.status },
          { key: "c", header: "Sent", render: (i) => formatIst(i.createdAt), sort: (i) => i.createdAt },
          { key: "x", header: "Expires", render: (i) => formatIst(i.expiresAt), sort: (i) => i.expiresAt }, { key: "m", header: "E-mail sent", render: (i) => (i.emailSentAt ? formatIst(i.emailSentAt) : "No") },
          { key: "a", header: "Next step", render: (i) => (i.status === "OPEN" ? <Button size="sm" variant="danger" onClick={() => setRev(i)}>Revoke</Button> : <span className="faint small">None</span>) },
        ]} />
        <p className="faint small card-body">Messages go out {channelText(d.delivery)}.</p>
      </Card>
      {inv && <Invite onClose={() => setInv(false)} />}
      {end && <SessionsDialog id={end.id} name={nameOf(end)} who="administrator" onClose={() => setEnd(null)} />}
      {rev && <RevokeInvitation i={rev} onClose={() => setRev(null)} />}
    </>)}</Region>
  );
}
function Invite({ onClose }: { onClose: () => void }) {
  const m = useInviteAdministrator(), [step, setStep] = useState<"form" | "confirm">("form"), [email, setEmail] = useState(""), [name, setName] = useState(""), [hours, setHours] = useState(""), [send, setSend] = useState(false);
  const okEmail = EMAIL.test(email.trim()), okHours = hours === "" || (/^\d{1,3}$/.test(hours) && Number(hours) >= 1 && Number(hours) <= 720), ok = okEmail && okHours && name.trim().length <= 80, close = () => { m.reset(); onClose(); };
  if (m.data) return <Done title="Invitation created" onClose={close}><p>{m.data.invitation.email} can become an administrator until {formatIst(m.data.invitation.expiresAt)}, once they confirm that e-mail address.</p><p className="small muted">{deliveryText(m.data.delivery)}</p>{m.data.note && <p className="faint small">{m.data.note}</p>}</Done>;
  if (step === "confirm") return (
    <Confirm title={`Invite ${email.trim()}?`} confirm="Send the invitation" pending={m.isPending} error={m.error} onClose={() => setStep("form")}
      onConfirm={() => m.mutate({ email: email.trim(), ...(name.trim() ? { displayName: name.trim() } : {}), ...(hours ? { expiresInHours: Number(hours) } : {}), sendEmail: send })}>
      <p><b>{email.trim()}</b> is pre-authorized as an administrator for {hours ? `${hours} hour${hours === "1" ? "" : "s"}` : "the default period"}. When they confirm this e-mail address, they become an administrator with their own traders.</p>
      <p>{send ? "An e-mail is sent to them." : "No e-mail is sent; tell them yourself."}</p>
    </Confirm>
  );
  return (
    <Dialog open title="Invite an administrator" onClose={close} actions={<><Button onClick={close}>Cancel</Button><Button variant="primary" type="submit" form="invite-admin" disabled={!ok}>Review</Button></>}>
      <form id="invite-admin" className="stack" aria-label="Invite an administrator" onSubmit={(e) => { e.preventDefault(); if (ok) setStep("confirm"); }}>
        <TextField id="inv-email" label="E-mail" type="email" value={email} maxLength={254} onChange={(e) => setEmail(e.target.value)} autoComplete="off" error={email && !okEmail ? "Enter a valid e-mail address." : null} />
        <TextField id="inv-name" label="Name (optional)" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        <TextField id="inv-hours" label="Valid for (hours, optional)" inputMode="numeric" value={hours} onChange={(e) => setHours(e.target.value.trim())} hint="1 to 720. Leave empty for the default." error={okHours ? null : "A whole number from 1 to 720."} />
        <label className="check"><input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} />E-mail them about the invitation</label>
      </form>
    </Dialog>
  );
}
function RevokeInvitation({ i, onClose }: { i: InvitationT; onClose: () => void }) {
  const m = useRevokeInvitation(), close = () => { m.reset(); onClose(); };
  return (
    <Confirm title={`Revoke the invitation for ${i.email}?`} confirm="Revoke" variant="danger" pending={m.isPending} error={m.error} onClose={close} onConfirm={() => m.mutate(i.id, { onSuccess: close })}>
      <p>This e-mail address can no longer become an administrator through this invitation. Nothing else changes.</p>
    </Confirm>
  );
}
