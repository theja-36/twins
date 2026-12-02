"use client";
import Link from "next/link";
import { RSection } from "@/ui/reference";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { deriveState, type ApiError } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Button, PageHead } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { Dialog } from "@/ui/dialog";
import { LoadedAt } from "@/components/desk/parts";
import { OPS_SECTIONS, RECONCILE_REFUSAL, useOpsAlerts, useOpsApi, useOpsAudit, useOpsBackups, useOpsBudgets, useOpsCanary, useOpsCapture, useOpsDatabase, useOpsOverview, useOpsProviders, useOpsReconciliations, useOpsRedis, useOpsReservations, useOpsScheduler, useOpsWorkers, useReconcile, type OpsSection } from "@/api/opsHooks";
import type { CaptureChannelT, OpsScheduler, OpsState, UncertainItemT } from "@/api/opsTypes";
import { Explain } from "@/ui/primitives";

/**
 * R3 OPERATIONS CENTRE (administrators only). Thirteen sections, each read independently: a section that cannot be read says so (UNAVAILABLE) and never guesses healthy. Health comes from recorded
 * PROGRESS (heartbeats, job and loop progress, schedule history), not from a process existing or a connection answering. The one action, reconciling an uncertain AI or Apify reservation, needs
 * provider evidence, a reason and a typed confirmation, and the database door re-checks every rule. No trader-private content appears anywhere: owners are 12-hex pseudonyms.
 */
const LABEL: Record<OpsSection, string> = { overview: "Overview", api: "API", database: "Database", redis: "Redis", workers: "Queues & workers", scheduler: "Scheduler", providers: "Providers", budgets: "AI & Apify usage", reservations: "Uncertain reservations", alerts: "Alerts", history: "Job history", reconciliations: "Recovery & reconciliation", audit: "Audit" };
const TONE: Record<string, string> = { HEALTHY: "b-ok", DEGRADED: "b-warn", STALE: "b-warn", FAILED: "b-alert", UNKNOWN: "b-neutral", UNAVAILABLE: "b-na", DISABLED: "b-neutral" };
const STATE_TEXT: Record<string, string> = { HEALTHY: "Healthy", DEGRADED: "Degraded", STALE: "Stale", FAILED: "Failed", UNKNOWN: "Unknown", UNAVAILABLE: "Unavailable", DISABLED: "Disabled" };
export function OpsStateBadge({ state }: { state: OpsState | "DISABLED" | string }) { return <span className={`badge ${TONE[state] ?? "b-neutral"}`} data-ops-state={state}>{STATE_TEXT[state] ?? state}</span>; }
const when = (v: string | null | undefined): ReactNode => (v ? formatIst(v) : <span className="muted">none</span>);
const ms = (v: number | null | undefined): string => (v === null || v === undefined ? "—" : `${v.toFixed(v < 10 ? 1 : 0)} ms`); // display formatting only
const usd = (v: number | null | undefined): string => (v === null || v === undefined ? "—" : `$${v.toFixed(v < 1 ? 4 : 2)}`);
const age = (s: number | null | undefined): string => (s === null || s === undefined ? "—" : s < 120 ? `${s}s` : s < 7200 ? `${(s / 60).toFixed(0)} min` : `${(s / 3600).toFixed(0)} h`);
const mib = (b: number | null | undefined): string | null => (b === null || b === undefined ? null : `${(b / 1048576).toFixed(0)} MiB`);
type Q = { isLoading: boolean; error: unknown; data?: unknown; dataUpdatedAt: number; refetch: () => unknown };
const regionState = (q: Q, empty = false) => deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty, privateRoute: false });
/** Phase 4: each frame is a numbered reference section; the number is the frame's place in the Operations Centre, so [05] always means queues and workers. */
const FRAME_N: Record<string, [number, string]> = { "ops-overview": [1, "gauge"], "ops-api": [2, "server"], "ops-db": [3, "source"], "ops-redis": [4, "layers"], "ops-workers": [5, "queue"], "ops-history": [6, "history"], "ops-scheduler": [7, "clock"], "ops-providers": [8, "plug"], "ops-budgets": [9, "coins"], "ops-reservations": [10, "hourglass"], "ops-alerts": [11, "alert"], "ops-backups": [12, "shield"], "ops-ledger": [13, "doc"], "ops-audit": [14, "audit"], "ops-canary": [15, "pulse"], "ops-capture": [16, "send"] };
function Frame({ id, title, q, what, children, empty, emptyHint, health }: { id: string; title: string; q: Q; what: string; children: ReactNode; empty?: boolean; emptyHint?: string; health?: string }) {
  return (
    <RSection n={FRAME_N[id]?.[0] ?? 1} icon={FRAME_N[id]?.[1] ?? "server"} id={id} title={title} className="page-block" aside={<span className="cluster g10">{health && <OpsStateBadge state={health} />}<LoadedAt updatedAt={q.dataUpdatedAt} /><Button onClick={() => void q.refetch()}>Refresh</Button></span>}>
      <DataRegion state={regionState(q, empty)} what={what} emptyHint={emptyHint} deniedNote="Only an administrator may view the Operations Centre." unavailableReason="This section could not be read right now; nothing is assumed healthy." onRetry={() => void q.refetch()}>{children}</DataRegion>
    </RSection>
  );
}
const Kv = ({ items }: { items: Array<[string, ReactNode]> }) => (
  <dl className="ops-kv">{items.map(([k, v]) => <div key={k}><dt className="xs muted">{k}</dt><dd>{v}</dd></div>)}</dl>
);

/** display only: one decimal, cut (not rounded) from three, so the figure never reads better than the disk is (the frontend calls no Math helpers) */
const gib = (bytes: number): string => { const t = (bytes / 1024 ** 3).toFixed(3); return t.slice(0, t.indexOf(".") + 2); };
const HOST_DISK_NOTE: Record<string, string> = { OK: "", WARN: " · low", CRITICAL: " · critically low", UNKNOWN: "" };
function hostDiskText(h: { level: string; freeBytes: number | null; totalBytes: number | null; freePercent: number | null }): string {
  if (h.level === "UNKNOWN" || h.freeBytes === null || h.totalBytes === null || h.freePercent === null) return "Free space could not be read";
  return `${gib(h.freeBytes)} GiB free of ${gib(h.totalBytes)} GiB (${h.freePercent}%)${HOST_DISK_NOTE[h.level] ?? ""}`;
}
function Overview({ go }: { go: (s: OpsSection) => void }) {
  const q = useOpsOverview(), d = q.data;
  const tiles: Array<[OpsSection, string, OpsState, ReactNode]> = d ? [
    ["api", "API", d.tiles.api.state, <>{d.tiles.api.requests} requests · {(d.tiles.api.errorRate * 100).toFixed(2)}% 5xx · p95 {ms(d.tiles.api.p95Ms)}</>], ["database", "Database", d.tiles.database.state, "Pools, latency, failures"],
    ["redis", "Redis", d.tiles.redis.state, "Connectivity, memory, limiter"], ["workers", "Workers", d.tiles.workers.state, "Heartbeat and job progress"], ["workers", "Queues", d.tiles.queues.state, "Waiting work is moving"],
    ["scheduler", "Scheduler", d.tiles.scheduler.state, "Durable runs, missed slots"], ["reservations", "Uncertain spend", d.tiles.budgets.state, <>{d.tiles.budgets.uncertain} open item(s)</>],
    ["alerts", "Alerts", d.tiles.alerts.state, <>{d.tiles.alerts.open} open · {d.tiles.alerts.critical} critical</>], ["reconciliations", "Backups", d.tiles.backups.state, "See Recovery for evidence"], ["reconciliations", "End-to-end canary", d.tiles.canary.state, "Synthetic run, scanner to outcome"],
    // Step 45: free disk space of the host (a full disk stopped the platform twice). Shown only when the API sends it; an unreadable reading is UNKNOWN, never healthy.
    ...(d.tiles.host ? [["alerts", "Host disk", d.tiles.host.state, <span key="h" data-testid="host-disk">{hostDiskText(d.tiles.host)}</span>] as [OpsSection, string, OpsState, ReactNode]] : []),
  ] : [];
  return (
    <Frame id="ops-overview" title="Overview" q={q} what="operations overview" health={d?.overall}>
      <ul className="ops-tiles">{tiles.map(([s, t, st, sub], i) => <li key={`${t}-${i}`}><button type="button" className="panel ops-tile" onClick={() => go(s)}><span className="ops-tile-h"><b>{t}</b><OpsStateBadge state={st} /></span><span className="xs muted">{sub}</span></button></li>)}</ul>
      {d && <p className="small muted">As of {formatIst(d.asOf)}. Overall is the worst state of any tile. UNKNOWN means the platform has no evidence yet (for example no heartbeat recorded), never that it is fine.</p>}
    </Frame>
  );
}

function ApiSection() {
  const q = useOpsApi(), d = q.data;
  return (
    <Frame id="ops-api" title="API" q={q} what="API metrics" health={d ? (d.errorRate > 0.05 ? "DEGRADED" : "HEALTHY") : undefined} empty={!!d && d.requests === 0} emptyHint="No request has been counted by this API process yet.">
      {d && <>
        <Kv items={[["Uptime", age(d.uptimeSeconds)], ["Requests", d.requests], ["5xx rate", `${(d.errorRate * 100).toFixed(2)}%`], ["p50 / p95 / p99", `${ms(d.latencyMs.p50)} / ${ms(d.latencyMs.p95)} / ${ms(d.latencyMs.p99)}`], ["Unauthenticated (401)", d.authFailures.unauthenticated], ["Forbidden (403)", d.authFailures.forbidden], ["Rate-limited (429)", d.rateLimitRejections], ["Limiter degraded", d.rateLimitDegraded]]} />
        <DataTable wide caption="Requests by route template" rowKey={(r) => r.route} rows={d.routes} columns={[
          { key: "r", header: "Route", render: (r) => <code className="xs">{r.route}</code> }, { key: "n", header: "Requests", align: "right", render: (r) => <span className="num">{r.total}</span> },
          { key: "e", header: "5xx", align: "right", render: (r) => <span className={`badge ${r.errorRate > 0 ? "b-alert" : "b-neutral"}`}>{(r.errorRate * 100).toFixed(1)}%</span> },
          { key: "c", header: "Status classes", hideOnMobile: true, render: (r) => <span className="xs">{Object.entries(r.byClass).map(([k, v]) => `${k} ${v}`).join(" · ")}</span> },
          { key: "p", header: "p95", align: "right", render: (r) => <span className="num">{ms(r.latencyMs.p95)}</span> },
        ]} />
        <p className="small muted">{d.note}</p>
      </>}
    </Frame>
  );
}

function DatabaseSection() {
  const q = useOpsDatabase(), d = q.data;
  return (
    <Frame id="ops-db" title="Database" q={q} what="database metrics" health={d ? (d.pools.some((p) => p.state === "FAILED") ? "FAILED" : d.pools.some((p) => p.state !== "HEALTHY") ? "DEGRADED" : "HEALTHY") : undefined}>
      {d && <>
        <DataTable wide caption="Connection pools (one per database role)" rowKey={(r) => r.pool} rows={d.pools} columns={[
          { key: "p", header: "Pool", render: (r) => <><b>{r.pool}</b><div className="xs muted">{r.roleUsage.data?.role ?? "role unreadable"}</div></> }, { key: "s", header: "State", render: (r) => <OpsStateBadge state={r.state} /> },
          { key: "c", header: "Total / idle / waiting", render: (r) => (r.connections ? <span className="num">{r.connections.total} / {r.connections.idle} / {r.connections.waiting ?? "—"}{r.connections.max ? ` (max ${r.connections.max})` : ""}</span> : <span className="muted">not instrumented</span>) },
          { key: "a", header: "Acquire p95", align: "right", render: (r) => <span className="num">{ms(r.acquireMs.p95)}</span> }, { key: "q", header: "Query p95", align: "right", render: (r) => <span className="num">{ms(r.queryMs.p95)}</span> },
          { key: "l", header: "Slow", align: "right", render: (r) => <span className="num">{r.slowQueries}</span> },
          { key: "e", header: "Failures", hideOnMobile: true, render: (r) => (r.queryErrors.length || r.acquireErrors.length ? <span className="xs">{[...r.queryErrors.map((e) => `${e.kind}/${e.sqlstateClass} ${e.count}`), ...r.acquireErrors.map((e) => `checkout ${e.kind} ${e.count}`)].join(" · ")}</span> : <span className="muted xs">none</span>) },
          { key: "w", header: "Own sessions (lock waits)", hideOnMobile: true, render: (r) => (r.roleUsage.data ? <span className="num">{r.roleUsage.data.sessions ?? 0} ({r.roleUsage.data.lock_waits ?? 0})</span> : <span className="muted">—</span>) },
        ]} />
        <Kv items={[["Deadlocks (database, cumulative)", String(d.database.data?.deadlocks ?? "unreadable")], ["Rolled-back transactions", String(d.database.data?.rollbacks ?? "—")], ["Slow-query threshold", `${d.slowQueryThresholdMs} ms`]]} />
        <p className="small muted">{d.note}</p>
      </>}
    </Frame>
  );
}

function RedisSection() {
  const q = useOpsRedis(), d = q.data;
  const conf = d?.clients.filter((c) => c.configured) ?? [];
  return (
    <Frame id="ops-redis" title="Redis" q={q} what="Redis status" health={d ? (conf.length ? (conf.some((c) => c.state === "FAILED") ? "FAILED" : conf.some((c) => c.state !== "HEALTHY") ? "DEGRADED" : "HEALTHY") : "UNKNOWN") : undefined}>
      {d && <>
        <DataTable caption="Redis clients" rowKey={(r) => r.client} rows={d.clients} columns={[
          { key: "c", header: "Client", render: (r) => <b>{r.client === "queue" ? "Queue transport" : "Rate limiter"}</b> }, { key: "s", header: "State", render: (r) => (r.configured ? <OpsStateBadge state={r.state} /> : <span className="badge b-neutral">Not configured</span>) },
          { key: "p", header: "Ping", align: "right", render: (r) => <span className="num">{r.ping?.data !== undefined && r.ping?.data !== null ? ms(r.ping.data) : "—"}</span> },
          { key: "e", header: "Connection events", render: (r) => <span className="xs">{(r.events ?? []).map((e) => `${e.event} ${e.count}`).join(" · ") || "none"}</span> },
        ]} />
        <Kv items={[["Memory used", mib(d.memory.data?.usedBytes) ?? (d.memory.state === "UNKNOWN" ? "not configured" : "unavailable")], ["Max memory", d.memory.data?.maxBytes ? mib(d.memory.data.maxBytes) : d.memory.data ? "no limit set" : "—"], ["Eviction policy", d.memory.data?.policy ?? "—"], ["Limiter degraded", d.rateLimiter.degradedActivations]]} />
        <p className="small muted">{d.note}</p>
      </>}
    </Frame>
  );
}

function WorkersSection() {
  const q = useOpsWorkers(), d = q.data;
  return (
    <Frame id="ops-workers" title="Queues & workers" q={q} what="worker and queue status" health={d?.workerState} empty={!!d && d.processes.length === 0 && d.queues.length === 0}>
      {d && <>
        <DataTable wide caption="Processes (own heartbeat)" rowKey={(r) => r.instanceId} rows={d.processes} columns={[
          { key: "c", header: "Process", render: (r) => <><b>{r.component}</b><div className="xs muted">{r.instanceId}</div></> }, { key: "s", header: "Health", render: (r) => <><OpsStateBadge state={r.verdict.state} />{r.verdict.reasons.length > 0 && <div className="xs muted">{r.verdict.reasons.join(", ")}</div>}</> },
          { key: "b", header: "Last beat", render: (r) => <span>{age(r.beatAgeSeconds)} ago</span> }, { key: "r", header: "Database role", hideOnMobile: true, render: (r) => <code className="xs">{r.dbRole}</code> },
          { key: "j", header: "Jobs done / failed / retried / stalled", hideOnMobile: true, render: (r) => <span className="num xs">{r.details.queues.map((x) => `${x.name}: ${x.completed}/${x.failed}/${x.retried}/${x.stalled}`).join(" · ") || "—"}</span> },
          { key: "l", header: "Loops", hideOnMobile: true, render: (r) => <span className="xs">{r.details.loops.map((l) => `${l.name} ${l.lastTickAt ? "ticked" : "not yet"}${l.lastFailureCode ? ` (${l.lastFailureCode})` : ""}`).join(" · ") || "—"}</span> },
          { key: "e", header: "Worst event-loop block", align: "right", hideOnMobile: true, render: (r) => <span className="num">{ms(r.details.eventLoopMaxBlockMs)}</span> },
        ]} />
        {d.previous && d.previous.count > 0 && <details data-testid="ops-previous-instances"><summary className="small">Earlier instances: {d.previous.count} (replaced by a later start; not counted in the health)</summary>
          <DataTable wide caption="Most recent earlier instances" rowKey={(r) => r.instanceId} rows={d.previous.recent} columns={[
            { key: "c", header: "Process", render: (r) => <><b>{r.component}</b><div className="xs muted">{r.instanceId}</div></> },
            { key: "e", header: "How it ended", render: (r) => <span>{r.endedAs === "STOPPED" ? "Stopped cleanly" : "No final heartbeat (a crash, a kill or a reboot)"}</span> },
            { key: "s", header: "Started", hideOnMobile: true, render: (r) => when(r.startedAt) }, { key: "b", header: "Last beat", render: (r) => when(r.lastBeatAt) },
          ]} />
          <p className="small muted">{d.previous.note}</p>
        </details>}
        <DataTable wide caption="Queues (live counts, judged by consumer progress)" rowKey={(r) => r.name} rows={d.queues} columns={[
          { key: "n", header: "Queue", render: (r) => <b>{r.name}</b> }, { key: "s", header: "Health", render: (r) => <><OpsStateBadge state={r.verdict.state} />{r.verdict.reasons.length > 0 && <div className="xs muted">{r.verdict.reasons.join(", ")}</div>}</> },
          { key: "w", header: "Waiting", align: "right", render: (r) => <span className="num">{r.waiting ?? "—"}</span> }, { key: "a", header: "Active", align: "right", render: (r) => <span className="num">{r.active ?? "—"}</span> },
          { key: "f", header: "Failed", align: "right", render: (r) => <span className="num">{r.failed ?? "—"}</span> }, { key: "o", header: "Oldest waiting", render: (r) => <span>{age(r.oldestWaitingAgeSeconds)}</span> },
          { key: "c", header: "Consumers", align: "right", hideOnMobile: true, render: (r) => <span className="num">{r.workers ?? "—"}</span> },
        ]} />
        <p className="small muted">{d.note}</p>
      </>}
    </Frame>
  );
}

type SchedOk = Extract<OpsScheduler, { schedules: unknown }>;
function SchedulerSection({ history }: { history?: boolean }) {
  const q = useOpsScheduler(), raw = q.data, d = raw && "schedules" in raw ? (raw as SchedOk) : null;
  const unavailable = !!raw && !d;
  const health = d ? (d.scheduler ? (d.schedules.some((s) => s.state === "FAILED") ? "FAILED" : d.schedules.some((s) => s.state === "DEGRADED") || d.scheduler.verdict.state !== "HEALTHY" ? "DEGRADED" : "HEALTHY") : "UNKNOWN") : unavailable ? "UNAVAILABLE" : undefined;
  if (history) return (
    <Frame id="ops-history" title="Job history" q={q} what="scheduled job history" empty={!!d && d.history.length === 0} emptyHint="No scheduled run has been recorded yet.">
      {d && <DataTable wide caption="Scheduled runs (newest first, last 24 h)" rowKey={(r) => `${r.scheduleId}-${r.slot}`} rows={d.history.slice(0, 100)} columns={[
        { key: "s", header: "Schedule", render: (r) => <b>{r.scheduleId}</b> }, { key: "t", header: "Slot", render: (r) => when(r.slot) },
        { key: "o", header: "Outcome", render: (r) => <span className={`badge ${r.outcome === "RAN" ? "b-ok" : r.outcome === "FAILED" || r.outcome === "MISSED" ? "b-alert" : "b-neutral"}`}>{r.outcome.replace(/_/g, " ")}{r.catchUp ? " · catch-up" : ""}</span> },
        { key: "d", header: "Duration", align: "right", render: (r) => <span className="num">{ms(r.durationMs)}</span> }, { key: "e", header: "Code", render: (r) => (r.errorCode ? <code className="xs">{r.errorCode}</code> : <span className="muted xs">—</span>) },
        { key: "i", header: "Instance", hideOnMobile: true, render: (r) => <span className="xs muted">{r.instanceId}</span> },
      ]} />}
    </Frame>
  );
  return (
    <Frame id="ops-scheduler" title="Scheduler" q={q} what="scheduler status" health={health}>
      {unavailable && <p className="small">The scheduler status could not be read; nothing is assumed healthy.</p>}
      {d && <>
        {!d.scheduler && <Banner tone="warn" label="NO HEARTBEAT">No scheduler heartbeat has been recorded, so no schedule can be evaluated. This is UNKNOWN, not healthy.</Banner>}
        {d.scheduler && <Kv items={[["Instance", d.scheduler.instanceId], ["Heartbeat", <OpsStateBadge key="v" state={d.scheduler.verdict.state} />], ["Time zone", d.scheduler.timezone ?? "—"], ["Exchange holidays configured", d.exchangeHolidaysConfigured ? "yes" : "no (holiday slots are expected and reported if missed)"]]} />}
        <DataTable wide caption="Schedules and their catch-up policy" rowKey={(r) => r.id} rows={d.schedules} columns={[
          { key: "i", header: "Schedule", render: (r) => <><b>{r.id}</b><div className="xs muted"><code>{r.cron}</code> {r.timezone}</div></> }, { key: "s", header: "State", render: (r) => <OpsStateBadge state={r.state} /> },
          { key: "p", header: "Policy", render: (r) => <span className="badge b-neutral">{r.policy.replace(/_/g, " ")}</span> }, { key: "l", header: "Last run", render: (r) => (r.lastRun ? <>{when(r.lastRun.slot)} <span className="xs muted">{r.lastRun.outcome}</span></> : <span className="muted">none</span>) },
          { key: "n", header: "Next expected", render: (r) => (r.detectable ? when(r.nextExpectedAt) : <span className="xs">cannot evaluate ({r.detectError})</span>) },
          { key: "m", header: "Missed (unrecorded / open)", align: "right", render: (r) => <span className={`badge ${r.unaccountedMissed.length + r.openMissed > 0 ? "b-alert" : "b-neutral"}`}>{r.unaccountedMissed.length} / {r.openMissed}</span> },
        ]} />
        <p className="small muted">{d.note}</p>
      </>}
    </Frame>
  );
}

function ProvidersSection() {
  const q = useOpsProviders(), d = q.data, rows = d?.integrations.data ?? [];
  return (<>
    <Frame id="ops-providers" title="Providers" q={q} what="provider integration status" empty={!!d && rows.length === 0 && d.providerOutcomes.timeouts.length === 0} emptyHint="No integration has been configured and no provider failure was recorded this month.">
      {d && <>
        {d.integrations.state === "UNAVAILABLE" && <Banner tone="warn" label="UNAVAILABLE">The integration summary could not be read.</Banner>}
        <DataTable wide caption="Integrations by provider and state (authentication and ingestion are separate)" rowKey={(r) => `${r.providerId}-${r.adminState}-${r.authState}-${r.connectivityState}-${r.ingestionState}`} rows={rows} columns={[
          { key: "p", header: "Provider", render: (r) => <b>{r.providerId}</b> }, { key: "a", header: "Authentication", render: (r) => <span className="badge b-neutral">{r.authState}</span> },
          { key: "c", header: "Connectivity", render: (r) => <span className="badge b-neutral">{r.connectivityState}</span> }, { key: "i", header: "Ingestion", render: (r) => <span className="badge b-neutral">{r.ingestionState}</span> },
          { key: "n", header: "Instances", align: "right", render: (r) => <span className="num">{r.instances}</span> }, { key: "t", header: "Last test ok / failed", align: "right", hideOnMobile: true, render: (r) => <span className="num">{r.lastTestOk} / {r.lastTestFailed}</span> },
        ]} />
        <DataTable caption="Provider timeouts and errors (this month)" rowKey={(r) => `${r.provider}-${r.model}-${r.outcome}`} rows={d.providerOutcomes.timeouts} columns={[
          { key: "p", header: "Provider / model", render: (r) => <>{r.provider} <span className="xs muted">{r.model}</span></> }, { key: "o", header: "Outcome", render: (r) => <span className="badge b-warn">{r.outcome}</span> }, { key: "n", header: "Requests", align: "right", render: (r) => <span className="num">{r.requests}</span> },
        ]} />
        <p className="small muted">{d.note}</p>
      </>}
    </Frame>
    <CaptureFrame />
  </>);
}

const CAPTURE_TEXT: Record<string, string> = { OK: "No warning", GAPS: "Ids not stored", DELAYED: "Captured late", GAPS_AND_DELAYED: "Ids not stored; captured late", NOTHING_STORED: "Nothing stored", NOT_CHECKABLE: "Not checked (Bot API only)" };
const CAPTURE_TONE: Record<string, string> = { OK: "b-ok", GAPS: "b-warn", DELAYED: "b-warn", GAPS_AND_DELAYED: "b-warn", NOTHING_STORED: "b-na", NOT_CHECKABLE: "b-na" };
const METHOD_TEXT: Record<string, string> = { api_live: "live capture", api_history: "history import", bot_webhook: "Bot API" };
/** CL-01 (step 27): the message types, in the order a person reads them; the two most telling stay on a phone. */
type MsgType = "NEW_SIGNAL" | "REVISION" | "CANCEL" | "EXIT_UPDATE" | "TARGET_UPDATE" | "PERFORMANCE_CLAIM" | "COMMENTARY" | "UNCLASSIFIED";
const TYPE_COLS: ReadonlyArray<readonly [MsgType, string]> = [["NEW_SIGNAL", "New calls"], ["REVISION", "Revisions"], ["CANCEL", "Cancels"], ["EXIT_UPDATE", "Exits"], ["TARGET_UPDATE", "Target changes"], ["PERFORMANCE_CLAIM", "Result claims"], ["COMMENTARY", "Commentary"], ["UNCLASSIFIED", "Not typed"]];
const REVIEW_TEXT: Record<string, string> = { PARSE_AMBIGUOUS: "the parser found it ambiguous", PARSE_UNSUPPORTED: "a call on an underlying the parser does not read", FOLLOW_UP_NOT_A_REPLY: "follow-up words, but not a reply: not linked to a call by guess", CLAIM_WITH_FOLLOW_UP_WORDING: "a call and a change in one message, not a reply" };
const secsText = (v: number | null): string => (v === null ? "—" : v < 120 ? `${v.toFixed(1)} s` : `${(v / 60).toFixed(1)} min`); // display formatting only
const idRange = (lo: number | null, hi: number | null): string => (lo === null || hi === null ? "—" : lo === hi ? `${lo}` : `${lo}–${hi}`);
/** TG-14 / TG-15 (Phase 9 step 22): Telegram capture coverage, capture delay and message-sequence gaps, from the stored rows only. */
function CaptureFrame() {
  const q = useOpsCapture(), d = q.data, ch = d?.channels ?? [];
  const health = !d ? undefined : ch.some((c) => c.state === "GAPS" || c.state === "DELAYED" || c.state === "GAPS_AND_DELAYED") ? "DEGRADED" : ch.length > 0 && ch.every((c) => c.state === "OK") ? "HEALTHY" : "UNKNOWN";
  const gaps = ch.flatMap((c) => c.sequence.gaps.map((g) => ({ ...g, channel: c.channel, key: `${c.sourceId ?? c.channel}-${g.afterId}` }))).sort((a, b) => b.unexplained - a.unexplained).slice(0, 20);
  const spans = ch.flatMap((c) => c.spans.map((s) => ({ ...s, channel: c.channel, key: `${c.sourceId ?? c.channel}-${s.method}` })));
  const notes = ch.flatMap((c) => c.notes.map((n) => ({ channel: c.channel, n })));
  const typed = ch.flatMap((c) => (c.messageTypes && c.messageTypes.counted > 0 ? [{ channel: c.channel, key: `${c.sourceId ?? c.channel}-types`, t: c.messageTypes }] : []));
  const review = ch.flatMap((c) => (c.messageTypes?.review ?? []).map((r) => ({ ...r, channel: c.channel, key: `${c.sourceId ?? c.channel}-${r.externalId}` })));
  return (
    <Frame id="ops-capture" title="Telegram capture coverage" q={q} what="the capture coverage report" health={health} empty={!!d && ch.length === 0} emptyHint="No channel has a message stored in the window and no channel is ACTIVE in the registry.">
      {d && ch.length > 0 && <>
        <p className="small" data-testid="capture-policy">Over the last {d.window.days} days ({d.policyVersion}). A warning is raised for {d.policy.gapAlertMinIds} or more message ids in a row that are not stored and that no observed deletion explains, or for a live message accepted more than {d.policy.delayBudgetSeconds} s after its own time.</p>
        <DataTable wide caption="Channels" rowKey={(c: CaptureChannelT) => c.sourceId ?? c.channel} rows={ch} columns={[
          { key: "c", header: "Channel", wrap: true, render: (c) => <><b>{c.channel}</b><div><span className={`badge ${CAPTURE_TONE[c.state] ?? "b-neutral"}`} data-testid="capture-state">{CAPTURE_TEXT[c.state] ?? c.state}</span></div></> },
          { key: "s", header: "Stored", align: "right", render: (c) => <span className="num">{c.sequence.stored}<div className="xs muted">ids {idRange(c.sequence.lowestId, c.sequence.highestId)}</div></span> },
          { key: "m", header: "Ids not stored", align: "right", render: (c) => <span className="num">{c.sequence.unexplained}<div className="xs muted">{c.sequence.deletedObserved} more seen deleted</div></span> },
          { key: "d", header: "Capture delay (median / 95% / most)", hideOnMobile: true, render: (c) => (c.delay.measured === 0 ? <span className="muted">not measured</span> : <span className="xs">{secsText(c.delay.p50Seconds)} / {secsText(c.delay.p95Seconds)} / {secsText(c.delay.maxSeconds)} over {c.delay.measured} live message(s)</span>) },
          { key: "l", header: "Late", align: "right", render: (c) => <span className="num">{c.delay.overBudget}</span> },
        ]} />
        {gaps.length > 0 && <DataTable wide caption="Runs of message ids not stored (largest first)" rowKey={(g) => g.key} rows={gaps} columns={[
          { key: "c", header: "Channel", render: (g) => <b>{g.channel}</b> }, { key: "r", header: "Between ids", render: (g) => <span className="num">{g.afterId} and {g.beforeId}</span> },
          { key: "u", header: "Not stored", align: "right", render: (g) => <span className="num">{g.unexplained}</span> }, { key: "x", header: "Seen deleted", align: "right", hideOnMobile: true, render: (g) => <span className="num">{g.deletedObserved}</span> },
          { key: "w", header: "Between", hideOnMobile: true, render: (g) => <span className="xs">{formatIst(g.afterAt)} and {formatIst(g.beforeAt)}</span> },
        ]} />}
        {spans.length > 0 && <DataTable wide caption="What each capture method holds, and cannot see" rowKey={(s) => s.key} rows={spans} columns={[
          { key: "c", header: "Channel", render: (s) => <b>{s.channel}</b> }, { key: "m", header: "Method", render: (s) => METHOD_TEXT[s.method] ?? s.method },
          { key: "n", header: "Messages", align: "right", render: (s) => <span className="num">{s.messages}</span> }, { key: "r", header: "Range", hideOnMobile: true, render: (s) => <span className="xs">{s.firstAt ? formatIst(s.firstAt) : "—"} to {s.lastAt ? formatIst(s.lastAt) : "—"}{s.firstSeenEdited > 0 ? ` · ${s.firstSeenEdited} first seen edited` : ""}</span> },
          { key: "b", header: "Cannot see", wrap: true, render: (s) => <span className="xs">{s.blindSpots.join("; ")}</span> },
        ]} />}
        {typed.length > 0 && <DataTable wide caption="What each channel posted, by type" rowKey={(c) => c.key} rows={typed} columns={[
          { key: "c", header: "Channel", render: (c) => <><b>{c.channel}</b><div className="xs muted">newest {c.t.counted} of the window{c.t.counted >= c.t.limit ? " (the limit)" : ""}</div></> },
          ...TYPE_COLS.map(([t, h]) => ({ key: t, header: h, align: "right" as const, hideOnMobile: t !== "NEW_SIGNAL" && t !== "UNCLASSIFIED", render: (c: (typeof typed)[number]) => <span className="num" data-testid={t === "UNCLASSIFIED" ? "capture-unclassified" : undefined}>{c.t.byType[t] ?? 0}</span> })),
        ]} />}
        {review.length > 0 && <DataTable wide caption="Messages a person should look at (not typed by the rules)" rowKey={(r) => r.key} rows={review} columns={[
          { key: "c", header: "Channel", render: (r) => <b>{r.channel}</b> }, { key: "w", header: "When", render: (r) => <span className="xs">{formatIst(r.at)}</span> },
          { key: "r", header: "Why", render: (r) => <span className="xs">{REVIEW_TEXT[r.reason ?? ""] ?? "uncertain"}</span> }, { key: "x", header: "Message (first 140 characters)", wrap: true, hideOnMobile: true, render: (r) => <span className="xs">{r.excerpt}</span> },
        ]} />}
        {notes.length > 0 && <ul className="xs muted" data-testid="capture-notes">{notes.map((x) => <li key={`${x.channel}-${x.n}`}><b>{x.channel}:</b> {x.n}</li>)}</ul>}
        {typed.length > 0 && <p className="small m-0" data-testid="capture-labels-link">How often are these types right? <Link className="a-t" href="/admin/message-labels">Measure them against a person&apos;s blind labels</Link> (Message labels, TG-10).</p>}
      </>}
      {d && <p className="small muted">{d.note}</p>}
    </Frame>
  );
}

function BudgetsSection() {
  const q = useOpsBudgets(), d = q.data, ai = d?.ai.data ?? null;
  const open = (d?.uncertainSummary.data ?? []).filter((r) => r.category !== "AI_RECONCILED");
  return (
    <Frame id="ops-budgets" title="AI & Apify usage" q={q} what="usage" health={d ? (d.uncertainSummary.state === "UNAVAILABLE" ? "UNAVAILABLE" : open.length ? "DEGRADED" : "HEALTHY") : undefined}>
      {d && <>
        <Kv items={[["AI committed (platform, month)", usd(ai?.["platformMonthUsd"])], ["AI actual (provider-reported)", usd(ai?.["platformActualMonthUsd"])], ["AI estimated (never shown as actual)", usd(ai?.["platformEstimatedMonthUsd"])], ["AI uncertain (worst case kept)", usd(ai?.["platformUncertainMonthUsd"])], ["AI still reserved", usd(ai?.["platformReservedMonthUsd"])],
          ["Apify actual (month)", usd(d.news.data?.actualUsd)], ["Apify reserved (month)", usd(d.news.data?.reservedUsd)]]} />
        <DataTable caption="Uncertain and reconciled spend" rowKey={(r) => `${r.kind}-${r.category}`} rows={d.uncertainSummary.data ?? []} columns={[
          { key: "k", header: "Kind", render: (r) => <b>{r.kind === "NEWS" ? "Apify" : "AI"}</b> }, { key: "c", header: "Category", render: (r) => <span className={`badge ${r.category === "AI_RECONCILED" ? "b-ok" : "b-warn"}`}>{r.category.replace(/_/g, " ")}</span> },
          { key: "n", header: "Items", align: "right", render: (r) => <span className="num">{r.n}</span> }, { key: "t", header: "Amount", align: "right", render: (r) => <span className="num">{usd(r.totalUsd)}</span> }, { key: "o", header: "Oldest", render: (r) => when(r.oldestAt) },
        ]} />
        <ul className="small bullets">{Object.entries(d.classes).map(([k, v]) => <li key={k}><b>{k}</b>: {v}</li>)}</ul>
      </>}
    </Frame>
  );
}

const DECISIONS: Record<string, Array<"SETTLE_ACTUAL" | "RELEASE_NOT_STARTED" | "CONFIRM_NOT_BILLED" | "ESCALATE">> = { AI_UNCERTAIN_COST: ["SETTLE_ACTUAL", "CONFIRM_NOT_BILLED", "ESCALATE"], AI_UNSETTLED: ["SETTLE_ACTUAL", "RELEASE_NOT_STARTED", "ESCALATE"], NEWS_START_UNCERTAIN: ["SETTLE_ACTUAL", "RELEASE_NOT_STARTED", "ESCALATE"], NEWS_RUN_UNSETTLED: ["SETTLE_ACTUAL", "ESCALATE"] };
const EVIDENCE: Record<string, string[]> = { SETTLE_ACTUAL: ["PROVIDER_USAGE_REPORT", "PROVIDER_INVOICE", "PROVIDER_RUN_USAGE"], RELEASE_NOT_STARTED: ["PROVIDER_CONFIRMED_NOT_STARTED", "PROVIDER_CONFIRMED_NOT_BILLED"], CONFIRM_NOT_BILLED: ["PROVIDER_CONFIRMED_NOT_BILLED"], ESCALATE: ["NONE", "PROVIDER_USAGE_REPORT", "PROVIDER_INVOICE", "PROVIDER_RUN_USAGE"] };
const DECISION_TEXT: Record<string, string> = { SETTLE_ACTUAL: "Settle on the provider-reported cost", RELEASE_NOT_STARTED: "Release: the provider confirms it never started / was never billed", CONFIRM_NOT_BILLED: "Confirm the uncertain attempt was not billed", ESCALATE: "Escalate (record the case, change nothing)" };
const atStake = (i: UncertainItemT): number => (i.category === "AI_UNCERTAIN_COST" ? (i.uncertainUsd ?? 0) : i.reservedUsd);
/** A fresh idempotency key per decision attempt (the same key is re-sent on a retry, so a retried request is recorded once). */
const newKey = (): string => { const b = new Uint8Array(16); crypto.getRandomValues(b); return `ops-${[...b].map((x) => x.toString(16).padStart(2, "0")).join("")}`; };
const firstEvidence = (d: string): string => (EVIDENCE[d] ?? ["NONE"])[0] ?? "NONE";

function ReconcileDialog({ item, onClose }: { item: UncertainItemT; onClose: () => void }) {
  const choices = DECISIONS[item.category] ?? ["ESCALATE"];
  const [decision, setDecision] = useState<(typeof choices)[number]>(choices[choices.length - 1] ?? "ESCALATE");
  const [evidenceKind, setEvidenceKind] = useState(firstEvidence(decision));
  const [evidenceRef, setEvidenceRef] = useState(""); const [reason, setReason] = useState(""); const [amount, setAmount] = useState(""); const [typed, setTyped] = useState("");
  const key = useRef(newKey()); const m = useReconcile(); const f = useId();
  const pick = (d: typeof decision) => { setDecision(d); setEvidenceKind(firstEvidence(d)); key.current = newKey(); };
  const amt = Number(amount), stake = atStake(item);
  const problems = [
    decision === "SETTLE_ACTUAL" && !(amount !== "" && Number.isFinite(amt) && amt >= 0 && amt <= stake) ? `Enter the provider-reported amount (0 to ${usd(stake)}).` : null,
    evidenceKind !== "NONE" && !/^[A-Za-z0-9_.:/#-]{4,120}$/.test(evidenceRef) ? "Enter the evidence reference (4-120 characters: letters, digits, . : / # _ -)." : null,
    reason.trim().length < 10 ? "Give a reason of at least 10 characters." : null,
    typed !== "RECONCILE" ? "Type RECONCILE to confirm." : null,
  ].filter((x): x is string => x !== null);
  const err = m.error as ApiError | null; const code = err?.reasons?.[0] ?? err?.code;
  const submit = () => { if (problems.length || m.isPending) return; m.mutate({ kind: item.kind, runId: item.runId, decision, ...(decision === "SETTLE_ACTUAL" ? { amountUsd: amt } : {}), evidenceKind: evidenceKind as never, evidenceRef: evidenceKind === "NONE" ? "none" : evidenceRef, reason: reason.trim(), idempotencyKey: key.current, confirm: "RECONCILE" }); };
  return (
    <Dialog open onClose={onClose} title={`Reconcile ${item.kind === "NEWS" ? "Apify" : "AI"} reservation`} actions={m.isSuccess ? undefined : <Button variant="primary" onClick={submit} disabled={problems.length > 0 || m.isPending} aria-describedby={`${f}-p`}>{m.isPending ? "Recording…" : "Record decision"}</Button>}>
      {m.isSuccess ? <p role="status"><b>{m.data.result === "RECORDED" ? "Recorded." : "Already recorded (same request)."}</b> The decision is in the append-only ledger and the audit trail.</p> : <div className="ops-form">
        <p>Run <code className="xs">{item.runId}</code> · owner <code className="xs">{item.ownerRef}</code> · {item.category.replace(/_/g, " ")} · at stake <b>{usd(stake)}</b>{item.externalRunRecorded ? " · a provider run id was recorded" : ""}.</p>
        <fieldset><legend className="small"><b>Decision</b></legend>{choices.map((c) => <label key={c} className="ops-radio"><input type="radio" name={`${f}-d`} checked={decision === c} onChange={() => pick(c)} /> {DECISION_TEXT[c]}</label>)}</fieldset>
        <label className="ops-field"><span className="small"><b>Evidence kind</b></span><select value={evidenceKind} onChange={(e) => setEvidenceKind(e.target.value)}>{(EVIDENCE[decision] ?? ["NONE"]).map((k) => <option key={k} value={k}>{k.replace(/_/g, " ").toLowerCase()}</option>)}</select></label>
        {evidenceKind !== "NONE" && <label className="ops-field"><span className="small"><b>Evidence reference</b> (provider run id, invoice number, usage report reference)</span><input value={evidenceRef} onChange={(e) => setEvidenceRef(e.target.value)} maxLength={120} autoComplete="off" spellCheck={false} /></label>}
        {decision === "SETTLE_ACTUAL" && <label className="ops-field"><span className="small"><b>Provider-reported amount (USD)</b>, at most {usd(stake)}</span><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>}
        <label className="ops-field"><span className="small"><b>Reason</b> (10-500 characters; stored in the ledger, never in the audit trail)</span><textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} /></label>
        <label className="ops-field"><span className="small">Type <b>RECONCILE</b> to confirm</span><input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></label>
        <ul id={`${f}-p`} className="xs muted bullets">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        {m.isError && <p role="alert" className="small"><b>Not recorded.</b> {RECONCILE_REFUSAL[code ?? ""] ?? "The request could not be completed; nothing was changed."}</p>}
      </div>}
    </Dialog>
  );
}

function ReservationsSection() {
  const q = useOpsReservations(), d = q.data; const [open, setOpen] = useState<UncertainItemT | null>(null);
  return (
    <Frame id="ops-reservations" title="Uncertain reservations" q={q} what="uncertain reservations" health={d ? (d.items.length ? "DEGRADED" : "HEALTHY") : undefined} empty={!!d && d.items.length === 0} emptyHint="Nothing is uncertain: every AI and Apify reservation is settled or released.">
      <Banner tone="info" label="WORST CASE KEPT">Each item stays counted at its worst case until an administrator records provider evidence. An Apify run with a recorded provider run id is never re-sent and never released as &lsquo;not started&rsquo;.</Banner>
      {d && <DataTable wide caption="Uncertain AI and Apify reservations" rowKey={(r) => `${r.kind}-${r.runId}`} rows={d.items} columns={[
        { key: "k", header: "Kind", render: (r) => <><b>{r.kind === "NEWS" ? "Apify" : "AI"}</b><div className="xs muted">{r.category.replace(/_/g, " ")}</div></> }, { key: "a", header: "Age", render: (r) => when(r.createdAt) },
        { key: "s", header: "At stake", align: "right", render: (r) => <span className="num">{usd(atStake(r))}</span> }, { key: "o", header: "Owner", hideOnMobile: true, render: (r) => <code className="xs">{r.ownerRef}</code> },
        { key: "e", header: "Evidence on record", hideOnMobile: true, render: (r) => <span className="xs">{r.kind === "AI" ? `${r.provider ?? "?"}/${r.model ?? "?"} · ${r.attempts.map((x) => `${x.outcome ?? "?"}${x.code ? `:${x.code}` : ""}`).join(", ") || "no attempt"}` : `${r.sourceId ?? "?"} · provider run ${r.externalRunRecorded ? "recorded" : "not recorded"} · run ${r.runStatus ?? "?"}`}</span> },
        { key: "x", header: "", render: (r) => <Button onClick={() => setOpen(r)}>Reconcile…</Button> },
      ]} />}
      {open && <ReconcileDialog item={open} onClose={() => setOpen(null)} />}
    </Frame>
  );
}

function AlertsSection() {
  const q = useOpsAlerts(), d = q.data;
  const openN = d?.alerts.filter((a) => a.state === "OPEN") ?? [];
  return (
    <Frame id="ops-alerts" title="Alerts" q={q} what="operational alerts" health={d ? (openN.some((a) => a.severity === "CRITICAL") ? "FAILED" : openN.length ? "DEGRADED" : "HEALTHY") : undefined} empty={!!d && d.alerts.length === 0} emptyHint="No operational alert has been raised.">
      {d && <>
        <DataTable wide caption="Operational alerts (in-app; external delivery shown separately)" rowKey={(r) => r.id} rows={d.alerts} columns={[
          { key: "s", header: "Severity", render: (r) => <span className={`badge ${r.severity === "CRITICAL" ? "b-alert" : r.severity === "WARNING" ? "b-warn" : "b-neutral"}`}>{r.severity}</span> },
          { key: "t", header: "Alert", render: (r) => <><b>{r.summary}</b><div className="xs muted">{r.ruleId} · {r.subject}</div></> }, { key: "o", header: "State", render: (r) => <span className={`badge ${r.state === "OPEN" ? "b-warn" : "b-ok"}`}>{r.state}</span> },
          { key: "n", header: "Seen", align: "right", render: (r) => <span className="num">{r.occurrences}×</span> }, { key: "l", header: "Last seen", hideOnMobile: true, render: (r) => when(r.lastSeenAt) },
          { key: "d", header: "External delivery", render: (r) => <span className={`badge ${r.deliveryState === "DELIVERED" ? "b-ok" : r.deliveryState === "FAILED" ? "b-alert" : "b-neutral"}`}>{r.deliveryState.replace(/_/g, " ")}{r.deliveryAttempts ? ` · ${r.deliveryAttempts} attempt(s)` : ""}</span> },
        ]} />
        <details><summary className="small">Alert rules ({d.rules.length})</summary><DataTable wide caption="Alert rules" rowKey={(r) => r.id} rows={d.rules} columns={[
          { key: "i", header: "Rule", render: (r) => <><code className="xs">{r.id}</code> <span className={`badge ${r.severity === "CRITICAL" ? "b-alert" : "b-warn"}`}>{r.severity}</span></> }, { key: "t", header: "Trigger", render: (r) => <span className="xs">{r.trigger}</span> },
          { key: "h", header: "Threshold", hideOnMobile: true, render: (r) => <span className="xs">{r.threshold}</span> }, { key: "c", header: "Cooldown", hideOnMobile: true, render: (r) => <span className="xs">{(r.cooldownMs / 60000).toFixed(0)} min</span> },
          { key: "r", header: "Resolves when", hideOnMobile: true, render: (r) => <span className="xs">{r.resolution}</span> },
        ]} /></details>
        <Explain className="small muted">DELIVERED is shown only when the destination confirmed receipt. NOT CONFIGURED means no external destination exists; the alert is still recorded here.</Explain>
      </>}
    </Frame>
  );
}

const FILE_TONE: Record<string, string> = { OK: "b-ok", FAILED: "b-alert", NOT_EXPORTED: "b-na", VERIFIED_OFFHOST: "b-ok", UPLOADED_UNVERIFIED: "b-warn", CROSS_HOST_RESTORE_VERIFIED: "b-ok", SAME_HOST_RESTORE_ONLY: "b-warn", ENCRYPTED_AND_DECRYPT_VERIFIED: "b-ok", VERIFICATION_FAILED: "b-alert" };
const FileBadge = ({ s }: { s: string }) => <span className={`badge ${FILE_TONE[s] ?? "b-neutral"}`}>{s.replace(/_/g, " ")}</span>;
const CANARY_TEXT: Record<string, string> = { PASSED: "Passed", STALE: "Passed, but too long ago", FAILED: "Failed", REFUSED: "Refused (not an isolated database)", NEVER_RUN: "Never run", NOT_CONFIGURED: "No status directory", UNREADABLE: "Unreadable result" };
const STAGE_TONE: Record<string, string> = { PASSED: "b-ok", FAILED: "b-alert", SKIPPED: "b-na" };
/** GR-11 (Phase 8 step 11): the end-to-end canary's last result. Synthetic, on an isolated database: it proves the stages still connect, not anything about markets. */
function CanaryFrame() {
  const q = useOpsCanary(), d = q.data;
  return (
    <Frame id="ops-canary" title="End-to-end canary" q={q} what="the canary's last result" health={d?.opsState}>
      {d && <>
        <Kv items={[["Last result", <span key="s" data-testid="canary-state"><b>{CANARY_TEXT[d.state] ?? d.state}</b></span>], ["Finished", when(d.finishedAt)], ["Age", age(d.ageSeconds)], ["Duration", d.durationMs === null || d.durationMs === undefined ? "—" : `${(d.durationMs / 1000).toFixed(1)} s`],
          ["Database", d.database ? `${d.database.name ?? "?"} (isolated), ${d.database.migrations ?? "?"} migrations` : "—"],
          ["Latency budget", <span key="l" data-testid="canary-latency">{!d.latency ? "not recorded by this run" : d.latency.withinBudget ? `within budget (${(d.latency.totalMs / 1000).toFixed(1)} s of ${(d.latency.totalBudgetMs / 1000).toFixed(0)} s, ${d.latency.version})` : `over budget: ${d.latency.overBudget.map((o) => `${o.stage} ${(o.ms / 1000).toFixed(1)} s > ${(o.budgetMs / 1000).toFixed(1)} s`).join("; ")}`}</span>]]} />
        {d.failure && <p className="small" role="status" data-testid="canary-failure"><b>Failed at {d.failure.stage ?? "an unknown stage"}:</b> {d.failure.message}</p>}
        {d.stages && d.stages.length > 0 && <DataTable caption="Stages, in order" rowKey={(x) => x.name} rows={d.stages} columns={[
          { key: "n", header: "Stage", render: (x) => <b>{x.name.replace(/_/g, " ")}</b> }, { key: "s", header: "Result", render: (x) => <span className={`badge ${STAGE_TONE[x.status] ?? "b-neutral"}`}>{x.status === "PASSED" ? "Passed" : x.status === "FAILED" ? "Failed" : "Not reached"}</span> },
          { key: "t", header: "Time", align: "right", render: (x) => <span className="num">{ms(x.ms)}</span> }, { key: "d", header: "What it showed", hideOnMobile: true, render: (x) => <span className="xs">{x.detail}</span> },
        ]} />}
        {d.history && d.history.length > 1 && <p className="xs muted">Recent runs: {d.history.map((h) => (h.outcome === "PASSED" ? "passed" : `${h.outcome.toLowerCase()}${h.failedStage ? ` at ${h.failedStage.replace(/_/g, " ")}` : ""}`)).join(" · ")}</p>}
        <p className="small muted">{d.note}{d.caveats && d.caveats.length ? ` ${d.caveats.join(" ")}` : ""}{d.state === "STALE" ? ` A passing result older than ${d.maxAgeHours ?? 26} hours does not count.` : ""}</p>
      </>}
    </Frame>
  );
}
function RecoverySection() {
  const b = useOpsBackups(), r = useOpsReconciliations(), bd = b.data, rd = r.data;
  return (
    <>
      <CanaryFrame />
      <Frame id="ops-backups" title="Backup & disaster recovery" q={b} what="backup status" health={bd ? (bd.local.status === "NOT_EXPORTED" ? "UNKNOWN" : bd.local.status === "OK" ? "HEALTHY" : "FAILED") : undefined}>
        {bd && <>
          <DataTable caption="Backup evidence" rowKey={(x) => x.k} rows={[
            { k: "Last local backup", s: bd.local.status, a: bd.local.ageSeconds, x: bd.local.detail ?? "" }, { k: "Integrity (checksums + decrypt test)", s: bd.localVerify.status, a: bd.localVerify.ageSeconds, x: bd.localVerify.problems !== undefined ? `${bd.localVerify.problems} problem(s)` : "" },
            { k: "Encryption", s: bd.encryption, a: null, x: "" }, { k: "Off-host upload", s: bd.offhost.state, a: bd.offhost.ageSeconds, x: bd.offhost.verification.status === "OK" ? "verified off-host" : "no passing off-host verification" },
            { k: "Restore rehearsal", s: bd.restoreDrill.state, a: bd.restoreDrill.ageSeconds, x: bd.restoreDrill.crossHost === false ? "same host: not DR evidence" : "" }, { k: "Audit-chain verification", s: bd.auditVerification.status, a: bd.auditVerification.ageSeconds, x: "" },
          ]} columns={[{ key: "k", header: "Evidence", render: (x) => <b>{x.k}</b> }, { key: "s", header: "Status", render: (x) => <FileBadge s={x.s} /> }, { key: "a", header: "Age", render: (x) => <span>{age(x.a)}</span> }, { key: "x", header: "Note", hideOnMobile: true, render: (x) => <span className="xs">{x.x}</span> }]} />
          <p className="small muted">{bd.note}{bd.statusDirConfigured ? "" : " No status directory is mounted on this API host."}</p>
        </>}
      </Frame>
      <Frame id="ops-ledger" title="Reconciliation ledger" q={r} what="reconciliation decisions" empty={!!rd && rd.items.length === 0} emptyHint="No reconciliation decision has been recorded.">
        {rd && <DataTable wide caption="Reconciliation decisions (append-only)" rowKey={(x) => x.id} rows={rd.items} columns={[
          { key: "t", header: "When", render: (x) => when(x.createdAt) }, { key: "k", header: "Kind", render: (x) => <><b>{x.kind === "NEWS" ? "Apify" : "AI"}</b><div className="xs muted">{x.category.replace(/_/g, " ")}</div></> },
          { key: "d", header: "Decision", render: (x) => <span className="badge b-neutral">{x.decision.replace(/_/g, " ")}</span> }, { key: "a", header: "Amount", align: "right", render: (x) => <span className="num">{usd(x.amountUsd)}</span> },
          { key: "e", header: "Evidence", hideOnMobile: true, render: (x) => <span className="xs">{x.evidenceKind.replace(/_/g, " ").toLowerCase()} · <code>{x.evidenceRef}</code></span> }, { key: "r", header: "Reason", hideOnMobile: true, render: (x) => <span className="xs">{x.reason}</span> },
        ]} />}
      </Frame>
    </>
  );
}

function AuditSection() {
  const q = useOpsAudit(), d = q.data;
  return (
    <Frame id="ops-audit" title="Audit" q={q} what="operations audit events" empty={!!d && d.events.length === 0} emptyHint="No operations audit event yet.">
      {d && <DataTable wide caption="Operations audit events (alerts and reconciliations; codes only)" rowKey={(r) => r.id} rows={d.events} columns={[
        { key: "t", header: "When", render: (r) => when(r.at) }, { key: "e", header: "Event", render: (r) => <code className="xs">{r.eventType}</code> }, { key: "a", header: "Actor", render: (r) => <span className="xs">{r.actorType}{r.actorId ? `:${r.actorId.slice(0, 12)}` : ""}</span> },
        { key: "m", header: "Detail", hideOnMobile: true, render: (r) => <span className="xs">{r.metadata ? Object.entries(r.metadata).map(([k, v]) => `${k}=${String(v)}`).join(" · ") : ""}</span> },
      ]} />}
    </Frame>
  );
}

export function OperationsCentreScreen() {
  const [tab, setTab] = useState<OpsSection>("overview"); const ids = useId(); const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const next = e.key === "ArrowRight" || e.key === "ArrowDown" ? i + 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? OPS_SECTIONS.length - 1 : null;
    if (next === null) return; e.preventDefault(); const s = OPS_SECTIONS[(next + OPS_SECTIONS.length) % OPS_SECTIONS.length] ?? "overview"; setTab(s); refs.current[s]?.focus();
  };
  const body: Record<OpsSection, ReactNode> = { overview: <Overview go={setTab} />, api: <ApiSection />, database: <DatabaseSection />, redis: <RedisSection />, workers: <WorkersSection />, scheduler: <SchedulerSection />, providers: <ProvidersSection />,
    budgets: <BudgetsSection />, reservations: <ReservationsSection />, alerts: <AlertsSection />, history: <SchedulerSection history />, reconciliations: <RecoverySection />, audit: <AuditSection /> };
  return (
    <>
      <PageHead eyebrow="Admin" title="Operations Centre" subtitle="Platform operations from recorded progress: services, queues, providers, spend and recovery." status={<span className="badge b-neutral" title="Administration console: no private trader data">Admin console</span>}><p>Health from recorded progress: heartbeats, job and loop progress, schedule history, alerts and backup evidence. Read-only except one evidenced action: reconciling uncertain provider spend.</p></PageHead>
      <div className="ops-layout rops-layout">
      <div className="ops-tabs rops-tabs" role="tablist" aria-label="Operations Centre sections">
        {OPS_SECTIONS.map((s, i) => <button key={s} ref={(el) => { refs.current[s] = el; }} type="button" role="tab" id={`${ids}-t-${s}`} aria-selected={tab === s} aria-controls={`${ids}-p`} tabIndex={tab === s ? 0 : -1} className={`ops-tab${tab === s ? " on" : ""}`} onClick={() => setTab(s)} onKeyDown={(e) => onKey(e, i)}>{LABEL[s]}</button>)}
      </div>
      <div className="grid" role="tabpanel" id={`${ids}-p`} aria-labelledby={`${ids}-t-${tab}`} tabIndex={0}>{body[tab]}</div>
      </div>
    </>
  );
}
