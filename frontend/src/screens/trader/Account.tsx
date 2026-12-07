"use client";
/**
 * TRADER · Account (paths /capital-risk, /brokers, /alerts, /account, /settings), four sections of one place:
 *  - /capital-risk (Capital & risk): halts in force, one line on whether trading is allowed, the trader's OWN capital and risk policy as short statements with "Edit" (the form opens in
 *    place; a first-time value opens straight as a form; saved as new versions, the server applies the platform ceilings and a later policy may only tighten), automatic paper trading
 *    (PAPER only, a strength threshold and a daily cap) and the stress test, both folded.
 *  - /brokers (Broker & live): the trader's own broker, the four steps to live trading and the Paper / Live choice (Brokers.tsx).
 *  - /alerts (Alerts): the Telegram link (how alerts reach the trader) and what needs attention (halts, waiting signals, recently closed trades), with a "seen" marker kept on the server.
 *  (7 Dec 2026, owner: "why does a trader see Data connections?" Market data and the Integration Hub belong to the administrator. The section is gone; a trader who opens /integrations is
 *  sent to /brokers by the page router, and this screen shows Broker & live for that path if it is ever reached. Existing trader connections keep working on the server.)
 *  - /account and /settings (Sign-in): sign-in facts (Trader ID, the administrator's Admin ID), other sessions, theme.
 * Every write is an existing route with strict bodies; amounts are plain decimal strings.
 */
import Link from "next/link";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import type { PublicUser } from "@twins/api-contracts";
import { useAccountProfile, useSignOutOthers } from "@/api/hooks";
import { usePaperPositions, usePortfolio, useSelectedAccount } from "@/api/controlHooks";
import { useCapitalProfile, useOpenPaperAccount, useRiskControls, useRiskPolicy, useRiskStress, useSaveCapital, useSaveRiskPolicy } from "@/api/capitalHooks";
import { useAutoExecution, useSetAutoExecution } from "@/api/autoRulesHooks";
import { useTelegramLink, useTelegramLinkCode, useTelegramUnlink } from "@/api/telegramLinkHooks";
import { useInbox } from "@/api/inboxHooks";
import { useAlertReadMarker, useMarkAlertsRead } from "@/api/alertHooks";
import { applyTheme } from "@/lib/theme";
import { useTheme } from "@/lib/useTheme";
import { formatIst, formatMoney } from "@/lib/format";
import { ApiError } from "@/state/dataState";
import { Badge, Button, Card, CopyButton, Empty, KeyValue, Loading, Notice, PageHeader, Region, SegPanel, Switch, Table, TextField } from "@/design/ui";
import { PortfolioArt, SignalArt } from "@/design/art";
import { useHeaderArt } from "@/design/pageArt";
import { Pnl, SectionNav, words } from "../shared/parts";
import { BrokerSection } from "./Brokers";

const SECTIONS = [{ path: "/capital-risk", label: "Capital & risk" }, { path: "/brokers", label: "Broker & live" }, { path: "/alerts", label: "Alerts" }, { path: "/account", label: "Sign-in" }];
const SUB: Record<string, string> = { "/capital-risk": "Your paper capital and the limits every signal is sized within.", "/brokers": "Your own broker account and the choice between Paper and Live.", "/alerts": "What needs your attention, and how it reaches you.", "/account": "How you sign in, and your sessions." };
export function AccountScreen({ user, path }: { user: PublicUser; path: string }) {
  const p = path === "/settings" ? "/account" : path === "/integrations" ? "/brokers" : path;
  return (
    <div className="page">
      <PageHeader title="Account" sub={SUB[p] ?? SUB["/capital-risk"]} />
      <SectionNav label="Account sections" role={user.role} current={p} items={SECTIONS} />
      <SegPanel id={p}>{p === "/alerts" ? <Alerts /> : p === "/brokers" ? <BrokerSection /> : p === "/account" ? <SignIn user={user} /> : <CapitalRisk />}</SegPanel>
    </div>
  );
}

function CapitalRisk() {
  const sel = useSelectedAccount(), open = useOpenPaperAccount(), id = sel.accountId, pf = usePortfolio(id), cap = useCapitalProfile(id), pol = useRiskPolicy(id), ctl = useRiskControls();
  const eff = cap.data?.effective ?? null, policy = pol.data?.policy ?? null, halts = (ctl.data?.controls ?? []).filter((c) => c.kind !== "RESTRICTION"), facts = pf.data?.facts ?? null;
  useHeaderArt({ tone: !ctl.data ? undefined : halts.length > 0 ? "bad" : "ok" }); // the shield in the page header: a green check while trading is allowed, a red cross while a halt is in force
  if (sel.query.data && sel.accounts.length === 0) return (
    <Card><Empty title="No paper account yet" icon={<PortfolioArt />} action={<Button variant="primary" disabled={open.isPending} onClick={() => open.mutate({})}>{open.isPending ? "Opening…" : "Open my paper account"}</Button>}>Your simulated trades are kept in it. Then set your capital.</Empty>{open.error && <p role="alert" className="error-text card-pad">{open.error.message}</p>}</Card>
  );
  const trading = ctl.data ? (halts.length ? <b className="down">halted</b> : <b className="up">allowed</b>) : ctl.isError ? "not readable just now" : "being checked";
  return (
    <Region q={sel.query} what="your paper account">{() => (<>
      {halts.length > 0 && <Notice tone="bad" title={`Halt in force: ${halts.map((h) => words(h.kind)).join(", ")}.`}>New risk is blocked while it stands. Only the operator clears it.</Notice>}
      <p className="quiet-line" data-testid="risk-line">New trades are {trading}.{facts ? <> Open trades: <b>{facts.openPositions}</b>{policy ? ` of at most ${policy.maxConcurrentPositions}` : ""}.</> : null}{sel.accounts.length > 1 && sel.account ? <> Account: <b>{sel.account.name}</b>.</> : null}</p>
      <div className="grid grid-2">
        {cap.isLoading ? <Card title="Your capital"><Loading label="Loading your capital" /></Card> : <CapitalCard key={`cap-${id}-${eff?.version ?? "none"}`} accountId={id} current={eff} />}
        {!pol.data ? <Card title="Your risk limits">{pol.isError ? <p role="alert" className="error-text">Your risk limits could not be read.</p> : <Loading label="Loading your risk limits" />}</Card>
          : <PolicyCard key={`pol-${id}-${policy?.version ?? "none"}`} accountId={id} current={policy} ceilings={pol.data.ceilings} />}
      </div>
      <AutoTrading />
      <Stress accountId={id} />
    </>)}</Region>
  );
}

/** A statement with an Edit switch: the saved values read as figures; Edit opens the form in place. With nothing saved yet the form shows at once. */
function Editable({ title, version, editing, onEdit, children }: { title: string; version: number | null; editing: boolean; onEdit: () => void; children: ReactNode }) {
  return <Card title={title} aside={version !== null ? <>{!editing && <Button size="sm" variant="ghost" onClick={onEdit} aria-label={`Edit ${title.toLowerCase()}`}>Edit</Button>}<span className="faint">v{version}</span></> : <Badge tone="warn">Not set</Badge>}>{children}</Card>;
}

const DEC = /^(0|[1-9][0-9]{0,12})(\.[0-9]{1,4})?$/;
type Capital = { totalCapital: string; availableCapital: string; maxPositionNotionalPct: string | null; version: number };
function CapitalCard({ accountId, current }: { accountId: string; current: Capital | null }) {
  const [edit, setEdit] = useState(!current);
  return (
    <Editable title="Your capital" version={current?.version ?? null} editing={edit} onEdit={() => setEdit(true)}>
      {edit || !current ? <CapitalForm accountId={accountId} current={current} onCancel={current ? () => setEdit(false) : undefined} />
        : <KeyValue numeric label="Your capital" rows={[["Total paper capital", formatMoney(current.totalCapital)], ["Available for trading", formatMoney(current.availableCapital)], ["Largest single position", current.maxPositionNotionalPct ? `${current.maxPositionNotionalPct}% of capital` : "No limit of its own"]]} />}
    </Editable>
  );
}
function CapitalForm({ accountId, current, onCancel }: { accountId: string; current: Capital | null; onCancel?: () => void }) {
  const save = useSaveCapital(), [t, setT] = useState(current?.totalCapital ?? ""), [a, setA] = useState(current?.availableCapital ?? ""), [m, setM] = useState(current?.maxPositionNotionalPct ?? "");
  const ok = DEC.test(t) && DEC.test(a) && (m === "" || DEC.test(m));
  const submit = (e: FormEvent) => { e.preventDefault(); if (!ok) return; save.mutate({ accountId, totalCapital: t, availableCapital: a, maxPositionNotionalPct: m === "" ? null : m }); };
  return (
    <form className="stack" onSubmit={submit} aria-label="Your capital">
      <div className="grid grid-2 form-tight">
        <TextField id="cap-total" label="Total paper capital (₹)" inputMode="decimal" value={t} onChange={(e) => setT(e.target.value.trim())} />
        <TextField id="cap-avail" label="Available for trading (₹)" inputMode="decimal" value={a} onChange={(e) => setA(e.target.value.trim())} />
      </div>
      <TextField id="cap-max" label="Largest single position (% of capital, optional)" inputMode="decimal" value={m} onChange={(e) => setM(e.target.value.trim())} />
      {save.error && <p role="alert" className="error-text">{save.error.reasons.length ? save.error.reasons.join(" ") : save.error.message}</p>}
      {save.data && <p role="status" className="small up">Saved as version {save.data.version}. It applies from now.</p>}
      <div className="actions-end">{onCancel && <Button onClick={onCancel}>Cancel</Button>}<Button type="submit" variant="primary" disabled={!ok || save.isPending}>{save.isPending ? "Saving…" : "Save capital"}</Button></div>
    </form>
  );
}
type Policy = NonNullable<NonNullable<ReturnType<typeof useRiskPolicy>["data"]>["policy"]>;
type Ceil = NonNullable<ReturnType<typeof useRiskPolicy>["data"]>["ceilings"];
function PolicyCard({ accountId, current, ceilings }: { accountId: string; current: Policy | null; ceilings: Ceil }) {
  const [edit, setEdit] = useState(!current);
  return (
    <Editable title="Your risk limits" version={current?.version ?? null} editing={edit} onEdit={() => setEdit(true)}>
      {edit || !current ? <PolicyForm accountId={accountId} current={current} ceilings={ceilings} onCancel={current ? () => setEdit(false) : undefined} />
        : <KeyValue numeric label="Your risk limits" rows={[["Risk per trade", `${current.riskPercent}%${current.maxRiskPerTrade ? ` · at most ${formatMoney(current.maxRiskPerTrade)}` : ""}`], ["Daily loss limit", formatMoney(current.maxDailyLoss)], ["Open trades at most", String(current.maxConcurrentPositions)], ["Lots per trade at most", String(current.maxLots)], ["Minimum reward to risk", current.minRewardToRisk]]} />}
    </Editable>
  );
}
function PolicyForm({ accountId, current, ceilings, onCancel }: { accountId: string; current: Policy | null; ceilings: Ceil; onCancel?: () => void }) {
  const save = useSaveRiskPolicy(), [f, setF] = useState(() => ({ riskPercent: current?.riskPercent ?? "", maxRiskPerTrade: current?.maxRiskPerTrade ?? "", maxDailyLoss: current?.maxDailyLoss ?? "", maxConcurrentPositions: String(current?.maxConcurrentPositions ?? ""), maxLots: String(current?.maxLots ?? ""), minRewardToRisk: current?.minRewardToRisk ?? "" }));
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value.trim() }));
  const ok = DEC.test(f.riskPercent) && DEC.test(f.maxDailyLoss) && DEC.test(f.minRewardToRisk) && (f.maxRiskPerTrade === "" || DEC.test(f.maxRiskPerTrade)) && /^\d+$/.test(f.maxConcurrentPositions) && /^\d+$/.test(f.maxLots);
  const submit = (e: FormEvent) => { e.preventDefault(); if (!ok) return; save.mutate({ accountId, riskPercent: f.riskPercent, maxRiskPerTrade: f.maxRiskPerTrade === "" ? null : f.maxRiskPerTrade, maxDailyLoss: f.maxDailyLoss, maxConcurrentPositions: Number(f.maxConcurrentPositions), maxLots: Number(f.maxLots), minRewardToRisk: f.minRewardToRisk }); };
  return (
    <form className="stack" onSubmit={submit} aria-label="Your risk limits">
      <div className="grid grid-2 form-tight">
        <TextField id="pol-risk" label="Risk per trade (% of capital)" inputMode="decimal" value={f.riskPercent} onChange={set("riskPercent")} hint={`Platform ceiling ${ceilings.maxRiskPct}%.`} />
        <TextField id="pol-amount" label="Risk per trade, at most (₹, optional)" inputMode="decimal" value={f.maxRiskPerTrade} onChange={set("maxRiskPerTrade")} />
        <TextField id="pol-daily" label="Daily loss limit (₹)" inputMode="decimal" value={f.maxDailyLoss} onChange={set("maxDailyLoss")} />
        <TextField id="pol-rr" label="Minimum reward to risk" inputMode="decimal" value={f.minRewardToRisk} onChange={set("minRewardToRisk")} />
        <TextField id="pol-open" label="Open trades at most" inputMode="numeric" value={f.maxConcurrentPositions} onChange={set("maxConcurrentPositions")} />
        <TextField id="pol-lots" label="Lots per trade at most" inputMode="numeric" value={f.maxLots} onChange={set("maxLots")} />
      </div>
      {save.error && <p role="alert" className="error-text">{save.error.reasons.length ? save.error.reasons.join(" ") : save.error.message}</p>}
      {save.data && <p role="status" className="small up">Saved as version {save.data.version}. It applies from now.</p>}
      <div className="actions-end"><span className="faint xsmall">A later policy can only tighten a limit; loosening is done by an operator.</span>{onCancel && <Button onClick={onCancel}>Cancel</Button>}<Button type="submit" variant="primary" disabled={!ok || save.isPending}>{save.isPending ? "Saving…" : "Save limits"}</Button></div>
    </form>
  );
}

function AutoTrading() {
  const q = useAutoExecution(), set = useSetAutoExecution(), r = q.data?.current ?? null, [on, setOn] = useState<boolean | null>(null), [min, setMin] = useState<string | null>(null), [cap, setCap] = useState<string | null>(null);
  const enabled = on ?? r?.enabled ?? false, minS = min ?? String(r?.minStrength ?? 85), capS = cap ?? String(r?.maxTradesPerDay ?? 3), ok = /^\d+$/.test(minS) && Number(minS) >= 1 && Number(minS) <= 100 && /^\d+$/.test(capS) && Number(capS) >= 1 && Number(capS) <= 20;
  return (
    <Card title="Automatic paper trading" fold aside={r ? <Badge tone={r.enabled ? "ok" : "off"}>{r.enabled ? "On" : "Off"}</Badge> : undefined}>
      <Region q={q} what="automatic paper trading">{(d) => (
        <div className="stack">
          <p className="muted small">When on, a signal at or above your minimum strength is approved and paper-traded for you, up to your daily limit. Every risk check still applies. Strength is not a probability of profit.</p>
          <div className="switch-row"><Switch checked={enabled} onChange={setOn} label="Approve and paper-trade strong signals automatically" /><span>Approve and paper-trade strong signals automatically</span></div>
          <div className="grid grid-2 form-tight"><TextField id="ae-min" label="Minimum strength (1-100)" inputMode="numeric" value={minS} onChange={(e) => setMin(e.target.value.trim())} /><TextField id="ae-cap" label="Automatic trades a day at most (1-20)" inputMode="numeric" value={capS} onChange={(e) => setCap(e.target.value.trim())} /></div>
          {set.error && <p role="alert" className="error-text">{set.error.message}</p>}
          <div className="actions-end"><span className="faint small">Used today: {d.usedToday}. Paper only.</span><Button variant="primary" disabled={!ok || set.isPending} onClick={() => set.mutate({ enabled, minStrength: Number(minS), maxTradesPerDay: Number(capS), expectedVersion: r?.version ?? 0 })}>{set.isPending ? "Saving…" : "Save"}</Button></div>
        </div>
      )}</Region>
    </Card>
  );
}

function Telegram() {
  const q = useTelegramLink(), code = useTelegramLinkCode(), unlink = useTelegramUnlink(), d = q.data;
  return (
    <Card title="Telegram" id="telegram" fold={d?.link ? true : "open"} aside={d ? <Badge tone={d.link ? "ok" : "off"}>{d.link ? "Linked" : "Not linked"}</Badge> : undefined}>
      <Region q={q} what="your Telegram link">{(t) => !t.bot.enabled ? <p className="muted">The platform&apos;s Telegram bot is switched off, so nothing is sent to Telegram.</p> : t.link ? (
        <div className="stack"><p>Linked{t.link.username ? <> as <b>@{t.link.username}</b></> : null} since {formatIst(t.link.linkedAt)}. New approval requests also reach that chat, with Approve and Reject buttons that go through the same checks.</p>
          <div className="actions-end"><Button size="sm" variant="danger" disabled={unlink.isPending} onClick={() => unlink.mutate()}>Unlink Telegram</Button></div></div>
      ) : (
        <div className="stack"><p className="muted">Get each new approval request in Telegram too. Ask for a one-time code, then send it to {t.bot.username ? <b>@{t.bot.username}</b> : "the TWINS bot"}.</p>
          {code.data ? <div className="row"><code className="strong">{code.data.code}</code><CopyButton value={code.data.code} label="the link code" /><span className="faint small">valid until {formatIst(code.data.expiresAt)}</span></div>
            : <Button variant="primary" disabled={code.isPending} onClick={() => code.mutate()}>Get a link code</Button>}
          {code.error && <p role="alert" className="error-text">{code.error.message}</p>}</div>
      )}</Region>
    </Card>
  );
}

function Stress({ accountId }: { accountId: string }) {
  const q = useRiskStress(accountId);
  return (
    <Card title="Stress test" fold flush>
      <Region q={q} what="the stress test">{(d) => d.state !== "OK" || !d.report ? <p className="faint card-pad">{d.state === "NO_OPEN_POSITIONS" ? "No open trade to stress." : d.reason ?? "Not available right now."}</p> : (
        <Table caption="What your open trades would do in each scenario" preview={null} rows={d.report.results} rowKey={(r) => r.id} columns={[
          { key: "l", header: "Scenario", render: (r) => r.label }, { key: "p", header: "Result", num: true, render: (r) => <Pnl v={String(r.pnl)} /> },
          { key: "c", header: "Of capital", num: true, render: (r) => `${r.pnlPctOfCapital.toFixed(2)}%` }, { key: "b", header: "Daily limit", render: (r) => <Badge tone={r.breachesLimit ? "bad" : "ok"}>{r.breachesLimit ? "Breached" : "Within"}</Badge> },
        ]} />
      )}</Region>
    </Card>
  );
}

function Alerts() {
  const ctl = useRiskControls(), inbox = useInbox(true), closed = usePaperPositions({ status: "CLOSED" }), marker = useAlertReadMarker(), mark = useMarkAlertsRead();
  const items = useMemo(() => {
    const out: Array<{ key: string; at: string; title: string; sub: string; tone: "bad" | "warn" | "ok" | "off"; href?: string }> = [];
    for (const c of ctl.data?.controls ?? []) out.push({ key: `c${c.id}`, at: c.setAt, title: words(c.kind), sub: c.reason, tone: c.kind === "RESTRICTION" ? "warn" : "bad" });
    for (const i of inbox.data?.items ?? []) if (["DELIVERED", "VIEWED", "ACKNOWLEDGED"].includes(i.status)) out.push({ key: `i${i.id}`, at: i.createdAt, title: `Waiting for you: ${i.card.title}`, sub: `Valid until ${formatIst(i.expiresAt)}`, tone: "warn", href: "/signals" });
    for (const p of (closed.data?.positions ?? []).slice(0, 10)) if (p.closedAt) out.push({ key: `p${p.id}`, at: p.closedAt, title: `Trade closed: ${p.instrument}`, sub: `${p.exitReason ? words(p.exitReason) : "Closed"} · realised ${formatMoney(p.realizedPnl)}`, tone: p.realizedPnl.startsWith("-") ? "bad" : "ok", href: "/paper" });
    return out.sort((a, b) => (a.at < b.at ? 1 : -1));
  }, [ctl.data, inbox.data, closed.data]);
  const seen = marker.data?.seenThrough ?? null, fresh = items.filter((i) => !seen || i.at > seen).length, loading = ctl.isLoading || inbox.isLoading || closed.isLoading, failed = ctl.isError || inbox.isError || closed.isError;
  return (<>
    <Telegram />
    <Card title="Alerts" aside={fresh > 0 && items[0] ? <Button size="sm" disabled={mark.isPending} onClick={() => { const f = items[0]; if (f) mark.mutate({ seenThrough: f.at }); }}>Mark all as seen</Button> : undefined} flush>
      {failed && <p role="alert" className="error-text card-pad">Some alerts could not be read; the list may be incomplete.</p>}
      {loading ? <Loading label="Loading your alerts" /> : items.length === 0 ? <Empty title="Nothing needs your attention" icon={<SignalArt />}>Halts, signals waiting for you and closed trades appear here.</Empty> :
        <ul className="list" aria-label="Alerts">{items.map((i) => (
          <li key={i.key}><div className="li-main"><div className="li-title row">{(!seen || i.at > seen) && <Badge tone="info">New</Badge>}{i.href ? <Link href={i.href}>{i.title}</Link> : i.title}</div><div className="li-sub">{i.sub}</div></div><div className="li-aside faint xsmall">{formatIst(i.at)}</div></li>
        ))}</ul>}
    </Card>
  </>);
}

function SignIn({ user }: { user: PublicUser }) {
  const p = useAccountProfile(), others = useSignOutOthers(), theme = useTheme();
  return (
    <div className="grid grid-2">
      <Card title="You">
        <Region q={p} what="your sign-in details">{(d) => (
          <KeyValue rows={[["Name", user.displayName ?? "Not set"], ["E-mail", user.email], ...(d?.traderId ? [["Trader ID", <span key="t" className="row"><code>{d.traderId}</code><CopyButton value={d.traderId} label="your Trader ID" /></span>] as [string, React.ReactNode]] : []), ...(d?.traderAdminId ? [["Your administrator's Admin ID", <code key="a">{d.traderAdminId}</code>] as [string, React.ReactNode]] : []), ...(d?.adminId ? [["Your Admin ID", <span key="ad" className="row"><code>{d.adminId}</code><CopyButton value={d.adminId} label="your Admin ID" /></span>] as [string, React.ReactNode]] : []), ["Signs in with", d?.signIn === "ACCESS_CODE" ? "Admin ID, Trader ID and Access Code" : "E-mail and password"]]} />
        )}</Region>
      </Card>
      <Card title="Sessions and display">
        <div className="stack">
          <p className="muted small">Signed in somewhere you no longer use? End every other session; this one stays.</p>
          <Button onClick={() => others.mutate()} disabled={others.isPending}>Sign out everywhere else</Button>
          {others.data && <p role="status" className="small">{others.data.revoked} other session{others.data.revoked === 1 ? "" : "s"} ended.</p>}
          {others.error && <p role="alert" className="error-text">{others.error instanceof ApiError && others.error.status === 429 ? "Too many attempts. Try again shortly." : "That did not work. Try again."}</p>}
          <div className="row"><Switch checked={theme === "dark"} onChange={(v) => applyTheme(v ? "dark" : "light")} label="Dark theme" /><span>Dark theme</span></div>
        </div>
      </Card>
    </div>
  );
}
