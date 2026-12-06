"use client";
/**
 * ADMIN · Connections, the five cards (owner feedback 5 Dec 2026: "making connections is not done properly"). One card per thing the owner connects, each in the same shape:
 * a status chip, what it is for in one line, its last activity, and ONE primary button that starts the real flow through the existing hooks and routes:
 *  - Kite (market data, read-only): GET /integrations/kite/sign-in; "Sign in on Zerodha" POSTs the server-named login start and sends the browser to Zerodha's own page.
 *  - Telegram: GET /integrations/telegram/channels (the capture account's state, the channels followed, the newest message); "Add a channel" POSTs the channel (useTelegramAdd).
 *  - AI provider (OpenRouter): GET /admin/ai/overview; "Connect OpenRouter" creates the connection, stores the key (write-only, with an idempotency key), tests it, then turns it on
 *    only when the owner presses "Turn on" in a dialog that says it may cost money. Only the platform owner may (the server refuses anyone else; the card says so).
 *  - E-mail (SMTP): GET /api/auth/capabilities (whether this server can send e-mail). There is no test-send route, so the card names the four values to set.
 *  - News and RSS sources: GET /admin/news-approvals and /news/sources; each waiting approval is approved or rejected inline (DecideApproval, the same dialog as the Approvals page).
 * A read that fails is shown as "Could not be read", never as zero or as "not connected". No secret is ever shown; key fields are cleared after sending.
 */
import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/api/client";
import { integrationError, useCreateIntegration, useIntegrationAction, useIntegrationCatalogue, useIntegrationInstances, useKiteSignIn, useLoginStart } from "@/api/integrationHooks";
import { useTelegramAdd, useTelegramChannels } from "@/api/telegramChannelHooks";
import { useAiOverview } from "@/api/aiHooks";
import { newsError, useAdminNewsApprovals, useDecideNewsApproval, useNewsSources, type AdminNewsApprovalT } from "@/api/newsHooks";
import { ApiError } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Badge, Button, Card, Dialog, KeyValue, Notice, SelectField, TextArea, TextField, type Tone } from "@/design/ui";
import { attemptKey, words } from "../shared/parts";
import { KITE_STATE, istDate, startId } from "./KiteSignIn";

/* ── shared bits ─────────────────────────────────────────────────────────── */
type Q = { isLoading: boolean; error: unknown };
const unread = (q: Q): { text: string; tone: Tone } => (q.isLoading ? { text: "Checking…", tone: "off" } : q.error instanceof ApiError && (q.error.status === 403 || q.error.status === 404) ? { text: "Not available to you", tone: "off" } : { text: "Could not be read", tone: "bad" });
const usd = (v: number | null | undefined): string => (v === null || v === undefined ? "—" : `$${v.toFixed(2)}`);
const Refusal = ({ e, as }: { e: unknown; as: (e: unknown) => { title: string; detail: string } }) => { if (!e) return null; const x = as(e); return <p role="alert" className="error-text"><b>{x.title}.</b> {x.detail}</p>; };
/** The newest of a list of ISO times (string order is time order for ISO-8601 UTC), or null. */
const newest = (xs: Array<string | null | undefined>): string | null => xs.filter((x): x is string => !!x).sort().pop() ?? null;

/** One connection card: title, status chip, the one-line purpose, the facts, then the actions (the first is the primary one). */
function ConnCard({ id, title, chip, purpose, facts, actions, children }: { id: string; title: string; chip: { text: string; tone: Tone }; purpose: string; facts: Array<[string, ReactNode]>; actions?: ReactNode; children?: ReactNode }) {
  return (
    <Card title={title} aside={<Badge tone={chip.tone}>{chip.text}</Badge>} testId={`conn-${id}`}>
      <div className="stack">
        <p className="muted small">{purpose}</p>
        <KeyValue label={`${title} facts`} rows={facts} />
        {children}
        {actions && <div className="row">{actions}</div>}
      </div>
    </Card>
  );
}

/** A confirmation for one write: what happens, then the button. The server's refusal is shown in plain words inside the dialog. */
export function Confirm({ title, children, label, variant = "primary", busy, disabled, error, as, onConfirm, onClose }: { title: string; children: ReactNode; label: string; variant?: "primary" | "danger" | "approve"; busy: boolean; disabled?: boolean; error: unknown; as: (e: unknown) => { title: string; detail: string }; onConfirm: () => void; onClose: () => void }) {
  return (
    <Dialog open title={title} onClose={onClose} actions={<><Button onClick={onClose}>Cancel</Button><Button variant={variant} disabled={busy || disabled} onClick={onConfirm}>{busy ? "Working…" : label}</Button></>}>
      <div className="stack">{children}<Refusal e={error} as={as} /></div>
    </Dialog>
  );
}

/** Approve or reject one news licence, paid Apify actor or website-terms request (a website approval needs the terms text that was read). */
export function DecideApproval({ a, d, onClose }: { a: AdminNewsApprovalT; d: "APPROVED" | "REJECTED"; onClose: () => void }) {
  const act = useDecideNewsApproval(), [note, setNote] = useState(""), [text, setText] = useState(""), [version, setVersion] = useState(""), website = !!a.site && a.kind === "LICENCE";
  const needEvidence = d === "APPROVED" && website, ok = !needEvidence || (text.trim().length >= 200 && version.trim().length >= 1);
  if (act.data) return <Dialog open title="Decision recorded" onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}><p>{a.subject}: {words(act.data.approval.status)}.</p></Dialog>;
  const go = () => act.mutate({ approvalId: a.id, decision: d, ...(note.trim() ? { note: note.trim() } : {}), ...(needEvidence ? { evidence: { termsText: text, termsVersion: version.trim(), reviewedAt: new Date().toISOString() } } : {}) });
  return (
    <Confirm title={d === "APPROVED" ? `Approve ${a.subject}?` : `Reject ${a.subject}?`} label={d === "APPROVED" ? (a.kind === "ACTOR" ? "Approve the paid actor" : "Approve") : "Reject"} variant={d === "APPROVED" ? "approve" : "danger"} busy={act.isPending} disabled={!ok} error={act.error} as={newsError} onClose={onClose} onConfirm={go}>
      {d === "REJECTED" ? <p>The request is refused. The connection cannot use this {a.kind === "ACTOR" ? "actor" : "source"} until a new request is approved.</p>
        : a.kind === "ACTOR" ? <>
          <p>This connection may then run the Apify actor <b>{a.subject}</b>, with exactly the input that was requested. Nothing runs now: a run starts only when someone collects.</p>
          <Notice tone="warn" title="This may cost money.">Every run is billed by Apify to the connection&apos;s account: at most {a.maxItems ?? "—"} items, at most {usd(a.maxCostUsd)} per run, stopped after {a.timeoutSecs ?? "—"} seconds. Spend counts against the monthly budget.</Notice>
        </> : website ? <>
          <p>TWINS may then contact {a.site?.startUrl ?? a.site?.name ?? "this website"} within {a.site?.allowedDomains.join(", ") || "its allowed domains"}. Paste the terms text you read; it is stored with this decision.</p>
          <TextArea id="terms-text" label="Terms text you reviewed" hint="Plain text, at least 200 characters." value={text} onChange={(e) => setText(e.target.value)} rows={6} />
          <TextField id="terms-version" label="Terms version or date, as the page shows it" hint={'Write "not stated" if the page shows none.'} value={version} onChange={(e) => setVersion(e.target.value)} />
        </> : <p>This connection may then collect from {a.subject} under its licence, on its schedule. Nothing is collected now.</p>}
      <TextField id="decision-note" label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
    </Confirm>
  );
}

/** The five cards, in the order the owner meets them each morning. */
export function ConnectionCards() {
  return (
    <div className="grid grid-2" role="list" aria-label="What TWINS connects to">
      <div role="listitem"><KiteCard /></div>
      <div role="listitem"><TelegramCard /></div>
      <div role="listitem"><AiCard /></div>
      <div role="listitem"><EmailCard /></div>
      <div role="listitem"><NewsCard /></div>
    </div>
  );
}

/* ── Kite ────────────────────────────────────────────────────────────────── */
function KiteCard() {
  const q = useKiteSignIn(), inst = useIntegrationInstances(), start = useLoginStart(), d = q.data;
  const kite = inst.data?.instances.find((i) => i.providerId === "kite") ?? null, id = d ? startId(d.loginStartPath) : null;
  const chip = d ? { text: KITE_STATE[d.state][0], tone: KITE_STATE[d.state][1] } : unread(q);
  const go = () => { if (id) start.mutate({ id }, { onSuccess: (r) => window.location.assign(r.url) }); };
  const needsSetup = d?.state === "NO_KITE_CONNECTION" || d?.state === "MORE_THAN_ONE_CONNECTION";
  return (
    <ConnCard id="kite" title="Kite (market data)" chip={chip} purpose="Prices for every signal and paper trade. Read-only: TWINS never places an order on this account."
      facts={[
        ["Session ends", d ? <span key="e" data-testid="conn-kite-ends">{d.cutoffIst} on {istDate(d.sessionEndsAt ?? d.nextCutoffAt)}</span> : chip.text],
        ["Last market data", inst.data ? (kite?.lastDataAt ? formatIst(kite.lastDataAt) : "None yet") : unread(inst).text],
      ]}
      actions={<>
        {id && <Button variant={d?.state === "SIGNED_IN" ? "default" : "primary"} disabled={start.isPending} onClick={go}>{start.isPending ? "Opening Zerodha…" : "Sign in on Zerodha"}</Button>}
        {needsSetup && <Link className="btn" data-variant="primary" href="/integrations?view=all">Set up Kite</Link>}
        <Link className="small" href="/integrations/kite/sign-in">Sign-in page</Link>
      </>}>
      {d && <p className="small">{KITE_STATE[d.state][2]}</p>}
      {start.error && <Notice tone="bad" title="The sign-in did not start">{start.error.message}{start.error.reasons.length ? ` (${start.error.reasons.join(", ")})` : ""}</Notice>}
    </ConnCard>
  );
}

/* ── Telegram ────────────────────────────────────────────────────────────── */
const CAPTURE: Record<string, { text: string; tone: Tone }> = {
  CONNECTED: { text: "Connected", tone: "ok" }, WAITING_FOR_LOGIN: { text: "Account sign-in needed", tone: "warn" }, NOT_CONNECTED: { text: "Not connected", tone: "off" },
  FLOOD_WAIT: { text: "Paused by Telegram", tone: "warn" }, LOGGED_OUT: { text: "Account signed out", tone: "bad" }, ERROR: { text: "Error", tone: "bad" }, STALE: { text: "Not reporting", tone: "warn" },
};
function TelegramCard() {
  const q = useTelegramChannels(), d = q.data, [adding, setAdding] = useState(false);
  const live = d ? d.channels.filter((c) => c.state !== "REMOVED") : [], active = live.filter((c) => c.state === "ACTIVE").length;
  const chip = d ? CAPTURE[d.capture.status] ?? { text: words(d.capture.status), tone: "off" as Tone } : unread(q);
  const last = newest(live.map((c) => c.stats.lastMessageAt)), full = d ? d.limits.live >= d.limits.maxChannels : false;
  return (
    <ConnCard id="telegram" title="Telegram" chip={chip} purpose="Reads the signal and news channels you follow; every trade call starts here."
      facts={[
        ["Account", d ? `${chip.text}${d.capture.lastSeenAt ? ` · last seen ${formatIst(d.capture.lastSeenAt)}` : ""}` : chip.text],
        ["Channels followed", d ? `${active} active of ${live.length} (${live.filter((c) => c.purpose === "SIGNAL").length} signal, ${live.filter((c) => c.purpose === "NEWS").length} news)` : chip.text],
        ["Last message", d ? (last ? formatIst(last) : "None yet") : chip.text],
      ]}
      actions={<>
        <Button variant="primary" disabled={!d || full} onClick={() => setAdding(true)}>Add a channel</Button>
        <Link className="small" href="/channels">Manage channels</Link>
        <Link className="small" href="/admin/signal-history" data-testid="conn-telegram-history">Signal history</Link>
      </>}>
      {d && d.capture.status !== "CONNECTED" && <p className="small">The Telegram account itself is signed in on the server by the capture client, never in this browser. Until it is connected, new channels wait for verification.</p>}
      {full && <p className="small">The limit of {d?.limits.maxChannels} channels is reached. Remove one on Manage channels first.</p>}
      {adding && <AddChannel onClose={() => setAdding(false)} />}
    </ConnCard>
  );
}

const TG_REASON: Record<string, string> = { bad_channel: "Give the channel as @username, a t.me link or its -100… id.", bad_purpose: "Choose whether it is a signal or a news channel.", duplicate: "This channel is already followed (a channel is either a signal or a news channel)." };
const tgError = (e: unknown): { title: string; detail: string } => {
  if (!(e instanceof ApiError)) return { title: "Something went wrong", detail: "The channel was not added. Reload to see the current state." };
  const why = e.reasons.map((r) => TG_REASON[r] ?? r).join(" ");
  return e.status === 409 ? { title: "Not possible", detail: why || "The current state does not allow this." } : e.status === 422 ? { title: "Check the channel", detail: why || "The request was refused as invalid." } : { title: "Not added", detail: why || "The channel could not be added." };
};
function AddChannel({ onClose }: { onClose: () => void }) {
  const add = useTelegramAdd(), [ref, setRef] = useState(""), [purpose, setPurpose] = useState<"SIGNAL" | "NEWS">("SIGNAL"), [note, setNote] = useState("");
  if (add.data) return <Dialog open title="Channel added" onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}><p>{add.data.channel.username ? `@${add.data.channel.username}` : add.data.channel.chatId ?? "The channel"} is waiting for the capture client to confirm it can read it. Its state shows on Manage channels.</p></Dialog>;
  const submit = (e: FormEvent) => { e.preventDefault(); add.mutate({ channel: ref.trim(), purpose, ...(note.trim() ? { note: note.trim() } : {}) }); };
  return (
    <Dialog open title="Add a Telegram channel" onClose={onClose} actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" form="tg-add" variant="primary" disabled={add.isPending || ref.trim().length < 2}>{add.isPending ? "Adding…" : "Add the channel"}</Button></>}>
      <form id="tg-add" className="stack" onSubmit={submit} aria-label="New Telegram channel">
        <p className="small muted">TWINS starts reading the channel&apos;s new messages once the capture client confirms the account can read it. Nothing is posted to the channel.</p>
        <TextField id="tg-channel" label="Channel" hint="@username, a t.me link, or its -100… id" value={ref} onChange={(e) => setRef(e.target.value)} autoComplete="off" spellCheck={false} />
        <SelectField id="tg-purpose" label="What it posts" value={purpose} onChange={(e) => setPurpose(e.target.value === "NEWS" ? "NEWS" : "SIGNAL")} options={[{ value: "SIGNAL", label: "Trade calls (signal channel)" }, { value: "NEWS", label: "Market news (news channel)" }]} />
        <TextField id="tg-note" label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
        <Refusal e={add.error} as={tgError} />
      </form>
    </Dialog>
  );
}

/* ── AI provider (OpenRouter) ────────────────────────────────────────────── */
const GATEWAY: Record<string, { text: string; tone: Tone }> = {
  READY: { text: "Connected", tone: "ok" }, NOT_CONNECTED: { text: "Not connected", tone: "off" }, AMBIGUOUS: { text: "More than one connection", tone: "bad" }, NO_CREDENTIAL: { text: "Key missing", tone: "warn" },
  NOT_TESTED: { text: "Key not tested", tone: "warn" }, AUTH_FAILED: { text: "Key refused", tone: "bad" }, DISABLED: { text: "Switched off", tone: "off" },
};
const BUDGET: Record<string, string> = { OK: "within budget", WARNING: "warning level reached", CRITICAL: "critical level reached", EXHAUSTED: "budget used up", PAUSED: "AI paused" };
function AiCard() {
  const q = useAiOverview(), d = q.data, [open, setOpen] = useState(false);
  const chip = d ? GATEWAY[d.gateway.state] ?? { text: words(d.gateway.state), tone: "off" as Tone } : unread(q);
  const fixable = !!d && d.canEdit && (d.gateway.state === "NOT_CONNECTED" || (d.gateway.ownedByCaller && d.gateway.instanceId !== null && ["NO_CREDENTIAL", "NOT_TESTED", "AUTH_FAILED", "DISABLED"].includes(d.gateway.state)));
  return (
    <ConnCard id="ai" title="AI provider (OpenRouter)" chip={chip} purpose="Pays for TWINS's AI agents, one key for every approved model, always bounded by the monthly budget."
      facts={[
        ["Budget this month", d ? `${usd(d.spend.monthCommittedUsd)} of ${usd(d.budget.hardLimitUsd)} · ${BUDGET[d.budget.state] ?? words(d.budget.state)}` : chip.text],
        ["Last key check", d ? (d.gateway.lastTestAt ? `${formatIst(d.gateway.lastTestAt)} · ${d.gateway.lastTestOk ? "passed" : `failed${d.gateway.lastErrorCode ? ` (${words(d.gateway.lastErrorCode)})` : ""}`}` : "Never") : chip.text],
      ]}
      actions={<>
        {fixable && <Button variant="primary" onClick={() => setOpen(true)}>{d?.gateway.state === "NOT_CONNECTED" ? "Connect OpenRouter" : "Finish the connection"}</Button>}
        <Link className={fixable ? "small" : "btn"} href="/admin/ai?s=budget">AI budget and agents</Link>
      </>}>
      {d && !d.canEdit && <p className="small">Only the platform owner connects OpenRouter or changes the AI budget.</p>}
      {open && d && <ConnectAi instanceId={d.gateway.state === "NOT_CONNECTED" ? null : d.gateway.instanceId} hardLimit={d.budget.hardLimitUsd} onClose={() => setOpen(false)} />}
    </ConnCard>
  );
}

/** Create (when there is no connection yet), store the key, test it; then, on a second press, turn it on. Each step is the Integration Hub's own route. */
function ConnectAi({ instanceId, hardLimit, onClose }: { instanceId: string | null; hardLimit: number; onClose: () => void }) {
  const cat = useIntegrationCatalogue(), create = useCreateIntegration(), act = useIntegrationAction(), qc = useQueryClient(), [key] = useState(attemptKey);
  const m = cat.data?.manifests.find((x) => x.id === "openrouter"), plain = (m?.fields ?? []).filter((f) => !f.secret), secret = (m?.fields ?? []).filter((f) => f.secret);
  const [name, setName] = useState("OpenRouter"), [cfg, setCfg] = useState<Record<string, string>>({ label: "TWINS AI" }), [vals, setVals] = useState<Record<string, string>>({});
  const [id, setId] = useState<string | null>(instanceId), [busy, setBusy] = useState(false), [err, setErr] = useState<unknown>(null), [tested, setTested] = useState<null | { ok: boolean; code: string | null }>(null), [on, setOn] = useState(false);
  const ready = name.trim().length >= 2 && plain.every((f) => !f.required || (cfg[f.key] ?? "") !== "" || id !== null) && secret.every((f) => !f.required || (vals[f.key] ?? "").length > 0);
  const refresh = () => void qc.invalidateQueries({ queryKey: ["ai-overview"] });
  const connect = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      let target = id;
      if (!target) { const config: Record<string, string> = {}; for (const f of plain) { const v = cfg[f.key]; if (v) config[f.key] = v; } target = (await create.mutateAsync({ providerId: "openrouter", name: name.trim(), config })).instance.id; setId(target); }
      await act.mutateAsync({ id: target, action: "credentials", body: { secret: vals, idempotencyKey: key } }); setVals({});
      const t = await act.mutateAsync({ id: target, action: "test" }); setTested({ ok: !!t.result?.ok, code: t.result?.errorCode ?? null });
    } catch (x) { setErr(x); } finally { setBusy(false); refresh(); }
  };
  const turnOn = () => { if (id) act.mutate({ id, action: "enable" }, { onSuccess: () => { setOn(true); refresh(); } }); };
  if (on) return <Dialog open title="OpenRouter is on" onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}><p>AI agents that are switched on may now use OpenRouter, within the monthly budget of {usd(hardLimit)}.</p></Dialog>;
  if (tested?.ok) return (
    <Confirm title="Turn on OpenRouter?" label="Turn on" busy={act.isPending} error={act.error} as={integrationError} onClose={onClose} onConfirm={turnOn}>
      <p role="status" className="up">The key works.</p>
      <Notice tone="warn" title="This may cost money.">Once it is on, every AI agent that is switched on is billed by OpenRouter to this key&apos;s credit. TWINS stops all AI at the monthly budget of {usd(hardLimit)}; agents stay off until you turn each one on under AI budget and agents.</Notice>
    </Confirm>
  );
  return (
    <Dialog open title={id ? "Finish the OpenRouter connection" : "Connect OpenRouter"} onClose={onClose} actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" form="ai-connect" variant="primary" disabled={busy || !ready || !m}>{busy ? "Connecting…" : "Store the key and test it"}</Button></>}>
      <form id="ai-connect" className="stack" onSubmit={(e) => void connect(e)} aria-label="OpenRouter connection">
        <p className="small muted">The key is sent once to the server and stored encrypted; TWINS never shows it again. The test only checks the key: it sends no AI request and costs nothing.</p>
        {!cat.data ? <p className="small">{cat.isLoading ? "Loading…" : "The connection catalogue could not be read."}</p> : !m ? <Notice tone="warn" title="Not offered here.">This server does not offer an OpenRouter connection.</Notice> : <>
          {!id && <TextField id="ai-name" label="Name" value={name} onChange={(e) => setName(e.target.value)} />}
          {!id && plain.map((f) => <TextField key={f.key} id={`ai-${f.key}`} label={`${f.label}${f.required ? "" : " (optional)"}`} value={cfg[f.key] ?? ""} onChange={(e) => setCfg((c) => ({ ...c, [f.key]: e.target.value }))} hint={f.help ?? undefined} />)}
          {secret.map((f) => <TextField key={f.key} id={`ai-${f.key}`} label={f.label} type="password" autoComplete="off" value={vals[f.key] ?? ""} onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value.trim() }))} hint={f.help ?? undefined} />)}
        </>}
        {tested && !tested.ok && <p role="alert" className="error-text"><b>The key did not pass the test.</b> {tested.code ? words(tested.code) : "OpenRouter refused it"}. Check the key and try again.</p>}
        <Refusal e={err} as={integrationError} />
      </form>
    </Dialog>
  );
}

/* ── e-mail ──────────────────────────────────────────────────────────────── */
interface MailCapsT { setupOpen: boolean; emailDelivery: boolean; emailOutbox: boolean }
const SMTP_VALUES = ["TWINS_SMTP_HOST", "TWINS_SMTP_USER", "TWINS_SMTP_PASSWORD", "TWINS_MAIL_FROM"];
function EmailCard() {
  const q = useQuery({ queryKey: ["auth-capabilities"], queryFn: () => apiFetch<MailCapsT>("/api/auth/capabilities"), staleTime: 30_000, retry: false, refetchOnWindowFocus: false }), d = q.data;
  const chip = !d ? unread(q) : !d.emailDelivery ? { text: "Not set up", tone: "warn" as Tone } : d.emailOutbox ? { text: "Local outbox only", tone: "warn" as Tone } : { text: "Sending", tone: "ok" as Tone };
  const set = !!d && d.emailDelivery && !d.emailOutbox;
  return (
    <ConnCard id="email" title="E-mail (SMTP)" chip={chip} purpose="Sends Access Codes, account approvals and alerts to people's inboxes."
      facts={[["Delivery", !d ? chip.text : set ? "Through the mail server" : d.emailDelivery ? "Kept in this server's local outbox; nothing leaves the server" : "Off: nothing can be sent"]]}>
      {d && !set && <div className="stack">
        <p className="small">TWINS reads its mail server from four values on the server. Set them, then restart the API; this card turns to &quot;Sending&quot; by itself.</p>
        <ul className="bullets small" aria-label="The four e-mail values">{SMTP_VALUES.map((v) => <li key={v}><code>{v}</code></li>)}</ul>
        <p className="faint small">The steps are in docs/ops/EMAIL_SMTP.md. There is no test-send button yet: the first Access Code e-mail is the test.</p>
      </div>}
    </ConnCard>
  );
}

/* ── news and RSS sources ────────────────────────────────────────────────── */
const KIND = (a: AdminNewsApprovalT): string => (a.kind === "ACTOR" ? "Paid Apify actor" : a.site ? "Website terms" : "News licence");
function NewsCard() {
  const ap = useAdminNewsApprovals(), src = useNewsSources(), [dec, setDec] = useState<{ a: AdminNewsApprovalT; d: "APPROVED" | "REJECTED" } | null>(null);
  const pending = ap.data ? ap.data.approvals.filter((a) => a.status === "PENDING") : null, conns = src.data ? src.data.sources.flatMap((s) => s.connections) : null;
  const collecting = conns ? conns.filter((c) => c.lifecycle?.state === "ACTIVE").length : null, last = conns ? newest(conns.map((c) => c.lifecycle?.collection.lastAt)) : null;
  const chip = !pending ? unread(ap) : pending.length > 0 ? { text: `${pending.length} waiting for you`, tone: "warn" as Tone } : !conns ? unread(src) : collecting ? { text: "Collecting", tone: "ok" as Tone } : conns.length ? { text: "Not collecting", tone: "warn" as Tone } : { text: "No source yet", tone: "off" as Tone };
  return (
    <ConnCard id="news" title="News and RSS sources" chip={chip} purpose="Feeds and websites that add news to each signal's research. A source collects only after you approve its licence."
      facts={[
        ["Sources collecting", conns ? `${collecting ?? 0} of ${conns.length}` : unread(src).text],
        ["Last collected", conns ? (last ? formatIst(last) : "Never") : unread(src).text],
        ["Approvals waiting", pending ? String(pending.length) : unread(ap).text],
      ]}
      actions={<Link className="small" href="/admin/news-approvals">All sources and approvals</Link>}>
      {pending && pending.length > 0 && <ul className="list" aria-label="Approvals waiting">{pending.slice(0, 3).map((a) => (
        <li key={a.id}>
          <div className="li-main"><div className="li-title">{a.subject}</div><div className="li-sub">{KIND(a)} · asked {formatIst(a.requestedAt)}</div>{!a.approvable && <div className="li-sub down">A second administrator must decide this, or it needs a fresh request.</div>}</div>
          <div className="li-aside"><Button size="sm" variant="approve" disabled={!a.approvable} onClick={() => setDec({ a, d: "APPROVED" })}>Approve</Button><Button size="sm" variant="ghost" onClick={() => setDec({ a, d: "REJECTED" })}>Reject</Button></div>
        </li>
      ))}</ul>}
      {pending && pending.length > 3 && <p className="small"><Link href="/admin/news-approvals">{pending.length - 3} more waiting</Link></p>}
      {conns && conns.length === 0 && <p className="small">No feed yet. Add an RSS feed or news service under <Link href="/integrations?view=all">All connections and keys</Link>; it then asks for your approval here.</p>}
      {dec && <DecideApproval a={dec.a} d={dec.d} onClose={() => setDec(null)} />}
    </ConnCard>
  );
}
