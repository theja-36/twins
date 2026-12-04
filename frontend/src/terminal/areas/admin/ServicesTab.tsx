"use client";
/** Command Centre · Services: the API process, the database pools and the Redis clients, as the operations relay reports them (classic Operations Centre API / Database / Redis). */
import { useOpsApi, useOpsDatabase, useOpsRedis } from "@/api/opsHooks";
import { Async, Badge, DataTable, KeyValue } from "@/ds/components";
import { Empty, Note, OpsPanel, age, mib, ms, stateBadge } from "./parts";

export function ServicesTab() {
  return <div className="ds-grid"><ApiPanel /><DatabasePanel /><RedisPanel /></div>;
}

function ApiPanel() {
  const q = useOpsApi(), d = q.data;
  return (
    <OpsPanel title="API" testId="cc-api" health={d ? (d.errorRate > 0.05 ? "DEGRADED" : "HEALTHY") : undefined} asOf={d?.asOf} onRefresh={() => void q.refetch()}>
      <Async q={q}>{(d) => d.requests === 0 ? <Empty title="No request counted yet">No request has been counted by this API process yet.</Empty> : (<>
        <KeyValue rows={[["Uptime", age(d.uptimeSeconds)], ["Requests", d.requests], ["5xx rate", `${(d.errorRate * 100).toFixed(2)}%`], ["p50 / p95 / p99", `${ms(d.latencyMs.p50)} / ${ms(d.latencyMs.p95)} / ${ms(d.latencyMs.p99)}`],
          ["Unauthenticated (401)", d.authFailures.unauthenticated], ["Forbidden (403)", d.authFailures.forbidden], ["Rate-limited (429)", d.rateLimitRejections], ["Limiter degraded", d.rateLimitDegraded]]} />
        <DataTable caption="Requests by route template" rows={d.routes} rowKey={(r) => r.route} columns={[
          { key: "r", header: "Route", render: (r) => <span className="ds-mono ds-xsmall">{r.route}</span>, sort: (r) => r.route },
          { key: "n", header: "Requests", num: true, render: (r) => r.total, sort: (r) => r.total },
          { key: "e", header: "5xx", num: true, render: (r) => <Badge tone={r.errorRate > 0 ? "bad" : "off"}>{(r.errorRate * 100).toFixed(1)}%</Badge>, sort: (r) => r.errorRate },
          { key: "c", header: "Status classes", render: (r) => <span className="ds-xsmall">{Object.entries(r.byClass).map(([k, v]) => `${k} ${v}`).join(" · ")}</span> },
          { key: "p", header: "p95", num: true, render: (r) => ms(r.latencyMs.p95), sort: (r) => r.latencyMs.p95 },
        ]} />
        <Note>{d.note}</Note>
      </>)}</Async>
    </OpsPanel>
  );
}

function DatabasePanel() {
  const q = useOpsDatabase(), d = q.data;
  const health = d ? (d.pools.some((p) => p.state === "FAILED") ? "FAILED" : d.pools.some((p) => p.state !== "HEALTHY") ? "DEGRADED" : "HEALTHY") : undefined;
  return (
    <OpsPanel title="Database" testId="cc-db" health={health} asOf={d?.asOf} onRefresh={() => void q.refetch()}>
      <Async q={q}>{(d) => (<>
        <DataTable caption="Connection pools (one per database role)" rows={d.pools} rowKey={(r) => r.pool} columns={[
          { key: "p", header: "Pool", render: (r) => <><div className="ds-strong">{r.pool}</div><div className="ds-muted ds-xsmall">{r.roleUsage.data?.role ?? "role unreadable"}</div></> },
          { key: "s", header: "State", render: (r) => stateBadge(r.state) },
          { key: "c", header: "Total / idle / waiting", render: (r) => (r.connections ? <span className="ds-num">{r.connections.total} / {r.connections.idle} / {r.connections.waiting ?? "—"}{r.connections.max ? ` (max ${r.connections.max})` : ""}</span> : <span className="ds-muted">not instrumented</span>) },
          { key: "a", header: "Acquire p95", num: true, render: (r) => ms(r.acquireMs.p95) },
          { key: "q", header: "Query p95", num: true, render: (r) => ms(r.queryMs.p95) },
          { key: "l", header: "Slow", num: true, render: (r) => r.slowQueries },
          { key: "e", header: "Failures", render: (r) => (r.queryErrors.length || r.acquireErrors.length ? <span className="ds-xsmall">{[...r.queryErrors.map((e) => `${e.kind}/${e.sqlstateClass} ${e.count}`), ...r.acquireErrors.map((e) => `checkout ${e.kind} ${e.count}`)].join(" · ")}</span> : <span className="ds-muted ds-xsmall">none</span>) },
          { key: "w", header: "Own sessions (lock waits)", render: (r) => (r.roleUsage.data ? <span className="ds-num">{r.roleUsage.data.sessions ?? 0} ({r.roleUsage.data.lock_waits ?? 0})</span> : <span className="ds-muted">—</span>) },
        ]} />
        <KeyValue rows={[["Deadlocks (database, cumulative)", String(d.database.data?.deadlocks ?? "unreadable")], ["Rolled-back transactions", String(d.database.data?.rollbacks ?? "—")], ["Slow-query threshold", `${d.slowQueryThresholdMs} ms`]]} />
        <Note>{d.note}</Note>
      </>)}</Async>
    </OpsPanel>
  );
}

function RedisPanel() {
  const q = useOpsRedis(), d = q.data, conf = d?.clients.filter((c) => c.configured) ?? [];
  const health = d ? (conf.length ? (conf.some((c) => c.state === "FAILED") ? "FAILED" : conf.some((c) => c.state !== "HEALTHY") ? "DEGRADED" : "HEALTHY") : "UNKNOWN") : undefined;
  return (
    <OpsPanel title="Redis" testId="cc-redis" health={health} asOf={d?.asOf} onRefresh={() => void q.refetch()}>
      <Async q={q}>{(d) => (<>
        <DataTable caption="Redis clients" rows={d.clients} rowKey={(r) => r.client} columns={[
          { key: "c", header: "Client", render: (r) => <span className="ds-strong">{r.client === "queue" ? "Queue transport" : "Rate limiter"}</span> },
          { key: "s", header: "State", render: (r) => (r.configured ? stateBadge(r.state) : <Badge>Not configured</Badge>) },
          { key: "p", header: "Ping", num: true, render: (r) => (r.ping?.data !== undefined && r.ping?.data !== null ? ms(r.ping.data) : "—") },
          { key: "e", header: "Connection events", render: (r) => <span className="ds-xsmall">{(r.events ?? []).map((e) => `${e.event} ${e.count}`).join(" · ") || "none"}</span> },
        ]} />
        <KeyValue rows={[["Memory used", mib(d.memory.data?.usedBytes) ?? (d.memory.state === "UNKNOWN" ? "not configured" : "unavailable")], ["Max memory", d.memory.data?.maxBytes ? mib(d.memory.data.maxBytes) : d.memory.data ? "no limit set" : "—"], ["Eviction policy", d.memory.data?.policy ?? "—"], ["Limiter degraded", d.rateLimiter.degradedActivations]]} />
        <Note>{d.note}</Note>
      </>)}</Async>
    </OpsPanel>
  );
}
