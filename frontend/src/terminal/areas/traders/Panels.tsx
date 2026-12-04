"use client";
/**
 * The Traders tab's sections besides the trader table: account requests (approve, reject with a reason), create a trader (details → permissions and limits → review → result), groups
 * (one policy for many traders), administrators (platform owner only) and recent activity. Same hooks, bodies and wording as the classic Trader Management screen.
 */
import { useState, type FormEvent } from "react";
import { useAdministrators, useCreateGroup, useCreateTrader, useDecideRequest, useGroupMember, useInviteAdministrator, useRecentTraderActivity, useRevokeInvitation, useTraderGroups } from "@/api/hooks";
import type { AccountRequestT, AdministratorT, DeliveryT, InvitationT, RequestDecidedT, TraderCreatedT, TraderGroupT } from "@/api/traderTypes";
import { formatIst } from "@/lib/format";
import { Async, Badge, Button, Callout, DataTable, Drawer, EmptyState, KeyValue, type Tone } from "@/ds/components";
import { ActivityList, CopyId, Msg, OneTimeCode, PolicyEditor, PolicyFields, errText } from "./parts";
import { EndSessions } from "./TraderDrawer";
import { EMAIL, VALID_DAYS, VALIDITY, deliveryText, nameOf, policyBodyOf, policyFormOf, type PolicyForm, type Trader } from "./model";

/** The local outbox and "e-mail off", said plainly. Never called "sent". */
export function DeliveryNotice({ channel }: { channel: DeliveryT["channel"] | undefined }) {
  if (channel === "SMTP" || channel === undefined) return null;
  return channel === "LOCAL_OUTBOX"
    ? <div data-testid="delivery-outbox"><Callout tone="warn"><div><strong>Local outbox (development delivery).</strong> E-mail on this server goes to a local outbox, not to people&apos;s inboxes. Trader IDs and Access Codes are written to that outbox, and the operator of this computer reads them with: bash tools/local-persistent/twins-local.sh outbox. Configure SMTP to deliver e-mail.</div></Callout></div>
    : <div data-testid="delivery-none"><Callout tone="warn"><div><strong>E-mail off.</strong> E-mail is not configured, so a request cannot be approved and no trader can be created: the Trader ID and Access Code can only reach the trader by e-mail.</div></Callout></div>;
}

/** The outcome of the last decision, kept by the section (the decided row leaves the pending list at once). */
export type Decided = { who: string; kind: "TRADER" | "ADMIN"; r: RequestDecidedT };
export function DecidedNote({ d, onForget }: { d: Decided | null; onForget?: () => void }) {
  if (!d) return null;
  const code = d.kind === "TRADER" && d.r.status === "APPROVED" ? d.r.accessCode ?? null : null;
  return <>{code && onForget && <OneTimeCode code={code} who={d.who} onDone={onForget} />}<p role="status" className="ds-small" data-testid="request-decided"><strong>{d.who}:</strong> {d.r.status === "APPROVED" ? <>approved{d.r.traderId ? <> as <code className="ds-mono">{d.r.traderId}</code></> : d.r.adminId ? <> as <code className="ds-mono">{d.r.adminId}</code></> : null}. {deliveryText(d.r.delivery, d.kind === "TRADER" ? "the Trader ID and Access Code" : "the confirmation")}{d.kind === "TRADER" && d.r.delivery && !d.r.delivery.sent ? " Once e-mail works, open the trader and use New Access Code to send a new code." : ""}</> : <>Rejected. Nothing was created. {deliveryText(d.r.delivery, "the notice")}</>}</p></>;
}

/** D44: approve or reject one request. Rejecting asks for a short reason (kept in the audit trail and the request). */
function Decide({ r, channel, onDecided }: { r: AccountRequestT; channel: DeliveryT["channel"] | undefined; onDecided: (d: Decided) => void }) {
  const m = useDecideRequest(), [rejecting, setRejecting] = useState(false), [why, setWhy] = useState(""), who = r.displayName || r.email;
  const done = { onSuccess: (data: RequestDecidedT) => onDecided({ who, kind: r.kind, r: data }) };
  return (
    <div className="tr-stack-tight">
      {!rejecting ? (
        <span className="tr-row-center">
          <Button size="sm" variant="primary" disabled={m.isPending || (r.kind === "TRADER" && channel === "NONE")} aria-label={`Approve ${who}`} onClick={() => m.mutate({ id: r.id, kind: r.kind, approve: true }, done)}>Approve</Button>
          <Button size="sm" disabled={m.isPending} aria-label={`Reject ${who}`} onClick={() => setRejecting(true)}>Reject</Button>
        </span>
      ) : (
        <form className="tr-confirm" onSubmit={(e) => { e.preventDefault(); if (why.trim().length >= 3) m.mutate({ id: r.id, kind: r.kind, approve: false, reason: why.trim() }, done); }} aria-label={`Reject ${who}`}>
          <div className="ds-field"><label className="ds-label" htmlFor={`rj-${r.id}`}>Reason (kept in the audit trail)</label><input id={`rj-${r.id}`} className="ds-input" value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} /></div>
          <span className="tr-row-center"><Button type="submit" variant="danger" disabled={m.isPending || why.trim().length < 3}>Confirm reject</Button><Button onClick={() => setRejecting(false)} disabled={m.isPending}>Cancel</Button></span>
        </form>
      )}
      {m.error && <Msg ok={false}><strong>Not done.</strong> {errText(m.error, { not_pending: "This request was already decided.", email_taken: "An account already exists for that e-mail.", email_not_configured: "E-mail is not configured, so nothing was created." })}</Msg>}
    </div>
  );
}
export function RequestTable({ caption, rows, channel, decided, onDecided }: { caption: string; rows: AccountRequestT[]; channel: DeliveryT["channel"] | undefined; decided: boolean; onDecided?: (d: Decided) => void }) {
  return <DataTable caption={caption} rows={rows} rowKey={(r) => r.id} columns={[
    { key: "w", header: "Requested by", sort: (r) => (r.displayName || r.email).toLowerCase(), render: (r) => <><div className="ds-strong">{r.displayName || r.email}</div><div className="ds-xsmall ds-muted">{r.email}</div></> },
    { key: "t", header: "Requested", sort: (r) => r.createdAt, render: (r) => <span className="ds-small ds-muted">{formatIst(r.createdAt)}</span> },
    decided
      ? { key: "d", header: "Decision", render: (r) => <span className="tr-stack-tight"><Badge tone={r.status === "APPROVED" ? "ok" : "off"}>{r.status === "APPROVED" ? "approved" : r.status === "REJECTED" ? "rejected" : "expired"}</Badge>{r.decidedAt ? <span className="ds-xsmall ds-muted">{formatIst(r.decidedAt)}</span> : null}{r.reason ? <span className="ds-xsmall ds-muted">{r.reason}</span> : null}</span> }
      : { key: "a", header: "Decision", render: (r) => <Decide r={r} channel={channel} onDecided={onDecided ?? (() => undefined)} /> },
  ]} />;
}

// ── D51: create a trader (details → permissions and limits → review → result) ──
type Step = "details" | "policy" | "review" | "done";
export function CreateTrader({ open, onClose, channel, myAdminId, onOpenProfile }: { open: boolean; onClose: () => void; channel: DeliveryT["channel"] | undefined; myAdminId: string | null; onOpenProfile: (id: string) => void }) {
  const m = useCreateTrader();
  const [step, setStep] = useState<Step>("details"), [d, setD] = useState<{ name: string; email: string; active: boolean; validDays: number | null }>({ name: "", email: "", active: true, validDays: null }), [withPolicy, setWithPolicy] = useState(false), [pf, setPf] = useState<PolicyForm>(policyFormOf(null));
  const [problem, setProblem] = useState<string | null>(null), [created, setCreated] = useState<TraderCreatedT | null>(null);
  const reset = () => { setStep("details"); setD({ name: "", email: "", active: true, validDays: null }); setWithPolicy(false); setPf(policyFormOf(null)); setProblem(null); setCreated(null); m.reset(); };
  const close = () => { reset(); onClose(); };
  const detailsProblem = (): string | null => (d.name.trim().length < 1 || d.name.trim().length > 80 ? "Enter the trader's name (up to 80 characters)." : !EMAIL.test(d.email.trim()) ? "Enter a valid e-mail address: the Trader ID and Access Code are sent there." : null);
  const next = () => {
    setProblem(null);
    if (step === "details") { const p = detailsProblem(); if (p) { setProblem(p); return; } setStep("policy"); return; }
    if (step === "policy") { if (withPolicy) { const b = policyBodyOf(pf); if (typeof b === "string") { setProblem(b); return; } } setStep("review"); }
  };
  const create = () => {
    setProblem(null); const b = withPolicy ? policyBodyOf(pf) : null; if (typeof b === "string") { setProblem(b); setStep("policy"); return; }
    m.mutate({ email: d.email.trim(), displayName: d.name.trim(), active: d.active, ...(b ? { policy: b } : {}), ...(d.validDays ? { codeValidDays: d.validDays } : {}) }, { onSuccess: (r) => { setCreated(r); setStep("done"); } });
  };
  const noMail = channel === "NONE";
  const STEPS: Array<[Step, string]> = [["details", "Details"], ["policy", "Permissions and limits"], ["review", "Review"]];
  const footer = step === "done"
    ? <>{created && <Button variant="primary" onClick={() => { const id = created.id; close(); onOpenProfile(id); }}>Open trader</Button>}<Button onClick={reset}>Create another</Button></>
    : <>{step !== "details" && <Button onClick={() => { setProblem(null); setStep(step === "review" ? "policy" : "details"); }}>Back</Button>}{step === "review" ? <Button variant="primary" disabled={m.isPending || noMail} onClick={create}>{m.isPending ? "Creating…" : "Create trader"}</Button> : <Button variant="primary" onClick={next}>Continue</Button>}</>;
  return (
    <Drawer open={open} onClose={close} title={step === "done" ? "Trader created" : "Create trader"} footer={footer}>
      <div className="tr-stack" data-testid="create-trader">
        {step !== "done" && <ol className="tr-steps" aria-label="Steps">{STEPS.map(([s, t], i) => <li key={s} aria-current={s === step ? "step" : undefined}>{i + 1}. {t}</li>)}</ol>}
        {noMail && step !== "done" && <Callout tone="warn"><div><strong>E-mail off.</strong> E-mail is not configured on this server, so a trader cannot be created: the Access Code can only reach the trader by e-mail.</div></Callout>}
        {step === "details" && (
          <div className="tr-stack">
            <div className="ds-field"><label className="ds-label" htmlFor="ct-n">Trader name</label><input id="ct-n" className="ds-input" autoComplete="off" maxLength={80} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></div>
            <div className="ds-field"><label className="ds-label" htmlFor="ct-e">E-mail</label><input id="ct-e" className="ds-input" type="email" autoComplete="off" maxLength={254} value={d.email} onChange={(e) => setD({ ...d, email: e.target.value })} aria-describedby="ct-e-hint" /><span id="ct-e-hint" className="ds-hint">The Trader ID and the Access Code are e-mailed here. It cannot be changed later.</span></div>
            <fieldset className="tr-stack-tight"><legend className="ds-label">Initial status</legend>
              <label className="tr-check"><input type="radio" name="ct-s" checked={d.active} onChange={() => setD({ ...d, active: true })} /> Active: can sign in once they have the e-mail</label>
              <label className="tr-check"><input type="radio" name="ct-s" checked={!d.active} onChange={() => setD({ ...d, active: false })} /> Suspended: created, cannot sign in until you reactivate</label>
            </fieldset>
            <div className="ds-field"><label className="ds-label" htmlFor="ct-v">Access Code works</label><select id="ct-v" className="ds-select" value={d.validDays ?? ""} onChange={(e) => setD({ ...d, validDays: e.target.value ? Number(e.target.value) : null })}>{VALID_DAYS.map(([v, t]) => <option key={t} value={v ?? ""}>{t}</option>)}</select></div>
            <p className="ds-small ds-muted">Role: Trader (paper trading only). The trader belongs to you{myAdminId ? <> (Admin ID <code className="ds-mono">{myAdminId}</code>)</> : null}.</p>
          </div>
        )}
        {step === "policy" && (
          <div className="tr-stack">
            <label className="tr-check"><input type="checkbox" checked={withPolicy} onChange={(e) => setWithPolicy(e.target.checked)} /> Set permissions and limits now (otherwise the platform default applies; you can set them later)</label>
            {withPolicy && <PolicyFields f={pf} setF={setPf} idp="ct" />}
          </div>
        )}
        {step === "review" && (
          <div className="tr-stack" data-testid="create-review">
            <KeyValue rows={[["Name", d.name.trim()], ["E-mail", d.email.trim()], ["Initial status", d.active ? "Active" : "Suspended"], ["Permissions and limits", withPolicy ? "Set now (version 1)" : "Platform default"], ["Access Code works", VALID_DAYS.find(([v]) => v === d.validDays)?.[1] ?? "Until replaced"]]} />
            <p className="ds-small">Creating the trader generates a new Trader ID and a new Access Code. You see the Access Code <strong>once</strong>, on the next screen, with a copy button; TWINS keeps only its hash. It is also e-mailed to <strong>{d.email.trim()}</strong>{channel === "LOCAL_OUTBOX" ? <> — on this server that means the local outbox (development delivery), not their inbox</> : null}.</p>
          </div>
        )}
        {step === "done" && created && (
          <div className="tr-stack" data-testid="trader-created">
            <div className="tr-stack-tight" role="group" aria-label="New Trader ID"><span className="ds-label">Trader ID</span><CopyId label="the new Trader ID" value={created.traderId} testId="created-trader-id" /></div>
            {created.accessCode ? <OneTimeCode code={created.accessCode} who={d.name.trim() || "the trader"} expiresAt={created.expiresAt ?? null} onDone={() => setCreated({ ...created, accessCode: null })} /> : null}
            <KeyValue rows={[["Admin ID", <code key="a" className="ds-mono">{created.adminId}</code>], ["Trader ID", <code key="t" className="ds-mono">{created.traderId}</code>], ["Access Code", created.accessCode ? (created.delivery?.codeIncluded === false ? "shown above, once; give it to the trader yourself (it is never e-mailed)" : "shown above, once; also e-mailed") : (created.delivery?.codeIncluded === false ? "no longer shown (TWINS keeps only its hash)" : "no longer shown (TWINS keeps only its hash); e-mailed to the trader")], ["Status", created.isActive ? "Active" : "Suspended"]]} />
            <p role="status" className="ds-small">{created.note}</p>
            {created.delivery && !created.delivery.sent && <Callout tone="warn"><div><strong>Not delivered.</strong> The e-mail with the Access Code failed. Open the trader and use New Access Code once e-mail works.</div></Callout>}
          </div>
        )}
        {problem && <Msg ok={false}>{problem}</Msg>}
        {m.error && <Msg ok={false}><strong>Not created.</strong> {errText(m.error, { email_taken: "An account or an open request already exists for that e-mail.", email_not_configured: "E-mail is not configured, so nothing was created." })}</Msg>}
      </div>
    </Drawer>
  );
}

// ── D29: groups (one policy for many traders) ──
export function Groups({ traders }: { traders: Trader[] }) {
  const q = useTraderGroups(), c = useCreateGroup(), [name, setName] = useState(""), [policyFor, setPolicyFor] = useState<string | null>(null);
  const names = new Map(traders.map((t) => [t.id, nameOf(t)] as const)), sel = q.data?.groups.find((g) => g.id === policyFor) ?? null;
  return (
    <div className="tr-stack">
      <form className="tr-row" onSubmit={(e) => { e.preventDefault(); if (name.trim().length >= 2) c.mutate({ name: name.trim() }, { onSuccess: () => setName("") }); }} aria-label="New group">
        <div className="ds-field"><label className="ds-label" htmlFor="gr-n">New group</label><input id="gr-n" className="ds-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Options desk" /></div>
        <Button type="submit" disabled={c.isPending || name.trim().length < 2}>Create group</Button>
        {c.error && <span role="alert" className="ds-small ds-error-text">{errText(c.error, { name_taken: "That name is taken." })}</span>}
      </form>
      <Async q={q} isEmpty={(d) => d.groups.length === 0} empty={<EmptyState title="No group yet." />}>{(d) => (
        <ul className="tr-stack" aria-label="Groups">{d.groups.map((g) => <GroupCard key={g.id} g={g} traders={traders} names={names} onPolicy={() => setPolicyFor(g.id)} />)}</ul>
      )}</Async>
      {sel && <PolicyEditor key={sel.id} target={{ kind: "group", g: sel }} onDone={() => setPolicyFor(null)} />}
    </div>
  );
}
function GroupCard({ g, traders, names, onPolicy }: { g: TraderGroupT; traders: Trader[]; names: Map<string, string>; onPolicy: () => void }) {
  const m = useGroupMember(g.id), [pick, setPick] = useState(""), outside = traders.filter((t) => !g.members.includes(t.id));
  return (
    <li className="tr-card" data-testid="group-card">
      <div className="tr-row-center"><strong>{g.name}</strong><span className="ds-small ds-muted">{g.members.length} trader{g.members.length === 1 ? "" : "s"}</span></div>
      <ul className="tr-chips" aria-label={`Members of ${g.name}`}>{g.members.map((u) => <li key={u} className="tr-chip">{names.get(u) ?? "A trader"} <Button size="sm" variant="ghost" aria-label={`Remove ${names.get(u) ?? "trader"} from ${g.name}`} disabled={m.isPending} onClick={() => m.mutate({ memberId: u, add: false })}>×</Button></li>)}</ul>
      <div className="tr-row">
        <div className="ds-field"><label className="ds-label" htmlFor={`gm-${g.id}`}>Add a trader</label><select id={`gm-${g.id}`} className="ds-select" value={pick} onChange={(e) => setPick(e.target.value)}><option value="">Choose…</option>{outside.map((t) => <option key={t.id} value={t.id}>{nameOf(t)}</option>)}</select></div>
        <Button disabled={!pick || m.isPending} onClick={() => m.mutate({ memberId: pick, add: true }, { onSuccess: () => setPick("") })}>Add</Button>
        <Button onClick={onPolicy} disabled={g.members.length === 0}>Set policy for the group</Button>
      </div>
      {m.error && <Msg ok={false}>{errText(m.error)}</Msg>}
    </li>
  );
}

// ── D34/D45: administrators, for the platform owner only (the server answers 403 to anyone else, and this section is not shown to them) ──
function AuthorizeForm({ channel }: { channel: DeliveryT["channel"] | undefined }) {
  const m = useInviteAdministrator(), [f, setF] = useState({ email: "", name: "", hours: 168, send: false }), canMail = channel !== undefined && channel !== "NONE";
  const submit = (e: FormEvent) => { e.preventDefault(); m.mutate({ email: f.email.trim(), ...(f.name.trim() ? { displayName: f.name.trim() } : {}), expiresInHours: f.hours, sendEmail: f.send && canMail }, { onSuccess: () => setF({ email: "", name: "", hours: 168, send: false }) }); };
  return (
    <div className="tr-stack">
      <form className="tr-fieldset" onSubmit={submit} aria-label="Authorize an administrator" noValidate>
        <div className="ds-field"><label className="ds-label" htmlFor="ia-e">Email</label><input id="ia-e" className="ds-input" type="email" autoComplete="off" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
        <div className="ds-field"><label className="ds-label" htmlFor="ia-n">Name (optional)</label><input id="ia-n" className="ds-input" autoComplete="off" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div className="ds-field"><label className="ds-label" htmlFor="ia-h">Valid for</label><select id="ia-h" className="ds-select" value={f.hours} onChange={(e) => setF({ ...f, hours: Number(e.target.value) })}>{VALIDITY.map(([h, t]) => <option key={h} value={h}>{t}</option>)}</select></div>
        <label className="tr-check tr-fieldset-wide"><input type="checkbox" checked={f.send && canMail} disabled={!canMail} onChange={(e) => setF({ ...f, send: e.target.checked })} /> E-mail them a link to create the account{!canMail && <span className="ds-small ds-muted"> (e-mail is not configured on this server)</span>}</label>
        <div><Button type="submit" variant="primary" disabled={m.isPending}>Authorize this e-mail</Button></div>
      </form>
      {m.isSuccess && <p role="status" className="ds-small" data-testid="admin-authorized"><strong>{m.data.invitation.email}</strong> may now create an administrator account until {formatIst(m.data.invitation.expiresAt)}. {m.data.delivery ? deliveryText(m.data.delivery, "the link") : "Tell them to choose Create account, Administrator."}</p>}
      {m.error && <Msg ok={false}><strong>Not authorized.</strong> {errText(m.error, { email_taken: "An account or an open authorization already exists for that e-mail." })}</Msg>}
    </div>
  );
}
const INV_TONE: Record<InvitationT["status"], Tone> = { OPEN: "warn", ACCEPTED: "ok", REVOKED: "off", EXPIRED: "off", LOCKED: "off" };
const INV_TEXT: Record<InvitationT["status"], string> = { OPEN: "open", ACCEPTED: "used", REVOKED: "revoked", EXPIRED: "expired", LOCKED: "locked" };
export function Administrators({ requests }: { requests: AccountRequestT[] }) {
  const q = useAdministrators(), revoke = useRevokeInvitation(), pending = requests.filter((r) => r.kind === "ADMIN" && r.status === "PENDING_APPROVAL"), [decided, setDecided] = useState<Decided | null>(null);
  return (
    <Async q={q}>{(d) => (
      <div className="tr-stack">
        <h3 className="tr-section-title">Administrator requests <span className="ds-muted">{pending.length}</span></h3>
        <DecidedNote d={decided} />
        {pending.length === 0 ? <p className="ds-small ds-muted">No administrator request is waiting. People ask from Create account, Administrator; they confirm their e-mail first.</p> : <RequestTable caption="Administrator requests" rows={pending} channel={d.delivery} decided={false} onDecided={setDecided} />}
        <DataTable caption="Administrators" rows={d.administrators} rowKey={(a) => a.id} empty={<p className="ds-small ds-muted">No administrator listed.</p>} columns={[
          { key: "w", header: "Administrator", sort: (a: AdministratorT) => (a.displayName ?? a.email).toLowerCase(), render: (a: AdministratorT) => <><div className="ds-strong">{a.displayName ?? a.email}</div>{a.displayName && <div className="ds-xsmall ds-muted">{a.email}</div>}</> },
          { key: "i", header: "Admin ID", render: (a: AdministratorT) => (a.adminId ? <code className="ds-mono ds-xsmall">{a.adminId}</code> : <span className="ds-muted">—</span>) },
          { key: "r", header: "Role", render: (a: AdministratorT) => <Badge tone="info">{a.superAdmin ? "Platform owner" : "Administrator"}</Badge> },
          { key: "s", header: "Status", render: (a: AdministratorT) => <Badge tone={a.isActive ? "ok" : "off"}>{a.isActive ? "Active" : "Suspended"}</Badge> },
          { key: "a", header: "Actions", render: (a: AdministratorT) => (a.superAdmin ? <span className="ds-muted">—</span> : <EndSessions id={a.id} label={a.email} />) },
        ]} />
        <h3 className="tr-section-title">Authorize an administrator</h3>
        <p className="ds-small ds-muted">An authorized e-mail becomes an administrator as soon as the person creates the account and confirms the address; no approval step is needed. Without an authorization, their request waits for you above.</p>
        <AuthorizeForm channel={d.delivery} />
        {d.invitations.length > 0 && <DataTable caption="Administrator authorizations" rows={d.invitations} rowKey={(i) => i.id} columns={[
          { key: "e", header: "E-mail", render: (i: InvitationT) => <><div className="ds-strong">{i.displayName ?? i.email}</div>{i.displayName && <div className="ds-xsmall ds-muted">{i.email}</div>}</> },
          { key: "s", header: "Status", render: (i: InvitationT) => <Badge tone={INV_TONE[i.status]}>{INV_TEXT[i.status]}</Badge> },
          { key: "x", header: "Expires", render: (i: InvitationT) => <span className="ds-small ds-muted">{formatIst(i.expiresAt)}{i.emailSentAt ? " · e-mailed" : ""}</span> },
          { key: "a", header: "Actions", render: (i: InvitationT) => (i.status === "OPEN" ? <Button size="sm" disabled={revoke.isPending} aria-label={`Revoke the authorization for ${i.email}`} onClick={() => revoke.mutate(i.id)}>Revoke</Button> : <span className="ds-muted">—</span>) },
        ]} />}
        {revoke.error && <Msg ok={false}>{errText(revoke.error)}</Msg>}
      </div>
    )}</Async>
  );
}

export function RecentActivity() {
  const q = useRecentTraderActivity();
  return (
    <Async q={q} isEmpty={(d) => d.events.length === 0} empty={<EmptyState title="Nothing has happened to your traders yet." />}>{(d) => {
      const onboarding = d.events.filter((e) => e.type.startsWith("trader.request_") || e.type === "trader.created_by_admin"), codes = d.events.filter((e) => e.type.startsWith("trader.access_code_") || e.type === "auth.active_changed" || e.type === "trader.profile_updated");
      return (
        <div className="ds-grid ds-grid-2">
          <div><h3 className="tr-section-title">Onboarding</h3>{onboarding.length ? <ActivityList events={onboarding} label="Recent onboarding activity" withName /> : <p className="ds-small ds-muted">No request or creation yet.</p>}</div>
          <div><h3 className="tr-section-title">Access Codes and account changes</h3>{codes.length ? <ActivityList events={codes} label="Recent Access Code activity" withName /> : <p className="ds-small ds-muted">No Access Code or account change yet.</p>}</div>
        </div>
      );
    }}</Async>
  );
}
