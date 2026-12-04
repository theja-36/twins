"use client";
/**
 * Integrations · Data sources (terminal, administrators, read-only). Same data as the classic Data Sources screen (src/components/admin/AdminDataSourcesScreen.tsx, `useAdminDataSources`):
 * one card per evidence source (Telegram capture, intake outbox, opportunity scans, market-data providers), the latest ingestion events, the newest scans in full, and the feed-file
 * freshness and quality panel (classic `FeedQualityPanel`, embedded). Ages are the server's own; the platform defines no freshness threshold, so a source states a fact, never "fresh".
 * RSS and website sources (their lifecycle: approval, data received) are managed in Hub → Advanced → News sources, exactly as in the classic hub.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { useAdminDataSources } from "@/api/adminHooks";
import { formatIst } from "@/lib/format";
import { FeedQualityPanel } from "@/components/admin/FeedQualityPanel";
import { Async, Badge, Button, Callout, DataTable, EmptyState, Freshness, Grid, KeyValue, Metric, Metrics, Panel, type Tone } from "@/ds/components";
import { Classic, ageText } from "./parts";

const SCAN_TONE: Record<string, Tone> = { COMPLETED: "ok", SUCCEEDED: "ok", FAILED: "bad", ERROR: "bad", RUNNING: "info", QUEUED: "warn", PENDING: "warn" };
const ago = (s: number | null) => ageText(s, " ago");
const at = (ms: number) => (ms ? new Date(ms).toISOString() : null);

function SourceCard({ name, pill, lead, facts, means, act, testId }: { name: string; pill: ReactNode; lead: ReactNode; facts?: Array<[ReactNode, ReactNode]>; means: ReactNode; act?: ReactNode; testId: string }) {
  return (
    <Panel title={name} meta={pill} actions={act}>
      <div className="int-stack" data-testid={testId}>
        <p className="ds-small">{lead}</p>
        {facts && facts.length > 0 && <KeyValue rows={facts} />}
        <p className="ds-muted ds-small">{means}</p>
      </div>
    </Panel>
  );
}

export function DataSourcesTab() {
  const q = useAdminDataSources();
  return (
    <div className="int-stack">
      <Callout>Ages are computed by the server from the recorded times. The platform defines no freshness threshold, so nothing here is graded: judge each age against how often that source should arrive. RSS and website sources and their approval lifecycle are under Hub → Advanced → News sources.</Callout>
      <Async q={q}>{(d) => {
        const partial = !d.telegram.available || !d.intakeOutbox.available || !d.scans.available, newest = d.scans.available ? (d.scans.recent[0] ?? null) : null;
        const events = [
          ...(d.telegram.available && d.telegram.lastMessageAt ? [{ at: d.telegram.lastMessageAt, what: "Newest Telegram message received", tone: "info" as Tone, tag: "Telegram" }] : []),
          ...(d.intakeOutbox.available && d.intakeOutbox.oldestPendingAt ? [{ at: d.intakeOutbox.oldestPendingAt, what: "Oldest item still waiting in the outbox", tone: "warn" as Tone, tag: "Outbox" }] : []),
          ...(d.scans.available ? d.scans.recent.map((s) => ({ at: s.startedAt, what: `${s.kind} scan started · ${s.status.toLowerCase()}`, tone: SCAN_TONE[s.status] ?? ("off" as Tone), tag: s.dataSource })) : []),
        ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 8);
        const unreadable = <Badge tone="bad">Not readable</Badge>;
        return (
          <>
            {partial && <Callout tone="warn">Some sources could not be read; each one says so on its card. The rest is shown.</Callout>}
            <Metrics label="Ingestion at a glance">
              <Metric label="Telegram messages, last 24 h" source="Admin data sources (server)" value={d.telegram.available ? String(d.telegram.messagesLast24h) : null} missingReason="Not readable" />
              <Metric label="Outbox pending" source="Admin data sources (server)" value={d.intakeOutbox.available ? String(d.intakeOutbox.pending) : null} missingReason="Not readable" />
              <Metric label="Dead letter" source="Admin data sources (server)" value={d.intakeOutbox.available ? String(d.intakeOutbox.deadLetter) : null} sub="Needs the operator" tone={d.intakeOutbox.available && d.intakeOutbox.deadLetter > 0 ? "down" : undefined} missingReason="Not readable" />
              <Metric label="Recent scans" source="Admin data sources (server)" value={d.scans.available ? String(d.scans.recent.length) : null} missingReason="Not readable" />
            </Metrics>
            <Panel title="Sources" meta={<span className="ds-status"><Freshness at={at(q.dataUpdatedAt)} staleAfterSec={120} /><Button size="sm" onClick={() => void q.refetch()} disabled={q.isFetching}>{q.isFetching ? "Refreshing…" : "Refresh"}</Button></span>}>
              <Grid cols={2}>
                <SourceCard testId="src-telegram" name="Telegram capture"
                  pill={!d.telegram.available ? unreadable : d.telegram.messagesLast24h > 0 ? <Badge tone="info">{d.telegram.messagesLast24h} in the last 24 h</Badge> : <Badge>None in the last 24 h</Badge>}
                  lead={!d.telegram.available ? "Telegram message times could not be read." : d.telegram.lastMessageAt ? <>Newest message <strong>{ago(d.telegram.lastMessageAgeSeconds)}</strong></> : "No message has been received."}
                  facts={d.telegram.available ? [["Newest message received", d.telegram.lastMessageAt ? formatIst(d.telegram.lastMessageAt) : "none"], ["Messages in the last 24 hours", d.telegram.messagesLast24h]] : undefined}
                  means="Messages arrive only from the registered channels while capture is running. A long gap can mean a quiet channel or a stopped capture: the channel screen tells them apart."
                  act={<Link className="ds-btn ds-btn-sm" href="/channels">Telegram channels</Link>} />
                <SourceCard testId="src-outbox" name="Intake outbox"
                  pill={!d.intakeOutbox.available ? unreadable : d.intakeOutbox.deadLetter > 0 ? <Badge tone="bad">{d.intakeOutbox.deadLetter} dead letter</Badge> : d.intakeOutbox.pending > 0 ? <Badge tone="warn">{d.intakeOutbox.pending} pending</Badge> : <Badge tone="ok">Nothing pending</Badge>}
                  lead={!d.intakeOutbox.available ? "The intake outbox could not be read." : d.intakeOutbox.oldestPendingAt ? <>Oldest pending item <strong>{ago(d.intakeOutbox.oldestPendingAgeSeconds)}</strong></> : "Nothing is waiting to be processed."}
                  facts={d.intakeOutbox.available ? [["Pending (including retrying)", d.intakeOutbox.pending], ["Oldest pending", d.intakeOutbox.oldestPendingAt ? formatIst(d.intakeOutbox.oldestPendingAt) : "nothing is pending"], ["Dead letter", <Badge key="dl" tone={d.intakeOutbox.deadLetter > 0 ? "bad" : "off"}>{d.intakeOutbox.deadLetter}</Badge>]] : undefined}
                  means={d.intakeOutbox.available && d.intakeOutbox.deadLetter > 0 ? "A dead-lettered message failed every retry and will not be processed without the operator." : "Each captured message waits here until the pipeline has processed it; retries stay pending."}
                  act={<Link className="ds-btn ds-btn-sm" href="/admin/observability">Workers &amp; queues</Link>} />
                <SourceCard testId="src-scans" name="Opportunity scans"
                  pill={!d.scans.available ? unreadable : newest ? <Badge tone={SCAN_TONE[newest.status] ?? "off"}>Newest {newest.status.toLowerCase()}</Badge> : <Badge>No scan yet</Badge>}
                  lead={!d.scans.available ? "Opportunity scans could not be read." : newest ? <>Newest: <strong>{newest.kind}</strong>, started {formatIst(newest.startedAt)}</> : "No scan has run yet."}
                  facts={d.scans.available && newest ? [["Scans listed", d.scans.recent.length], ["Newest found", newest.candidateCount === null ? "not recorded" : `${newest.candidateCount} candidate${newest.candidateCount === 1 ? "" : "s"}`], ["Newest error", newest.errorKind ?? "none"]] : undefined}
                  means="Each scan reads market data and records the candidates it found; the data label says whether it read fixture data or a live feed (never verified here)."
                  act={<Link className="ds-btn ds-btn-sm" href="/opportunities">Opportunities</Link>} />
                <SourceCard testId="src-providers" name="Market-data providers" pill={<Badge>Not reported</Badge>}
                  lead="Connection health is reported per connection in the Command Centre (Integrations tab)."
                  means="Quote, news and macro feeds are exported by operator tooling and are not reported to the API, so no age can be shown for them here. Their file-level freshness is in the feed quality panel below and on Providers."
                  act={<Link className="ds-btn ds-btn-sm" href="/admin/operations">Command Centre</Link>} />
              </Grid>
            </Panel>
            <Panel title="Latest ingestion" meta="Newest first" flush>
              {events.length === 0 ? <EmptyState title="Nothing has been recorded yet by any readable source" /> : (
                <ul className="ds-list" aria-label="Latest ingestion, newest first">{events.map((e, i) => (
                  <li key={`${e.at}-${i}`}><div className="ds-list-main"><div className="ds-list-title">{e.what}</div><div className="ds-list-sub">{formatIst(e.at)}</div></div><span className="ds-list-aside"><Badge tone={e.tone}>{e.tag}</Badge></span></li>
                ))}</ul>
              )}
            </Panel>
            <Panel title="Newest scans in full" flush>
              {!d.scans.available ? <EmptyState title="Opportunity scans could not be read" /> : (
                <DataTable caption="Newest opportunity scans" rows={d.scans.recent} rowKey={(r) => r.id} empty={<EmptyState title="No scan has run yet" />} columns={[
                  { key: "k", header: "Scan", render: (r) => <strong>{r.kind}</strong>, sort: (r) => r.kind },
                  { key: "s", header: "Status", render: (r) => <Badge tone={SCAN_TONE[r.status] ?? "off"}>{r.status}</Badge>, sort: (r) => r.status },
                  { key: "d", header: "Data", render: (r) => <Badge tone={r.dataSource === "FIXTURE" ? "warn" : "off"}>{r.dataSource === "FIXTURE" ? "Contains test data" : r.dataSource}{r.dataSource === "LIVE" ? " · not verified" : ""}</Badge> },
                  { key: "c", header: "Candidates", num: true, render: (r) => (r.candidateCount === null ? "none" : r.candidateCount), sort: (r) => r.candidateCount },
                  { key: "t", header: "Started", render: (r) => <>{formatIst(r.startedAt)} <span className="ds-muted ds-xsmall">({ago(r.ageSeconds)})</span></>, sort: (r) => r.startedAt },
                  { key: "e", header: "Error", render: (r) => r.errorKind ?? <span className="ds-muted">none</span> },
                ]} />
              )}
            </Panel>
          </>
        );
      }}</Async>
      <Classic title="Feed freshness and quality" note="Each feed file's freshness verdict, failed quality checks, lineage and reconciliation."><FeedQualityPanel /></Classic>
      <Panel title="Not available">
        <p className="ds-small"><Badge>Unavailable</Badge> <strong>Alerts on stale feeds.</strong> <span className="ds-muted">Each feed file is graded against the freshness policy, but no alert fires on it yet: alerts run in the scheduler, which may be off on this instance.</span></p>
      </Panel>
    </div>
  );
}
