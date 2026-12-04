"use client";
/**
 * Command Centre · Overview. Answers "what needs me?" first (the classic Platform overview's attention queue), then the platform status from recorded progress (the Operations Centre
 * tiles; a row opens its tab), then the safety posture, dependencies and the Telegram intake outbox exactly as `/admin/system` reports them. Each source is read on its own: a source
 * that cannot be read says so on its own line, and nothing is summed across sources.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { useAccountRequests } from "@/api/hooks";
import { useAdminNewsApprovals } from "@/api/newsHooks";
import { useAdminSystem } from "@/api/adminHooks";
import type { AdminSystemResponse } from "@/api/adminTypes";
import { useOpsAlerts, useOpsBackups, useOpsOverview } from "@/api/opsHooks";
import { findScreen } from "@/nav/registry";
import { Async, Badge, Button, Callout, DataTable, Dot, Freshness, Grid, KeyValue, Metric, Metrics, Panel } from "@/ds/components";
import { TONE, hostDiskText, stateBadge, when, words } from "./parts";

export type CcTab = "overview" | "alerts" | "services" | "workers" | "scheduler" | "integrations" | "capture" | "spend" | "recovery" | "audit";
type Check = AdminSystemResponse["database"];
const checkText = (c: Check): string => (c.ok === true ? `Up (${c.latencyMs} ms)` : c.ok === false ? `Down (${c.code})` : "Not checked");
const checkTone = (c: Check) => (c.ok === true ? "ok" : c.ok === false ? "bad" : "off") as "ok" | "bad" | "off";
/** The administrator's everyday destinations, named and described by the registry (as the classic Platform overview listed them). */
const SHORTCUTS = ["/admin/traders", "/admin/distribution", "/admin/ai", "/admin/audit", "/admin/data-sources", "/integrations"] as const;

export function OverviewTab({ go }: { go: (t: CcTab) => void }) {
  const q = useOpsOverview(), sys = useAdminSystem();
  return (
    <div className="ds-grid">
      <Attention go={go} deadLetters={sys.data ? (sys.data.outbox.available ? sys.data.outbox.deadLetter : null) : sys.error ? null : undefined} />
      <Grid main>
        <Panel title="Platform status" meta={q.data ? <span className="ds-status">{stateBadge(q.data.overall)}<Freshness at={q.data.asOf} staleAfterSec={120} badAfterSec={900} /></span> : null} flush>
          <Async q={q}>{(d) => {
            const t = d.tiles;
            const rows: Array<{ id: string; tab: CcTab; name: string; state: string; detail: ReactNode }> = [
              { id: "api", tab: "services", name: "API", state: t.api.state, detail: `${t.api.requests} requests · ${(t.api.errorRate * 100).toFixed(2)}% server errors${t.api.p95Ms !== null ? ` · p95 ${t.api.p95Ms.toFixed(0)} ms` : ""}` },
              { id: "database", tab: "services", name: "Database", state: t.database.state, detail: "Pools, latency, failures" },
              { id: "redis", tab: "services", name: "Redis", state: t.redis.state, detail: "Connectivity, memory, limiter" },
              { id: "workers", tab: "workers", name: "Workers", state: t.workers.state, detail: "Heartbeats and job progress" },
              { id: "queues", tab: "workers", name: "Queues", state: t.queues.state, detail: "Waiting work is moving" },
              { id: "scheduler", tab: "scheduler", name: "Scheduler", state: t.scheduler.state, detail: "Durable runs, missed slots" },
              { id: "budgets", tab: "spend", name: "Uncertain spend", state: t.budgets.state, detail: `${t.budgets.uncertain} open item(s)` },
              { id: "alerts", tab: "alerts", name: "Alerts", state: t.alerts.state, detail: `${t.alerts.open} open · ${t.alerts.critical} critical` },
              { id: "backups", tab: "recovery", name: "Backups", state: t.backups.state, detail: "Local, off-host and restore proof" },
              { id: "canary", tab: "recovery", name: "End-to-end canary", state: t.canary.state, detail: "Synthetic run, scanner to outcome" },
              ...(t.host ? [{ id: "host", tab: "recovery" as CcTab, name: "Host disk", state: t.host.state, detail: <span data-testid="host-disk">{hostDiskText(t.host)}</span> }] : []),
            ];
            return (<>
              <DataTable caption="Platform status by component (a row opens its section)" rows={rows} rowKey={(r) => r.id} onOpen={(r) => go(r.tab)} columns={[
                { key: "name", header: "Component", render: (r) => <span className="ds-status"><Dot tone={TONE[r.state] ?? "off"} />{r.name}</span>, sort: (r) => r.name },
                { key: "state", header: "State", render: (r) => stateBadge(r.state), sort: (r) => r.state },
                { key: "detail", header: "Evidence", render: (r) => <span className="ds-muted">{r.detail}</span> },
              ]} />
              <p className="ds-muted ds-small cc-pad">As of {when(d.asOf)}. Overall is the worst state of any component. &quot;No evidence yet&quot; (UNKNOWN) means the platform has recorded nothing to judge, never that it is fine.</p>
            </>);
          }}</Async>
        </Panel>
        <div className="ds-grid">
          <Posture />
          <BackupsCard />
        </div>
      </Grid>
      <Panel title="Administration">
        <ul className="cc-links" aria-label="Administration shortcuts">
          {SHORTCUTS.map((p) => { const s = findScreen(p); return s ? <li key={p}><Link href={p} className="ds-strong">{s.title}</Link><span className="ds-muted ds-small">{s.purpose.split(/(?<=[.:])\s/)[0]}</span></li> : null; })}
        </ul>
        <p className="ds-muted ds-small">Safety controls (kill switch, trading, intake) change only through the owner-run safety-control tool; nothing on this page changes a control.</p>
      </Panel>
    </div>
  );
}

/** Each line is a count the server returned, with where it is handled. */
function Attention({ go, deadLetters }: { go: (t: CcTab) => void; deadLetters: number | null | undefined }) {
  const req = useAccountRequests(), appr = useAdminNewsApprovals(), al = useOpsAlerts();
  const reqs = req.data ? req.data.requests.filter((r) => r.status === "PENDING_APPROVAL").length : null, apprs = appr.data ? appr.data.approvals.filter((x) => x.status === "PENDING").length : null;
  const open = al.data ? al.data.alerts.filter((x) => x.state === "OPEN") : null, critical = open ? open.filter((x) => x.severity === "CRITICAL").length : 0;
  const count = (q: { isLoading: boolean; error: unknown }, n: number | null | undefined): string | null => (q.isLoading || n === undefined ? null : q.error || n === null ? null : String(n));
  const why = (q: { isLoading: boolean; error: unknown }, n: number | null | undefined) => (q.isLoading || n === undefined ? "Loading" : "Could not be read");
  const sysQ = { isLoading: deadLetters === undefined, error: deadLetters === null ? true : null };
  return (
    <Metrics label="Needs your attention">
      <Metric label="Account requests waiting" source="GET /admin/account-requests" value={count(req, reqs)} missingReason={why(req, reqs)} sub={<Link href="/admin/traders">Traders</Link>} />
      <Metric label="Source and Actor approvals" source="GET /admin/news-approvals" value={count(appr, apprs)} missingReason={why(appr, apprs)} sub={<Link href="/admin/news-approvals">News approvals</Link>} />
      <Metric label={critical > 0 ? `Open alerts (${critical} critical)` : "Open alerts"} source="GET /admin/operations/alerts" value={count(al, open ? open.length : null)} missingReason={why(al, open ? open.length : null)}
        sub={<Button size="sm" variant="ghost" onClick={() => go("alerts")}>Go to alerts</Button>} />
      <Metric label="Dead-lettered intake messages" source="GET /admin/system (outbox)" value={count(sysQ, deadLetters)} missingReason={deadLetters === undefined ? "Loading" : "The outbox counts could not be read"} sub={<Link href="/admin/data-sources">Data sources</Link>} />
    </Metrics>
  );
}

function Posture() {
  const q = useAdminSystem();
  return (
    <Panel title="Safety posture and dependencies" meta={q.data ? <Badge tone={q.data.status === "ok" ? "ok" : "bad"}>{q.data.status === "ok" ? "API OK" : "API degraded"}</Badge> : null}>
      <Async q={q}>{(d) => (<>
        {!d.runtimeState.available && <Callout tone="warn"><strong>Unreadable.</strong> The runtime safety state could not be read. The values below are the fail-closed values the processes act on (trading off, kill switch on).</Callout>}
        <KeyValue rows={[
          ["Trading", <Badge key="t" tone={d.runtimeState.TRADING_ENABLED ? "ok" : "off"}>{d.runtimeState.TRADING_ENABLED ? "Enabled (paper only)" : "Disabled"}</Badge>],
          ["Telegram intake", <Badge key="i" tone={d.runtimeState.INTAKE_ENABLED ? "ok" : "off"}>{d.runtimeState.INTAKE_ENABLED ? "Enabled" : "Disabled"}</Badge>],
          ["Kill switch", <Badge key="k" tone={d.runtimeState.KILL_SWITCH_ACTIVE ? "bad" : "ok"}>{d.runtimeState.KILL_SWITCH_ACTIVE ? "ACTIVE: new risk is blocked" : "Off"}</Badge>],
          ["Database", <Badge key="d" tone={checkTone(d.database)}>{checkText(d.database)}</Badge>],
          ["Redis (queue transport)", <Badge key="r" tone={checkTone(d.redis)}>{checkText(d.redis)}</Badge>],
          ["API process", `${d.service} · up ${d.uptimeSeconds} s`],
        ]} />
        <h3 className="cc-h3">Telegram intake outbox</h3>
        {d.outbox.available ? (
          <KeyValue rows={[["Pending (incl. retrying)", d.outbox.pending], ["Processing", d.outbox.processing], ["Dead letter", <span key="dl" className="ds-status"><Badge tone={d.outbox.deadLetter === 0 ? "ok" : "bad"}>{d.outbox.deadLetter}</Badge>{d.outbox.deadLetter > 0 && <span className="ds-muted ds-small">needs the operator (outbox-deadletter tool)</span>}</span>], ["Completed", d.outbox.completed]]} />
        ) : <p className="ds-muted ds-small"><Badge>Unavailable</Badge> The outbox counts could not be read.</p>}
      </>)}</Async>
    </Panel>
  );
}

function BackupsCard() {
  const b = useOpsBackups(), sys = useAdminSystem();
  const s = (st: string) => <Badge tone={/OK|VERIFIED/.test(st) ? "ok" : /FAILED/.test(st) ? "bad" : "off"}>{words(st).toLowerCase()}</Badge>;
  return (
    <Panel title="Backups and restore proof" meta={b.data ? <Freshness at={b.data.asOf} staleAfterSec={900} /> : null}>
      <Async q={b}>{(d) => (
        <KeyValue rows={[
          ["Local encrypted copy", <span key="l" className="ds-status">{s(d.local.status)}{d.local.at && <Freshness at={d.local.at} staleAfterSec={86_400 + 3600} badAfterSec={2 * 86_400} />}</span>],
          ["Off-host copy", <span key="o" className="ds-status">{s(d.offhost.state)}{d.offhost.at && <Freshness at={d.offhost.at} staleAfterSec={86_400 + 3600} badAfterSec={2 * 86_400} />}</span>],
          ["Restore drill", <span key="r" className="ds-status">{s(d.restoreDrill.state)}{d.restoreDrill.at && <Freshness at={d.restoreDrill.at} staleAfterSec={8 * 86_400} badAfterSec={15 * 86_400} />}</span>],
          ["Last successful backup (API)", sys.data ? (sys.data.lastSuccessfulBackupAt ? when(sys.data.lastSuccessfulBackupAt) : <span className="ds-muted">not reported</span>) : null],
          ["Last audit verification (API)", sys.data ? (sys.data.lastSuccessfulAuditVerificationAt ? when(sys.data.lastSuccessfulAuditVerificationAt) : <span className="ds-muted">not reported</span>) : null],
        ]} />
      )}</Async>
      <p className="ds-muted ds-small">&quot;Not reported&quot; means the monitor status files are not mounted into this API, not that a backup failed.</p>
    </Panel>
  );
}
