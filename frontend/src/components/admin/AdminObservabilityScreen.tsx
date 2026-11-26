"use client";
import { useState } from "react";
import { Figures, KV2, MasterDetail, Note, ReviewPanel, RSection, StatusPill, revealDetail } from "@/ui/reference";
import { useAdminObservability } from "@/api/adminHooks";
import type { QueueRowT } from "@/api/adminTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { AvailabilityBadge } from "@/ui/badges";
import { Button, PageHead, Stat } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { KeyFigures } from "@/ui/workstation";
import { LoadedAt } from "@/components/desk/parts";

const QUEUE_ROLE: Record<string, string> = { signal_queue: "Telegram intake processing", market_queue: "Market bars", opportunity_queue: "Independent opportunity scans" };
type Ok = Extract<QueueRowT, { available: true }>;

/**
 * Workers & Queues (administrators, read-only): BullMQ's own counts per queue, the number of workers currently CONNECTED to each queue and the newest job times. Process heartbeats and progress (R3) are in the
 * Operations Centre; this screen states plainly what each queue figure means: "0 workers" means no worker is connected to that queue right now; "newest job" is the last time anything (the scheduler, the API or the worker) put a job on it.
 * Nothing here retries, removes or enqueues anything.
 */
export function AdminObservabilityScreen() {
  const q = useAdminObservability(), rows = q.data?.queues ?? [], ok = rows.filter((r): r is Ok => r.available);
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: false, privateRoute: false, partial: rows.some((r) => !r.available) && ok.length > 0, unavailable: !!q.data && ok.length === 0 });
  const when = (v: string | null) => (v ? formatIst(v) : <span className="muted">none yet</span>);
  const cols = [
    { key: "n", header: "Queue", render: (r: Ok) => <><b>{r.name}</b><div className="xs muted">{QUEUE_ROLE[r.name] ?? ""}</div></> },
    { key: "w", header: "Workers connected", align: "right" as const, render: (r: Ok) => <span className={`badge ${r.workers > 0 ? "b-ok" : "b-warn"}`}>{r.workers}</span> },
    { key: "a", header: "Active", align: "right" as const, render: (r: Ok) => <span className="num">{r.counts.active}</span> },
    { key: "q", header: "Waiting", align: "right" as const, render: (r: Ok) => <span className="num">{r.counts.waiting}</span> },
    { key: "d", header: "Delayed", align: "right" as const, render: (r: Ok) => <span className="num">{r.counts.delayed}</span> },
    { key: "f", header: "Failed", align: "right" as const, render: (r: Ok) => <span className={`badge ${r.counts.failed > 0 ? "b-alert" : "b-neutral"}`}>{r.counts.failed}</span> },
    { key: "c", header: "Completed", align: "right" as const, render: (r: Ok) => <span className="num">{r.counts.completed}</span> },
    { key: "j", header: "Newest job", render: (r: Ok) => when(r.newestJobAt) },
    { key: "x", header: "Newest failure", render: (r: Ok) => when(r.newestFailedAt) },
  ];
  const [pick, setPick] = useState<string | null>(null), cur = ok.find((r) => r.name === pick) ?? ok[0] ?? null;
  return (
    <>
      <PageHead eyebrow="Admin" title="Workers & Queues" subtitle="Queue depth, job status and connected workers for each queue." status={<span className="badge b-neutral" title="Administration console: no private trader data">Admin console</span>}><p>Job queues as the queue system reports them, and how many workers are connected to each. Read-only: nothing here retries, removes or adds a job.</p></PageHead>
      <div className="grid">
        <Note tone="info" icon="info">A connected worker is not proof of health, and health from recorded progress is in the Operations Centre.</Note>
        <KeyFigures label="Queues at a glance">
          <Stat icon="clock" tone="amber" label="Queues readable" value={q.data ? <span className="num">{ok.length}</span> : <span className="muted">—</span>} sub={q.data ? `of ${rows.length}` : undefined} />
          <Stat icon="alert" tone="amber" label="Without a connected worker" value={q.data ? <span className="num">{ok.filter((r) => r.workers === 0).length}</span> : <span className="muted">—</span>} />
          <Stat icon="alert" tone="amber" label="With failed jobs" value={q.data ? <span className="num">{ok.filter((r) => r.counts.failed > 0).length}</span> : <span className="muted">—</span>} />
        </KeyFigures>
        <MasterDetail listLabel="Queues" detailId="q-review" list={<>
          <RSection n={1} icon="server" className="page-block" id="q-h" title="Queues" aside={<span className="inline-row"><LoadedAt updatedAt={q.dataUpdatedAt} /><Button onClick={() => void q.refetch()}>Refresh</Button></span>}>
            <DataRegion state={state} what="queue status" deniedNote="Only an administrator may view queues." unavailableReason="The queue system could not be reached, so no queue figures can be shown." partialNote={rows.some((r) => !r.available) ? `Not readable: ${rows.filter((r) => !r.available).map((r) => r.name).join(", ")}.` : undefined} onRetry={() => void q.refetch()}>
              {ok.length > 0 && <ul className="rlist" aria-label="Queue board">{ok.map((r) => { const on = cur?.name === r.name; return (
                <li key={r.name} className={`${on ? "on " : ""}${r.workers === 0 || r.counts.failed > 0 ? "attn" : ""}`.trim() || undefined}>
                  <button type="button" className="rrow" aria-pressed={on} onClick={() => { setPick(r.name); revealDetail("q-review"); }}>
                    <span className="rrow-m"><span className="rrow-t mono">{r.name}</span><span className="rrow-s">active {r.counts.active} · waiting {r.counts.waiting} · delayed {r.counts.delayed} · failed {r.counts.failed}</span></span>
                    <span className="rrow-e"><StatusPill tone={r.workers > 0 ? (r.counts.failed > 0 ? "pending" : "ok") : "bad"}>{r.workers} {r.workers === 1 ? "worker" : "workers"}</StatusPill></span>
                  </button>
                </li>); })}</ul>}
              <DataTable<Ok> wide caption="Queues" columns={cols} rows={ok} rowKey={(r) => r.name} selectedKey={cur?.name} />
              {q.data && <p className="small muted m-0">As of {formatIst(q.data.asOf)}. A queue with 0 workers and waiting jobs means work is not being picked up.</p>}
            </DataRegion>
          </RSection>
        </>} detail={cur ? (
          <ReviewPanel kind="Queue Review" label={`Queue review: ${cur.name}`} status={<StatusPill tone={cur.workers > 0 ? (cur.counts.failed > 0 ? "pending" : "ok") : "bad"}>{cur.workers > 0 ? (cur.counts.failed > 0 ? "Failures recorded" : "Worker connected") : "No worker"}</StatusPill>} title={<span className="mono">{cur.name}</span>}>
            <RSection n={1} icon="queue" title="Jobs" as="h3"><Figures label="Jobs in this queue" items={[{ label: "Active", value: <span className="num">{cur.counts.active}</span> }, { label: "Waiting", value: <span className="num">{cur.counts.waiting}</span> }, { label: "Delayed", value: <span className="num">{cur.counts.delayed}</span> }, { label: "Failed", value: <span className="num">{cur.counts.failed}</span>, tone: cur.counts.failed > 0 ? "neg" : "default" }]} /></RSection>
            <RSection n={2} icon="server" title="Workers and timing" as="h3"><KV2 label="Workers and timing" cols={1} items={[["Connected workers", String(cur.workers)], ["Completed jobs", String(cur.counts.completed)], ["Newest job", cur.newestJobAt ? formatIst(cur.newestJobAt) : "none yet"], ["Newest failure", cur.newestFailedAt ? formatIst(cur.newestFailedAt) : "none"]]} /></RSection>
            <RSection n={3} icon="info" title="How to read it" as="h3"><Note tone={cur.workers === 0 && cur.counts.waiting > 0 ? "bad" : "info"}>{cur.workers === 0 && cur.counts.waiting > 0 ? "Waiting jobs and no connected worker: work is not being picked up." : "A connected worker is not proof of health; health from recorded progress is in the Operations Centre."}</Note></RSection>
          </ReviewPanel>
        ) : <p className="rempty">No queue could be read.</p>} />
        <RSection n={2} icon="lock" className="page-block" folded id="q-n" title="Not available">
          <ul className="plain rows-gap">
            {[["Per-job history and payloads", "Individual jobs are not listed, to keep payloads out of the browser. Scheduled-run history (no payloads) is in the Operations Centre."], ["Retry, remove or pause", "Queue operations are performed with the operator tools, never from this screen."]].map(([t, d]) => (
              <li key={t} className="cluster base"><AvailabilityBadge kind="UNAVAILABLE" /> <b>{t}</b> <span className="small muted">{d}</span></li>
            ))}
          </ul>
        </RSection>
      </div>
    </>
  );
}
