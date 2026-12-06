"use client";
/**
 * ADMIN · Settings (paths /account, /settings, /admin/audit), each its own page. /account is the menu's "Settings": the administrator's own sign-in, then the deeper tools
 * the owner uses rarely (rules and policies, AI agents, market intelligence, the research lab), each one labelled link (TOOLS), so the main menu stays at six places:
 *  - /admin/audit: the append-only security audit log (newest rows; event, entity, actor, chain position and hash prefix only), filterable on the loaded rows, with the chain
 *    verifier's last result as it reported it (a pass is never claimed here). The operational event log follows, folded.
 *  - /account and /settings: the administrator's own sign-in facts (Admin ID, e-mail and its verification, owner flag), other sessions, and the display theme.
 * One write: "Sign out everywhere else" (useSignOutOthers), behind a Dialog. The theme is a preference kept in this browser only. No secret is ever shown.
 */
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";

import type { PublicUser } from "@twins/api-contracts";
import { useAdminAudit, useAdminSystem } from "@/api/adminHooks";
import type { AuditRowT } from "@/api/adminTypes";
import { useOpsAudit } from "@/api/opsHooks";
import { useAccountProfile, useSignOutOthers } from "@/api/hooks";
import { ApiError } from "@/state/dataState";
import { applyTheme } from "@/lib/theme";
import { useTheme } from "@/lib/useTheme";
import { formatIst } from "@/lib/format";
import { Badge, Button, Card, Chips, CopyButton, Dialog, Empty, Freshness, KeyValue, Notice, Region, SearchBox, SelectField, Sheet, Switch, Table, type Tone } from "@/design/ui";
import { AreaTabs, ConsolePage, Fig, FilterBar, Report, Summary } from "./console";
import { mayOpen, words } from "../shared/parts";
import { ACTOR_TYPE, eventText } from "./traderText";

const SECTIONS = [{ path: "/account", label: "Settings" }, { path: "/admin/audit", label: "Audit log" }];
/** The deeper tools, one line each (ADMIN_SCREEN_AUDIT.md: kept, but out of the daily menu). Only the ones the role may open are listed. */
const TOOLS: Array<{ path: string; label: string; what: string }> = [
  { path: "/strategies", label: "Rules and policies", what: "Playbooks, the emergency policy and the management policy: what TWINS may do with open paper positions." },
  { path: "/admin/ai", label: "AI agents", what: "Which agents may use AI, their models, the monthly budget and what they spent." },
  { path: "/admin/signal-history", label: "Signal history", what: "Import a year or two of a signal channel, see how its calls did, and the rules learned from them." },
  { path: "/market", label: "Market intelligence", what: "Market regime, option chain, Telegram channels, signal histories and message labels." },
  { path: "/research", label: "Research lab", what: "Research packages, the quant lab, strategy validation and degradation alerts." },
  { path: "/admin/audit", label: "Audit log", what: "Who changed what, and when; the chained, append-only record." },
];
export function SystemScreen({ user, path }: { user: PublicUser; path: string }) {
  const p = path === "/settings" ? "/account" : path, [limit, setLimit] = useState(50), audit = p === "/admin/audit";
  const [title, sub] = audit
    ? ["Audit log", "A permanent record of who changed what, and when. Rows can only be added, never edited or removed, and each is chained to the one before so tampering shows up."]
    : ["Settings", "Your sign-in, your other devices and how TWINS looks; below, the deeper tools you need only now and then."];
  return (
    <ConsolePage path={p} title={title} purpose={sub}
      tabs={<AreaTabs label="System sections" role={user.role} current={p} items={SECTIONS.map((x) => ({ href: x.path, label: x.label }))} />}>
      {audit ? <AuditKpis limit={limit} /> : <AccountKpis user={user} />}
      {audit ? <Audit limit={limit} setLimit={setLimit} /> : <><Account user={user} /><Tools user={user} /></>}
    </ConsolePage>
  );
}

/** Why a figure has no value: still loading, refused for this role, the read failed, or the server did not report it. */
const why = (q: { isLoading: boolean; error: unknown }, none = "Not reported by the server"): string =>
  q.isLoading ? "Loading" : q.error instanceof ApiError && (q.error.status === 403 || q.error.status === 404) ? "Not available to your role" : q.error ? "Could not be read" : none;
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/* ── audit ───────────────────────────────────────────────────────────────── */
const LIMITS = [25, 50, 100, 200];
const familyOf = (t: string): string => t.split(".")[0] ?? t;
const short = (v: string | null): string => (v ? `${v.slice(0, 8)}…` : "None");
const V: Record<string, [string, Tone]> = {
  PASS: ["The last verification passed.", "ok"], STALE: ["The last verification passed, but more than a day ago.", "warn"], FAIL: ["The last verification found an integrity problem.", "bad"],
  NEVER_RUN: ["The verifier has not written a result yet.", "warn"], UNREADABLE: ["The verifier's result could not be read, so nothing is claimed.", "warn"], NOT_CONFIGURED: ["No verifier result is available to this installation, so chain integrity has not been checked from here.", "warn"],
};
/** The verifier's state as a short tile value. */
const V_SHORT: Record<string, [string, Tone]> = { PASS: ["Passed", "ok"], STALE: ["Passed, over a day ago", "warn"], FAIL: ["Problem found", "bad"], NEVER_RUN: ["Not run yet", "warn"], UNREADABLE: ["Result unreadable", "warn"], NOT_CONFIGURED: ["Not set up here", "warn"] };
type Verification = NonNullable<NonNullable<ReturnType<typeof useAdminAudit>["data"]>["verification"]>;
const actorText = (t: string): string => ACTOR_TYPE[t] ?? words(t);

function AuditKpis({ limit }: { limit: number }) {
  const q = useAdminAudit(limit), ops = useOpsAudit(), v = q.data?.verification ?? null, rows = q.data?.events ?? [], newest = rows[0];
  const vs = v ? (V_SHORT[v.state] ?? [words(v.state), "warn" as Tone]) : null, chained = v && v.chains.length ? v.chains.reduce((n, c) => n + c.rows, 0) : null;
  return (
    <Summary label="Audit log at a glance">
      <Fig href="#audit-integrity" label="Chain check" value={vs ? vs[0] : null} sub={v?.checkedAt ? `checked ${formatIst(v.checkedAt)}` : "as the operator's verifier reported it"} missing={why(q, "This server reports no verifier result")} tone={vs ? vs[1] : "off"} testId="kpi-audit-chain" />
      <Fig href="#audit-integrity" label="Events in the chain" value={chained === null ? null : String(chained)} sub={v ? `across ${plural(v.chains.length, "chain")}, as the verifier counted them` : undefined} missing={v ? "The verifier reported no chain" : why(q, "This server reports no verifier result")} tone="info" testId="kpi-audit-recorded" />
      <Fig href="#audit-log" label="Events shown here" value={q.data ? String(rows.length) : null} sub={`the newest ${limit} at most`} missing={why(q)} tone="info" />
      <Fig href="#audit-log" label="Newest event" value={newest ? formatIst(newest.at) : null} sub={newest ? eventText(newest.eventType) : undefined} missing={q.data ? "No event recorded yet" : why(q)} tone={newest ? "info" : "off"} />
      <Fig href="#audit-ops" label="Operational events" value={ops.data ? String(ops.data.events.length) : null} sub="the newest service events loaded" missing={why(ops)} tone="off" />
    </Summary>
  );
}
function VerificationNote({ v }: { v: Verification | null | undefined }) {
  if (!v) return <Notice title="Integrity.">The chain is verified by the operator&apos;s audit tool; this page does not verify it.</Notice>;
  const [text, tone] = V[v.state] ?? [words(v.state), "warn" as Tone];
  return (
    <Notice tone={tone === "ok" ? "info" : tone} title="Integrity.">
      <span data-testid="audit-verification" data-state={v.state}>{text}{v.checkedAt ? ` Checked ${formatIst(v.checkedAt)}.` : ""}{v.firstFailure ? ` First problem: ${v.firstFailure}.` : ""}{v.state === "FAIL" && v.lastPassAt ? ` Last pass ${formatIst(v.lastPassAt)}.` : ""}{v.chains.length ? ` Chains: ${v.chains.map((c) => `${c.chain} (${c.rows} rows)`).join(", ")}.` : ""} Reported by the operator&apos;s verifier, not by this page.</span>
    </Notice>
  );
}

function Audit({ limit, setLimit }: { limit: number; setLimit: (n: number) => void }) {
  const q = useAdminAudit(limit), rows = useMemo(() => q.data?.events ?? [], [q.data]);
  const [family, setFamily] = useState("all"), [actor, setActor] = useState("all"), [text, setText] = useState(""), [open, setOpen] = useState<string | null>(null), needle = text.trim().toLowerCase();
  const families = useMemo(() => [...new Set(rows.map((r) => familyOf(r.eventType)))].sort(), [rows]), actors = useMemo(() => [...new Set(rows.map((r) => r.actorType))].sort(), [rows]);
  const shown = rows.filter((r) => (family === "all" || familyOf(r.eventType) === family) && (actor === "all" || r.actorType === actor) && (!needle || `${r.eventType} ${r.entityType} ${r.actorType} ${r.entityId ?? ""} ${r.actorId ?? ""}`.toLowerCase().includes(needle)));
  const sel = rows.find((r) => r.id === open) ?? null;
  return (<>
    <div id="audit-integrity"><VerificationNote v={q.data?.verification} /></div>
    <Card id="audit-log" title="Security audit log" aside={<span className="row"><Freshness at={q.dataUpdatedAt || null} staleAfterSec={300} /><Button size="sm" onClick={() => void q.refetch()}>Refresh</Button></span>} flush>
      <div className="card-body stack">
        <p className="muted small">Every sign-in, account change, approval and setting change, newest first{q.data ? `, across ${plural(families.length, "kind")} of event` : ""}. Click a row to see its full record.</p>
        <FilterBar label="Filter the audit log">
          <SelectField id="au-limit" label="Rows" value={String(limit)} onChange={(e) => setLimit(Number(e.target.value))} options={LIMITS.map((n) => ({ value: String(n), label: `Newest ${n}` }))} />
          <SelectField id="au-family" label="Event family" value={family} onChange={(e) => setFamily(e.target.value)} options={[{ value: "all", label: "All families" }, ...families.map((f) => ({ value: f, label: `${words(f)} (${rows.filter((r) => familyOf(r.eventType) === f).length})` }))]} />
          <SearchBox label="Search event, entity or actor" value={text} maxLength={80} onChange={(e) => setText(e.target.value)} />
          {actors.length > 1 && <Chips label="Actor" value={actor} onChange={setActor} items={[{ id: "all", label: "Anyone" }, ...actors.map((a) => ({ id: a, label: actorText(a), count: rows.filter((r) => r.actorType === a).length }))]} />}
        </FilterBar>
        <p className="faint xsmall">Filters work on the loaded rows; the log has no server search and no paging, so older rows are not reachable here. Payloads stay on the server.</p>
      </div>
      <Region q={q} what="the audit log" isEmpty={(d) => d.events.length === 0} empty={<Empty title="The audit log has no rows">The first sign-in or change on this platform is recorded here automatically; nothing needs to be switched on.</Empty>}>{() => (
        <Table<AuditRowT> caption="Audit events (a row opens it)" rows={shown} rowKey={(r) => r.id} onOpen={(r) => setOpen(r.id)} selected={open} preview={25} empty={<Empty title="No loaded event matches">Clear a filter, or load more rows.</Empty>} columns={[
          { key: "t", header: "When", render: (r) => formatIst(r.at), sort: (r) => r.at },
          { key: "e", header: "What happened", render: (r) => <span><span className="strong">{eventText(r.eventType)}</span><br /><code className="faint xsmall">{r.eventType}</code></span>, sort: (r) => r.eventType },
          { key: "n", header: "To what", render: (r) => <span>{words(r.entityType)} <span className="faint xsmall" title={r.entityId ?? undefined}>{short(r.entityId)}</span></span> },
          { key: "a", header: "By whom", render: (r) => <span>{actorText(r.actorType)} <span className="faint xsmall" title={r.actorId ?? undefined}>{short(r.actorId)}</span></span>, sort: (r) => r.actorType },
          { key: "c", header: "Chained", render: (r) => (r.chainIndex === null ? <Badge tone="off">Not chained</Badge> : <Badge tone="ok">{`#${r.chainIndex}`}</Badge>), sort: (r) => r.chainIndex },
        ]} />
      )}</Region>
    </Card>
    <OpsEvents />
    <Sheet open={!!sel} title={sel ? eventText(sel.eventType) : "Audit event"} onClose={() => setOpen(null)}>
      {sel && <KeyValue rows={[["When", formatIst(sel.at)], ["What happened", eventText(sel.eventType)], ["Event", <code key="e">{sel.eventType}</code>], ["Entity", words(sel.entityType)], ["Entity id", sel.entityId ? <code key="i">{sel.entityId}</code> : "None"], ["Actor", actorText(sel.actorType)], ["Actor id", sel.actorId ? <code key="a">{sel.actorId}</code> : "None"], ["Chain position", sel.chainIndex === null ? "Not chained" : String(sel.chainIndex)], ["Hash prefix", sel.hashPrefix ? <code key="h">{sel.hashPrefix}</code> : "None"]]} />}
    </Sheet>
  </>);
}

function OpsEvents() {
  const q = useOpsAudit();
  return (
    <Card id="audit-ops" title="Operational events" fold flush>
      <p className="muted small card-body">What the platform&apos;s own services did, such as scheduled jobs, recoveries and restarts. Useful when something ran, or did not run, without anyone clicking.</p>
      <Region q={q} what="the operational events" isEmpty={(d) => d.events.length === 0} empty={<Empty title="No operational event recorded yet">Events appear here as soon as a TWINS service starts, runs a scheduled job or recovers from a problem.</Empty>}>{(d) => (
        <Table caption="Operational events" rows={d.events} rowKey={(e) => e.id} columns={[
          { key: "t", header: "When", render: (e) => formatIst(e.at), sort: (e) => e.at },
          { key: "e", header: "What happened", render: (e) => <span><span className="strong">{eventText(e.eventType)}</span><br /><code className="faint xsmall">{e.eventType}</code></span>, sort: (e) => e.eventType },
          { key: "a", header: "By", render: (e) => `${actorText(e.actorType)}${e.actorId ? ` · ${short(e.actorId)}` : ""}` },
          { key: "d", header: "Detail", render: (e) => <span className="faint small">{e.metadata ? Object.entries(e.metadata).slice(0, 4).map(([k, v]) => `${k}: ${String(v)}`).join(" · ") : "—"}</span> },
        ]} />
      )}</Region>
    </Card>
  );
}

/* ── account ─────────────────────────────────────────────────────────────── */
function AccountKpis({ user }: { user: PublicUser }) {
  const p = useAccountProfile(), sys = useAdminSystem(), d = p.data, s = sys.data, rs = s?.runtimeState;
  const sw = rs && rs.available ? rs : null;
  return (
    <Summary label="Your account at a glance">
      <Fig href="#account-you" label="Your role" value={d ? (d.superAdmin ? "Platform owner" : "Administrator") : null} sub={d?.superAdmin ? "you also manage the other administrators" : "you look after your own traders"} missing={why(p)} tone="info" testId="kpi-account-role" />
      <Fig href="#account-you" label="E-mail" value={d ? (d.emailVerified ? "Verified" : "Not verified") : null} sub={user.email} missing={why(p)} tone={d ? (d.emailVerified ? "ok" : "warn") : "off"} />
      <Fig href="#account-you" label="Your Admin ID" value={d?.adminId ?? null} sub="your traders sign in with it" missing={d ? "This account has no Admin ID" : why(p)} tone="info" />
      <Fig href="/admin/operations?s=status" label="Safety switches" value={sw ? (sw.KILL_SWITCH_ACTIVE ? "Kill switch ON" : "Kill switch off") : null} sub={sw ? `trading ${sw.TRADING_ENABLED ? "on" : "off"} · signal intake ${sw.INTAKE_ENABLED ? "on" : "off"}` : undefined}
        missing={rs && !rs.available ? "The server could not read the switches" : why(sys)} tone={sw ? (sw.KILL_SWITCH_ACTIVE ? "bad" : sw.TRADING_ENABLED && sw.INTAKE_ENABLED ? "ok" : "warn") : "off"} testId="kpi-account-switches" />
      <Fig href="/admin/operations?s=status" label="Platform" value={s ? (s.status === "ok" ? "Running normally" : "Degraded") : null} sub={s ? (s.lastSuccessfulBackupAt ? `last backup ${formatIst(s.lastSuccessfulBackupAt)}` : "no successful backup reported") : undefined} missing={why(sys)} tone={s ? (s.status === "ok" ? "ok" : "warn") : "off"} />
    </Summary>
  );
}

function Account({ user }: { user: PublicUser }) {
  const p = useAccountProfile(), others = useSignOutOthers(), theme = useTheme(), [ask, setAsk] = useState(false);
  const send = () => others.mutate(undefined, { onSuccess: () => setAsk(false) });
  return (
    <div className="grid grid-2">
      <Card id="account-you" title="You">
        <Region q={p} what="your sign-in details">{(d) => (
          <div className="stack">
            <p className="muted small">Who you are to TWINS and how you sign in. Your Admin ID is what your traders type, together with their own Trader ID and Access Code.</p>
            <KeyValue rows={[
              ["Name", user.displayName ?? "—"],
              ["E-mail", <span key="e" className="row">{user.email}{d ? <Badge tone={d.emailVerified ? "ok" : "warn"}>{d.emailVerified ? "Verified" : "Not verified"}</Badge> : null}</span>],
              ...(d?.adminId ? [["Admin ID", <span key="a" className="row"><code>{d.adminId}</code><CopyButton value={d.adminId} label="your Admin ID" /></span>] as [string, ReactNode]] : []),
              ["Role", d?.superAdmin ? "Administrator (platform owner)" : "Administrator"],
              ["Status", <Badge key="s" tone={user.isActive ? "ok" : "warn"}>{user.isActive ? "Active" : "Inactive"}</Badge>],
              ["Signs in with", d?.signIn === "ACCESS_CODE" ? "Admin ID, Trader ID and Access Code" : "E-mail and password"],
            ]} />
            <p className="faint small">Traders sign in with your Admin ID, their Trader ID and their Access Code. Your password is never shown and cannot be read back.</p>
          </div>
        )}</Region>
      </Card>
      <div className="stack">
        <Card title="Sessions">
          <div className="stack">
            <p className="muted small">Signed in somewhere you no longer use? End every other session of your account; this one stays signed in.</p>
            <div><Button onClick={() => { others.reset(); setAsk(true); }}>Sign out everywhere else</Button></div>
            {others.data && <p role="status" className="small">{others.data.revoked === 0 ? "No other session was open." : `${others.data.revoked} other session${others.data.revoked === 1 ? "" : "s"} ended.`}</p>}
          </div>
          <Dialog open={ask} title="Sign out everywhere else?" onClose={() => !others.isPending && setAsk(false)}
            actions={<><Button onClick={() => setAsk(false)} disabled={others.isPending}>Cancel</Button><Button variant="danger" disabled={others.isPending} onClick={send}>{others.isPending ? "Signing out…" : "Sign out everywhere else"}</Button></>}>
            <p className="small">Every other browser and device signed in to your account is signed out. This one stays signed in.</p>
            {others.error && <p role="alert" className="error-text">{others.error instanceof ApiError && others.error.status === 429 ? "Too many attempts. Try again in a few minutes." : "The other sessions were not signed out. Nothing changed; try again."}</p>}
          </Dialog>
        </Card>
        <Card title="Password">
          <p className="muted small">Your password protects every trader you look after, so keep it to yourself.</p>
          <p className="small">Changing your password is not offered on this page. To set a new one, use <Link href="/forgot-password">password reset</Link>: a link goes to your e-mail address.</p>
        </Card>
        <Card title="Display">
          <p className="muted small">How TWINS looks on this screen. It changes nothing for anyone else.</p>
          <div className="row"><Switch checked={theme === "dark"} onChange={(v) => applyTheme(v ? "dark" : "light")} label="Dark theme" /><span>Dark theme</span></div>
          <p className="faint xsmall">Kept in this browser only.</p>
        </Card>
      </div>
    </div>
  );
}

/** The deeper tools, each a labelled link to its own page. */
function Tools({ user }: { user: PublicUser }) {
  const shown = TOOLS.filter((t) => mayOpen(user.role, t.path));
  if (shown.length === 0) return null;
  return (
    <Report title="Tools" note="Kept out of the daily menu. Each opens its own page." testId="settings-tools">
      <ul className="cs-needs" aria-label="Tools">{shown.map((t) => (
        <li key={t.path}><div className="cs-need-main"><div className="cs-need-title"><Link href={t.path}>{t.label}</Link></div><div className="cs-need-sub">{t.what}</div></div></li>
      ))}</ul>
    </Report>
  );
}
