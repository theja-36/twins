"use client";
import { MasterDetail, RSection } from "@/ui/reference";
import { useEffect, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAccountProfile, useAccountRequests, useAdministrators, useAdminTraders, useTraderPortfolio, useCreateGroup, useCreateTrader, useDecideRequest, useDisableTrader, useGroupMember, useGroupPolicy, useInviteAdministrator, useRecentTraderActivity, useReissueAccessCode, useRenameTrader, useRevokeAccessCode, useRevokeInvitation, useRevokeSessions, useSetTraderActive, useSetTraderPolicy, useTraderActivity, useTraderGroups } from "@/api/hooks";
import type { AccountRequestT, AdministratorT, AdminTradersT, DeliveryT, InvitationT, RequestDecidedT, TraderActivityT, TraderCreatedT, TraderGroupT, TraderPolicyBodyT } from "@/api/traderTypes";
import { ApiError, deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Button, PageHead } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { Dialog } from "@/ui/dialog";
import { useToast } from "@/ui/toast";
import { Facts, StepTrack, Timeline, byDay, timeOf, type StepState } from "@/ui/workstation";
import { MetricStrip } from "@/ui/trading";
import { LoadedAt } from "@/components/desk/parts";

/**
 * Trader Management (administrators; D27-D29, D34, D39, D42-D45, D51). An administrator sees and manages ONLY their own traders: the requests addressed to their Admin ID, the traders they
 * created or approved, each trader's Access Code (issue with an optional expiry, replace, revoke: a new code is shown ONCE to the issuing administrator and e-mailed to the trader; the server keeps only its hash, D52), the account state (active, suspended, disabled),
 * the trader's name, what each trader may receive and risk, and the audit history of each. The platform owner also decides administrator requests and sees every administrator. Every
 * action is checked again by the server and the database doors (ownership, an active administrator, audited). A ceiling never changes a trader's own capital or decisions.
 */
type Trader = AdminTradersT["traders"][number];
type CodeState = "ACTIVE" | "EXPIRED" | "REVOKED" | "NONE";
type Status = "ACTIVE" | "SUSPENDED" | "DISABLED";
const FIELD: Record<string, string> = { signalsEnabled: "Receives signals", sources: "Origins", underlyings: "Instruments", maxRiskPct: "Most risk per trade", maxDailyLoss: "Most loss in a day", maxLots: "Most lots per trade", maxCapital: "Capital ceiling", paperAllowed: "Paper trading", note: "Note", email: "Email", expiresInHours: "Valid for", displayName: "Name", reason: "Reason", active: "Initial status" };
const reasonText = (r: string): string => { const [f, c] = r.split(":"); return f && FIELD[f] ? `${FIELD[f]}: ${c === "INVALID" ? "not valid" : (c ?? "").toLowerCase()}` : r.replaceAll("_", " "); };
const receives = (t: Trader): string => { const p = t.policy; if (!p) return "Platform default"; if (!p.signalsEnabled) return "Paused"; if (!p.paperAllowed) return "Paper trading off"; return [p.sources ? p.sources.map((s) => (s === "TELEGRAM" ? "Telegram" : "Independent")).join(" + ") : "All origins", p.underlyings ? p.underlyings.join(", ") : "all instruments"].join(" · "); };
const rupees = (v: number): string => `₹${v.toLocaleString("en-IN")}`;
const limits = (t: Trader): string => { const p = t.policy; if (!p) return "—"; const x = [p.maxCapital != null ? `capital ≤ ${rupees(p.maxCapital)}` : null, p.maxRiskPct !== null ? `${p.maxRiskPct}% a trade` : null, p.maxDailyLoss !== null ? `${rupees(p.maxDailyLoss)} a day` : null, p.maxLots !== null ? `${p.maxLots} lots` : null].filter(Boolean); return x.length ? x.join(" · ") : "No ceiling"; };
const VALIDITY: Array<[number, string]> = [[24, "1 day"], [72, "3 days"], [168, "7 days"], [336, "14 days"], [720, "30 days"]];
const nameOf = (t: Trader): string => t.displayName ?? t.email;
/** The code state as the server reports it; an older server without the field: a held code is ACTIVE, otherwise NONE. */
const codeOf = (t: Trader): CodeState => t.accessCodeState ?? (t.accessCodeIssuedAt ? "ACTIVE" : "NONE");
/** Disabled = suspended AND no working Access Code (re-enabling needs Reactivate and a new code). Suspended = inactive with the code kept. Both are real account states, not labels. */
const statusOf = (t: Trader): Status => (t.isActive ? "ACTIVE" : codeOf(t) === "ACTIVE" ? "SUSPENDED" : "DISABLED");
const STATUS_TEXT: Record<Status, string> = { ACTIVE: "Active", SUSPENDED: "Suspended", DISABLED: "Disabled" };
const STATUS_TONE: Record<Status, string> = { ACTIVE: "b-ok", SUSPENDED: "b-warn", DISABLED: "b-na" };
const CODE_TEXT: Record<CodeState, string> = { ACTIVE: "Access Code active", EXPIRED: "Access Code expired", REVOKED: "Access Code revoked", NONE: "No Access Code yet" };
/** D52: how long a new Access Code works. "Until replaced" is the default (a standing credential, D43). */
const VALID_DAYS: Array<[number | null, string]> = [[null, "Until replaced"], [7, "7 days"], [30, "30 days"], [90, "90 days"]];
const canSignIn = (t: Trader): boolean => t.isActive && codeOf(t) === "ACTIVE";

/** How a message left the server, in words that never claim a delivery that did not happen (a local outbox is a file on this server, not the person's inbox). */
export function deliveryText(d: DeliveryT | null | undefined, what: string): string {
  if (!d) return "No e-mail was sent.";
  if (!d.sent && d.queued) return `The mail server did not answer yet: the e-mail with ${what} is queued and retried automatically for a few minutes.`;
  if (!d.sent) return `Sending the e-mail with ${what} FAILED: nothing reached the person.`;
  return d.channel === "SMTP" ? `The e-mail with ${what} was handed to the mail server.` : `The e-mail with ${what} was written to this server's local outbox only: it has NOT reached the person's inbox. Configure SMTP to deliver e-mail.`;
}
/** The local outbox, said plainly: it is local development delivery (a file on this computer), read by the operator in Terminal. Never called "sent". */
function DeliveryNotice({ channel }: { channel: DeliveryT["channel"] | undefined }) {
  if (channel === "SMTP" || channel === undefined) return null;
  return channel === "LOCAL_OUTBOX"
    ? <div data-testid="delivery-outbox"><Banner tone="warn" label="Local outbox (development delivery)">E-mail on this server goes to a local outbox, not to people's inboxes. Trader IDs and Access Codes are written to that outbox, and the operator of this computer reads them with: bash tools/local-persistent/twins-local.sh outbox. Configure SMTP to deliver e-mail.</Banner></div>
    : <div data-testid="delivery-none"><Banner tone="warn" label="E-mail off">E-mail is not configured, so a request cannot be approved and no trader can be created: the Trader ID and Access Code can only reach the trader by e-mail.</Banner></div>;
}
function CopyId({ label, value, testId }: { label: string; value: string; testId?: string }) {
  const [copied, setCopied] = useState(false);
  return <span className="cluster"><code className="auth-secret" data-testid={testId}>{value}</code><Button aria-label={`Copy ${label}`} onClick={() => { void navigator.clipboard?.writeText(value).then(() => setCopied(true)); }}>{copied ? "Copied" : "Copy"}</Button></span>;
}

/**
 * D52 (owner directive of 25 Nov 2026): a new Access Code, shown ONCE to the administrator who issued it. It exists only in this component's memory: never in storage, never in the address,
 * never logged; the server keeps only its hash. "Done" forgets it for good (a new code is the only way to get another).
 */
export function OneTimeCode({ code, who, expiresAt, onDone }: { code: string; who: string; expiresAt?: string | null; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="tm-onetime" role="group" aria-label={`New Access Code for ${who}, shown once`} data-testid="one-time-code">
      <div className="cluster base"><b>Access Code for {who}</b><span className="badge b-warn">shown once</span></div>
      <div className="cluster"><code className="tm-code" data-testid="one-time-code-value">{code}</code>
        <Button variant="primary" aria-label={`Copy the Access Code for ${who}`} onClick={() => { void navigator.clipboard?.writeText(code).then(() => setCopied(true)); }}>{copied ? "Copied" : "Copy"}</Button></div>
      <p className="xs m-0">Give it to {who} yourself, privately. TWINS keeps only its hash: once you press Done, nobody can see this code again. {expiresAt ? `It works until ${formatIst(expiresAt)}.` : "It works until you replace or revoke it."}</p>
      <div><Button onClick={onDone}>Done, I have given it to them</Button></div>
    </div>
  );
}

/** The outcome of the last decision, kept by the section (the decided row leaves the pending list at once, so the result must not live in the row). */
type Decided = { who: string; kind: "TRADER" | "ADMIN"; r: RequestDecidedT };
function DecidedNote({ d, onForget }: { d: Decided | null; onForget?: () => void }) {
  if (!d) return null;
  const code = d.kind === "TRADER" && d.r.status === "APPROVED" ? d.r.accessCode ?? null : null;
  return <>{code && onForget && <OneTimeCode code={code} who={d.who} onDone={onForget} />}<p role="status" className="small m-0" data-testid="request-decided"><b>{d.who}:</b> {d.r.status === "APPROVED" ? <>approved{d.r.traderId ? <> as <code className="mono">{d.r.traderId}</code></> : d.r.adminId ? <> as <code className="mono">{d.r.adminId}</code></> : null}. {deliveryText(d.r.delivery, d.kind === "TRADER" ? "the Trader ID and Access Code" : "the confirmation")}{d.kind === "TRADER" && d.r.delivery && !d.r.delivery.sent ? " Once e-mail works, open the trader and use New Access Code to send a new code." : ""}</> : <>Rejected. Nothing was created. {deliveryText(d.r.delivery, "the notice")}</>}</p></>;
}
/** D44: approve or reject one request. Rejecting asks for a short reason (kept in the audit trail and the request). */
function Decide({ r, channel, onDecided }: { r: AccountRequestT; channel: DeliveryT["channel"] | undefined; onDecided: (d: Decided) => void }) {
  const m = useDecideRequest(), [rejecting, setRejecting] = useState(false), [why, setWhy] = useState(""), err = m.error instanceof ApiError ? m.error : null, who = r.displayName || r.email;
  const done = { onSuccess: (data: RequestDecidedT) => onDecided({ who, kind: r.kind, r: data }) };
  return (
    <span className="vstack tight">
      {!rejecting ? (
        <span className="cluster">
          <Button variant="primary" disabled={m.isPending || (r.kind === "TRADER" && channel === "NONE")} aria-label={`Approve ${who}`} onClick={() => m.mutate({ id: r.id, kind: r.kind, approve: true }, done)}>Approve</Button>
          <Button disabled={m.isPending} aria-label={`Reject ${who}`} onClick={() => setRejecting(true)}>Reject</Button>
        </span>
      ) : (
        <form className="cluster end" onSubmit={(e) => { e.preventDefault(); if (why.trim().length >= 3) m.mutate({ id: r.id, kind: r.kind, approve: false, reason: why.trim() }, done); }} aria-label={`Reject ${who}`}>
          <div className="field"><label htmlFor={`rj-${r.id}`}>Reason (kept in the audit trail)</label><input id={`rj-${r.id}`} className="input" value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} /></div>
          <Button type="submit" variant="danger" disabled={m.isPending || why.trim().length < 3}>Confirm reject</Button><Button onClick={() => setRejecting(false)}>Cancel</Button>
        </form>
      )}
      {err && <span role="alert" className="small"><b>Not done.</b> {err.reasons.includes("not_pending") ? "This request was already decided." : err.reasons.includes("email_taken") ? "An account already exists for that e-mail." : err.reasons.includes("email_not_configured") ? "E-mail is not configured, so nothing was created." : err.message}</span>}
    </span>
  );
}
function RequestTable({ caption, rows, channel, decided, onDecided }: { caption: string; rows: AccountRequestT[]; channel: DeliveryT["channel"] | undefined; decided: boolean; onDecided?: (d: Decided) => void }) {
  return <DataTable caption={caption} rows={rows} rowKey={(r) => r.id} columns={[
    { key: "w", header: "Requested by", sortValue: (r: AccountRequestT) => (r.displayName || r.email).toLowerCase(), render: (r: AccountRequestT) => <><b>{r.displayName || r.email}</b><span className="xs muted block">{r.email}</span></> },
    { key: "t", header: "Requested", hideOnMobile: true, sortValue: (r: AccountRequestT) => r.createdAt, render: (r: AccountRequestT) => <span className="xs muted">{formatIst(r.createdAt)}</span> },
    decided ? { key: "d", header: "Decision", render: (r: AccountRequestT) => <span className="small"><span className={`badge ${r.status === "APPROVED" ? "b-ok" : "b-na"}`}>{r.status === "APPROVED" ? "approved" : r.status === "REJECTED" ? "rejected" : "expired"}</span>{r.decidedAt ? <span className="xs muted"> {formatIst(r.decidedAt)}</span> : null}{r.reason ? <span className="xs muted block">{r.reason}</span> : null}</span> }
      : { key: "a", header: "Decision", render: (r: AccountRequestT) => <Decide r={r} channel={channel} onDecided={onDecided ?? (() => undefined)} /> },
  ]} />;
}

// ── permissions and limits: one form model for a trader, a group and a new trader ───────────────────────────────────────────────────────────────────────────────────────────────────
type PolicyForm = { signals: boolean; tg: boolean; ind: boolean; under: string; cap: string; risk: string; loss: string; lots: string; paper: boolean; note: string };
const policyFormOf = (p: Trader["policy"] | null): PolicyForm => ({ signals: p?.signalsEnabled ?? true, tg: !p?.sources || p.sources.includes("TELEGRAM"), ind: !p?.sources || p.sources.includes("INDEPENDENT"), under: p?.underlyings?.join(", ") ?? "", cap: p?.maxCapital?.toString() ?? "", risk: p?.maxRiskPct?.toString() ?? "", loss: p?.maxDailyLoss?.toString() ?? "", lots: p?.maxLots?.toString() ?? "", paper: p?.paperAllowed ?? true, note: "" });
const DEC = /^\d{1,12}(\.\d{1,6})?$/;
/** Shape checks only (the server and the door decide): a body, or the first problem in words. Values stay the strings the administrator typed; nothing is calculated here. */
function policyBodyOf(f: PolicyForm): TraderPolicyBodyT | string {
  if (!f.tg && !f.ind) return "Choose at least one origin.";
  const under = f.under.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean), lots = f.lots.trim() === "" ? null : Number(f.lots.trim());
  if (lots !== null && !(Number.isInteger(lots) && lots >= 1)) return "Most lots per trade must be a whole number above zero, or empty.";
  for (const [v, what] of [[f.cap, "Capital ceiling"], [f.risk, "Most risk per trade"], [f.loss, "Most loss in a day"]] as const) if (v.trim() && !DEC.test(v.trim())) return `${what} must be a number (digits and one decimal point), or empty.`;
  if (f.note.trim().length < 3) return "Add a short note saying why (it is kept with the policy).";
  return { signalsEnabled: f.signals, sources: f.tg && f.ind ? null : f.tg ? ["TELEGRAM"] : ["INDEPENDENT"], underlyings: under.length ? under : null, maxRiskPct: f.risk.trim() || null, maxDailyLoss: f.loss.trim() || null, maxLots: lots, paperAllowed: f.paper, note: f.note.trim(), maxCapital: f.cap.trim() || null };
}
function PolicyFields({ f, setF, idp }: { f: PolicyForm; setF: (f: PolicyForm) => void; idp: string }) {
  const box = (k: "signals" | "tg" | "ind" | "paper", text: string) => <label className="cluster small"><input type="checkbox" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /> {text}</label>;
  const num = (id: string, k: "cap" | "risk" | "loss" | "lots", label: string, mode: "decimal" | "numeric") => <div className="field"><label htmlFor={id}>{label}</label><input id={id} className="input" inputMode={mode} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></div>;
  return (
    <>
      <fieldset className="grid g3"><legend className="xs muted">Permissions</legend><div className="cluster wide">{box("signals", "Receives signals")}{box("paper", "Paper trading allowed")}{box("tg", "Telegram signals")}{box("ind", "Independent signals")}</div>
        <div className="field"><label htmlFor={`${idp}-u`}>Instruments (empty: all)</label><input id={`${idp}-u`} className="input" value={f.under} onChange={(e) => setF({ ...f, under: e.target.value })} placeholder="NIFTY, BANKNIFTY" /></div></fieldset>
      <fieldset className="grid g3"><legend className="xs muted">Personal limits (ceilings on the trader's own figures)</legend>
        {num(`${idp}-c`, "cap", "Capital ceiling (₹)", "decimal")}{num(`${idp}-r`, "risk", "Most risk per trade (%)", "decimal")}{num(`${idp}-l`, "loss", "Most loss in a day (₹)", "decimal")}{num(`${idp}-n`, "lots", "Most lots per trade", "numeric")}</fieldset>
      <div className="field"><label htmlFor={`${idp}-w`}>Why (kept with the policy)</label><input id={`${idp}-w`} className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
      <p className="xs muted m-0">A ceiling caps the trader's own capital and risk settings: while theirs are above it, nothing is sent to them until they lower them. Empty means no ceiling. Sizing always uses the trader's own figures.</p>
    </>
  );
}
type Target = { kind: "trader"; t: Trader } | { kind: "group"; g: TraderGroupT };
function PolicyEditor({ target, onDone }: { target: Target; onDone: () => void }) {
  const t = target.kind === "trader" ? target.t : null, p = t?.policy ?? null, one = useSetTraderPolicy(target.kind === "trader" ? target.t.id : ""), all = useGroupPolicy(target.kind === "group" ? target.g.id : ""), m = target.kind === "trader" ? one : all;
  const who = target.kind === "trader" ? nameOf(target.t) : `everyone in ${target.g.name}`;
  const [f, setF] = useState<PolicyForm>(policyFormOf(p)), [problem, setProblem] = useState<string | null>(null);
  const submit = (e: FormEvent) => { e.preventDefault(); setProblem(null); const b = policyBodyOf(f); if (typeof b === "string") { setProblem(b); return; } m.mutate(b); };
  const err = m.error instanceof ApiError ? m.error : null;
  return (
    <form className="panel flat grid" onSubmit={submit} aria-label={`Permissions and limits for ${who}`} data-testid="policy-editor" noValidate>
      <h3 className="small m-0">Permissions and limits for {who}{p ? <span className="muted"> · now version {p.version}</span> : null}</h3>
      <PolicyFields f={f} setF={setF} idp={target.kind === "trader" ? "tp" : "gp"} />
      <div className="cluster"><Button type="submit" variant="primary" disabled={m.isPending}>Save</Button><Button onClick={onDone}>Close</Button></div>
      {problem && <p role="alert" className="small m-0">{problem}</p>}
      {m.isSuccess && <p role="status" className="small m-0" data-testid="policy-saved">{"version" in m.data ? `Saved as version ${m.data.version}.` : `Saved for ${m.data.applied.length} trader${m.data.applied.length === 1 ? "" : "s"}.`} It applies from the next evaluation cycle.</p>}
      {err && <div role="alert" className="small"><b>Not saved.</b> {err.reasons.length ? err.reasons.map(reasonText).join("; ") : err.message}</div>}
    </form>
  );
}

// ── D51: create a trader (details → permissions and limits → review → result) ────────────────────────────────────────────────────────────────────────────────────────────────────────
const EMAIL = /^[^@\s]{1,64}@[^@\s]{1,189}\.[^@\s]{1,63}$/;
type Step = "details" | "policy" | "review" | "done";
function CreateTraderDialog({ open, onClose, channel, myAdminId, onOpenProfile }: { open: boolean; onClose: () => void; channel: DeliveryT["channel"] | undefined; myAdminId: string | null; onOpenProfile: (id: string, active: boolean) => void }) {
  const m = useCreateTrader(), { push } = useToast();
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
    m.mutate({ email: d.email.trim(), displayName: d.name.trim(), active: d.active, ...(b ? { policy: b } : {}), ...(d.validDays ? { codeValidDays: d.validDays } : {}) }, { onSuccess: (r) => { setCreated(r); setStep("done"); push({ tone: "info", text: `Trader ${d.name.trim()} created as ${r.traderId}.` }); } });
  };
  const err = m.error instanceof ApiError ? m.error : null, noMail = channel === "NONE";
  const STEPS: Array<[Step, string]> = [["details", "Details"], ["policy", "Permissions and limits"], ["review", "Review"]];
  const actions = step === "done" ? <>{created && <Button variant="primary" onClick={() => { const id = created.id, active = created.isActive; close(); onOpenProfile(id, active); }}>Open trader</Button>}<Button onClick={reset}>Create another</Button></>
    : <>{step !== "details" && <Button onClick={() => { setProblem(null); setStep(step === "review" ? "policy" : "details"); }}>Back</Button>}{step === "review" ? <Button variant="primary" disabled={m.isPending || noMail} onClick={create}>{m.isPending ? "Creating…" : "Create trader"}</Button> : <Button variant="primary" onClick={next}>Continue</Button>}</>;
  return (
    <Dialog open={open} onClose={close} title={step === "done" ? "Trader created" : "Create trader"} actions={actions}>
      <div className="vstack g14 tm-create" data-testid="create-trader">
        {step !== "done" && <ol className="tm-steps" aria-label="Steps">{STEPS.map(([s, t], i) => <li key={s} aria-current={s === step ? "step" : undefined} className={s === step ? "on" : ""}><span className="num">{i + 1}</span> {t}</li>)}</ol>}
        {noMail && step !== "done" && <Banner tone="warn" label="E-mail off">E-mail is not configured on this server, so a trader cannot be created: the Access Code can only reach the trader by e-mail.</Banner>}
        {step === "details" && (
          <div className="vstack g14">
            <div className="field"><label htmlFor="ct-n">Trader name</label><input id="ct-n" className="input" autoComplete="off" maxLength={80} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></div>
            <div className="field"><label htmlFor="ct-e">E-mail</label><input id="ct-e" className="input" type="email" autoComplete="off" maxLength={254} value={d.email} onChange={(e) => setD({ ...d, email: e.target.value })} aria-describedby="ct-e-hint" /><div id="ct-e-hint" className="xs muted">The Trader ID and the Access Code are e-mailed here. It cannot be changed later.</div></div>
            <fieldset className="vstack tight"><legend className="small">Initial status</legend>
              <label className="cluster small"><input type="radio" name="ct-s" checked={d.active} onChange={() => setD({ ...d, active: true })} /> Active: can sign in once they have the e-mail</label>
              <label className="cluster small"><input type="radio" name="ct-s" checked={!d.active} onChange={() => setD({ ...d, active: false })} /> Suspended: created, cannot sign in until you reactivate</label>
            </fieldset>
            <div className="field"><label htmlFor="ct-v">Access Code works</label><select id="ct-v" className="input" value={d.validDays ?? ""} onChange={(e) => setD({ ...d, validDays: e.target.value ? Number(e.target.value) : null })}>{VALID_DAYS.map(([v, t]) => <option key={t} value={v ?? ""}>{t}</option>)}</select></div>
            <p className="xs muted m-0">Role: Trader (paper trading only). The trader belongs to you{myAdminId ? <> (Admin ID <code className="mono">{myAdminId}</code>)</> : null}.</p>
          </div>
        )}
        {step === "policy" && (
          <div className="vstack g14">
            <label className="cluster small"><input type="checkbox" checked={withPolicy} onChange={(e) => setWithPolicy(e.target.checked)} /> Set permissions and limits now (otherwise the platform default applies; you can set them later)</label>
            {withPolicy && <PolicyFields f={pf} setF={setPf} idp="ct" />}
          </div>
        )}
        {step === "review" && (
          <div className="vstack g14" data-testid="create-review">
            <Facts label="New trader" items={[["Name", d.name.trim()], ["E-mail", d.email.trim()], ["Initial status", d.active ? "Active" : "Suspended"], ["Permissions and limits", withPolicy ? "Set now (version 1)" : "Platform default"], ["Access Code works", VALID_DAYS.find(([v]) => v === d.validDays)?.[1] ?? "Until replaced"]]} />
            <p className="small m-0">Creating the trader generates a new Trader ID and a new Access Code. You see the Access Code <b>once</b>, on the next screen, with a copy button; TWINS keeps only its hash. It is also e-mailed to <b>{d.email.trim()}</b>{channel === "LOCAL_OUTBOX" ? <> — on this server that means the local outbox (development delivery), not their inbox</> : null}.</p>
          </div>
        )}
        {step === "done" && created && (
          <div className="vstack g14" data-testid="trader-created">
            <div className="tm-newid" role="group" aria-label="New Trader ID"><span className="xs muted">Trader ID</span><CopyId label="the new Trader ID" value={created.traderId} testId="created-trader-id" /></div>
            {created.accessCode ? <OneTimeCode code={created.accessCode} who={d.name.trim() || "the trader"} expiresAt={created.expiresAt ?? null} onDone={() => setCreated({ ...created, accessCode: null })} /> : null}
            <Facts label="Sign-in values" items={[["Admin ID", <code key="a" className="mono">{created.adminId}</code>], ["Trader ID", <code key="t" className="mono">{created.traderId}</code>], ["Access Code", created.accessCode ? (created.delivery?.codeIncluded === false ? "shown above, once; give it to the trader yourself (it is never e-mailed)" : "shown above, once; also e-mailed") : (created.delivery?.codeIncluded === false ? "no longer shown (TWINS keeps only its hash)" : "no longer shown (TWINS keeps only its hash); e-mailed to the trader")], ["Status", created.isActive ? "Active" : "Suspended"]]} />
            <p role="status" className="small m-0">{created.note}</p>
            {created.delivery && !created.delivery.sent && <Banner tone="warn" label="Not delivered">The e-mail with the Access Code failed. Open the trader and use New Access Code once e-mail works.</Banner>}
          </div>
        )}
        {problem && <p role="alert" className="small t-alert m-0">{problem}</p>}
        {err && <div role="alert" className="small t-alert"><b>Not created.</b> {err.reasons.includes("email_taken") ? "An account or an open request already exists for that e-mail." : err.reasons.includes("email_not_configured") ? "E-mail is not configured, so nothing was created." : err.reasons.length ? err.reasons.map(reasonText).join("; ") : err.message}</div>}
      </div>
    </Dialog>
  );
}

// ── one trader: Access Code, account state, name, limits, activity ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** D43: a new Access Code (first issue or replacement). The old one stops working at once and the trader is signed out; the new one goes only to the trader's registered e-mail. */
type Notice = { testId: string; text: string; code?: string | null; expiresAt?: string | null };
function NewAccessCode({ t, onDone }: { t: Trader; onDone: (n: Notice) => void }) {
  const m = useReissueAccessCode(), { push } = useToast(), [confirm, setConfirm] = useState(false), [validDays, setValidDays] = useState<number | null>(null), who = nameOf(t), err = m.error instanceof ApiError ? m.error : null;
  const first = codeOf(t) !== "ACTIVE", label = first ? "Issue Access Code" : "New Access Code";
  if (!confirm) return <Button variant={first ? "primary" : undefined} disabled={!t.isActive} aria-label={`${label} for ${who}`} onClick={() => setConfirm(true)}>{label}</Button>;
  return (
    <span className="vstack tight">
      <span className="xs">{first ? "Once issued, they sign in with Admin ID, Trader ID and Access Code; any session they still have ends." : "The current code stops working at once and the trader is signed out everywhere."} The code is generated by the server and stored only as a hash. You see it once, after you confirm; it is also e-mailed to them.</span>
      <div className="field"><label htmlFor={`cv-${t.id}`}>New code works</label><select id={`cv-${t.id}`} className="input" value={validDays ?? ""} onChange={(e) => setValidDays(e.target.value ? Number(e.target.value) : null)}>{VALID_DAYS.map(([v, l]) => <option key={l} value={v ?? ""}>{l}</option>)}</select></div>
      <span className="cluster"><Button variant="primary" disabled={m.isPending} onClick={() => m.mutate({ id: t.id, validDays }, { onSuccess: (r) => { setConfirm(false); onDone({ testId: "access-code-issued", text: `${first ? "Access Code issued." : "New code issued."} ${deliveryText(r.delivery, first ? "the Access Code" : "the new code")}`, code: r.accessCode ?? null, expiresAt: r.expiresAt ?? null }); push({ tone: "info", text: `${first ? "Access Code issued" : "New Access Code issued"} for ${who}.` }); } })}>Confirm new code</Button><Button onClick={() => setConfirm(false)}>Cancel</Button></span>
      {err && <span role="alert" className="xs">{err.reasons.includes("email_not_configured") ? "E-mail is not configured: nothing changed." : err.reasons.includes("suspended") ? "Reactivate the trader first." : err.message}</span>}
    </span>
  );
}
/** D51: revoke without a replacement, or disable (revoke, then suspend). Both ask for a reason, kept in the audit trail. */
function ReasonAction({ t, kind, onDone }: { t: Trader; kind: "revoke" | "disable"; onDone: (n: Notice) => void }) {
  const revoke = useRevokeAccessCode(), disable = useDisableTrader(), m = kind === "revoke" ? revoke : disable, { push } = useToast();
  const [open, setOpen] = useState(false), [why, setWhy] = useState(""), who = nameOf(t), err = m.error instanceof ApiError ? m.error : null;
  const label = kind === "revoke" ? "Revoke Access Code" : "Disable account", confirmText = kind === "revoke" ? "Confirm revoke" : "Confirm disable";
  if (!open) return <Button variant={kind === "disable" ? "danger" : undefined} aria-label={`${label} for ${who}`} onClick={() => setOpen(true)}>{label}</Button>;
  return (
    <form className="vstack tight" aria-label={`${label} for ${who}`} onSubmit={(e) => { e.preventDefault(); if (why.trim().length >= 3) m.mutate({ id: t.id, reason: why.trim() }, { onSuccess: (r) => { setOpen(false); setWhy(""); onDone({ testId: kind === "revoke" ? "access-code-revoked" : "trader-disabled", text: r.note }); push({ tone: "info", text: kind === "revoke" ? `Access Code revoked for ${who}.` : `${who} disabled.` }); } }); }}>
      <span className="xs">{kind === "revoke" ? "The current code stops working at once and every session of the trader ends. No new code is issued: they cannot sign in until you issue one." : "The Access Code is revoked and the account suspended. To re-enable it later: Reactivate, then Issue Access Code."}</span>
      <div className="field"><label htmlFor={`${kind}-${t.id}`}>Reason (kept in the audit trail)</label><input id={`${kind}-${t.id}`} className="input" value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} /></div>
      <span className="cluster"><Button type="submit" variant="danger" disabled={m.isPending || why.trim().length < 3}>{confirmText}</Button><Button onClick={() => setOpen(false)}>Cancel</Button></span>
      {err && <span role="alert" className="xs">{err.reasons.includes("no_code") ? "This trader holds no Access Code." : err.reasons.length ? err.reasons.map(reasonText).join("; ") : err.message}</span>}
    </form>
  );
}
function ActiveToggle({ t }: { t: Trader }) {
  const m = useSetTraderActive(t.id), { push } = useToast(), [confirm, setConfirm] = useState(false), who = nameOf(t);
  if (!confirm) return <Button onClick={() => setConfirm(true)}>{t.isActive ? "Suspend" : "Reactivate"}</Button>;
  return (
    <span className="vstack tight">
      <span className="xs">{t.isActive ? "Every session ends at once and sign-in is refused until you reactivate. The Access Code is kept." : codeOf(t) === "ACTIVE" ? "They can sign in again with their current Access Code." : "They hold no working Access Code: issue one after reactivating."}</span>
      <span className="cluster"><Button variant={t.isActive ? "danger" : "primary"} disabled={m.isPending} onClick={() => m.mutate({ active: !t.isActive }, { onSettled: () => setConfirm(false), onSuccess: () => push({ tone: "info", text: `${who} ${t.isActive ? "suspended" : "reactivated"}.` }) })}>{t.isActive ? "Confirm suspend" : "Confirm reactivate"}</Button><Button onClick={() => setConfirm(false)}>Cancel</Button></span>
    </span>
  );
}
function EndSessions({ id, label }: { id: string; label: string }) {
  const m = useRevokeSessions();
  return <span className="cluster"><Button disabled={m.isPending} onClick={() => m.mutate(id)} aria-label={`End sessions for ${label}`}>End sessions</Button>{m.isSuccess && <span role="status" className="xs muted">{m.data.revoked} ended</span>}</span>;
}
function RenameForm({ t }: { t: Trader }) {
  const m = useRenameTrader(), [name, setName] = useState(t.displayName ?? ""), err = m.error instanceof ApiError ? m.error : null;
  return (
    <form className="cluster end" aria-label={`Name of ${nameOf(t)}`} onSubmit={(e) => { e.preventDefault(); if (name.trim().length >= 1) m.mutate({ id: t.id, displayName: name.trim() }); }}>
      <div className="field"><label htmlFor={`rn-${t.id}`}>Name</label><input id={`rn-${t.id}`} className="input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></div>
      <Button type="submit" disabled={m.isPending || name.trim().length < 1 || name.trim() === (t.displayName ?? "")}>Save name</Button>
      {m.isSuccess && <span role="status" className="xs muted">{m.data.changed ? "Saved." : "No change."}</span>}
      {err && <span role="alert" className="xs">{err.reasons.length ? err.reasons.map(reasonText).join("; ") : err.message}</span>}
    </form>
  );
}
const ACTOR: Record<TraderActivityT["actor"], string> = { YOU: "by you", TRADER: "by the trader", ADMIN: "by another administrator", SYSTEM: "by the system" };
/** One audit event in words. Only the whitelisted facts the server returns are used; nothing secret exists in them. */
export function activityText(e: TraderActivityT): { title: string; tone: "neutral" | "accent" | "warn" | "alert" } {
  const f = e.facts as Record<string, string | number | boolean | undefined>, n = (k: string) => (typeof f[k] === "number" ? (f[k] as number) : null);
  switch (e.type) {
    case "trader.request_created": return { title: "Asked for an account with your Admin ID", tone: "neutral" };
    case "trader.request_approved": return { title: "Request approved", tone: "accent" };
    case "trader.request_rejected": return { title: "Request rejected", tone: "warn" };
    case "trader.created_by_admin": return { title: "Account created directly", tone: "accent" };
    case "auth.user_created": return { title: "Account created", tone: "neutral" };
    case "trader.access_code_issued": return { title: `Access Code issued${typeof f["expiresAt"] === "string" ? `, valid until ${formatIst(f["expiresAt"] as string)}` : ""}`, tone: "accent" };
    case "trader.access_code_rotated": { const until = typeof f["expiresAt"] === "string" ? `, valid until ${formatIst(f["expiresAt"] as string)}` : ""; return { title: f["firstIssue"] === true ? `Access Code issued${until}` : `New Access Code issued${until}; the previous code stopped working${n("sessionsRevoked") ? ` and ${n("sessionsRevoked")} session${n("sessionsRevoked") === 1 ? "" : "s"} ended` : ""}`, tone: "accent" }; }
    case "trader.access_code_revoked": return { title: `Access Code revoked${typeof f["reason"] === "string" ? `: ${f["reason"]}` : ""}`, tone: "alert" };
    case "auth.active_changed": return f["isActive"] === false ? { title: "Suspended", tone: "warn" } : { title: "Reactivated", tone: "accent" };
    case "trader.policy_set": return { title: `Permissions and limits set${n("version") ? ` (version ${n("version")})` : ""}`, tone: "neutral" };
    case "trader.profile_updated": return { title: `Name changed${typeof f["displayName"] === "string" ? ` to ${f["displayName"]}` : ""}`, tone: "neutral" };
    case "trader.portfolio_viewed": return { title: "Paper portfolio viewed (read-only)", tone: "neutral" };
    case "auth.trader_login": return { title: "Signed in", tone: "neutral" };
    case "auth.sessions_revoked": return { title: `Sessions ended${n("count") !== null ? ` (${n("count")})` : ""}`, tone: "warn" };
    case "auth.logout": return { title: "Signed out", tone: "neutral" };
    default: return { title: e.type.replaceAll("_", " "), tone: "neutral" };
  }
}
function ActivityTimeline({ events, label, withName = false }: { events: readonly TraderActivityT[]; label: string; withName?: boolean }) {
  return <Timeline label={label} groups={byDay(events, (e) => formatIst(e.at)).map((g) => ({ day: g.day, items: g.rows.map((e, i) => { const x = activityText(e); return { key: `${e.at}-${e.type}-${i}`, time: timeOf(formatIst(e.at)), tone: x.tone, title: withName && e.name ? <><b>{e.name}</b> · {x.title}</> : x.title, meta: ACTOR[e.actor] }; }) }))} />;
}
/** Onboarding, derived from real state only: the account exists; a working Access Code was issued; the first successful sign-in (it also confirms the e-mail). */
function Onboarding({ t }: { t: Trader }) {
  const code = codeOf(t), signedIn = t.emailVerified === true || !!t.lastSignInAt;
  const codeState: StepState = code === "ACTIVE" ? "done" : "current", firstState: StepState = signedIn ? "done" : code === "ACTIVE" ? "current" : "todo";
  return <StepTrack label={`Onboarding of ${nameOf(t)}`} steps={[
    { name: "Account created", state: "done", note: formatIst(t.createdAt) },
    { name: "Access Code issued", state: codeState, note: code === "ACTIVE" ? (t.accessCodeIssuedAt ? formatIst(t.accessCodeIssuedAt) : "issued") : code === "EXPIRED" ? "expired: issue a new one" : code === "REVOKED" ? "revoked: issue a new one" : "not yet: issue one" },
    { name: "First sign-in", state: firstState, note: signedIn ? (t.lastSignInAt ? `last ${formatIst(t.lastSignInAt)}` : "done") : "waiting for the trader" },
  ]} />;
}
/** D53: read-only paper accounts and open positions. Fetched only when asked for: the server records every read in the trader's activity. Figures are shown exactly as the server sent them. */
function PaperPortfolio({ t }: { t: Trader }) {
  const [open, setOpen] = useState(false), q = useTraderPortfolio(open ? t.id : null), qc = useQueryClient();
  useEffect(() => { if (q.dataUpdatedAt > 0) void qc.invalidateQueries({ queryKey: ["admin-trader-activity"] }); }, [q.dataUpdatedAt, qc]); // the server recorded this read: show it in the activity
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: q.data !== undefined && q.data.accounts.length === 0, privateRoute: false });
  if (!open) return <div className="vstack tight"><p className="xs muted m-0">Paper accounts and open positions, read-only. Opening it is recorded in the trader&apos;s activity.</p><div><Button onClick={() => setOpen(true)} aria-label={`Show paper portfolio of ${nameOf(t)}`}>Show paper portfolio</Button></div></div>;
  return (
    <DataRegion state={state} what="the paper portfolio" emptyHint="This trader has no paper account yet." onRetry={() => void q.refetch()}>
      {q.data && <div className="vstack">
        <DataTable caption={`Paper accounts of ${nameOf(t)}`} rows={q.data.accounts} rowKey={(a) => a.id} columns={[
          { key: "n", header: "Account", render: (a) => <><b>{a.name}</b><span className="xs muted block">{a.tradingMode}{a.isActive ? "" : " · inactive"}</span></> },
          { key: "o", header: "Open positions", align: "right", render: (a) => <span className="num">{a.openPositions}</span> },
          { key: "c", header: "Closed", align: "right", hideOnMobile: true, render: (a) => <span className="num">{a.closedPositions}</span> },
          { key: "w", header: "Working orders", align: "right", hideOnMobile: true, render: (a) => <span className="num">{a.openOrders}</span> },
          { key: "l", header: "Last activity", hideOnMobile: true, render: (a) => <span className="xs muted">{a.lastActivityAt ? formatIst(a.lastActivityAt) : "—"}</span> },
        ]} />
        {q.data.openPositions.length === 0 ? <p className="small muted m-0">No open paper position.</p> : <DataTable caption={`Open paper positions of ${nameOf(t)}`} rows={q.data.openPositions} rowKey={(x) => `${x.accountId}-${x.symbol ?? ""}-${x.openedAt}`} columns={[
          { key: "s", header: "Instrument", render: (x) => <b className="mono">{x.symbol ?? "—"}</b> },
          { key: "q", header: "Quantity", align: "right", render: (x) => <span className="num">{x.quantity}</span> },
          { key: "p", header: "Average price", align: "right", render: (x) => <span className="num">{x.averagePrice}</span> },
          { key: "d", header: "Opened", hideOnMobile: true, render: (x) => <span className="xs muted">{formatIst(x.openedAt)}</span> },
        ]} />}
        <p className="xs muted m-0">{q.data.note}</p>
      </div>}
    </DataRegion>
  );
}
function TraderProfile({ t, channel, onClose }: { t: Trader; channel: DeliveryT["channel"] | undefined; onClose: () => void }) {
  const a = useTraderActivity(t.id), [limitsOpen, setLimitsOpen] = useState(false), [notice, setNotice] = useState<Notice | null>(null), st = statusOf(t), code = codeOf(t);
  const aState = deriveState({ loading: a.isLoading, error: a.error, hasData: !!a.data, empty: a.data !== undefined && a.data.events.length === 0, privateRoute: false });
  return (
    <section className="panel rpanel tm-profile" aria-labelledby="tm-profile-h" data-testid="trader-profile">
      <div className="phead"><h2 id="tm-profile-h">Trader profile: {nameOf(t)}</h2><Button onClick={onClose} aria-label="Close the trader profile">Close</Button></div>
      <div className="tm-profile-grid">
        <div className="cluster tm-wide"><span className={`badge ${STATUS_TONE[st]}`}>{STATUS_TEXT[st]}</span><span className={`badge ${code === "ACTIVE" ? "b-ok" : "b-na"}`}>{CODE_TEXT[code]}</span>{canSignIn(t) ? <span className="xs muted">can sign in</span> : <span className="xs t-alert">cannot sign in</span>}</div>
        {notice?.code && <div className="tm-wide"><OneTimeCode code={notice.code} who={nameOf(t)} expiresAt={notice.expiresAt ?? null} onDone={() => setNotice({ ...notice, code: null })} /></div>}
        {notice && <p role="status" className="small m-0 tm-wide tm-notice" data-testid={notice.testId}>{notice.text}</p>}
        <Facts className="tm-wide" label="Account" items={[["E-mail", t.email], ["Trader ID", t.traderId ? <code key="t" className="mono">{t.traderId}</code> : "—"], ["Admin ID", t.adminId ? <code key="a" className="mono">{t.adminId}</code> : "—"], ["Created", formatIst(t.createdAt)], ["Last sign-in", t.lastSignInAt ? formatIst(t.lastSignInAt) : "never"], ["Last change", t.updatedAt ? formatIst(t.updatedAt) : "—"], ["E-mail confirmed", t.emailVerified ? "yes (first sign-in)" : "not yet"]]} />
        <div className="tm-card tm-wide" role="group" aria-label="Onboarding"><h3 className="small m-0">Onboarding</h3><Onboarding t={t} /></div>
        <div className="tm-card" role="group" aria-label="Access Code">
          <h3 className="small m-0">Access Code</h3>
          <p className="small m-0">{code === "ACTIVE" ? <>Issued {t.accessCodeIssuedAt ? formatIst(t.accessCodeIssuedAt) : ""}; {t.accessCodeExpiresAt ? <>works until <b>{formatIst(t.accessCodeExpiresAt)}</b></> : "works until replaced"}. The trader signs in with Admin ID, Trader ID and this code.</> : code === "EXPIRED" ? <>Expired {t.accessCodeExpiresAt ? formatIst(t.accessCodeExpiresAt) : ""}: the trader cannot sign in until you issue a new code.</> : code === "REVOKED" ? "Revoked: the trader cannot sign in until you issue a new code." : "Never issued: the trader cannot sign in until you issue one."}</p>
          <p className="xs muted m-0">The code is 24 characters (120 random bits), generated by the server and stored only as a hash. You see a new code once, when you issue it, with a copy button; it is also e-mailed to the trader. A new code replaces the old one at once; revoking leaves the trader without one. Five wrong codes lock the Trader ID for 15 minutes.{channel === "LOCAL_OUTBOX" ? " On this server e-mail goes to the local outbox (development delivery)." : ""}</p>
          {!t.isActive && <p className="xs m-0">Reactivate the trader before issuing a code.</p>}
          <div className="cluster"><NewAccessCode t={t} onDone={setNotice} />{(code === "ACTIVE" || code === "EXPIRED") && <ReasonAction t={t} kind="revoke" onDone={setNotice} />}</div>
        </div>
        <div className="tm-card" role="group" aria-label="Account status">
          <h3 className="small m-0">Account status</h3>
          <div className="cluster"><ActiveToggle t={t} />{st !== "DISABLED" && <ReasonAction t={t} kind="disable" onDone={setNotice} />}{t.isActive && <EndSessions id={t.id} label={t.email} />}</div>
        </div>
        <div className="tm-card" role="group" aria-label="Profile">
          <h3 className="small m-0">Profile</h3>
          <RenameForm t={t} />
          <p className="xs muted m-0">The e-mail cannot be changed: it is the only address the Access Code is sent to.</p>
        </div>
        <div className="tm-card" role="group" aria-label="Permissions and limits">
          <h3 className="small m-0">Permissions and limits</h3>
          <p className="small m-0">{receives(t)} · {limits(t)}</p>
          {limitsOpen ? <PolicyEditor key={t.id} target={{ kind: "trader", t }} onDone={() => setLimitsOpen(false)} /> : <div><Button onClick={() => setLimitsOpen(true)}>Permissions and limits</Button></div>}
        </div>
        <div className="tm-card" role="group" aria-label="Sign-in history">
          <h3 className="small m-0">Sign-in history</h3>
          {a.data ? (() => { const ins = a.data.events.filter((e) => e.type === "auth.trader_login").slice(0, 10); return ins.length ? <ul className="plain vstack tight" aria-label={`Recent sign-ins of ${nameOf(t)}`}>{ins.map((e, i) => <li key={`${e.at}-${i}`} className="small">{formatIst(e.at)}</li>)}</ul> : <p className="small muted m-0">No sign-in yet.</p>; })() : <p className="small muted m-0">{a.isError ? "Could not be loaded." : "Loading…"}</p>}
          <p className="xs muted m-0">Successful sign-ins only; failed attempts are counted per Trader ID and lock it for 15 minutes after five.</p>
        </div>
        <div className="tm-card" role="group" aria-label="Paper portfolio"><h3 className="small m-0">Paper portfolio</h3><PaperPortfolio t={t} /></div>
        <div className="tm-card" role="group" aria-label="Activity">
          <h3 className="small m-0">Activity</h3>
          <DataRegion state={aState} what="the activity" emptyHint="Nothing recorded yet." onRetry={() => void a.refetch()}>
            {a.data && <ActivityTimeline events={a.data.events} label={`Activity of ${nameOf(t)}`} />}
          </DataRegion>
        </div>
      </div>
    </section>
  );
}

function Groups({ traders }: { traders: Trader[] }) {
  const q = useTraderGroups(), c = useCreateGroup(), [name, setName] = useState(""), [policyFor, setPolicyFor] = useState<string | null>(null), groups = q.data?.groups ?? [];
  const names = new Map(traders.map((t) => [t.id, nameOf(t)] as const)), sel = groups.find((g) => g.id === policyFor) ?? null;
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: q.data !== undefined && groups.length === 0, privateRoute: false });
  return (
    <div className="grid">
      <form className="cluster end" onSubmit={(e) => { e.preventDefault(); if (name.trim().length >= 2) c.mutate({ name: name.trim() }, { onSuccess: () => setName("") }); }} aria-label="New group">
        <div className="field"><label htmlFor="gr-n">New group</label><input id="gr-n" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Options desk" /></div>
        <Button type="submit" disabled={c.isPending || name.trim().length < 2}>Create group</Button>
        {c.error instanceof ApiError && <span role="alert" className="small">{c.error.reasons.includes("name_taken") ? "That name is taken." : c.error.message}</span>}
      </form>
      <DataRegion state={state} what="the groups" emptyHint="No group yet." onRetry={() => void q.refetch()}>
        <ul className="plain groups" aria-label="Groups">{groups.map((g) => <GroupCard key={g.id} g={g} traders={traders} names={names} onPolicy={() => setPolicyFor(g.id)} />)}</ul>
      </DataRegion>
      {sel && <PolicyEditor key={sel.id} target={{ kind: "group", g: sel }} onDone={() => setPolicyFor(null)} />}
    </div>
  );
}
function GroupCard({ g, traders, names, onPolicy }: { g: TraderGroupT; traders: Trader[]; names: Map<string, string>; onPolicy: () => void }) {
  const m = useGroupMember(g.id), [pick, setPick] = useState(""), outside = traders.filter((t) => !g.members.includes(t.id));
  return (
    <li className="panel flat" data-testid="group-card">
      <div className="cluster base"><b>{g.name}</b><span className="xs muted">{g.members.length} trader{g.members.length === 1 ? "" : "s"}</span></div>
      <ul className="plain cluster mt-2" aria-label={`Members of ${g.name}`}>{g.members.map((u) => <li key={u} className="chip">{names.get(u) ?? "A trader"} <button type="button" className="chip-x" aria-label={`Remove ${names.get(u) ?? "trader"} from ${g.name}`} onClick={() => m.mutate({ memberId: u, add: false })}>×</button></li>)}</ul>
      <div className="cluster end mt-2">
        <div className="field"><label htmlFor={`gm-${g.id}`}>Add a trader</label><select id={`gm-${g.id}`} className="input" value={pick} onChange={(e) => setPick(e.target.value)}><option value="">Choose…</option>{outside.map((t) => <option key={t.id} value={t.id}>{nameOf(t)}</option>)}</select></div>
        <Button disabled={!pick || m.isPending} onClick={() => m.mutate({ memberId: pick, add: true }, { onSuccess: () => setPick("") })}>Add</Button>
        <Button onClick={onPolicy} disabled={g.members.length === 0}>Set policy for the group</Button>
      </div>
    </li>
  );
}

/** D34/D45: administrators, for the platform owner only (the server answers 403 to anyone else, and this section is not shown to them). */
function AuthorizeForm({ channel }: { channel: DeliveryT["channel"] | undefined }) {
  const m = useInviteAdministrator(), [f, setF] = useState({ email: "", name: "", hours: 168, send: false }), canMail = channel !== undefined && channel !== "NONE";
  const submit = (e: FormEvent) => { e.preventDefault(); m.mutate({ email: f.email.trim(), ...(f.name.trim() ? { displayName: f.name.trim() } : {}), expiresInHours: f.hours, sendEmail: f.send && canMail }, { onSuccess: () => setF({ email: "", name: "", hours: 168, send: false }) }); };
  const err = m.error instanceof ApiError ? m.error : null;
  return (
    <div className="grid">
      <form className="grid g3" onSubmit={submit} aria-label="Authorize an administrator" noValidate>
        <div className="field"><label htmlFor="ia-e">Email</label><input id="ia-e" className="input" type="email" autoComplete="off" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
        <div className="field"><label htmlFor="ia-n">Name (optional)</label><input id="ia-n" className="input" autoComplete="off" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div className="field"><label htmlFor="ia-h">Valid for</label><select id="ia-h" className="input" value={f.hours} onChange={(e) => setF({ ...f, hours: Number(e.target.value) })}>{VALIDITY.map(([h, t]) => <option key={h} value={h}>{t}</option>)}</select></div>
        <label className="cluster small"><input type="checkbox" checked={f.send && canMail} disabled={!canMail} onChange={(e) => setF({ ...f, send: e.target.checked })} /> E-mail them a link to create the account{!canMail && <span className="xs muted"> (e-mail is not configured on this server)</span>}</label>
        <div className="cluster end"><Button type="submit" variant="primary" disabled={m.isPending}>Authorize this e-mail</Button></div>
      </form>
      {m.isSuccess && <p role="status" className="small m-0" data-testid="admin-authorized"><b>{m.data.invitation.email}</b> may now create an administrator account until {formatIst(m.data.invitation.expiresAt)}. {m.data.delivery ? deliveryText(m.data.delivery, "the link") : "Tell them to choose Create account, Administrator."}</p>}
      {err && <div role="alert" className="small"><b>Not authorized.</b> {err.reasons.includes("email_taken") ? "An account or an open authorization already exists for that e-mail." : err.reasons.length ? err.reasons.map(reasonText).join("; ") : err.message}</div>}
    </div>
  );
}
const INV_TONE: Record<InvitationT["status"], string> = { OPEN: "b-warn", ACCEPTED: "b-ok", REVOKED: "b-na", EXPIRED: "b-na", LOCKED: "b-na" };
const INV_TEXT: Record<InvitationT["status"], string> = { OPEN: "open", ACCEPTED: "used", REVOKED: "revoked", EXPIRED: "expired", LOCKED: "locked" };
function Administrators({ requests }: { requests: AccountRequestT[] }) {
  const q = useAdministrators(), revoke = useRevokeInvitation(), admins = q.data?.administrators ?? [], pending = requests.filter((r) => r.kind === "ADMIN" && r.status === "PENDING_APPROVAL"), [decided, setDecided] = useState<Decided | null>(null);
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: false, privateRoute: false });
  return (
    <DataRegion state={state} what="the administrators" onRetry={() => void q.refetch()}>
      <div className="grid">
        <h3 className="small m-0">Administrator requests <span className="num muted">{pending.length}</span></h3>
        <DecidedNote d={decided} />
        {pending.length === 0 ? <p className="small muted m-0">No administrator request is waiting. People ask from Create account, Administrator; they confirm their e-mail first.</p> : <RequestTable caption="Administrator requests" rows={pending} channel={q.data?.delivery} decided={false} onDecided={setDecided} />}
        <DataTable caption="Administrators" rows={admins} rowKey={(a) => a.id} columns={[
          { key: "w", header: "Administrator", render: (a: AdministratorT) => <><b>{a.displayName ?? a.email}</b>{a.displayName && <span className="xs muted block">{a.email}</span>}</> },
          { key: "i", header: "Admin ID", render: (a: AdministratorT) => (a.adminId ? <code className="mono xs">{a.adminId}</code> : <span className="muted">—</span>) },
          { key: "r", header: "Role", hideOnMobile: true, render: (a: AdministratorT) => <span className="badge">{a.superAdmin ? "Platform owner" : "Administrator"}</span> },
          { key: "s", header: "Status", render: (a: AdministratorT) => <span className={`badge ${a.isActive ? "b-ok" : "b-na"}`}>{a.isActive ? "Active" : "Suspended"}</span> },
          { key: "a", header: "Actions", render: (a: AdministratorT) => (a.superAdmin ? <span className="muted">—</span> : <EndSessions id={a.id} label={a.email} />) },
        ]} />
        <h3 className="small m-0">Authorize an administrator</h3>
        <p className="xs muted m-0">An authorized e-mail becomes an administrator as soon as the person creates the account and confirms the address; no approval step is needed. Without an authorization, their request waits for you above.</p>
        <AuthorizeForm channel={q.data?.delivery} />
        {(q.data?.invitations.length ?? 0) > 0 && <DataTable caption="Administrator authorizations" rows={q.data?.invitations ?? []} rowKey={(i) => i.id} columns={[
          { key: "e", header: "E-mail", render: (i: InvitationT) => <><b>{i.displayName ?? i.email}</b>{i.displayName && <span className="xs muted block">{i.email}</span>}</> },
          { key: "s", header: "Status", render: (i: InvitationT) => <span className={`badge ${INV_TONE[i.status]}`}>{INV_TEXT[i.status]}</span> },
          { key: "x", header: "Expires", hideOnMobile: true, render: (i: InvitationT) => <span className="xs muted">{formatIst(i.expiresAt)}{i.emailSentAt ? " · e-mailed" : ""}</span> },
          { key: "a", header: "Actions", render: (i: InvitationT) => (i.status === "OPEN" ? <Button disabled={revoke.isPending} aria-label={`Revoke the authorization for ${i.email}`} onClick={() => revoke.mutate(i.id)}>Revoke</Button> : <span className="muted">—</span>) },
        ]} />}
      </div>
    </DataRegion>
  );
}

function RecentActivity() {
  const q = useRecentTraderActivity(), events = q.data?.events ?? [];
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: q.data !== undefined && events.length === 0, privateRoute: false });
  const onboarding = events.filter((e) => e.type.startsWith("trader.request_") || e.type === "trader.created_by_admin"), codes = events.filter((e) => e.type.startsWith("trader.access_code_") || e.type === "auth.active_changed" || e.type === "trader.profile_updated");
  return (
    <DataRegion state={state} what="the recent activity" emptyHint="Nothing has happened to your traders yet." onRetry={() => void q.refetch()}>
      <div className="tm-recent">
        <div><h3 className="small m-0 mb-2">Onboarding</h3>{onboarding.length ? <ActivityTimeline events={onboarding} label="Recent onboarding activity" withName /> : <p className="small muted m-0">No request or creation yet.</p>}</div>
        <div><h3 className="small m-0 mb-2">Access Codes and account changes</h3>{codes.length ? <ActivityTimeline events={codes} label="Recent Access Code activity" withName /> : <p className="small muted m-0">No Access Code or account change yet.</p>}</div>
      </div>
    </DataRegion>
  );
}

type Tab = "pending" | "active" | "suspended" | "rejected";
type SignInFilter = "all" | "can" | "cannot";
const PAGE = 25;
function Toolbar({ q, setQ, signIn, setSignIn, shown, total }: { q: string; setQ: (v: string) => void; signIn: SignInFilter; setSignIn: (v: SignInFilter) => void; shown: number; total: number }): ReactNode {
  return (
    <div className="cluster end tm-toolbar" role="search" aria-label="Find traders">
      <div className="field"><label htmlFor="tm-q">Search</label><input id="tm-q" className="input" type="search" placeholder="Name, e-mail or Trader ID" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="field"><label htmlFor="tm-si">Sign-in</label><select id="tm-si" className="input" value={signIn} onChange={(e) => setSignIn(e.target.value as SignInFilter)}><option value="all">Everyone</option><option value="can">Can sign in</option><option value="cannot">Cannot sign in</option></select></div>
      <span className="xs muted" role="status">{shown === total ? `${total} trader${total === 1 ? "" : "s"}` : `${shown} of ${total} shown`}</span>
    </div>
  );
}
export function TraderManagementScreen() {
  const q = useAdminTraders(), rq = useAccountRequests(), profile = useAccountProfile();
  const list = q.data?.traders ?? [], requests = rq.data?.requests ?? [], channel = rq.data?.delivery, [selected, setSelected] = useState<string | null>(null), [picked, setTab] = useState<Tab | null>(null);
  const [creating, setCreating] = useState(false), [search, setSearch] = useState(""), [signIn, setSignIn] = useState<SignInFilter>("all"), [limit, setLimit] = useState(PAGE);
  const traderReqs = requests.filter((r) => r.kind === "TRADER"), pending = traderReqs.filter((r) => r.status === "PENDING_APPROVAL"), rejected = traderReqs.filter((r) => r.status === "REJECTED");
  const active = list.filter((t) => t.isActive), suspended = list.filter((t) => !t.isActive), disabled = list.filter((t) => statusOf(t) === "DISABLED"), myAdminId = profile.data?.adminId ?? null;
  const cannot = list.filter((t) => !canSignIn(t)).length, noCode = active.filter((t) => codeOf(t) !== "ACTIVE").length;
  const [decided, setDecided] = useState<Decided | null>(null);
  const tab: Tab = picked ?? (pending.length > 0 || decided ? "pending" : "active"); // requests waiting (or just decided) come first; otherwise the active traders
  const counts: Record<Tab, number> = { pending: pending.length, active: active.length, suspended: suspended.length, rejected: rejected.length };
  const TABS: Array<[Tab, string]> = [["pending", "Pending requests"], ["active", "Active traders"], ["suspended", "Suspended traders"], ["rejected", "Rejected requests"]];
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: false, privateRoute: false }), sel = list.find((t) => t.id === selected) ?? null;
  const reqState = deriveState({ loading: rq.isLoading, error: rq.error, hasData: !!rq.data, empty: false, privateRoute: false });
  const needle = search.trim().toLowerCase();
  const filtered = (tab === "active" ? active : suspended).filter((t) => (!needle || [t.displayName ?? "", t.email, t.traderId ?? ""].some((v) => v.toLowerCase().includes(needle))) && (signIn === "all" || (signIn === "can") === canSignIn(t)));
  const traderRows = filtered.slice(0, limit);
  const fig = (n: number) => (q.data ? <span className="num">{n}</span> : <span className="muted">—</span>);
  /** WAI-ARIA tabs: arrow keys, Home and End move between the tabs and select (roving tab stop), as on the Operations Centre. */
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const next = e.key === "ArrowRight" || e.key === "ArrowDown" ? i + 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : null;
    if (next === null) return; e.preventDefault(); const target = TABS[(next + TABS.length) % TABS.length]; if (!target) return;
    setTab(target[0]); setLimit(PAGE); document.getElementById(`tm-tab-${target[0]}`)?.focus();
  };
  return (
    <>
      <PageHead eyebrow="Traders" title="Trader Management" art="trader-management" subtitle="Create and approve the traders who work under you; manage their Access Codes, status and limits."
        actions={<><div className="idstrip" role="group" aria-label="Your Admin ID"><span className="idstrip-l">Your Admin ID</span>{myAdminId ? <CopyId label="your Admin ID" value={myAdminId} testId="my-admin-id" /> : <span className="small muted">{profile.isLoading ? "Loading…" : "not available"}</span>}</div>
          <Button variant="primary" onClick={() => setCreating(true)} disabled={channel === "NONE"}>Create trader</Button></>}>
        <p>Traders sign in with three values: your Admin ID (above), their Trader ID (generated when the account is created, shown in each trader's profile) and their Access Code (generated by the server when you issue it, shown to you once with a copy button, and e-mailed to them; TWINS keeps only its hash). A trader can also ask for an account themselves with your Admin ID; the request then waits here for you.</p>
      </PageHead>
      <div className="grid">
        <MetricStrip label="Traders and requests" items={[
          { label: "Total traders", value: fig(list.length) },
          { label: "Active", value: fig(active.length), tone: "pos" },
          { label: "Pending requests", value: rq.data ? <span className="num">{pending.length}</span> : <span className="muted">—</span>, tone: pending.length ? "warn" : "default", sub: pending.length ? "waiting for you" : undefined },
          { label: "Suspended", value: fig(suspended.length - disabled.length), sub: "code kept" },
          { label: "Disabled", value: fig(disabled.length), sub: "no working code" },
          { label: "Cannot sign in", value: fig(cannot), tone: cannot ? "neg" : "default", sub: "inactive or no working code" },
        ]} />
        <CreateTraderDialog open={creating} onClose={() => setCreating(false)} channel={channel} myAdminId={myAdminId} onOpenProfile={(id, isActive) => { setTab(isActive ? "active" : "suspended"); setSelected(id); }} />
        <MasterDetail listLabel="Traders and requests" detailId="tm-review" list={<>
        <RSection n={1} icon="users" className="page-block" id="tm-list" title="Traders and requests" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
          <DeliveryNotice channel={channel} />
          {noCode > 0 && <div data-testid="no-code-notice"><Banner tone="warn" label="Cannot sign in">{noCode} trader{noCode === 1 ? " has" : "s have"} no working Access Code (never issued, or revoked), so they cannot sign in. Traders sign in only with Admin ID, Trader ID and Access Code: open the trader and use Issue Access Code.</Banner></div>}
          <DecidedNote d={decided} onForget={() => setDecided((x) => (x ? { ...x, r: { ...x.r, accessCode: null } } : x))} />
          <div className="hub-tabs mt-2" role="tablist" aria-label="Traders and requests">{TABS.map(([id, t], i) => <button key={id} type="button" role="tab" id={`tm-tab-${id}`} aria-selected={tab === id} aria-controls="tm-panel" tabIndex={tab === id ? 0 : -1} onKeyDown={(e) => onTabKey(e, i)} onClick={() => { setTab(id); setLimit(PAGE); }}>{t} <span className="num muted">{counts[id]}</span></button>)}</div>
          <div className="grid mt-3" role="tabpanel" id="tm-panel" aria-labelledby={`tm-tab-${tab}`}>
            {tab === "pending" || tab === "rejected" ? (
              <DataRegion state={reqState} what="the requests" deniedNote="Only an administrator decides requests." onRetry={() => void rq.refetch()}>
                {(tab === "pending" ? pending : rejected).length === 0 ? <p className="small muted m-0">{tab === "pending" ? "No request is waiting. Traders ask with your Admin ID on Create account, or you create them with Create trader." : "No rejected request."}</p>
                  : <RequestTable caption={tab === "pending" ? "Pending requests" : "Rejected requests"} rows={tab === "pending" ? pending : rejected} channel={channel} decided={tab === "rejected"} onDecided={setDecided} />}
                {tab === "pending" && pending.length > 0 && <p className="xs muted m-0">Approving creates the account, a new Trader ID and a new Access Code. You see the code once, right after approving; it is also e-mailed to the trader. Rejecting creates nothing.</p>}
              </DataRegion>
            ) : (
              <DataRegion state={state} what="the traders" deniedNote="Only an administrator manages traders." onRetry={() => void q.refetch()}>
                <Toolbar q={search} setQ={(v) => { setSearch(v); setLimit(PAGE); }} signIn={signIn} setSignIn={(v) => { setSignIn(v); setLimit(PAGE); }} shown={traderRows.length} total={(tab === "active" ? active : suspended).length} />
                {filtered.length === 0 ? <div className="tm-empty"><p className="small muted m-0">{needle || signIn !== "all" ? "No trader matches." : tab === "active" ? "No active trader yet." : "No suspended or disabled trader."}</p>{tab === "active" && !needle && signIn === "all" && <Button onClick={() => setCreating(true)} disabled={channel === "NONE"}>Create your first trader</Button>}</div> : (
                  <DataTable caption={tab === "active" ? "Active traders" : "Suspended traders"} rows={traderRows} rowKey={(t) => t.id} selectedKey={selected ?? undefined} columns={[
                    { key: "w", header: "Trader", sortValue: (t: Trader) => nameOf(t).toLowerCase(), render: (t: Trader) => <><b>{nameOf(t)}</b>{t.displayName && <span className="xs muted block">{t.email}</span>}{t.traderId && <code className="mono xs block">{t.traderId}</code>}</> },
                    { key: "s", header: "Status", sortValue: (t: Trader) => statusOf(t), render: (t: Trader) => <span className={`badge ${STATUS_TONE[statusOf(t)]}`}>{STATUS_TEXT[statusOf(t)]}</span> },
                    { key: "k", header: "Sign-in", hideOnMobile: true, render: (t: Trader) => <span className="xs">{codeOf(t) === "ACTIVE" ? <>Access Code<span className="muted block">issued {t.accessCodeIssuedAt ? formatIst(t.accessCodeIssuedAt) : ""}{t.accessCodeExpiresAt ? ` · until ${formatIst(t.accessCodeExpiresAt)}` : ""}</span></> : <span className="t-alert">{codeOf(t) === "EXPIRED" ? "Access Code expired: cannot sign in" : codeOf(t) === "REVOKED" ? "Access Code revoked: cannot sign in" : "No Access Code yet: cannot sign in"}</span>}</span> },
                    { key: "l", header: "Last sign-in", hideOnMobile: true, sortValue: (t: Trader) => t.lastSignInAt ?? null, render: (t: Trader) => <span className="xs muted">{t.lastSignInAt ? formatIst(t.lastSignInAt) : "never"}</span> },
                    { key: "r", header: "Receives", hideOnMobile: true, render: (t: Trader) => <span className="small">{receives(t)}</span> },
                    { key: "x", header: "Limits", hideOnMobile: true, render: (t: Trader) => <span className="small">{limits(t)}</span> },
                    { key: "a", header: "Actions", render: (t: Trader) => <Button variant={selected === t.id ? "primary" : undefined} aria-label={`Manage ${nameOf(t)}`} aria-expanded={selected === t.id} aria-controls="tm-profile" onClick={() => setSelected(selected === t.id ? null : t.id)}>Manage</Button> },
                  ]} />
                )}
                {filtered.length > traderRows.length && <div className="cluster"><Button onClick={() => setLimit(limit + PAGE)}>Show {PAGE} more</Button></div>}
              </DataRegion>
            )}
          </div>
        </RSection>
        </>} detail={<div className="rstack"><div id="tm-profile">{sel ? <TraderProfile key={sel.id} t={sel} channel={channel} onClose={() => setSelected(null)} /> : null}</div><RSection n={4} icon="history" id="tm-activity" title="Recent activity" aside={<span className="xs muted">onboarding and Access Codes</span>}><RecentActivity /></RSection></div>} />
        <RSection n={2} icon="layers" className="page-block" id="tm-groups" title="Groups" aside={<span className="xs muted">one policy for many traders</span>}><Groups traders={list} /></RSection>
        {profile.data?.superAdmin && <RSection n={3} icon="shield" className="page-block" id="tm-admins" title="Administrators" aside={<span className="xs muted">platform owner only</span>}><Administrators requests={requests} /></RSection>}
      </div>
    </>
  );
}
