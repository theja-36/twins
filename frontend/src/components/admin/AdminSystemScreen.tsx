"use client";
import { MasterDetail, Note, ReviewPanel, RSection, StatusPill } from "@/ui/reference";
import type { ReactNode } from "react";
import { useAccountRequests } from "@/api/hooks";
import { useAdminNewsApprovals } from "@/api/newsHooks";
import { useOpsAlerts } from "@/api/opsHooks";

import { useAdminSystem } from "@/api/adminHooks";
import type { AdminSystemResponse } from "@/api/adminTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import Link from "next/link";
import { AvailabilityBadge } from "@/ui/badges";
import { Icon, iconFor } from "@/ui/icons";
import { SplitBar } from "@/ui/viz";
import { KeyFigures } from "@/ui/workstation";
import { findScreen } from "@/nav/registry";
import { Banner, Button, PageHead, Stat } from "@/ui/primitives";
import { DataRegion } from "@/ui/state";
import { LoadedAt } from "@/components/desk/parts";

type Check = AdminSystemResponse["database"];
const checkText = (c: Check): string => (c.ok === true ? `Up (${c.latencyMs} ms)` : c.ok === false ? `Down (${c.code})` : "Not checked");
/** The administrator's everyday destinations, as the registry names and describes them. */
const SHORTCUTS = ["/admin/traders", "/admin/distribution", "/admin/operations", "/admin/alerts", "/admin/audit", "/admin/ai"] as const;
const Dot = ({ on, text }: { on: boolean | "unknown"; text: string }) => <span className={`badge ${on === true ? "b-ok" : on === false ? "b-na" : "b-neutral"}`}>{text}</span>;

/**
 * Platform overview (administrators only): what the API reports about itself. Served by `/admin/system` with the administrator's own session; the shared service key never reaches this server. No private trader data is
 * in the response. Values are shown exactly as reported. Anything the backend does not report (worker and scheduler heartbeat, queue depth, audit trail, security events, data-source health) is listed as unavailable.
 */
/**
 * ATTENTION (Phase 3 layout: the administrator's landing answers "what needs me?" first). Each line is a count the server returned, with the screen where it is handled. A source that could
 * not be read says so on its own line; nothing is summed across sources.
 */
function AttentionQueue({ deadLetters }: { deadLetters: number | null }) {
  const req = useAccountRequests(), appr = useAdminNewsApprovals(), al = useOpsAlerts();
  const line = (q: { isLoading: boolean; error: unknown; data: unknown }, n: number | null) => (q.isLoading ? <span className="muted">…</span> : q.error || n === null ? <span className="muted">could not be read</span> : <span className={`card-count ${n > 0 ? "" : "zero"}`}>{n}</span>);
  const reqs = req.data ? req.data.requests.filter((r) => r.status === "PENDING_APPROVAL").length : null, apprs = appr.data ? appr.data.approvals.filter((x) => x.status === "PENDING").length : null;
  const open = al.data ? al.data.alerts.filter((x) => x.state === "OPEN") : null, critical = open ? open.filter((x) => x.severity === "CRITICAL").length : 0;
  const items: Array<{ key: string; title: string; sub: string; count: ReactNode; href: string; cta: string }> = [
    { key: "req", title: "Account requests waiting", sub: "traders and administrators who asked for access", count: line(req, reqs), href: "/admin/traders", cta: "Trader Management" },
    { key: "appr", title: "Source and Actor approvals waiting", sub: "news licences and paid Actor runs need a second administrator", count: line(appr, apprs), href: "/admin/news-approvals", cta: "News Source Approvals" },
    { key: "al", title: critical > 0 ? `Open alerts (${critical} critical)` : "Open alerts", sub: "security, budget, backup and pipeline alerts", count: line(al, open ? open.length : null), href: "/admin/operations", cta: "Operations Centre" },
    { key: "dl", title: "Dead-lettered intake messages", sub: "Telegram messages the pipeline could not process", count: deadLetters === null ? <span className="muted">not available</span> : <span className={`card-count ${deadLetters > 0 ? "" : "zero"}`}>{deadLetters}</span>, href: "/admin/data-sources", cta: "Data Sources" },
  ];
  return (
    <RSection n={1} icon="bell" title="Needs your attention" className="page-block" testId="admin-attention">
      <ul className="alist">{items.map((i) => <li key={i.key} data-testid={`attn-${i.key}`}><div className="min-w-0"><p className="a-t m-0">{i.title} {i.count}</p><p className="a-s m-0">{i.sub}</p></div><Link className="btn" href={i.href}>{i.cta}</Link></li>)}</ul>
    </RSection>
  );
}

export function AdminSystemScreen() {
  const q = useAdminSystem(), d = q.data;
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: false, privateRoute: false });
  return (
    <>
      <PageHead eyebrow="Platform" title="Platform overview" art="system-health" subtitle="Platform health and safety posture at a glance." status={d ? <span className={`badge ${d.status === "ok" ? "b-neutral" : "b-alert"}`}>{d.status === "ok" ? "API OK" : "DEGRADED"}</span> : undefined} facts={d ? <><span>Service <b>{d.service}</b></span><span>Read-only</span></> : undefined}><p>Service health and safety posture as the API reports them. Read-only: nothing here changes a control. No private trader data is shown to an administrator.</p></PageHead>
      <div className="grid">
        <Note tone="info" icon="info">Administrators see the platform, not traders' decisions, capital or positions. Safety controls are changed only by the operator tools.</Note>
        <DataRegion state={state} what="platform status" deniedNote="Only an administrator may view the platform overview." onRetry={() => void q.refetch()}>
          {d && (
            <>
              <KeyFigures label="Platform at a glance">
                <Stat icon="gauge" tone={d.status === "ok" ? "green" : "amber"} label="API" value={d.status === "ok" ? "OK" : "Degraded"} sub={<>up <span className="num">{d.uptimeSeconds}</span> s · {d.service}</>} />
                <Stat icon="source" tone="blue" label="Database" value={d.database.ok === true ? "Up" : d.database.ok === false ? "Down" : "Not checked"} sub={checkText(d.database)} />
                <Stat icon="layers" tone="grey" label="Redis" value={d.redis.ok === true ? "Up" : d.redis.ok === false ? "Down" : "Not checked"} sub={checkText(d.redis)} />
                <Stat icon="shield" tone={d.runtimeState.KILL_SWITCH_ACTIVE ? "amber" : "grey"} label="Trading" value={d.runtimeState.TRADING_ENABLED ? "Paper only" : "Disabled"} sub={d.runtimeState.KILL_SWITCH_ACTIVE ? "kill switch active: new risk blocked" : "kill switch off"} />
                <Stat icon="alert" tone="amber" hot={d.outbox.available && d.outbox.deadLetter > 0} label="Dead letters" value={d.outbox.available ? <span className="num">{d.outbox.deadLetter}</span> : <span className="muted">—</span>} sub="Telegram intake outbox" />
              </KeyFigures>
              <MasterDetail listLabel="Platform" detailId="sys-review" list={<>
                <AttentionQueue deadLetters={d.outbox.available ? d.outbox.deadLetter : null} />
                  <RSection n={2} icon="shield" className="page-block" id="sys-f" title="Safety posture" aside={<span className="inline-row"><LoadedAt updatedAt={q.dataUpdatedAt} /><Button onClick={() => void q.refetch()}><Icon name="refresh" />Refresh</Button></span>}>
                    {!d.runtimeState.available && <Banner label="UNREADABLE">The runtime safety state could not be read. The values below are the fail-closed values the processes act on (trading off, kill switch on).</Banner>}
                    <ul className="posture" aria-label="Safety posture">
                      <li><span className="po-ic" aria-hidden="true"><Icon name="candles" /></span><div><b>Trading</b><span className="xs muted">Paper only; live trading is never enabled here</span></div><Dot on={d.runtimeState.TRADING_ENABLED} text={d.runtimeState.TRADING_ENABLED ? "Enabled (paper only)" : "Disabled"} /></li>
                      <li><span className="po-ic" aria-hidden="true"><Icon name="send" /></span><div><b>Telegram intake</b><span className="xs muted">Messages from the registered channels</span></div><Dot on={d.runtimeState.INTAKE_ENABLED} text={d.runtimeState.INTAKE_ENABLED ? "Enabled" : "Disabled"} /></li>
                      <li><span className="po-ic" aria-hidden="true"><Icon name="shield" /></span><div><b>Kill switch</b><span className="xs muted">Blocks new risk on every account while active</span></div><Dot on={!d.runtimeState.KILL_SWITCH_ACTIVE} text={d.runtimeState.KILL_SWITCH_ACTIVE ? "ACTIVE: new risk is blocked" : "Off"} /></li>
                    </ul>
                  </RSection>
                  <RSection n={3} icon="inbox" className="page-block" id="sys-o" title="Ingestion queue (Telegram intake outbox)">
                    {d.outbox.available ? (
                      <>
                        <SplitBar label="Outbox rows by state" parts={[{ name: "Completed", count: d.outbox.completed, tone: "c" }, { name: "Pending", count: d.outbox.pending, tone: "a" }, { name: "Processing", count: d.outbox.processing, tone: "b" }, { name: "Dead letter", count: d.outbox.deadLetter, tone: "loss" }]} />
                        <dl className="kv stack mt-3">
                          <dt>Pending (incl. retrying)</dt><dd className="num">{d.outbox.pending}</dd>
                          <dt>Processing</dt><dd className="num">{d.outbox.processing}</dd>
                          <dt>Dead letter</dt><dd><Dot on={d.outbox.deadLetter === 0} text={String(d.outbox.deadLetter)} /> {d.outbox.deadLetter > 0 && <span className="small muted">needs the operator (outbox-deadletter tool)</span>}</dd>
                          <dt>Completed</dt><dd className="num">{d.outbox.completed}</dd>
                        </dl>
                      </>
                    ) : <p className="small muted"><AvailabilityBadge kind="UNAVAILABLE" /> The outbox counts could not be read.</p>}
                  </RSection>
                </>} detail={<ReviewPanel kind="Platform Review" label="Platform review" status={<StatusPill tone={d.status === "ok" ? "ok" : "bad"}>{d.status === "ok" ? "API OK" : "Degraded"}</StatusPill>} title="Platform health" meta={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
                  <RSection n={4} icon="server" className="page-block" id="sys-d" title="Dependencies">
                    <dl className="kv stack">
                      <dt>Database</dt><dd><Dot on={d.database.ok} text={checkText(d.database)} /></dd>
                      <dt>Redis (queue transport)</dt><dd><Dot on={d.redis.ok} text={checkText(d.redis)} /></dd>
                      <dt>API process uptime</dt><dd className="num">{d.uptimeSeconds} s</dd>
                    </dl>
                  </RSection>
                  <RSection n={5} icon="history" className="page-block" id="sys-b" title="Backups and audit verification">
                    <dl className="kv stack">
                      <dt>Last successful backup</dt><dd>{d.lastSuccessfulBackupAt ? formatIst(d.lastSuccessfulBackupAt) : <span className="muted">not reported</span>}</dd>
                      <dt>Last successful audit verification</dt><dd>{d.lastSuccessfulAuditVerificationAt ? formatIst(d.lastSuccessfulAuditVerificationAt) : <span className="muted">not reported</span>}</dd>
                    </dl>
                    <p className="small muted">&quot;Not reported&quot; means the monitor status files are not mounted into this API, not that a backup failed.</p>
                  </RSection>
                  <RSection n={6} icon="list" className="page-block" id="sys-go" title="Administration">
                    <ul className="shortcuts" aria-label="Administration shortcuts">
                      {SHORTCUTS.map((p) => { const sc = findScreen(p); return sc ? <li key={p}><Link href={p}><span className="po-ic" aria-hidden="true"><Icon name={iconFor(p, sc.icon)} /></span><span className="min-w-0"><b>{sc.title}</b><span className="xs muted">{sc.purpose.split(/(?<=[.:])\s/)[0]}</span></span><Icon name="arrow" /></Link></li> : null; })}
                    </ul>
                  </RSection>
                </ReviewPanel>} />
            </>
          )}
        </DataRegion>
        <RSection n={7} icon="lock" className="page-block" folded id="sys-n" title="Not available">
          <ul className="plain rows-gap">
            {[["Worker and scheduler health", "These processes have no status route; their state is visible only in the host's container logs."], ["Job queue depth", "Queue depth and failed jobs are not exposed by any read route yet."], ["Audit trail and security events", "The immutable audit trail is verified by the operator's audit-verify tool; there is no browser read route for events."], ["Data-source health", "Provider and feed health is reported by the operator tooling, not by an API route."], ["Operational controls", "Safety controls (kill switch, trading, intake) change only through the owner-run safety-control tool."]].map(([t, x]) => (
              <li key={t} className="cluster base"><AvailabilityBadge kind="UNAVAILABLE" /> <b>{t}</b> <span className="small muted">{x}</span></li>
            ))}
          </ul>
        </RSection>
      </div>
    </>
  );
}
