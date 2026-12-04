"use client";
/**
 * Command Centre · Workers & queues. Health from recorded progress (process heartbeats, job and loop progress; classic Operations Centre "Queues & workers"), then the queue system's own
 * counts and connected workers (classic Workers & Queues, `/admin/observability`). Read-only: nothing here retries, removes or adds a job.
 */
import { useState } from "react";
import { useAdminObservability } from "@/api/adminHooks";
import type { QueueRowT } from "@/api/adminTypes";
import { useOpsWorkers } from "@/api/opsHooks";
import type { OpsWorkers } from "@/api/opsTypes";
import { Async, Badge, Callout, DataTable, Drawer, Freshness, KeyValue, Metric, Metrics } from "@/ds/components";
import { Empty, Note, OpsPanel, age, ms, stateBadge, when } from "./parts";

const QUEUE_ROLE: Record<string, string> = { signal_queue: "Telegram intake processing", market_queue: "Market bars", opportunity_queue: "Independent opportunity scans" };
type Ok = Extract<QueueRowT, { available: true }>;
type Proc = OpsWorkers["processes"][number];

export function WorkersTab() {
  return <div className="ds-grid"><Progress /><QueueBoard /></div>;
}

function Progress() {
  const q = useOpsWorkers(), [open, setOpen] = useState<string | null>(null);
  return (
    <OpsPanel title="Processes and queues (recorded progress)" testId="cc-workers" health={q.data?.workerState} asOf={q.data?.asOf} staleAfterSec={120} onRefresh={() => void q.refetch()}>
      <Async q={q} isEmpty={(d) => d.processes.length === 0 && d.queues.length === 0} empty={<Empty title="No process has reported a heartbeat and no queue was read" />}>{(d) => {
        const sel: Proc | null = d.processes.find((p) => p.instanceId === open) ?? null;
        return (<>
          <DataTable caption="Processes (own heartbeat)" rows={d.processes} rowKey={(p) => p.instanceId} onOpen={(p) => setOpen(p.instanceId)} selected={open} empty={<Empty title="No process has reported a heartbeat" />} columns={[
            { key: "c", header: "Process", render: (p) => <><div className="ds-strong">{p.component}</div><div className="ds-muted ds-mono ds-xsmall">{p.instanceId}</div></>, sort: (p) => p.component },
            { key: "v", header: "Health", render: (p) => <>{stateBadge(p.verdict.state)}{p.verdict.reasons.length > 0 && <div className="ds-muted ds-xsmall">{p.verdict.reasons.join(", ")}</div>}</>, sort: (p) => p.verdict.state },
            { key: "s", header: "Run state", render: (p) => <span className="ds-muted">{p.state.toLowerCase()}</span> },
            { key: "b", header: "Last beat", render: (p) => `${age(p.beatAgeSeconds)} ago`, sort: (p) => p.beatAgeSeconds },
            { key: "r", header: "Database role", render: (p) => <span className="ds-mono ds-xsmall">{p.dbRole}</span> },
          ]} />
          {d.previous && d.previous.count > 0 && <details className="cc-details" data-testid="ops-previous-instances"><summary className="ds-small">Earlier instances: {d.previous.count} (replaced by a later start; not counted in the health)</summary>
            <DataTable caption="Most recent earlier instances" rows={d.previous.recent} rowKey={(r) => r.instanceId} columns={[
              { key: "c", header: "Process", render: (r) => <><div className="ds-strong">{r.component}</div><div className="ds-muted ds-mono ds-xsmall">{r.instanceId}</div></> },
              { key: "e", header: "How it ended", render: (r) => (r.endedAs === "STOPPED" ? "Stopped cleanly" : "No final heartbeat (a crash, a kill or a reboot)") },
              { key: "s", header: "Started", render: (r) => when(r.startedAt) }, { key: "b", header: "Last beat", render: (r) => when(r.lastBeatAt) },
            ]} />
            <Note>{d.previous.note}</Note>
          </details>}
          <DataTable caption="Queues (live counts, judged by consumer progress)" rows={d.queues} rowKey={(x) => x.name} empty={<Empty title="No queues reported" />} columns={[
            { key: "n", header: "Queue", render: (x) => <span className="ds-mono">{x.name}</span>, sort: (x) => x.name },
            { key: "v", header: "Health", render: (x) => <>{x.available ? stateBadge(x.verdict.state) : <Badge>Unreadable</Badge>}{x.verdict.reasons.length > 0 && <div className="ds-muted ds-xsmall">{x.verdict.reasons.join(", ")}</div>}</> },
            { key: "wa", header: "Waiting", num: true, render: (x) => x.waiting ?? "—", sort: (x) => x.waiting ?? -1 },
            { key: "ac", header: "Active", num: true, render: (x) => x.active ?? "—" },
            { key: "fa", header: "Failed", num: true, render: (x) => x.failed ?? "—", sort: (x) => x.failed ?? -1 },
            { key: "ol", header: "Oldest waiting", render: (x) => age(x.oldestWaitingAgeSeconds) },
            { key: "co", header: "Consumers", num: true, render: (x) => x.workers ?? "—" },
          ]} />
          <Note>{d.note}</Note>
          <Drawer open={!!sel} title={sel ? `Process ${sel.component}` : ""} onClose={() => setOpen(null)}>
            {sel && <div className="ds-grid">
              <KeyValue rows={[["Instance", <span key="i" className="ds-mono ds-xsmall">{sel.instanceId}</span>], ["Version", sel.version ?? "not reported"], ["Health", stateBadge(sel.verdict.state)], ["Why", sel.verdict.reasons.join(", ") || "—"],
                ["Started", when(sel.startedAt)], ["Last heartbeat", <Freshness key="b" at={sel.lastBeatAt} staleAfterSec={120} badAfterSec={600} />], ["Heartbeats", sel.beats], ["Database role", <span key="r" className="ds-mono ds-xsmall">{sel.dbRole}</span>],
                ["Worst event-loop block", ms(sel.details.eventLoopMaxBlockMs)]]} />
              <DataTable caption="Jobs done / failed / retried / stalled per queue" rows={sel.details.queues} rowKey={(x) => x.name} empty={<Empty title="This process consumes no queue" />} columns={[
                { key: "n", header: "Queue", render: (x) => <span className="ds-mono ds-xsmall">{x.name}</span> }, { key: "c", header: "Done", num: true, render: (x) => x.completed }, { key: "f", header: "Failed", num: true, render: (x) => x.failed },
                { key: "r", header: "Retried", num: true, render: (x) => x.retried }, { key: "s", header: "Stalled", num: true, render: (x) => x.stalled }, { key: "l", header: "Last failure", render: (x) => x.lastFailureCode ?? "—" },
              ]} />
              <DataTable caption="Loops" rows={sel.details.loops} rowKey={(x) => x.name} empty={<Empty title="This process runs no loop" />} columns={[
                { key: "n", header: "Loop", render: (x) => <span className="ds-mono ds-xsmall">{x.name}</span> }, { key: "t", header: "Last tick", render: (x) => (x.lastTickAt ? when(x.lastTickAt) : "not yet") },
                { key: "f", header: "Failures", num: true, render: (x) => x.failures }, { key: "c", header: "Last failure", render: (x) => x.lastFailureCode ?? "—" },
              ]} />
              {sel.details.notes.length > 0 && <Note>{sel.details.notes.join(" · ")}</Note>}
            </div>}
          </Drawer>
        </>);
      }}</Async>
    </OpsPanel>
  );
}

function QueueBoard() {
  const q = useAdminObservability(), rows = q.data?.queues ?? [], ok = rows.filter((r): r is Ok => r.available), bad = rows.filter((r) => !r.available).map((r) => r.name);
  return (
    <OpsPanel title="Queue system (connected workers)" testId="cc-bull" asOf={q.data?.asOf} staleAfterSec={120} onRefresh={() => void q.refetch()}>
      <Async q={q}>{() => ok.length === 0 ? <Callout tone="warn">The queue system could not be reached, so no queue figures can be shown.</Callout> : (<>
        <Metrics label="Queues at a glance">
          <Metric label="Queues readable" source="GET /admin/observability" value={String(ok.length)} sub={`of ${rows.length}`} />
          <Metric label="Without a connected worker" source="GET /admin/observability" value={String(ok.filter((r) => r.workers === 0).length)} />
          <Metric label="With failed jobs" source="GET /admin/observability" value={String(ok.filter((r) => r.counts.failed > 0).length)} />
        </Metrics>
        {bad.length > 0 && <Callout tone="warn">Not readable: {bad.join(", ")}.</Callout>}
        <DataTable caption="Queues as the queue system reports them" rows={ok} rowKey={(r) => r.name} columns={[
          { key: "n", header: "Queue", render: (r) => <><div className="ds-mono ds-strong">{r.name}</div><div className="ds-muted ds-xsmall">{QUEUE_ROLE[r.name] ?? ""}</div></>, sort: (r) => r.name },
          { key: "w", header: "Workers connected", num: true, render: (r) => <Badge tone={r.workers > 0 ? "ok" : "warn"}>{r.workers}</Badge>, sort: (r) => r.workers },
          { key: "a", header: "Active", num: true, render: (r) => r.counts.active }, { key: "q", header: "Waiting", num: true, render: (r) => r.counts.waiting, sort: (r) => r.counts.waiting },
          { key: "d", header: "Delayed", num: true, render: (r) => r.counts.delayed },
          { key: "f", header: "Failed", num: true, render: (r) => <Badge tone={r.counts.failed > 0 ? "bad" : "off"}>{r.counts.failed}</Badge>, sort: (r) => r.counts.failed },
          { key: "c", header: "Completed", num: true, render: (r) => r.counts.completed },
          { key: "j", header: "Newest job", render: (r) => (r.newestJobAt ? when(r.newestJobAt) : <span className="ds-muted">none yet</span>) },
          { key: "x", header: "Newest failure", render: (r) => (r.newestFailedAt ? when(r.newestFailedAt) : <span className="ds-muted">none</span>) },
        ]} />
        {ok.filter((r) => r.workers === 0 && r.counts.waiting > 0).map((r) => <Callout key={r.name} tone="bad"><strong>{r.name}:</strong> waiting jobs and no connected worker: work is not being picked up.</Callout>)}
        <Note>A connected worker is not proof of health; health from recorded progress is in the panel above. Per-job history and payloads are not listed (payloads stay out of the browser); retry, remove or pause are operator-tool actions.</Note>
      </>)}</Async>
    </OpsPanel>
  );
}
