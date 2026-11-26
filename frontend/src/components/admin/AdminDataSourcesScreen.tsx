"use client";
import Link from "next/link";
import { KeyFigures, Split } from "@/ui/workstation";
import { useAdminDataSources } from "@/api/adminHooks";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { AvailabilityBadge } from "@/ui/badges";
import { Banner, Button, PageHead, Stat } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { LoadedAt, Section } from "@/components/desk/parts";

/** An age in seconds exactly as the server computed it (no conversion here). Negative means the recorded time is AHEAD of the database clock (for example synthetic fixture timestamps), which is stated, not hidden. */
const age = (s: number | null): string => (s === null ? "none" : s < 0 ? "ahead of the database clock" : `${new Intl.NumberFormat("en-IN").format(s)} s ago`);
const Unreadable = ({ what }: { what: string }) => <p className="small muted"><AvailabilityBadge kind="UNAVAILABLE" /> {what} could not be read.</p>;

/**
 * Data Sources (administrators, read-only): freshness of the evidence the platform ingests, from its own database: the newest Telegram message, the intake outbox backlog and the newest opportunity scans. Times are shown
 * as recorded with the server's own age; no section is judged "fresh" or "stale" because the platform defines no threshold. Market-data providers have no health route and are listed as unavailable.
 */
export function AdminDataSourcesScreen() {
  const q = useAdminDataSources(), d = q.data;
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: false, privateRoute: false });
  return (
    <>
      <PageHead eyebrow="Admin" title="Data Sources" art="integration-hub" subtitle="How recently the platform ingested each kind of evidence." status={<span className="badge b-neutral" title="Administration console: no private trader data">Admin console</span>}><p>How recently the platform ingested evidence, as its own database records it. Read-only.</p></PageHead>
      <div className="grid">
        <Banner tone="info" label="FRESHNESS">Ages are computed by the server from the recorded times. The platform defines no freshness threshold, so nothing here is labelled fresh or stale: judge each age against how often that source should arrive.</Banner>
        <Split sideLabel="Related consoles and gaps" side={<>
          <Section id="ds-r" title="Related">
            <ul className="plain rows-gap small"><li><Link href="/admin/observability">Workers &amp; Queues</Link><div className="muted">queue depth and connected workers</div></li><li><Link href="/admin/operations">Operations Centre</Link><div className="muted">health from recorded progress</div></li></ul>
          </Section>
          <Section id="ds-n" title="Not available" folded>
          <ul className="plain rows-gap">
            {[["Market-data providers", "No provider has a health route; quote, news and macro feeds are exported by operator tooling and not reported to the API."], ["Freshness thresholds and alerts", "The platform defines none, so nothing is graded fresh or stale here."]].map(([t, x]) => (
              <li key={t} className="cluster base"><AvailabilityBadge kind="UNAVAILABLE" /> <b>{t}</b> <span className="small muted">{x}</span></li>
            ))}
          </ul>
        </Section>
        </>}>
        <DataRegion state={state} what="data source freshness" deniedNote="Only an administrator may view data sources." onRetry={() => void q.refetch()}>
          {d && (
            <>
<KeyFigures label="Ingestion at a glance">
  <Stat icon="send" tone="blue" label="Telegram messages, last 24 h" value={d.telegram.available ? <span className="num">{d.telegram.messagesLast24h}</span> : <span className="muted">not readable</span>} />
  <Stat icon="clock" tone="amber" label="Outbox pending" value={d.intakeOutbox.available ? <span className="num">{d.intakeOutbox.pending}</span> : <span className="muted">not readable</span>} />
  <Stat icon="alert" tone="amber" hot={d.intakeOutbox.available && d.intakeOutbox.deadLetter > 0} label="Dead letter" value={d.intakeOutbox.available ? <span className="num">{d.intakeOutbox.deadLetter}</span> : <span className="muted">not readable</span>} sub="needs the operator" />
  <Stat icon="target" tone="blue" label="Recent scans" value={d.scans.available ? <span className="num">{d.scans.recent.length}</span> : <span className="muted">not readable</span>} />
</KeyFigures>
<div className="grid g2 even">
              <Section id="ds-t" title="Telegram capture" aside={<span className="inline-row"><LoadedAt updatedAt={q.dataUpdatedAt} /><Button onClick={() => void q.refetch()}>Refresh</Button></span>}>
                {d.telegram.available ? (
                  <dl className="kv stack"><dt>Newest message received</dt><dd>{d.telegram.lastMessageAt ? <>{formatIst(d.telegram.lastMessageAt)} <span className="muted">({age(d.telegram.lastMessageAgeSeconds)})</span></> : <span className="muted">no message has been received</span>}</dd><dt>Messages in the last 24 hours</dt><dd className="num">{d.telegram.messagesLast24h}</dd></dl>
                ) : <Unreadable what="Telegram message freshness" />}
              </Section>
              <Section id="ds-o" title="Intake outbox">
                {d.intakeOutbox.available ? (
                  <dl className="kv stack"><dt>Pending (including retrying)</dt><dd className="num">{d.intakeOutbox.pending}</dd><dt>Oldest pending</dt><dd>{d.intakeOutbox.oldestPendingAt ? <>{formatIst(d.intakeOutbox.oldestPendingAt)} <span className="muted">({age(d.intakeOutbox.oldestPendingAgeSeconds)})</span></> : <span className="muted">nothing is pending</span>}</dd><dt>Dead letter</dt><dd><span className={`badge ${d.intakeOutbox.deadLetter > 0 ? "b-alert" : "b-neutral"}`}>{d.intakeOutbox.deadLetter}</span></dd></dl>
                ) : <Unreadable what="The intake outbox" />}
              </Section>
</div>
              <Section id="ds-s" title="Opportunity scans">
                {d.scans.available ? (
                  d.scans.recent.length === 0 ? <p className="muted">No scan has run yet.</p> : (
                    <DataTable wide caption="Newest opportunity scans" rows={d.scans.recent} rowKey={(r) => r.id} columns={[
                      { key: "k", header: "Scan", render: (r) => <b>{r.kind}</b> }, { key: "s", header: "Status", render: (r) => <span className="badge b-neutral">{r.status}</span> },
                      { key: "d", header: "Data", render: (r) => <span className={`badge ${r.dataSource === "FIXTURE" ? "b-fix" : "b-na"}`}>{r.dataSource}{r.dataSource === "LIVE" ? " · not verified" : ""}</span> },
                      { key: "c", header: "Candidates", align: "right", render: (r) => (r.candidateCount === null ? "none" : <span className="num">{r.candidateCount}</span>) },
                      { key: "t", header: "Started", render: (r) => <>{formatIst(r.startedAt)} <span className="muted xs">({age(r.ageSeconds)})</span></> },
                      { key: "e", header: "Error", render: (r) => r.errorKind ?? <span className="muted">none</span> },
                    ]} />
                  )
                ) : <Unreadable what="Opportunity scans" />}
              </Section>
            </>
          )}
        </DataRegion>
        </Split>
      </div>
    </>
  );
}
