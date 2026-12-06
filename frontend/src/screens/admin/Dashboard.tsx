"use client";
/**
 * ADMIN · Home and System health (paths /admin/operations, /admin/system, /admin/observability, /admin/alerts, /alerts).
 *  - Home (/admin/operations, /admin/system): "what needs me today?" — a status line, the key figures, how signals are moving, what needs attention, the safety switches and the people
 *    and approvals waiting. Since signals of 75+ reach traders automatically (5 Dec 2026), candidates held below the threshold are an optional figure, never the headline.
 *  - System health (/admin/observability, and each report at /admin/operations?s=<section>; /admin/alerts and /alerts open Alerts): every background job, then one tab per report.
 * Laid out as report pages: a status line, a summary band, then report blocks; the report tab strip is shown on System health only.
 * Read-only except the existing reconcile in AI agents (linked, never duplicated). "No evidence yet" (UNKNOWN) is never shown as healthy.
 */
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { PublicUser } from "@twins/api-contracts";
import { useReviewQueue } from "@/api/adminReviewHooks";
import { useAccountRequests, useAdminTraders } from "@/api/hooks";
import { useAdminNewsApprovals } from "@/api/newsHooks";
import { useAdminDataSources, useAdminSystem } from "@/api/adminHooks";
import { useOpsAlerts, useOpsApi, useOpsAudit, useOpsBackups, useOpsBudgets, useOpsCanary, useOpsCapture, useOpsDatabase, useOpsOverview, useOpsProviders, useOpsRedis, useOpsReservations, useOpsScheduler, useOpsWorkers } from "@/api/opsHooks";
import { ApiError } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Badge, Button, Card, Empty, Freshness, KeyValue, Notice, Region, Table, type Tone } from "@/design/ui";
import { type AreaTab, AreaTabs, ConsolePage, Fig, Report, StatusLine, Summary } from "./console";
import { words } from "../shared/parts";
import type { OpsOverview } from "@/api/opsTypes";
import { RunTally, RunningPage, SignalFlow, useCatalogue } from "./Running";
import { RUN_ORDER, RUN_TONE, ageSec, agoText } from "./systemCatalogue";

const TONE: Record<string, Tone> = { HEALTHY: "ok", DEGRADED: "warn", FAILED: "bad", STALE: "warn", UNKNOWN: "off", UNAVAILABLE: "off", DISABLED: "off", PASSED: "ok", OK: "ok", RUNNING: "ok", RAN: "ok", MISSED: "bad", NEVER_RUN: "off", NOT_EXPORTED: "off", VERIFIED_OFFHOST: "ok", CROSS_HOST_RESTORE_VERIFIED: "ok" };
const LABEL: Record<string, string> = { HEALTHY: "Healthy", DEGRADED: "Degraded", FAILED: "Failed", STALE: "Stale", UNKNOWN: "No evidence yet", UNAVAILABLE: "Unavailable", DISABLED: "Disabled" };
export const State = ({ s }: { s: string }) => <span data-ops-state={s}><Badge tone={TONE[s] ?? "off"}>{LABEL[s] ?? words(s)}</Badge></span>;
const ORDER: Record<string, number> = { FAILED: 0, DEGRADED: 1, STALE: 2, UNAVAILABLE: 3, UNKNOWN: 4, DISABLED: 5, HEALTHY: 6 };
const worst = (...xs: Array<string | undefined>): string | undefined => xs.filter((x): x is string => !!x).sort((a, b) => (ORDER[a] ?? 9) - (ORDER[b] ?? 9))[0];
type S = "status" | "alerts" | "services" | "workers" | "scheduler" | "providers" | "capture" | "spend" | "backups" | "audit";
const TITLE: Record<S, [string, string]> = {
  status: ["Platform status", "Every component, from recorded progress."], alerts: ["Alerts", "Operational alerts and the rules that raise them."], services: ["Services", "API, database and Redis."],
  workers: ["Workers & queues", "Background processes and the work waiting for them."], scheduler: ["Scheduler", "Timed runs, missed slots and failures."], providers: ["Providers", "Connection health across every provider."],
  capture: ["Telegram capture", "Each channel's messages, gaps and delays."], spend: ["AI & Apify spend", "What paid tools cost, and what is still uncertain."], backups: ["Backups & canary", "Copies, restore proof and the end-to-end test."], audit: ["Operational audit", "What changed, by whom."],
};
const REFRESH = [["ops"], ["admin-review-queue"], ["admin-system"], ["admin-account-requests"], ["admin-news-approvals"], ["admin-data-sources"], ["admin-traders"], ["tg-pipeline"], ["admin-distributions"]];

export function DashboardScreen({ user, path }: { user: PublicUser; path: string }) {
  const sp = useSearchParams(), qc = useQueryClient(), router = useRouter();
  const sec = (sp?.get("s") as S | null) ?? (path === "/admin/alerts" || path === "/alerts" ? "alerts" : null);
  const refresh = () => { for (const k of REFRESH) void qc.invalidateQueries({ queryKey: k }); };
  const again = <Button onClick={refresh}><RefreshCw aria-hidden />Refresh</Button>;
  if (path === "/admin/observability" && !sp?.get("s")) return (
    <ConsolePage path={path} title="System health" purpose="Everything TWINS runs in the background, what each part does, and whether it is working right now. Read-only: nothing here changes a job or a switch." actions={again} tabs={<DashTabs current="/admin/observability" />}>
      <RunningPage initial={sp?.get("show") ?? null} />
    </ConsolePage>
  );
  if (sec && TITLE[sec]) return (
    <ConsolePage path={path} title={TITLE[sec][0]} purpose={TITLE[sec][1]} actions={again} tabs={<DashTabs current={`/admin/operations?s=${sec}`} />}>
      <Section s={sec} go={(x) => router.push(`/admin/operations?s=${x}`)} />
    </ConsolePage>
  );
  return <Today user={user} again={again} />;
}

/** System health's tab strip: the background jobs and every platform report; a dot gives each report's state when the overview has read it. ("Platform status" repeats the
 *  background jobs, so it has no tab; its address still opens.) */
const AREA: S[] = ["alerts", "services", "workers", "scheduler", "providers", "capture", "spend", "backups", "audit"];
function areaState(s: S, t: OpsOverview["tiles"] | undefined): string | undefined {
  return !t ? undefined : s === "status" ? undefined : s === "alerts" ? t.alerts.state : s === "services" ? worst(t.api.state, t.database.state, t.redis.state) : s === "workers" ? worst(t.workers.state, t.queues.state) : s === "scheduler" ? t.scheduler.state : s === "spend" ? t.budgets.state : s === "backups" ? worst(t.backups.state, t.canary.state) : undefined;
}
function DashTabs({ current }: { current: string }) {
  const t = useOpsOverview().data?.tiles;
  const items: AreaTab[] = [{ href: "/admin/observability", label: "Background jobs", testId: "hub-running" },
    ...AREA.map((s) => { const st = areaState(s, t); return { href: `/admin/operations?s=${s}`, label: TITLE[s][0], testId: `hub-${s}`, ...(st ? { tone: TONE[st] ?? "off" } : {}) }; })];
  return <AreaTabs label="System health sections" current={current} items={items} />;
}

function greeting(now = new Date()): string { const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(now)); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; }
const Row = ({ children, aside }: { children: ReactNode; aside?: ReactNode }) => <li><div className="cs-need-main">{children}</div>{aside && <div className="cs-need-aside">{aside}</div>}</li>;
const Title = ({ children }: { children: ReactNode }) => <div className="cs-need-title">{children}</div>;
const Sub = ({ children, alert }: { children: ReactNode; alert?: boolean }) => <div className="cs-need-sub" role={alert ? "alert" : undefined}>{children}</div>;

function Today({ user, again }: { user: PublicUser; again: ReactNode }) {
  const rq = useReviewQueue(), ov = useOpsOverview(), req = useAccountRequests(), news = useAdminNewsApprovals(), traders = useAdminTraders(), src = useAdminDataSources();
  const cat = useCatalogue(), items = cat.items, t = ov.data?.tiles;
  const noQueue = rq.error instanceof ApiError && rq.error.status === 404, waiting = rq.data?.pending.length ?? null;
  const pReq = req.data ? req.data.requests.filter((r) => r.status === "PENDING_APPROVAL").length : null, pNews = news.data ? news.data.approvals.filter((a) => a.status === "PENDING").length : null;
  const first = (user.displayName ?? "").trim().split(/\s+/)[0] || "there";
  const problems = items.filter((i) => i.group !== "safety" && (i.run === "failing" || i.run === "attention")).sort((a, b) => RUN_ORDER[a.run] - RUN_ORDER[b.run]);
  const safety = items.filter((i) => i.group === "safety"), kill = safety.some((i) => i.id === "sw-kill" && i.run === "failing");
  const active = traders.data ? traders.data.traders.filter((x) => x.isActive).length : null, tg = src.data?.telegram;
  const headline = cat.loading ? "Reading the platform…" : problems.length > 0 || kill ? <>{problems.length + (kill ? 1 : 0)} thing{problems.length + (kill ? 1 : 0) === 1 ? " needs" : "s need"} your attention.</> : <>Everything is running. All clear.</>;
  const lineTone: Tone | undefined = cat.loading ? undefined : kill || problems.some((i) => i.run === "failing") ? "bad" : problems.length ? "warn" : "ok";
  return (
    <ConsolePage path="/admin/operations" eyebrow={`${greeting()}, ${first}`} title="Home" purpose="What needs you today, the key figures, and how signals are moving through TWINS. Signals of 75 or more reach traders by themselves."
      actions={again}>
      <StatusLine tone={lineTone} aside={!cat.loading ? <RunTally items={items} /> : undefined}><p id="dash-title">{headline}</p></StatusLine>

      <Summary label="Key figures">
        {!noQueue && <Fig href="/opportunities#review" label="Held below 75" value={waiting === null ? null : String(waiting)} sub="optional: release one by hand" tone="info" testId="kpi-review" />}
        <Fig href="/admin/operations?s=capture" label="Telegram, 24 h" value={tg && tg.available ? String(tg.messagesLast24h) : null} sub={tg && tg.available && tg.lastMessageAt ? `newest ${agoText(ageSec(tg.lastMessageAt, Date.now()))}` : "messages captured"} tone={tg && tg.available ? (tg.messagesLast24h > 0 ? "ok" : "warn") : "off"} />
        <Fig href="/admin/traders" label="Active traders" value={active === null ? null : String(active)} sub={traders.data ? `of ${traders.data.total} accounts` : undefined} tone="info" />
        <Fig href="/admin/operations?s=alerts" label="Open alerts" value={t ? String(t.alerts.open) : null} sub={t ? (t.alerts.critical ? `${t.alerts.critical} critical` : "none critical") : undefined} tone={t ? (t.alerts.critical ? "bad" : t.alerts.open ? "warn" : "ok") : "off"} />
        <Fig href="/admin/traders" label="Requests to approve" value={pReq === null || pNews === null ? null : String(pReq + pNews)} sub={`${pReq ?? "?"} accounts · ${pNews ?? "?"} sources`} tone={pReq || pNews ? "warn" : "ok"} />
      </Summary>

      <Report title="How signals are moving" note="One Telegram call, step by step, to a closed paper trade. Each step shows its live figure and the state of the job behind it." aside={<Link href="/admin/observability">System health</Link>}>
        <SignalFlow items={items} />
      </Report>

      <div className="cs-two">
        <Report title="Needs you" note="Worst first. Each line says where to act." aside={<Link href="/admin/observability?show=problems">See all</Link>} testId="today-attention">
          <ul className="cs-needs" aria-label="Needs attention">
            {kill && <Row aside={<Badge tone="bad">On</Badge>}><Title>Kill switch</Title><Sub>New risk is blocked. Only the owner&apos;s safety tool turns it off.</Sub></Row>}
            {t && t.alerts.open > 0 && <Row aside={<Badge tone={t.alerts.critical ? "bad" : "warn"}>{t.alerts.open}</Badge>}><Title><Link href="/admin/operations?s=alerts">Open alerts{t.alerts.critical ? ` (${t.alerts.critical} critical)` : ""}</Link></Title><Sub>Raised by the platform rules. Each says what it checked.</Sub></Row>}
            {cat.loading ? <Row><Sub>Loading…</Sub></Row> : problems.slice(0, 6).map((i) => <Row key={i.id} aside={<Badge tone={RUN_TONE[i.run]}>{i.label}</Badge>}><Title><Link href={i.href ?? "/admin/observability?show=problems"}>{i.name}</Link></Title><Sub>{i.detail}</Sub></Row>)}
            {problems.length > 6 && <Row><Sub><Link href="/admin/observability?show=problems">{problems.length - 6} more</Link></Sub></Row>}
            {!cat.loading && !kill && problems.length === 0 && !(t && t.alerts.open > 0) && <Row><Title>Nothing needs you.</Title><Sub>Every job that is switched on reports working.</Sub></Row>}
            {cat.failed > 0 && <Row><Sub alert>{cat.failed} status read(s) failed; those jobs show as not reported.</Sub></Row>}
          </ul>
        </Report>
        <Report title="Safety switches" note="Changed only by the owner&apos;s safety tool." testId="today-safety">
          <ul className="cs-switches" aria-label="Safety switches">{safety.map((i) => <li key={i.id}><div className="cs-sw-head"><span className="cs-sw-name">{i.name}</span><Badge tone={RUN_TONE[i.run]}>{i.label}</Badge></div><p>{i.detail}</p></li>)}</ul>
        </Report>
      </div>

      <div className="cs-two">
        <Report title="People and approvals" note="Requests that wait for your yes." testId="today-people">
          <ul className="cs-needs" aria-label="People and approvals">
            <Row aside={<Badge tone={pReq ? "warn" : "off"}>{pReq ?? "?"}</Badge>}><Title><Link href="/admin/traders">Account requests</Link></Title><Sub>{req.error ? "Could not be read." : "People asking for a trader account."}</Sub></Row>
            <Row aside={<Badge tone={pNews ? "warn" : "off"}>{pNews ?? "?"}</Badge>}><Title><Link href="/integrations">News source and Apify approvals</Link></Title><Sub>{news.error ? "Could not be read." : "Paid or new sources waiting for your yes."}</Sub></Row>
            <Row aside={<Badge tone="info">{active ?? "?"}</Badge>}><Title><Link href="/admin/traders">Traders</Link></Title><Sub>Access Codes, limits and groups.</Sub></Row>
          </ul>
        </Report>
      </div>

    </ConsolePage>
  );
}

function Section({ s, go }: { s: S; go: (s: S) => void }) {
  switch (s) {
    case "status": return <Status go={go} />;
    case "alerts": return <Alerts />;
    case "services": return <Services />;
    case "workers": return <Workers />;
    case "scheduler": return <Scheduler />;
    case "providers": return <Providers />;
    case "capture": return <Capture />;
    case "spend": return <Spend />;
    case "backups": return <Backups />;
    case "audit": return <Audit />;
  }
}

function Status({ go }: { go: (s: S) => void }) {
  const q = useOpsOverview(), sys = useAdminSystem();
  return (<>
    <Card title="Components" aside={q.data ? <><State s={q.data.overall} /><Freshness at={q.data.asOf} staleAfterSec={120} badAfterSec={900} /></> : undefined} flush>
      <Region q={q} what="the platform status">{(d) => { const t = d.tiles; const rows: Array<{ id: string; s: S; name: string; state: string; detail: string }> = [
        { id: "api", s: "services", name: "API", state: t.api.state, detail: `${t.api.requests} requests · ${(t.api.errorRate * 100).toFixed(2)}% server errors${t.api.p95Ms !== null ? ` · p95 ${t.api.p95Ms.toFixed(0)} ms` : ""}` },
        { id: "db", s: "services", name: "Database", state: t.database.state, detail: "Pools, latency, failures" }, { id: "redis", s: "services", name: "Redis", state: t.redis.state, detail: "Connectivity, memory, limiter" },
        { id: "workers", s: "workers", name: "Workers", state: t.workers.state, detail: "Heartbeats and job progress" }, { id: "queues", s: "workers", name: "Queues", state: t.queues.state, detail: "Waiting work is moving" },
        { id: "sched", s: "scheduler", name: "Scheduler", state: t.scheduler.state, detail: "Durable runs, missed slots" }, { id: "budget", s: "spend", name: "Uncertain spend", state: t.budgets.state, detail: `${t.budgets.uncertain} open item(s)` },
        { id: "alerts", s: "alerts", name: "Alerts", state: t.alerts.state, detail: `${t.alerts.open} open · ${t.alerts.critical} critical` }, { id: "backups", s: "backups", name: "Backups", state: t.backups.state, detail: "Local, off-host and restore proof" },
        { id: "canary", s: "backups", name: "End-to-end canary", state: t.canary.state, detail: "Synthetic run, scanner to outcome" },
        ...(t.host ? [{ id: "host", s: "status" as S, name: "Server disk", state: t.host.state, detail: t.host.freeBytes !== null && t.host.totalBytes !== null && t.host.freePercent !== null ? `${(t.host.freeBytes / 1024 ** 3).toFixed(3).slice(0, -2)} GiB free of ${(t.host.totalBytes / 1024 ** 3).toFixed(3).slice(0, -2)} GiB (${t.host.freePercent}%)` : "Free space could not be read" }] : []),
      ]; return <Table caption="Platform status by component (a row opens its page)" rows={rows} rowKey={(r) => r.id} preview={null} onOpen={(r) => r.s !== "status" && go(r.s)} columns={[{ key: "n", header: "Component", render: (r) => <span className="strong">{r.name}</span> }, { key: "s", header: "State", render: (r) => <State s={r.state} /> }, { key: "d", header: "Evidence", render: (r) => <span className="muted">{r.detail}</span> }]} />; }}</Region>
    </Card>
    <Card title="Safety posture">
      <Region q={sys} what="the safety posture">{(d) => (<>
        {!d.runtimeState.available && <Notice tone="warn" title="Unreadable.">The runtime safety state could not be read. The values below are the fail-closed values the processes act on (trading off, kill switch on).</Notice>}
        <KeyValue rows={[["Trading", <Badge key="t" tone={d.runtimeState.TRADING_ENABLED ? "ok" : "off"}>{d.runtimeState.TRADING_ENABLED ? "Enabled (paper only)" : "Disabled"}</Badge>], ["Telegram intake", <Badge key="i" tone={d.runtimeState.INTAKE_ENABLED ? "ok" : "off"}>{d.runtimeState.INTAKE_ENABLED ? "Enabled" : "Disabled"}</Badge>], ["Kill switch", <Badge key="k" tone={d.runtimeState.KILL_SWITCH_ACTIVE ? "bad" : "ok"}>{d.runtimeState.KILL_SWITCH_ACTIVE ? "ACTIVE: new risk is blocked" : "Off"}</Badge>],
          ["Intake outbox", d.outbox.available ? `${d.outbox.pending} pending · ${d.outbox.processing} processing · ${d.outbox.deadLetter} dead-lettered` : "Could not be read"], ["API process", `${d.service} · up ${d.uptimeSeconds} s`]]} />
        <p className="faint small">Safety controls change only through the owner-run safety tool; nothing on this page changes a control.</p>
      </>)}</Region>
    </Card>
  </>);
}

function Alerts() {
  const q = useOpsAlerts();
  return <Region q={q} what="the alerts">{(d) => (<>
    <Card title="Alerts" flush><Table caption="Operational alerts" rows={d.alerts} rowKey={(a) => a.id} empty={<Empty title="No alert has been raised" />} columns={[
      { key: "s", header: "Severity", render: (a) => <Badge tone={a.severity === "CRITICAL" ? "bad" : a.severity === "WARNING" ? "warn" : "info"}>{words(a.severity)}</Badge>, sort: (a) => a.severity },
      { key: "t", header: "Alert", render: (a) => <span><span className="strong">{a.subject}</span><br /><span className="faint small">{a.summary}</span></span> },
      { key: "st", header: "State", render: (a) => <Badge tone={a.state === "OPEN" ? "warn" : "off"}>{a.state === "OPEN" ? "Open" : "Resolved"}</Badge>, sort: (a) => a.state },
      { key: "d", header: "Delivery", render: (a) => words(a.deliveryState) }, { key: "l", header: "Last seen", render: (a) => formatIst(a.lastSeenAt), sort: (a) => a.lastSeenAt },
    ]} /></Card>
    <Card title="Rules" fold flush><Table caption="Alert rules" rows={d.rules} rowKey={(r) => r.id} columns={[{ key: "s", header: "Severity", render: (r) => words(r.severity) }, { key: "t", header: "Raised when", render: (r) => r.trigger }, { key: "h", header: "Threshold", render: (r) => r.threshold }, { key: "r", header: "Resolves when", render: (r) => r.resolution }, { key: "e", header: "Sent out", render: (r) => (r.external ? "Yes" : "No") }]} /></Card>
  </>)}</Region>;
}

function Services() {
  const api = useOpsApi(), db = useOpsDatabase(), redis = useOpsRedis();
  return (<>
    <Region q={api} what="the API figures">{(d) => <Summary label="API"><Fig missing="Not available" label="Requests" value={String(d.requests)} sub={`since ${formatIst(d.since)}`} /><Fig missing="Not available" label="Server errors" value={`${(d.errorRate * 100).toFixed(2)}%`} tone={d.errorRate > 0.01 ? "bad" : undefined} /><Fig label="p95 latency" value={d.latencyMs.p95 === null ? null : `${d.latencyMs.p95.toFixed(0)} ms`} missing="No samples" /><Fig missing="Not available" label="Rate-limit refusals" value={String(d.rateLimitRejections)} /></Summary>}</Region>
    <Card title="API routes" fold flush><Region q={api} what="the routes">{(d) => <Table caption="API routes" rows={d.routes} rowKey={(r) => r.route} columns={[{ key: "r", header: "Route", render: (r) => <code>{r.route}</code> }, { key: "t", header: "Requests", num: true, render: (r) => r.total, sort: (r) => r.total }, { key: "e", header: "Errors", num: true, render: (r) => `${(r.errorRate * 100).toFixed(1)}%`, sort: (r) => r.errorRate }, { key: "l", header: "p95", num: true, render: (r) => (r.latencyMs.p95 === null ? "—" : `${r.latencyMs.p95.toFixed(0)} ms`) }]} />}</Region></Card>
    <Card title="Database" flush><Region q={db} what="the database">{(d) => <Table caption="Database pools" rows={d.pools} rowKey={(p) => p.pool} preview={null} columns={[{ key: "p", header: "Pool", render: (p) => <span className="strong">{p.pool}</span> }, { key: "s", header: "State", render: (p) => <State s={p.state} /> }, { key: "c", header: "Connections", render: (p) => (p.connections ? `${p.connections.total} (${p.connections.idle} idle)` : "—") }, { key: "q", header: "Query p95", num: true, render: (p) => (p.queryMs.p95 === null ? "—" : `${p.queryMs.p95.toFixed(0)} ms`) }, { key: "sl", header: "Slow", num: true, render: (p) => p.slowQueries }]} />}</Region></Card>
    <Card title="Redis" flush><Region q={redis} what="Redis">{(d) => <Table caption="Redis clients" rows={d.clients} rowKey={(c) => c.client} preview={null} columns={[{ key: "c", header: "Client", render: (c) => <span className="strong">{c.client}</span> }, { key: "s", header: "State", render: (c) => <State s={c.state} /> }, { key: "st", header: "Status", render: (c) => c.status ?? (c.configured ? "—" : "Not configured") }]} />}</Region></Card>
  </>);
}

function Workers() {
  const q = useOpsWorkers();
  return <Region q={q} what="the workers">{(d) => (<>
    <Card title="Processes" aside={<State s={d.workerState} />} flush><Table caption="Background processes" rows={d.processes} rowKey={(p) => p.instanceId} preview={null} empty={<Empty title="No process has reported">"No evidence yet" means nothing was recorded, never that it is fine.</Empty>} columns={[
      { key: "c", header: "Process", render: (p) => <span className="strong">{p.component}</span> }, { key: "s", header: "State", render: (p) => <State s={p.verdict.state} /> }, { key: "st", header: "Running", render: (p) => words(p.state) },
      { key: "b", header: "Last heartbeat", render: (p) => `${formatIst(p.lastBeatAt)}${p.beatAgeSeconds !== null ? ` (${p.beatAgeSeconds}s ago)` : ""}` }, { key: "r", header: "Why", render: (p) => <span className="faint small">{p.verdict.reasons.join("; ") || "—"}</span> },
    ]} /></Card>
    <Card title="Queues" flush><Table caption="Queues" rows={d.queues} rowKey={(x) => x.name} preview={null} columns={[
      { key: "n", header: "Queue", render: (x) => <span className="strong">{x.name}</span> }, { key: "s", header: "State", render: (x) => <State s={x.verdict.state} /> }, { key: "w", header: "Waiting", num: true, render: (x) => x.waiting ?? "—" },
      { key: "a", header: "Active", num: true, render: (x) => x.active ?? "—" }, { key: "f", header: "Failed", num: true, render: (x) => x.failed ?? "—" }, { key: "o", header: "Oldest waiting", render: (x) => (x.oldestWaitingAgeSeconds !== null ? `${x.oldestWaitingAgeSeconds}s` : "—") },
    ]} /></Card>
  </>)}</Region>;
}

function Scheduler() {
  const q = useOpsScheduler();
  return <Region q={q} what="the scheduler">{(d) => !("schedules" in d) ? <Card><Empty title="Scheduler status unavailable"><State s={d.state} /></Empty></Card> : (<>
    {!d.scheduler ? <Notice tone="warn" title="No scheduler has reported.">Nothing is known about timed runs until it does.</Notice> : <Summary label="Scheduler"><Fig missing="Not available" label="State" value={LABEL[d.scheduler.verdict.state] ?? d.scheduler.verdict.state} /><Fig missing="Not available" label="Last heartbeat" value={formatIst(d.scheduler.lastBeatAt)} /><Fig missing="Not available" label="Exchange holidays" value={d.exchangeHolidaysConfigured ? "Configured" : "Not configured"} /></Summary>}
    <Card title="Schedules" flush><Table caption="Schedules" rows={d.schedules} rowKey={(x) => x.id} preview={null} columns={[
      { key: "i", header: "Schedule", render: (x) => <span className="strong">{words(x.id)}</span> }, { key: "s", header: "State", render: (x) => <State s={x.state} /> }, { key: "c", header: "When", render: (x) => <code>{x.cron}</code> },
      { key: "l", header: "Last success", render: (x) => (x.lastSuccessAt ? formatIst(x.lastSuccessAt) : "Never") }, { key: "m", header: "Missed / failed", num: true, render: (x) => `${x.openMissed} / ${x.failedInWindow}` },
    ]} /></Card>
  </>)}</Region>;
}

function Providers() {
  const q = useOpsProviders();
  return <Region q={q} what="the providers">{(d) => <Card title="Connections by provider" flush>{d.integrations.data ? <Table caption="Provider connection health" rows={d.integrations.data} rowKey={(r) => r.providerId} columns={[
    { key: "p", header: "Provider", render: (r) => <span className="strong">{r.providerId}</span> }, { key: "a", header: "Sign-in", render: (r) => words(r.authState) }, { key: "c", header: "Connectivity", render: (r) => words(r.connectivityState) },
    { key: "i", header: "Data", render: (r) => words(r.ingestionState) }, { key: "n", header: "Connections", num: true, render: (r) => r.instances }, { key: "t", header: "Tests ok / failed", num: true, render: (r) => `${r.lastTestOk} / ${r.lastTestFailed}` },
  ]} /> : <Empty title="Provider health unavailable"><State s={d.integrations.state} /></Empty>}</Card>}</Region>;
}

function Capture() {
  const q = useOpsCapture();
  return <Region q={q} what="the Telegram capture">{(d) => <Card title={`Channels (${d.window.days} days)`} flush><Table caption="Telegram channels captured" rows={d.channels} rowKey={(c) => c.channel} preview={null} empty={<Empty title="No channel is being captured" />} columns={[
    { key: "c", header: "Channel", render: (c) => <span className="strong">{c.channel}</span> }, { key: "s", header: "State", render: (c) => <Badge tone={c.state === "OK" ? "ok" : c.state === "NOTHING_STORED" || c.state === "NOT_CHECKABLE" ? "off" : "warn"}>{c.state === "NOTHING_STORED" ? "Nothing stored (never healthy)" : words(c.state)}</Badge> },
    { key: "m", header: "Messages", num: true, render: (c) => c.sequence.stored }, { key: "g", header: "Missing", num: true, render: (c) => c.sequence.missing },
    { key: "l", header: "Last message", render: (c) => { const last = c.spans.map((x) => x.lastAt).filter((x): x is string => !!x).sort().pop(); return last ? formatIst(last) : "—"; } },
  ]} /></Card>}</Region>;
}

function Spend() {
  const b = useOpsBudgets(), r = useOpsReservations();
  return (<>
    <Region q={b} what="the spend">{(d) => <Summary label="Spend"><Fig label="News and Apify, actual" value={d.news.data ? `$${d.news.data.actualUsd.toFixed(2)}` : null} missing="Unavailable" /><Fig label="News and Apify, reserved" value={d.news.data ? `$${d.news.data.reservedUsd.toFixed(2)}` : null} missing="Unavailable" /><Fig label="Uncertain items" value={d.uncertainSummary.data ? String(d.uncertainSummary.data.reduce((n, x) => n + x.n, 0)) : null} missing="Unavailable" /></Summary>}</Region>
    <Card title="Uncertain reservations" aside={<Link href="/admin/ai?s=spend">Reconcile in AI agents</Link>} flush><Region q={r} what="the reservations" isEmpty={(d) => d.items.length === 0} empty={<Empty title="Nothing is uncertain" />}>{(d) => <Table caption="Uncertain AI and Apify reservations" rows={d.items} rowKey={(x) => `${x.kind}-${x.runId}`} columns={[
      { key: "k", header: "Kind", render: (x) => x.kind }, { key: "c", header: "Why uncertain", render: (x) => words(x.category) }, { key: "r", header: "Reserved", num: true, render: (x) => `$${x.reservedUsd.toFixed(4)}` }, { key: "t", header: "Since", render: (x) => formatIst(x.createdAt), sort: (x) => x.createdAt },
    ]} />}</Region></Card>
  </>);
}

function Backups() {
  const b = useOpsBackups(), c = useOpsCanary();
  const fv = (v: { status: string; at?: string | null | undefined }, state?: string) => <span className="row"><Badge tone={TONE[state ?? v.status] ?? (v.status === "FAILED" ? "bad" : "off")}>{words(state ?? v.status)}</Badge>{v.at ? <span className="faint small">{formatIst(v.at)}</span> : null}</span>;
  return (<>
    <Card title="Backups"><Region q={b} what="the backups">{(d) => (<>
      <KeyValue rows={[["Local encrypted copy", fv(d.local)], ["Encryption", words(d.encryption)], ["Off-host copy", fv(d.offhost, d.offhost.state)], ["Restore drill", fv(d.restoreDrill, d.restoreDrill.state)], ["Audit verification", fv(d.auditVerification)]]} />
      {!d.statusDirConfigured && <p className="faint small">The monitor status files are not mounted into this API, so &quot;not exported&quot; does not mean a backup failed.</p>}
    </>)}</Region></Card>
    <Card title="End-to-end canary"><Region q={c} what="the canary">{(d) => (<>
      <KeyValue rows={[["Result", <Badge key="r" tone={TONE[d.state] ?? (d.state === "FAILED" ? "bad" : "off")}>{words(d.state)}</Badge>], ["Last run", d.finishedAt ? formatIst(d.finishedAt) : "Never"], ["Failed at", d.failure?.stage ? `${words(d.failure.stage)}: ${d.failure.message ?? ""}` : "—"]]} />
      {d.stages && d.stages.length > 0 && <Table caption="Canary stages" rows={d.stages} rowKey={(s) => s.name} preview={null} columns={[{ key: "n", header: "Stage", render: (s) => words(s.name) }, { key: "s", header: "Result", render: (s) => <Badge tone={s.status === "PASSED" ? "ok" : s.status === "FAILED" ? "bad" : "off"}>{words(s.status)}</Badge> }, { key: "m", header: "Time", num: true, render: (s) => `${s.ms} ms` }]} />}
    </>)}</Region></Card>
  </>);
}

function Audit() {
  const q = useOpsAudit();
  return <Card title="Operational audit" flush><Region q={q} what="the audit events" isEmpty={(d) => d.events.length === 0} empty={<Empty title="No event recorded yet" />}>{(d) => <Table caption="Operational audit events" rows={d.events} rowKey={(e) => e.id} columns={[
    { key: "t", header: "When", render: (e) => formatIst(e.at), sort: (e) => e.at }, { key: "e", header: "Event", render: (e) => <span className="strong">{words(e.eventType.replace(/\./g, "_"))}</span> },
    { key: "a", header: "By", render: (e) => `${words(e.actorType)}${e.actorId ? ` · ${e.actorId}` : ""}` }, { key: "d", header: "Detail", render: (e) => <span className="faint small">{e.metadata ? Object.entries(e.metadata).slice(0, 4).map(([k, v]) => `${k}: ${String(v)}`).join(" · ") : "—"}</span> },
  ]} />}</Region></Card>;
}
