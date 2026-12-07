"use client";
/**
 * ADMIN · Rules: what TWINS is allowed to do (paths /strategies, /admin/emergency-policy, /admin/management-policy; reached from Settings), each its own page.
 * The distribution record (`Distribution`, exported) is shown on Signals sent (/opportunities and its old address /admin/distribution, see Review.tsx):
 *  - /strategies: the playbooks with their versions (read-only; a row opens /strategies/[id]). Nothing here activates or retires a playbook.
 *  - /admin/distribution: which signal reached which trader and why another was withheld, the reassignment of a distributed signal (the database door decides) and its history.
 *  - /admin/emergency-policy: what happens to open paper positions when the kill switch is on or a loss halt is in force: the active version, its history, and a new version (owner only).
 *  - /admin/management-policy: what TWINS may do to an open paper position at a target's continuation review and on a thesis invalidation: same structure.
 * Every Rules page opens with the same key figures (RulesKpis: playbooks in use, sent and held back in the latest distribution records, the two policy versions), each opening its page;
 * the distribution reason codes are shown in plain words (DIST_REASON).
 * Every write is an existing hook, confirmed in a Dialog that lists exactly what changes; a policy write carries the version the administrator saw (expectedVersion), so a policy changed
 * elsewhere is never overwritten (the server answers 409). These are financial-risk settings: nothing is invented here, the server checks everything again. Paper only.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import type { PublicUser } from "@twins/api-contracts";
import { PLAYBOOK_PAGE_SIZE, usePlaybooks } from "@/api/strategyHooks";
import { useAccountProfile, useAdminDistributions, useAdminTraders } from "@/api/hooks";
import { useReassign, useReassignments } from "@/api/reassignHooks";
import { useApproveEmergencyPolicy, useEmergencyPolicy } from "@/api/emergencyPolicyHooks";
import { EMERGENCY_ACTION_CHOICES, EMERGENCY_MODE_CHOICES, type EmergencyActionT, type EmergencyPolicyT, type EmergencyModeT } from "@/api/emergencyPolicyTypes";
import { useApproveManagementPolicy, useManagementPolicy } from "@/api/managementPolicyHooks";
import { ON_INVALIDATION_CHOICES, ON_REVIEW_FAIL_CHOICES, ON_REVIEW_PASS_CHOICES, type ManagementPolicyT } from "@/api/managementPolicyTypes";
import type { AdminDistributionsT } from "@/api/traderTypes";
import { ApiError } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Badge, Button, Card, Chips, Dialog, Empty, KeyValue, Notice, Region, SelectField, Table, TextArea, TextField, type Tone } from "@/design/ui";
import { AreaTabs, ConsolePage, Fig, Summary } from "./console";
import { mayOpen, words } from "../shared/parts";

const SECTIONS = [{ path: "/strategies", label: "Playbooks" }, { path: "/admin/emergency-policy", label: "Emergency policy" }, { path: "/admin/management-policy", label: "Management policy" }];
const TITLES: Record<string, [string, string]> = {
  "/strategies": ["Playbooks", "The trading playbooks TWINS learns from, each with its versions and whether one is in use. Read-only."],
  "/admin/emergency-policy": ["Emergency policy", "What happens to open paper positions when the kill switch is on or a trader's loss limit stops trading."],
  "/admin/management-policy": ["Management policy", "What TWINS may do to an open paper position when a target is reached and when the reason for the trade no longer holds."],
};

/** Why a signal reached a trader or was held back, in plain words (the distribution step's reason codes). */
const DIST_REASON: Record<string, string> = {
  policy_allows: "The trader's settings allow it",
  default_all: "No settings for this trader: the platform default sends everything",
  default_none: "No settings for this trader: the platform default sends nothing",
  signals_disabled: "Signals are switched off for this trader",
  paper_not_allowed: "Paper trading is not allowed for this trader",
  source_not_allowed: "The trader's settings exclude this source",
  underlying_not_allowed: "The trader's settings exclude this instrument",
  risk_policy_above_trader_ceiling: "The trader's own risk settings are looser than your limit",
  capital_above_trader_ceiling: "The trader's declared capital is above your limit",
  admin_rejected: "Rejected in review",
  trader_not_active: "The trader's account is not active",
};
const distReason = (r: string): string => DIST_REASON[r] ?? words(r.toUpperCase());
const loadMiss = (q: { isLoading: boolean }): string => (q.isLoading ? "Loading…" : "Could not be read");

/** The Rules key figures, the same on every Rules page; each tile opens the page that explains it. Every figure is a count or a version the server sent. */
function RulesKpis() {
  const pb = usePlaybooks({ limit: PLAYBOOK_PAGE_SIZE, offset: 0 }), ds = useAdminDistributions({ limit: 50 }), em = useEmergencyPolicy(), mg = useManagementPolicy();
  const books = pb.data?.playbooks ?? null, dist = ds.data?.distributions ?? null;
  const active = books ? books.filter((b) => b.activeVersion !== null).length : null, sent = dist ? dist.filter((x) => x.outcome === "DISTRIBUTED").length : null, held = dist ? dist.length - (sent ?? 0) : null;
  const emTone: Tone = em.data ? (em.data.killSwitchActive === true ? "bad" : em.data.current ? "ok" : "warn") : "off";
  return (
    <Summary label="Rules at a glance">
      <Fig href="/strategies" label="Playbooks in use" value={active === null ? null : String(active)} missing={loadMiss(pb)} sub={books ? `of ${books.length}${books.length === PLAYBOOK_PAGE_SIZE ? "+" : ""} with an active version` : undefined} tone={active ? "ok" : "off"} testId="kpi-playbooks" />
      <Fig href="/opportunities" label="Sent to traders" value={sent === null ? null : String(sent)} missing={loadMiss(ds)} sub={dist ? `of the latest ${dist.length} records` : undefined} tone="ok" testId="kpi-sent" />
      <Fig href="/opportunities" label="Held back" value={held === null ? null : String(held)} missing={loadMiss(ds)} sub={dist ? `of the latest ${dist.length} records` : undefined} tone={held ? "warn" : "off"} testId="kpi-withheld" />
      <Fig href="/admin/emergency-policy" label="Emergency policy" value={em.data ? (em.data.current ? `Version ${em.data.current.version}` : null) : null}
        missing={em.data ? "None approved: nothing changes in an emergency" : loadMiss(em)} sub={em.data ? (em.data.killSwitchActive === true ? "kill switch is ON" : em.data.killSwitchActive === false ? "kill switch is off" : "kill switch state unknown") : undefined} tone={emTone} testId="kpi-emergency" />
      <Fig href="/admin/management-policy" label="Management policy" value={mg.data ? (mg.data.current ? `Version ${mg.data.current.version}` : null) : null}
        missing={mg.data ? "None approved: fixed rules only" : loadMiss(mg)} sub={mg.data?.current ? `approved ${formatIst(mg.data.current.approvedAt)}` : undefined} tone={mg.data ? (mg.data.current ? "ok" : "warn") : "off"} testId="kpi-management" />
    </Summary>
  );
}

/* ── plain words for a refusal ─────────────────────────────────────────────── */
const cap = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
function refusal(e: unknown): string {
  if (!(e instanceof ApiError)) return "That did not work. Reload to see the current state.";
  const why = e.reasons.length ? ` ${e.reasons.map((r) => cap(r.replace(/_/g, " "))).join(". ")}.` : "";
  switch (e.status) {
    case 400: case 422: return `The server refused the input.${why || ` ${cap(e.message)}.`} Nothing was changed.`;
    case 401: return "Your session has ended. Sign in again.";
    case 403: return `Not allowed for your account: ${e.message}. Nothing was changed.`;
    case 404: return "Not found. Nothing was changed.";
    case 409: return `This changed since you opened it, so nothing was written. Reload and try again.${why}`;
    case 429: return "Too many attempts in a short time. Wait a minute and try again.";
    case 503: return "The service is not available right now. Nothing was changed.";
    default: return `The request failed (${cap(e.message)}). Reload to see the current state.`;
  }
}
function Confirm({ title, children, confirm, variant = "primary", ok = true, pending, error, onConfirm, onClose }: { title: string; children: ReactNode; confirm: string; variant?: "primary" | "danger"; ok?: boolean; pending: boolean; error: unknown; onConfirm: () => void; onClose: () => void }) {
  return <Dialog open title={title} onClose={onClose} actions={<><Button onClick={onClose}>Back</Button><Button variant={variant} disabled={!ok || pending} onClick={onConfirm}>{pending ? "Working…" : confirm}</Button></>}><div className="stack">{children}{error ? <p role="alert" className="error-text">{refusal(error)}</p> : null}</div></Dialog>;
}
const Change = ({ from, to }: { from: string | null; to: string }) => (from === null ? <b>{to}</b> : from === to ? <span className="faint">{to} (unchanged)</span> : <span><span className="faint">{from}</span> → <b>{to}</b></span>);

export function RulesScreen({ user, path }: { user: PublicUser; path: string }) {
  const p = TITLES[path] ? path : "/strategies", [title, sub] = TITLES[p] ?? ["Rules", ""];
  return (
    <ConsolePage path={p} title={title} purpose={sub} meta={<Badge tone="info">Paper only</Badge>}
      tabs={<AreaTabs label="Rules sections" role={user.role} current={p} items={SECTIONS.map((x) => ({ href: x.path, label: x.label }))} />}>
      <RulesKpis />
      {p === "/admin/emergency-policy" ? <Emergency /> : p === "/admin/management-policy" ? <Management /> : <Playbooks />}
    </ConsolePage>
  );
}

/* ── playbooks ─────────────────────────────────────────────────────────────── */
function Playbooks() {
  const [offset, setOffset] = useState(0), q = usePlaybooks({ limit: PLAYBOOK_PAGE_SIZE, offset }), router = useRouter();
  return (
    <>
      <Notice title="Read-only.">Nothing on these pages activates, retires or rolls back a playbook.</Notice>
      <Card title="Playbooks" flush>
        <p className="card-body muted small">A playbook is a trading method TWINS learned, kept in numbered versions. At most one version is in use at a time. A row opens the playbook with its versions and drift.</p>
        <Region q={q} what="the playbooks" isEmpty={(d) => d.playbooks.length === 0 && offset === 0} empty={<Empty title="No playbook yet">Playbooks appear here once TWINS has built one from a source it studies, such as a Telegram channel.</Empty>}>{(d) => (<>
          <Table caption="Playbooks (a row opens the playbook)" rows={d.playbooks} rowKey={(b) => b.id} preview={null} onOpen={(b) => router.push(`/strategies/${b.id}`)} empty={<Empty title="No more playbooks" />} columns={[
            { key: "n", header: "Playbook", render: (b) => <span className="strong">{b.name}</span>, sort: (b) => b.name.toLowerCase() },
            { key: "s", header: "Source", render: (b) => words(b.sourceKind) },
            { key: "a", header: "In use", render: (b) => (b.activeVersion !== null ? <Badge tone="ok">Version {b.activeVersion} in use</Badge> : <Badge tone="off">Not in use</Badge>), sort: (b) => b.activeVersion },
            { key: "l", header: "Latest", num: true, render: (b) => (b.latestVersion !== null ? `v${b.latestVersion}` : "—") },
            { key: "v", header: "Versions", num: true, render: (b) => b.versions, sort: (b) => b.versions },
            { key: "c", header: "Created", render: (b) => formatIst(b.createdAt), sort: (b) => b.createdAt },
          ]} />
          {(offset > 0 || d.playbooks.length === PLAYBOOK_PAGE_SIZE) && <div className="row card-body">
            <Button size="sm" disabled={offset === 0} onClick={() => setOffset((o) => (o > PLAYBOOK_PAGE_SIZE ? o - PLAYBOOK_PAGE_SIZE : 0))}>Previous</Button>
            <Button size="sm" disabled={d.playbooks.length < PLAYBOOK_PAGE_SIZE} onClick={() => setOffset((o) => o + PLAYBOOK_PAGE_SIZE)}>Next</Button>
          </div>}
        </>)}</Region>
      </Card>
    </>
  );
}

/* ── distribution ──────────────────────────────────────────────────────────── */
type Dist = AdminDistributionsT["distributions"][number];
type Outcome = "all" | "DISTRIBUTED" | "WITHHELD";
export function Distribution({ role }: { role: PublicUser["role"] }) {
  const [o, setO] = useState<Outcome>("all"), q = useAdminDistributions({ limit: 50, outcome: o === "all" ? undefined : o }), tr = useAdminTraders(), rs = useReassignments(), [move, setMove] = useState<Dist | null>(null);
  const names = new Map((tr.data?.traders ?? []).map((t) => [t.id, t.displayName?.trim() || t.email])), who = (id: string) => names.get(id) ?? (tr.isError ? "Unknown (traders could not be read)" : "A trader who is not yours");
  const sig = (id: string) => (mayOpen(role, "/opportunities") ? <Link href={`/opportunities/${id}`}><code>{id.slice(0, 8)}</code></Link> : <code>{id.slice(0, 8)}</code>);
  const heldRows = (q.data?.distributions ?? []).filter((x) => x.outcome === "WITHHELD"), why = new Map<string, number>();
  for (const x of heldRows) why.set(x.reason, (why.get(x.reason) ?? 0) + 1);
  const whyRows = [...why.entries()].sort((a, b) => b[1] - a[1]);
  return (
    <>
      {whyRows.length > 0 && <Card title="Why signals were held back">
        <div className="stack">
          <p className="muted small">The reasons behind the held-back records shown below, most frequent first. Most are a trader&apos;s own settings; change those on the trader&apos;s page.</p>
          <ul className="list" aria-label="Reasons signals were held back">{whyRows.map(([r, n]) => (
            <li key={r}><div className="li-main"><div className="li-title">{distReason(r)}</div></div><div className="li-aside"><Badge tone={r === "admin_rejected" ? "bad" : "warn"}>{n} held back</Badge></div></li>
          ))}</ul>
        </div>
      </Card>}
      <Card title="What reached each trader" aside={<Chips label="Outcome" value={o} onChange={setO} items={[{ id: "all", label: "All" }, { id: "DISTRIBUTED", label: "Sent" }, { id: "WITHHELD", label: "Held back" }]} />} flush>
        <p className="card-body muted small">Every time TWINS offers a signal, it checks each trader&apos;s settings: the signal is either sent or held back, with the reason. A sent signal can be moved to another trader.</p>
        <Region q={q} what="the distribution record" isEmpty={(d) => d.distributions.length === 0} empty={<Empty title="Nothing recorded yet">Each signal sent to or held back from a trader appears here with the reason, once a reviewed signal is offered to your traders.</Empty>}>{(d) => (
          <Table caption="Distribution of signals to traders (latest 50)" rows={d.distributions} rowKey={(x) => x.id} columns={[
            { key: "t", header: "When", render: (x) => formatIst(x.createdAt), sort: (x) => x.createdAt },
            { key: "c", header: "Signal", render: (x) => sig(x.candidateId) },
            { key: "u", header: "Trader", render: (x) => <span className="strong">{who(x.userId)}</span>, sort: (x) => who(x.userId).toLowerCase() },
            { key: "o", header: "Outcome", render: (x) => <Badge tone={x.outcome === "DISTRIBUTED" ? "ok" : "warn"}>{x.outcome === "DISTRIBUTED" ? "Sent" : "Held back"}</Badge>, sort: (x) => x.outcome },
            { key: "r", header: "Why", render: (x) => <span className="small">{distReason(x.reason)}</span>, sort: (x) => x.reason },
            { key: "p", header: "Trader settings", render: (x) => (x.policyVersion !== null ? `Version ${x.policyVersion}` : <span className="faint">{x.reason.startsWith("default_") ? "Platform default" : "—"}</span>) },
            { key: "a", header: "", render: (x) => (x.outcome === "DISTRIBUTED" ? <Button size="sm" onClick={() => setMove(x)}>Reassign</Button> : null) },
          ]} />
        )}</Region>
      </Card>
      <Card title="Reassignments" flush>
        <p className="card-body muted small">Signals you moved from one trader to another, with the reason you gave. The database decides; a refused move changes nothing.</p>
        <Region q={rs} what="the reassignments" isEmpty={(d) => d.reassignments.length === 0} empty={<Empty title="No reassignment yet">Press Reassign on a sent signal above to move it to another of your traders.</Empty>}>{(d) => (
          <Table caption="Reassignments of distributed signals" rows={d.reassignments} rowKey={(x) => x.id} columns={[
            { key: "t", header: "When", render: (x) => formatIst(x.createdAt), sort: (x) => x.createdAt }, { key: "c", header: "Signal", render: (x) => sig(x.candidateId) },
            { key: "f", header: "From", render: (x) => who(x.fromUserId) }, { key: "to", header: "To", render: (x) => who(x.toUserId) },
            { key: "o", header: "Result", render: (x) => <Badge tone={x.outcome === "APPLIED" ? "ok" : "bad"} title={x.refusalCode ?? undefined}>{x.outcome === "APPLIED" ? "Moved" : `Refused${x.refusalCode ? `: ${words(x.refusalCode)}` : ""}`}</Badge> },
            { key: "d", header: "Decisions cancelled", num: true, render: (x) => x.cancelledDecisions }, { key: "r", header: "Reason", render: (x) => <span className="small">{x.reason}</span> },
          ]} />
        )}</Region>
      </Card>
      {move && <Reassign d={move} who={who} traders={(tr.data?.traders ?? []).filter((t) => t.isActive && t.id !== move.userId)} onClose={() => setMove(null)} />}
    </>
  );
}
function Reassign({ d, who, traders, onClose }: { d: Dist; who: (id: string) => string; traders: Array<{ id: string; displayName: string | null; email: string; traderId?: string | null }>; onClose: () => void }) {
  const m = useReassign(), [to, setTo] = useState(""), [reason, setReason] = useState(""), r = reason.trim(), ok = !!to && r.length >= 5 && r.length <= 300, close = () => { m.reset(); onClose(); };
  if (m.data) return <Dialog open title="Signal moved" onClose={close} actions={<Button variant="primary" onClick={close}>Done</Button>}><p>{m.data.cancelledDecisions} decision{m.data.cancelledDecisions === 1 ? "" : "s"} cancelled. {m.data.note}</p></Dialog>;
  return (
    <Confirm title="Reassign this signal?" confirm="Reassign" ok={ok} pending={m.isPending} error={m.error} onClose={close} onConfirm={() => m.mutate({ candidateId: d.candidateId, fromTraderId: d.userId, toTraderId: to, reason: r })}>
      <p>Signal <code>{d.candidateId.slice(0, 8)}</code> moves from <b>{who(d.userId)}</b> to <b>{to ? who(to) : "the trader you choose"}</b>. Any open decision {who(d.userId)} has on it is cancelled. The new trader receives it under their own permissions and limits; the server checks everything again and may refuse.</p>
      {traders.length === 0 ? <p className="muted small">No other active trader of yours can receive it.</p>
        : <SelectField id="re-to" label="Move to" value={to} onChange={(e) => setTo(e.target.value)} options={[{ value: "", label: "Choose a trader" }, ...traders.map((t) => ({ value: t.id, label: `${t.displayName?.trim() || t.email}${t.traderId ? ` (${t.traderId})` : ""}` }))]} />}
      <TextArea id="re-reason" label="Reason (5 to 300 characters, recorded)" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
    </Confirm>
  );
}

/* ── shared policy pieces ──────────────────────────────────────────────────── */
function OwnerOnly({ owner, loaded, children }: { owner: boolean; loaded: boolean; children: ReactNode }) {
  if (!loaded) return null;
  return owner ? <>{children}</> : <Card title="Approve a new version"><p className="muted">Only the platform owner approves a new version: it applies to every administrator&apos;s traders. Any administrator can read it.</p></Card>;
}
const ApprovedBy = ({ me }: { me: boolean }) => <>{me ? "You" : "Another administrator"}</>;
const NOTE_OK = (s: string) => s.trim().length >= 10 && s.trim().length <= 300;

/* ── emergency policy ──────────────────────────────────────────────────────── */
const MODE: Record<EmergencyModeT, string> = { KILL_SWITCH: "Kill switch on", DAILY_LOSS_HALT: "A trader's daily-loss halt", DRAWDOWN_HALT: "A trader's drawdown halt" };
const ACTION: Record<EmergencyActionT, string> = { LEAVE_PROTECTION: "Keep each position's own protection", TIGHTEN_TO_BREAKEVEN: "Tighten to break-even", CLOSE_ALL: "Close every open position" };
const actionLabel = (a: EmergencyActionT | null | undefined) => (a ? ACTION[a] : "Nothing is changed");

function Emergency() {
  const q = useEmergencyPolicy(), prof = useAccountProfile();
  return (
    <Region q={q} what="the emergency policy">{(d) => (<>
      {d.status === "POLICY_MISSING" ? <Notice tone="warn" title="No policy approved.">In an emergency nothing is changed: every position keeps its own protection, and the missing policy is alerted.</Notice> : null}
      {d.killSwitchActive === true ? <Notice tone="bad" title="The kill switch is on.">New risk is blocked. The policy below decides what happens to open paper positions.</Notice>
        : d.killSwitchActive === null ? <Notice tone="warn" title="Kill switch state unknown.">It could not be read just now.</Notice> : null}
      <Card title="In force" aside={d.current ? <Badge tone="ok">Version {d.current.version}</Badge> : <Badge tone="warn">None</Badge>} flush>
        <p className="card-body muted small">For each kind of emergency, what TWINS does to your traders&apos; open paper positions. It applies to every administrator&apos;s traders.</p>
        <Table caption="What happens in each emergency" rows={d.modes} rowKey={(m) => m.mode} preview={null} columns={[
          { key: "m", header: "When", render: (m) => <span><span className="strong">{MODE[m.mode]}</span><br /><span className="faint small">{d.modeMeaning[m.mode]}</span></span> },
          { key: "a", header: "Then", render: (m) => <span><span className="strong">{actionLabel(m.action)}</span>{m.action ? <><br /><span className="faint small">{d.actionMeaning[m.action]}</span></> : null}</span> },
        ]} />
        {d.current && <div className="card-body"><KeyValue rows={[["Approved", formatIst(d.current.approvedAt)], ["By", <ApprovedBy key="b" me={d.current.approvedByMe} />], ["Why", d.current.note]]} /></div>}
      </Card>
      {d.notes.length > 0 && <Card title="How it works" fold><p className="muted small">The server&apos;s own explanation of how this policy is applied.</p><ul className="bullets">{d.notes.map((n, i) => <li key={i}>{n}</li>)}</ul></Card>}
      <Card title="History" fold flush>
        <p className="card-body muted small">Every approved version, who approved it and why. The newest is the one in force.</p>
        <Table caption="Earlier versions of the emergency policy" rows={d.history} rowKey={(h) => String(h.version)} empty={<Empty title="No version yet">The platform owner approves the first version below; it then appears here.</Empty>} columns={[
          { key: "v", header: "Version", num: true, render: (h) => h.version, sort: (h) => h.version }, { key: "t", header: "Approved", render: (h) => formatIst(h.approvedAt), sort: (h) => h.approvedAt },
          { key: "b", header: "By", render: (h) => <ApprovedBy me={h.approvedByMe} /> },
          { key: "a", header: "Actions", render: (h) => <span className="small">{EMERGENCY_MODE_CHOICES.map((m) => `${MODE[m]}: ${ACTION[h.actions[m]]}`).join(" · ")}</span> },
          { key: "n", header: "Why", render: (h) => <span className="small">{h.note}</span> },
        ]} />
      </Card>
      <OwnerOnly owner={prof.data?.superAdmin === true} loaded={!!prof.data}><EmergencyEditor d={d} /></OwnerOnly>
    </>)}</Region>
  );
}
function EmergencyEditor({ d }: { d: EmergencyPolicyT }) {
  const m = useApproveEmergencyPolicy(), cur = d.current?.actions ?? null, [acts, setActs] = useState<Record<EmergencyModeT, EmergencyActionT | "">>(() => ({ KILL_SWITCH: cur?.KILL_SWITCH ?? "", DAILY_LOSS_HALT: cur?.DAILY_LOSS_HALT ?? "", DRAWDOWN_HALT: cur?.DRAWDOWN_HALT ?? "" }));
  const [note, setNote] = useState(""), [open, setOpen] = useState(false), chosen = EMERGENCY_MODE_CHOICES.every((k) => acts[k] !== ""), ok = chosen && NOTE_OK(note);
  const send = () => { if (!chosen) return; m.mutate({ actions: { KILL_SWITCH: acts.KILL_SWITCH as EmergencyActionT, DAILY_LOSS_HALT: acts.DAILY_LOSS_HALT as EmergencyActionT, DRAWDOWN_HALT: acts.DRAWDOWN_HALT as EmergencyActionT }, note: note.trim(), expectedVersion: d.current?.version ?? 0 }, { onSuccess: () => { setOpen(false); setNote(""); } }); };
  return (
    <Card title="Approve a new version" fold>
      <p className="muted small">Choose what happens in each emergency and say why. You review the change before it is saved; it then applies to every administrator&apos;s traders.</p>
      <form className="stack" aria-label="New emergency policy" onSubmit={(e) => { e.preventDefault(); if (ok) setOpen(true); }}>
        {EMERGENCY_MODE_CHOICES.map((k) => (
          <SelectField key={k} id={`em-${k}`} label={`When: ${MODE[k]}`} value={acts[k]} hint={acts[k] ? d.actionMeaning[acts[k] as EmergencyActionT] : d.modeMeaning[k]} onChange={(e) => setActs((a) => ({ ...a, [k]: e.target.value as EmergencyActionT | "" }))}
            options={[...(acts[k] === "" ? [{ value: "", label: "Choose what happens" }] : []), ...EMERGENCY_ACTION_CHOICES.map((a) => ({ value: a, label: ACTION[a] }))]} />
        ))}
        <TextArea id="em-note" label="Why (10 to 300 characters, kept with the version)" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
        {m.data && !m.error && <p role="status" className="small up">Version {m.data.policy.version} approved. It is now in force.</p>}
        <div><Button type="submit" variant="primary" disabled={!ok}>Review the change</Button></div>
      </form>
      {open && (
        <Confirm title="Approve this emergency policy?" confirm="Approve the new version" variant="danger" pending={m.isPending} error={m.error} onClose={() => setOpen(false)} onConfirm={send}>
          <p>It replaces {d.current ? `version ${d.current.version}` : "having no policy"} for every administrator&apos;s traders, and decides what happens to their open paper positions in an emergency.</p>
          <KeyValue rows={EMERGENCY_MODE_CHOICES.map((k) => [MODE[k], <Change key={k} from={cur ? ACTION[cur[k]] : "Nothing is changed"} to={acts[k] ? ACTION[acts[k] as EmergencyActionT] : "—"} />])} />
          <p className="faint small">Why: {note.trim()}</p>
        </Confirm>
      )}
    </Card>
  );
}

/* ── management policy ─────────────────────────────────────────────────────── */
type Rules = NonNullable<ManagementPolicyT["rules"]>;
type Pass = (typeof ON_REVIEW_PASS_CHOICES)[number];
type Fail = (typeof ON_REVIEW_FAIL_CHOICES)[number];
type Inval = (typeof ON_INVALIDATION_CHOICES)[number];
const PASS: Record<Pass, string> = { NONE: "Change nothing", BREAKEVEN: "Move the stop to break-even", LOCK_R: "Lock in part of the gain" };
const FAIL: Record<Fail, string> = { HOLD_UNDER_RULES: "Hold under the fixed rules", EXIT_REMAINING: "Exit what remains" };
const INVAL: Record<Inval, string> = { ALERT_ONLY: "Alert only", EXIT_REMAINING: "Exit what remains" };
const LOCKR = /^(0\.\d{1,2}|1(\.0{1,2})?)$/;
const passText = (r: Rules) => (r.onReviewPass === "LOCK_R" && r.lockR ? `${PASS.LOCK_R} (${r.lockR} R)` : PASS[r.onReviewPass]);
const minutesText = (n: number | null) => (n === null ? "Not set" : `${n} minute${n === 1 ? "" : "s"}`);
const ruleRows = (r: Rules): Array<[string, string]> => [["At a target's review, if the checks pass", passText(r)], ["At a target's review, if a check fails", FAIL[r.onReviewFail]], ["When the thesis is invalidated", INVAL[r.onInvalidation]], ["Time left needed to continue", minutesText(r.minMinutesLeft)]];

function Management() {
  const q = useManagementPolicy(), prof = useAccountProfile();
  return (
    <Region q={q} what="the management policy">{(d) => { const r = d.current?.rules ?? d.rules; return (<>
      {d.status === "FIXED_RULES_ONLY" && <Notice tone="warn" title="No policy approved.">Open positions are managed by the fixed rules only.</Notice>}
      <Card title="In force" aside={d.current ? <Badge tone="ok">Version {d.current.version}</Badge> : <Badge tone="warn">Fixed rules only</Badge>}>
        <div className="stack">
          <p className="muted small">What TWINS does to an open paper position when it reaches a target and when the reason for the trade no longer holds. It applies to every administrator&apos;s traders.</p>
          {r ? <KeyValue rows={ruleRows(r)} /> : <p className="muted">No rule beyond the fixed rules.</p>}
          {d.current && <KeyValue rows={[["Approved", formatIst(d.current.approvedAt)], ["By", <ApprovedBy key="b" me={d.current.approvedByMe} />], ["Why", d.current.note]]} />}
        </div>
      </Card>
      <Card title="How a review is decided" fold>
        <div className="stack">
          <p className="muted small">When a position reaches a target, TWINS runs these two checks; the policy above says what happens when they pass or fail.</p>
          <KeyValue rows={[["Thesis intact", d.meaning.checks.THESIS_INTACT], ["Time left", d.meaning.checks.TIME_LEFT]]} />
          {d.notes.length > 0 && <ul className="bullets">{d.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
        </div>
      </Card>
      <Card title="History" fold flush>
        <p className="card-body muted small">Every approved version, who approved it and why. The newest is the one in force.</p>
        <Table caption="Earlier versions of the management policy" rows={d.history} rowKey={(h) => String(h.version)} empty={<Empty title="No version yet">The platform owner approves the first version below; it then appears here.</Empty>} columns={[
          { key: "v", header: "Version", num: true, render: (h) => h.version, sort: (h) => h.version }, { key: "t", header: "Approved", render: (h) => formatIst(h.approvedAt), sort: (h) => h.approvedAt },
          { key: "b", header: "By", render: (h) => <ApprovedBy me={h.approvedByMe} /> },
          { key: "r", header: "Rules", render: (h) => <span className="small">{ruleRows(h.rules).map(([k, v]) => `${k}: ${v}`).join(" · ")}</span> },
          { key: "n", header: "Why", render: (h) => <span className="small">{h.note}</span> },
        ]} />
      </Card>
      <OwnerOnly owner={prof.data?.superAdmin === true} loaded={!!prof.data}><ManagementEditor d={d} current={r} /></OwnerOnly>
    </>); }}</Region>
  );
}
function ManagementEditor({ d, current }: { d: ManagementPolicyT; current: Rules | null }) {
  const m = useApproveManagementPolicy(), [pass, setPass] = useState<Pass>(current?.onReviewPass ?? "NONE"), [lockR, setLockR] = useState(current?.lockR ?? ""), [fail, setFail] = useState<Fail>(current?.onReviewFail ?? "HOLD_UNDER_RULES");
  const [inval, setInval] = useState<Inval>(current?.onInvalidation ?? "ALERT_ONLY"), [mins, setMins] = useState(current?.minMinutesLeft === null || current?.minMinutesLeft === undefined ? "" : String(current.minMinutesLeft)), [note, setNote] = useState(""), [open, setOpen] = useState(false);
  const okLock = pass !== "LOCK_R" || LOCKR.test(lockR), okMins = mins === "" || (/^\d{1,4}$/.test(mins) && Number(mins) >= 1 && Number(mins) <= 1440), ok = okLock && okMins && NOTE_OK(note);
  const next: Rules = { onReviewPass: pass, lockR: pass === "LOCK_R" ? lockR : null, onReviewFail: fail, onInvalidation: inval, minMinutesLeft: mins === "" ? null : Number(mins) };
  const before = current ? ruleRows(current) : null, after = ruleRows(next);
  return (
    <Card title="Approve a new version" fold>
      <p className="muted small">Choose each rule and say why. You review the change before it is saved; it then applies to every administrator&apos;s traders.</p>
      <form className="stack" aria-label="New management policy" onSubmit={(e) => { e.preventDefault(); if (ok) setOpen(true); }}>
        <SelectField id="mp-pass" label="At a target's review, if the checks pass" value={pass} hint={d.meaning.onReviewPass[pass]} onChange={(e) => setPass(e.target.value as Pass)} options={ON_REVIEW_PASS_CHOICES.map((v) => ({ value: v, label: PASS[v] }))} />
        {pass === "LOCK_R" && <TextField id="mp-lock" label="Gain to lock in (R, from 0.01 to 1)" inputMode="decimal" value={lockR} onChange={(e) => setLockR(e.target.value.trim())} error={lockR && !okLock ? "A value such as 0.5 or 1 (at most two decimals)." : null} />}
        <SelectField id="mp-fail" label="At a target's review, if a check fails" value={fail} hint={d.meaning.onReviewFail[fail]} onChange={(e) => setFail(e.target.value as Fail)} options={ON_REVIEW_FAIL_CHOICES.map((v) => ({ value: v, label: FAIL[v] }))} />
        <SelectField id="mp-inval" label="When the thesis is invalidated" value={inval} hint={d.meaning.onInvalidation[inval]} onChange={(e) => setInval(e.target.value as Inval)} options={ON_INVALIDATION_CHOICES.map((v) => ({ value: v, label: INVAL[v] }))} />
        <TextField id="mp-mins" label="Time left needed to continue (minutes, optional)" inputMode="numeric" value={mins} onChange={(e) => setMins(e.target.value.trim())} hint={d.meaning.checks.TIME_LEFT} error={okMins ? null : "A whole number from 1 to 1440."} />
        <TextArea id="mp-note" label="Why (10 to 300 characters, kept with the version)" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
        {m.data && !m.error && <p role="status" className="small up">Version {m.data.policy.version} approved. It is now in force.</p>}
        <div><Button type="submit" variant="primary" disabled={!ok}>Review the change</Button></div>
      </form>
      {open && (
        <Confirm title="Approve this management policy?" confirm="Approve the new version" variant="danger" pending={m.isPending} error={m.error} onClose={() => setOpen(false)}
          onConfirm={() => m.mutate({ rules: next, note: note.trim(), expectedVersion: d.current?.version ?? 0 }, { onSuccess: () => { setOpen(false); setNote(""); } })}>
          <p>It replaces {d.current ? `version ${d.current.version}` : "the fixed rules alone"} for every administrator&apos;s traders, and decides what TWINS does to their open paper positions.</p>
          <KeyValue rows={after.map(([k, v], i) => [k, <Change key={k} from={before ? before[i]?.[1] ?? null : "Fixed rules only"} to={v} />])} />
          <p className="faint small">Why: {note.trim()}</p>
        </Confirm>
      )}
    </Card>
  );
}
