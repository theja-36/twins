"use client";
/**
 * Integration Hub → Advanced → Source monitoring (ADR-030). One screen for every data source: your connections (feeds, websites, providers), Telegram channels and the capture client, the
 * evidence ledger, the intake queues and the workers. Every figure comes from the server's real records; a figure that cannot be measured says so (reliability is NOT AVAILABLE until real
 * outcomes are resolved) instead of showing a number.
 */
import { useSourceMonitoring } from "@/api/telegramChannelHooks";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Explain, Stat } from "@/ui/primitives";
import { KeyFigures } from "@/ui/workstation";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { LoadedAt, Section, label } from "@/components/desk/parts";

const when = (v: string | null | undefined): string => (v ? formatIst(v) : "never");
const pct = (v: number | null): string => (v === null ? "not measurable yet" : `${(v * 100).toFixed(1)}%`); // display only (the same form as the quant and operations screens)

export function SourceMonitoring() {
  const q = useSourceMonitoring(), d = q.data;
  return (
    <Section id="mon" title="Source monitoring" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
      <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: false, privateRoute: true })} what="source monitoring" onRetry={() => void q.refetch()}>
        {d && <div className="grid" data-testid="mon">
          <KeyFigures label="Sources">
            <Stat icon="check" tone="blue" label="Registered" value={d.sources.total} /><Stat icon="bars" tone="grey" label="Active" value={d.sources.active} /><Stat icon="decide" tone="blue" label="Approved" value={d.sources.approved} />
            <Stat icon="clock" tone="amber" label="Blocked or on hold" value={d.sources.blocked} hot={d.sources.blocked > 0} /><Stat icon="clock" tone="amber" label="Needs review" value={d.sources.needsReview} hot={d.sources.needsReview > 0} />
          </KeyFigures>
          <KeyFigures label="Ingestion">
            <Stat icon="source" tone="grey" label="Evidence, last 24 hours" value={d.ingestion.evidence24h} sub={`${d.ingestion.evidence7d} in 7 days · ${d.ingestion.evidenceTotal} in all`} />
            <Stat icon="source" tone="grey" label="Last successful ingestion" value={when(d.ingestion.lastSuccessAt)} />
            <Stat icon="alert" tone="amber" label="Failed collections, 24 hours" value={d.ingestion.failedRuns24h + d.ingestion.failedCrawls24h} hot={d.ingestion.failedRuns24h + d.ingestion.failedCrawls24h > 0} sub={`${d.ingestion.failedRuns24h} feed runs · ${d.ingestion.failedCrawls24h} crawls`} />
            <Stat icon="alert" tone="amber" label="Duplicate rate, 7 days" value={pct(d.ingestion.duplicateRate7d)} missing={d.ingestion.duplicateRate7d === null} />
            <Stat icon="pulse" tone="blue" label="Signal parsing success, 7 days" value={pct(d.ingestion.parsing7d.rate)} missing={d.ingestion.parsing7d.rate === null} sub={`${d.ingestion.parsing7d.parsed} of ${d.ingestion.parsing7d.messages}`} />
            <Stat icon="source" tone="grey" label="Evidence tagged with an event" value={pct(d.ingestion.annotatedShare)} missing={d.ingestion.annotatedShare === null} />
          </KeyFigures>
          <KeyFigures label="Telegram">
            <Stat icon="send" tone="blue" label="Channels" value={d.telegram.channels} sub={`${d.telegram.signal} signal · ${d.telegram.news} news · ${d.telegram.active} active`} />
            <Stat icon="send" tone="grey" label="Capture client" value={label(d.telegram.capture.authorizationState)} sub={`last contact ${when(d.telegram.capture.lastSeenAt)}`} hot={d.telegram.capture.authorizationState !== "READY"} />
            <Stat icon="send" tone="blue" label="Messages, 24 hours" value={d.telegram.messages24h} sub={`last ${when(d.telegram.lastMessageAt)}`} />
            <Stat icon="clock" tone="amber" label="Waiting for a check / no access" value={`${d.telegram.pendingVerification} / ${d.telegram.accessDenied}`} hot={d.telegram.accessDenied > 0} />
          </KeyFigures>
          <KeyFigures label="Queues">
            <Stat icon="clock" tone="amber" label="Telegram intake waiting" value={d.queues.telegramOutboxPending} /><Stat icon="alert" tone="amber" label="Telegram intake failed for good" value={d.queues.telegramOutboxDeadLetter} hot={d.queues.telegramOutboxDeadLetter > 0} />
            <Stat icon="clock" tone="amber" label="Crawl jobs waiting" value={d.queues.crawlJobsWaiting} /><Stat icon="alert" tone="amber" label="Crawl jobs failed for good" value={d.queues.crawlJobsDeadLetter} hot={d.queues.crawlJobsDeadLetter > 0} />
          </KeyFigures>
          <p className="small" data-testid="mon-reliability">Source reliability: <b>not available</b>. No channel or website has resolved, measured outcomes yet, so no reliability figure is shown. Last health check {when(d.lastHealthCheckAt)}.</p>
          {d.workers.length > 0 && <DataTable caption="Workers" rows={d.workers} rowKey={(w) => `${w.component}-${w.state}`} columns={[
            { key: "c", header: "Process", render: (w) => w.component }, { key: "s", header: "State", render: (w) => label(w.state) },
            { key: "b", header: "Last heartbeat", render: (w) => <span className={w.stale ? "badge b-warn" : "xs"}>{w.stale ? `stale: ${when(w.lastBeatAt)}` : when(w.lastBeatAt)}</span> },
          ]} />}
          <Explain summary="Sources by kind"><p className="small">{Object.entries(d.sources.byKind).map(([k, v]) => `${label(k)}: ${v}`).join(" · ") || "none"}</p></Explain>
        </div>}
      </DataRegion>
    </Section>
  );
}
