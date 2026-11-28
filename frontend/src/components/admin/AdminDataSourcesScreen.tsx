"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import { useAdminDataSources } from "@/api/adminHooks";
import { FeedQualityPanel } from "./FeedQualityPanel";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { AvailabilityBadge } from "@/ui/badges";
import { Button, PageHead, Stat } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { KeyFigures } from "@/ui/workstation";
import { Icon } from "@/ui/icons";
import { KV2, Note, RSection, StatusPill, type Tone } from "@/ui/reference";
import { LoadedAt } from "@/components/desk/parts";

/** An age in seconds exactly as the server computed it (no conversion here). Negative means the recorded time is AHEAD of the database clock (for example synthetic fixture timestamps), which is stated, not hidden. */
const age = (s: number | null): string => (s === null ? "none" : s < 0 ? "ahead of the database clock" : `${new Intl.NumberFormat("en-IN").format(s)} s ago`);
const SCAN_TONE: Record<string, Tone> = { COMPLETED: "ok", SUCCEEDED: "ok", FAILED: "bad", ERROR: "bad", RUNNING: "info", QUEUED: "pending", PENDING: "pending" };

/** One evidence source on the board: what it is, the one fact that matters, the recorded facts, what the fact means (never a fresh/stale verdict) and where to act. */
function SourceCard({ icon, name, pill, lead, facts, means, act, testId }: { icon: string; name: string; pill: ReactNode; lead: ReactNode; facts?: ReadonlyArray<readonly [string, ReactNode]>; means: ReactNode; act?: ReactNode; testId: string }) {
  return (
    <article className="srccard" aria-label={name} data-testid={testId}>
      <header className="srccard-h"><span className="srccard-i" aria-hidden="true"><Icon name={icon} /></span><h3 className="srccard-t">{name}</h3>{pill}</header>
      <p className="srccard-lead m-0">{lead}</p>
      {facts && facts.length > 0 ? <KV2 label={`${name}: recorded facts`} cols={1} items={facts} /> : null}
      <p className="srccard-m m-0">{means}</p>
      {act ? <div className="srccard-a">{act}</div> : null}
    </article>
  );
}

/**
 * Data Sources (administrators, read-only; Phase 4.1 content rebuild): one board card per evidence source the platform ingests (Telegram capture, the intake outbox, opportunity scans,
 * and market-data providers, which report nothing), each with its recorded facts, what they mean and where to act; the latest ingestion events in time order; the newest scans in full.
 * Times are as recorded with the server's own age. The platform defines no freshness threshold, so a pill states a fact ("None in the last 24 h"), never "fresh" or "stale".
 */
export function AdminDataSourcesScreen() {
  const q = useAdminDataSources(), d = q.data;
  const partial = !!d && (!d.telegram.available || !d.intakeOutbox.available || !d.scans.available);
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: false, partial, privateRoute: false });
  const events = d ? [
    ...(d.telegram.available && d.telegram.lastMessageAt ? [{ at: d.telegram.lastMessageAt, icon: "send", what: "Newest Telegram message received", tone: "info" as Tone, tag: "Telegram" }] : []),
    ...(d.intakeOutbox.available && d.intakeOutbox.oldestPendingAt ? [{ at: d.intakeOutbox.oldestPendingAt, icon: "hourglass", what: "Oldest item still waiting in the outbox", tone: "pending" as Tone, tag: "Outbox" }] : []),
    ...(d.scans.available ? d.scans.recent.map((s) => ({ at: s.startedAt, icon: "search", what: `${s.kind} scan started · ${s.status.toLowerCase()}`, tone: SCAN_TONE[s.status] ?? "neutral", tag: s.dataSource })) : []),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 8) : [];
  const newest = d?.scans.available ? d.scans.recent[0] ?? null : null;
  return (
    <>
      <PageHead eyebrow="Admin" title="Data Sources" art="integration-hub" subtitle="How recently the platform ingested each kind of evidence." status={<span className="badge b-neutral" title="Administration console: no private trader data">Admin console</span>}
        actions={<span className="inline-row"><LoadedAt updatedAt={q.dataUpdatedAt} /><Button onClick={() => void q.refetch()} disabled={q.isFetching}>{q.isFetching ? "Refreshing…" : "Refresh"}</Button></span>}>
        <p>How recently the platform ingested evidence, as its own database records it. Read-only.</p>
      </PageHead>
      <div className="grid">
        <Note tone="info">Ages are computed by the server from the recorded times. The platform defines no freshness threshold, so nothing here is graded: judge each age against how often that source should arrive.</Note>
        <DataRegion state={state} what="data source freshness" deniedNote="Only an administrator may view data sources." partialNote="Some sources could not be read; each one says so on its card. The rest is shown." onRetry={() => void q.refetch()}>
          {d && (
            <>
              <KeyFigures label="Ingestion at a glance">
                <Stat icon="send" tone="blue" label="Telegram messages, last 24 h" value={d.telegram.available ? <span className="num">{d.telegram.messagesLast24h}</span> : <span className="muted">not readable</span>} />
                <Stat icon="clock" tone="amber" label="Outbox pending" value={d.intakeOutbox.available ? <span className="num">{d.intakeOutbox.pending}</span> : <span className="muted">not readable</span>} />
                <Stat icon="alert" tone="amber" hot={d.intakeOutbox.available && d.intakeOutbox.deadLetter > 0} label="Dead letter" value={d.intakeOutbox.available ? <span className="num">{d.intakeOutbox.deadLetter}</span> : <span className="muted">not readable</span>} sub="needs the operator" />
                <Stat icon="target" tone="blue" label="Recent scans" value={d.scans.available ? <span className="num">{d.scans.recent.length}</span> : <span className="muted">not readable</span>} />
              </KeyFigures>
              <RSection n={1} icon="source" className="page-block" id="ds-board" title="Sources">
                <div className="srcboard">
                  <SourceCard testId="src-telegram" icon="send" name="Telegram capture"
                    pill={!d.telegram.available ? <StatusPill tone="bad">Not readable</StatusPill> : d.telegram.messagesLast24h > 0 ? <StatusPill tone="info">{d.telegram.messagesLast24h} in the last 24 h</StatusPill> : <StatusPill tone="neutral">None in the last 24 h</StatusPill>}
                    lead={!d.telegram.available ? <><AvailabilityBadge kind="UNAVAILABLE" /> Telegram message times could not be read.</> : d.telegram.lastMessageAt ? <>Newest message <b>{age(d.telegram.lastMessageAgeSeconds)}</b></> : "No message has been received."}
                    facts={d.telegram.available ? [["Newest message received", d.telegram.lastMessageAt ? formatIst(d.telegram.lastMessageAt) : "none"], ["Messages in the last 24 hours", <span key="n" className="num">{d.telegram.messagesLast24h}</span>]] : undefined}
                    means="Messages arrive only from the registered channels while capture is running. A long gap can mean a quiet channel or a stopped capture: the channel screen tells them apart."
                    act={<Link className="btn" href="/channels">Open Telegram channels</Link>} />
                  <SourceCard testId="src-outbox" icon="inbox" name="Intake outbox"
                    pill={!d.intakeOutbox.available ? <StatusPill tone="bad">Not readable</StatusPill> : d.intakeOutbox.deadLetter > 0 ? <StatusPill tone="bad">{d.intakeOutbox.deadLetter} dead letter</StatusPill> : d.intakeOutbox.pending > 0 ? <StatusPill tone="pending">{d.intakeOutbox.pending} pending</StatusPill> : <StatusPill tone="ok">Nothing pending</StatusPill>}
                    lead={!d.intakeOutbox.available ? <><AvailabilityBadge kind="UNAVAILABLE" /> The intake outbox could not be read.</> : d.intakeOutbox.oldestPendingAt ? <>Oldest pending item <b>{age(d.intakeOutbox.oldestPendingAgeSeconds)}</b></> : "Nothing is waiting to be processed."}
                    facts={d.intakeOutbox.available ? [["Pending (including retrying)", <span key="p" className="num">{d.intakeOutbox.pending}</span>], ["Oldest pending", d.intakeOutbox.oldestPendingAt ? formatIst(d.intakeOutbox.oldestPendingAt) : "nothing is pending"], ["Dead letter", <span key="dl" className={`badge ${d.intakeOutbox.deadLetter > 0 ? "b-alert" : "b-neutral"}`}>{d.intakeOutbox.deadLetter}</span>]] : undefined}
                    means={d.intakeOutbox.available && d.intakeOutbox.deadLetter > 0 ? "A dead-lettered message failed every retry and will not be processed without the operator." : "Each captured message waits here until the pipeline has processed it; retries stay pending."}
                    act={<Link className="btn" href="/admin/observability">Open Workers &amp; Queues</Link>} />
                  <SourceCard testId="src-scans" icon="search" name="Opportunity scans"
                    pill={!d.scans.available ? <StatusPill tone="bad">Not readable</StatusPill> : newest ? <StatusPill tone={SCAN_TONE[newest.status] ?? "neutral"}>Newest {newest.status.toLowerCase()}</StatusPill> : <StatusPill tone="neutral">No scan yet</StatusPill>}
                    lead={!d.scans.available ? <><AvailabilityBadge kind="UNAVAILABLE" /> Opportunity scans could not be read.</> : newest ? <>Newest: <b>{newest.kind}</b>, started {formatIst(newest.startedAt)}</> : "No scan has run yet."}
                    facts={d.scans.available && newest ? [["Scans listed", <span key="n" className="num">{d.scans.recent.length}</span>], ["Newest found", newest.candidateCount === null ? "not recorded" : <span key="c" className="num">{newest.candidateCount} candidate{newest.candidateCount === 1 ? "" : "s"}</span>], ["Newest error", newest.errorKind ?? "none"]] : undefined}
                    means="Each scan reads market data and records the candidates it found; the data label says whether it read fixture data or a live feed (never verified here)."
                    act={<Link className="btn" href="/opportunities">Open Opportunities</Link>} />
                  <SourceCard testId="src-providers" icon="radio" name="Market-data providers" pill={<StatusPill tone="neutral">Not reported</StatusPill>}
                    lead={<><AvailabilityBadge kind="UNAVAILABLE" /> No provider has a health route.</>}
                    means="Quote, news and macro feeds are exported by operator tooling and are not reported to the API, so no age can be shown for them here."
                    act={<Link className="btn" href="/admin/operations">Open Operations Centre</Link>} />
                </div>
              </RSection>
              <RSection n={2} icon="history" className="page-block" id="ds-events" title="Latest ingestion">
                {events.length === 0 ? <p className="small muted m-0">Nothing has been recorded yet by any readable source.</p> : (
                  <ol className="srcline" aria-label="Latest ingestion, newest first">
                    {events.map((e, i) => <li key={`${e.at}-${i}`}><span className="srcline-i" aria-hidden="true"><Icon name={e.icon} /></span><span className="srcline-w">{e.what}</span><span className="srcline-t">{formatIst(e.at)}</span><StatusPill tone={e.tone} icon={null}>{e.tag}</StatusPill></li>)}
                  </ol>
                )}
              </RSection>
              <RSection n={3} icon="search" className="page-block" id="ds-s" title="Newest scans in full">
                {d.scans.available ? (
                  d.scans.recent.length === 0 ? <p className="muted">No scan has run yet.</p> : (
                    <DataTable wide caption="Newest opportunity scans" rows={d.scans.recent} rowKey={(r) => r.id} columns={[
                      { key: "k", header: "Scan", render: (r) => <b>{r.kind}</b> }, { key: "s", header: "Status", render: (r) => <StatusPill tone={SCAN_TONE[r.status] ?? "neutral"}>{r.status}</StatusPill> },
                      { key: "d", header: "Data", render: (r) => <span className={`badge ${r.dataSource === "FIXTURE" ? "b-fix" : "b-na"}`}>{r.dataSource}{r.dataSource === "LIVE" ? " · not verified" : ""}</span> },
                      { key: "c", header: "Candidates", align: "right", render: (r) => (r.candidateCount === null ? "none" : <span className="num">{r.candidateCount}</span>) },
                      { key: "t", header: "Started", render: (r) => <>{formatIst(r.startedAt)} <span className="muted xs">({age(r.ageSeconds)})</span></> },
                      { key: "e", header: "Error", render: (r) => r.errorKind ?? <span className="muted">none</span> },
                    ]} />
                  )
                ) : <p className="small muted"><AvailabilityBadge kind="UNAVAILABLE" /> Opportunity scans could not be read.</p>}
              </RSection>
            </>
          )}
        </DataRegion>
        <FeedQualityPanel />
        <RSection n={4} icon="lock" className="page-block" folded id="ds-n" title="Not available">
          <ul className="plain rows-gap">
            <li className="cluster base"><AvailabilityBadge kind="UNAVAILABLE" /> <b>Alerts on stale feeds</b> <span className="small muted">Each feed file is graded against the freshness policy (section 5), but no alert fires on it yet: alerts run in the scheduler, which is off on this instance.</span></li>
          </ul>
        </RSection>
      </div>
    </>
  );
}
