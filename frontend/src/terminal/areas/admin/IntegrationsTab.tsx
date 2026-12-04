"use client";
/**
 * Command Centre · Integrations health and Telegram capture (classic Operations Centre "Providers" with its Telegram capture coverage frame). Authentication, connectivity and
 * ingestion are separate states; capture coverage, delay and message-id gaps come from the stored rows only. Configuration lives in the Integrations area (linked).
 */
import Link from "next/link";
import { useOpsCapture, useOpsProviders } from "@/api/opsHooks";
import type { CaptureChannelT } from "@/api/opsTypes";
import { formatIst } from "@/lib/format";
import { Async, Badge, Callout, DataTable, type Tone } from "@/ds/components";
import { Empty, Note, OpsPanel } from "./parts";

export function IntegrationsTab() {
  const q = useOpsProviders(), d = q.data;
  return (
    <OpsPanel title="Integrations health" testId="cc-providers" asOf={d?.asOf} onRefresh={() => void q.refetch()}>
      <Async q={q} isEmpty={(d) => (d.integrations.data ?? []).length === 0 && d.providerOutcomes.timeouts.length === 0 && d.integrations.state !== "UNAVAILABLE"}
        empty={<Empty title="Nothing to show">No integration has been configured and no provider failure was recorded this month.</Empty>}>{(d) => (<>
        {d.integrations.state === "UNAVAILABLE" && <Callout tone="warn"><strong>Unavailable.</strong> The integration summary could not be read.</Callout>}
        <DataTable caption="Integrations by provider and state (authentication and ingestion are separate)" rows={d.integrations.data ?? []} rowKey={(r) => `${r.providerId}-${r.adminState}-${r.authState}-${r.connectivityState}-${r.ingestionState}`} empty={<Empty title="No integration configured" />} columns={[
          { key: "p", header: "Provider", render: (r) => <span className="ds-strong">{r.providerId}</span>, sort: (r) => r.providerId },
          { key: "a", header: "Authentication", render: (r) => <Badge>{r.authState}</Badge> },
          { key: "c", header: "Connectivity", render: (r) => <Badge>{r.connectivityState}</Badge> },
          { key: "i", header: "Ingestion", render: (r) => <Badge>{r.ingestionState}</Badge> },
          { key: "n", header: "Instances", num: true, render: (r) => r.instances },
          { key: "t", header: "Last test ok / failed", num: true, render: (r) => `${r.lastTestOk} / ${r.lastTestFailed}` },
        ]} />
        <DataTable caption="Provider timeouts and errors (this month)" rows={d.providerOutcomes.timeouts} rowKey={(r) => `${r.provider}-${r.model}-${r.outcome}`} empty={<Empty title="No provider timeout or error this month" />} columns={[
          { key: "p", header: "Provider / model", render: (r) => <>{r.provider} <span className="ds-muted ds-xsmall">{r.model}</span></> },
          { key: "o", header: "Outcome", render: (r) => <Badge tone="warn">{r.outcome}</Badge> },
          { key: "n", header: "Requests", num: true, render: (r) => r.requests, sort: (r) => r.requests },
        ]} />
        <Note>{d.note} Connections are set up in <Link href="/integrations">Integrations</Link>.</Note>
      </>)}</Async>
    </OpsPanel>
  );
}

const CAPTURE_TEXT: Record<string, string> = { OK: "No warning", GAPS: "Ids not stored", DELAYED: "Captured late", GAPS_AND_DELAYED: "Ids not stored; captured late", NOTHING_STORED: "Nothing stored", NOT_CHECKABLE: "Not checked (Bot API only)" };
const CAPTURE_TONE: Record<string, Tone> = { OK: "ok", GAPS: "warn", DELAYED: "warn", GAPS_AND_DELAYED: "warn", NOTHING_STORED: "off", NOT_CHECKABLE: "off" };
const METHOD_TEXT: Record<string, string> = { api_live: "live capture", api_history: "history import", bot_webhook: "Bot API" };
type MsgType = "NEW_SIGNAL" | "REVISION" | "CANCEL" | "EXIT_UPDATE" | "TARGET_UPDATE" | "PERFORMANCE_CLAIM" | "COMMENTARY" | "UNCLASSIFIED";
const TYPE_COLS: ReadonlyArray<readonly [MsgType, string]> = [["NEW_SIGNAL", "New calls"], ["REVISION", "Revisions"], ["CANCEL", "Cancels"], ["EXIT_UPDATE", "Exits"], ["TARGET_UPDATE", "Target changes"], ["PERFORMANCE_CLAIM", "Result claims"], ["COMMENTARY", "Commentary"], ["UNCLASSIFIED", "Not typed"]];
const REVIEW_TEXT: Record<string, string> = { PARSE_AMBIGUOUS: "the parser found it ambiguous", PARSE_UNSUPPORTED: "a call on an underlying the parser does not read", FOLLOW_UP_NOT_A_REPLY: "follow-up words, but not a reply: not linked to a call by guess", CLAIM_WITH_FOLLOW_UP_WORDING: "a call and a change in one message, not a reply" };
const secs = (v: number | null): string => (v === null ? "—" : v < 120 ? `${v.toFixed(1)} s` : `${(v / 60).toFixed(1)} min`);
const idRange = (lo: number | null, hi: number | null): string => (lo === null || hi === null ? "—" : lo === hi ? `${lo}` : `${lo}–${hi}`);

export function CaptureTab() {
  const q = useOpsCapture(), d = q.data, ch = d?.channels ?? [];
  const health = !d ? undefined : ch.some((c) => c.state === "GAPS" || c.state === "DELAYED" || c.state === "GAPS_AND_DELAYED") ? "DEGRADED" : ch.length > 0 && ch.every((c) => c.state === "OK") ? "HEALTHY" : "UNKNOWN";
  return (
    <OpsPanel title="Telegram capture coverage" testId="cc-capture" health={health} asOf={d?.asOf} onRefresh={() => void q.refetch()}>
      <Async q={q} isEmpty={(d) => d.channels.length === 0} empty={<Empty title="No channel to report">No channel has a message stored in the window and no channel is ACTIVE in the registry.</Empty>}>{(d) => {
        const gaps = d.channels.flatMap((c) => c.sequence.gaps.map((g) => ({ ...g, channel: c.channel, key: `${c.sourceId ?? c.channel}-${g.afterId}` }))).sort((a, b) => b.unexplained - a.unexplained).slice(0, 20);
        const spans = d.channels.flatMap((c) => c.spans.map((s) => ({ ...s, channel: c.channel, key: `${c.sourceId ?? c.channel}-${s.method}` })));
        const notes = d.channels.flatMap((c) => c.notes.map((n) => ({ channel: c.channel, n })));
        const typed = d.channels.flatMap((c) => (c.messageTypes && c.messageTypes.counted > 0 ? [{ channel: c.channel, key: `${c.sourceId ?? c.channel}-types`, t: c.messageTypes }] : []));
        const review = d.channels.flatMap((c) => (c.messageTypes?.review ?? []).map((r) => ({ ...r, channel: c.channel, key: `${c.sourceId ?? c.channel}-${r.externalId}` })));
        return (<>
          <p className="ds-small" data-testid="capture-policy">Over the last {d.window.days} days ({d.policyVersion}). A warning is raised for {d.policy.gapAlertMinIds} or more message ids in a row that are not stored and that no observed deletion explains, or for a live message accepted more than {d.policy.delayBudgetSeconds} s after its own time.</p>
          <DataTable caption="Channels" rows={d.channels} rowKey={(c: CaptureChannelT) => c.sourceId ?? c.channel} columns={[
            { key: "c", header: "Channel", render: (c) => <><div className="ds-strong">{c.channel}</div><span data-testid="capture-state"><Badge tone={CAPTURE_TONE[c.state] ?? "off"}>{CAPTURE_TEXT[c.state] ?? c.state}</Badge></span></> },
            { key: "s", header: "Stored", num: true, render: (c) => <>{c.sequence.stored}<div className="ds-muted ds-xsmall">ids {idRange(c.sequence.lowestId, c.sequence.highestId)}</div></> },
            { key: "m", header: "Ids not stored", num: true, render: (c) => <>{c.sequence.unexplained}<div className="ds-muted ds-xsmall">{c.sequence.deletedObserved} more seen deleted</div></> },
            { key: "d", header: "Capture delay (median / 95% / most)", render: (c) => (c.delay.measured === 0 ? <span className="ds-muted">not measured</span> : <span className="ds-xsmall">{secs(c.delay.p50Seconds)} / {secs(c.delay.p95Seconds)} / {secs(c.delay.maxSeconds)} over {c.delay.measured} live message(s)</span>) },
            { key: "l", header: "Late", num: true, render: (c) => c.delay.overBudget },
          ]} />
          {gaps.length > 0 && <DataTable caption="Runs of message ids not stored (largest first)" rows={gaps} rowKey={(g) => g.key} columns={[
            { key: "c", header: "Channel", render: (g) => <span className="ds-strong">{g.channel}</span> }, { key: "r", header: "Between ids", render: (g) => <span className="ds-num">{g.afterId} and {g.beforeId}</span> },
            { key: "u", header: "Not stored", num: true, render: (g) => g.unexplained }, { key: "x", header: "Seen deleted", num: true, render: (g) => g.deletedObserved },
            { key: "w", header: "Between", render: (g) => <span className="ds-xsmall">{formatIst(g.afterAt)} and {formatIst(g.beforeAt)}</span> },
          ]} />}
          {spans.length > 0 && <DataTable caption="What each capture method holds, and cannot see" rows={spans} rowKey={(s) => s.key} columns={[
            { key: "c", header: "Channel", render: (s) => <span className="ds-strong">{s.channel}</span> }, { key: "m", header: "Method", render: (s) => METHOD_TEXT[s.method] ?? s.method },
            { key: "n", header: "Messages", num: true, render: (s) => s.messages },
            { key: "r", header: "Range", render: (s) => <span className="ds-xsmall">{s.firstAt ? formatIst(s.firstAt) : "—"} to {s.lastAt ? formatIst(s.lastAt) : "—"}{s.firstSeenEdited > 0 ? ` · ${s.firstSeenEdited} first seen edited` : ""}</span> },
            { key: "b", header: "Cannot see", render: (s) => <span className="ds-xsmall">{s.blindSpots.join("; ")}</span> },
          ]} />}
          {typed.length > 0 && <DataTable caption="What each channel posted, by type" rows={typed} rowKey={(c) => c.key} columns={[
            { key: "c", header: "Channel", render: (c) => <><div className="ds-strong">{c.channel}</div><div className="ds-muted ds-xsmall">newest {c.t.counted} of the window{c.t.counted >= c.t.limit ? " (the limit)" : ""}</div></> },
            ...TYPE_COLS.map(([t, h]) => ({ key: t, header: h, num: true, render: (c: (typeof typed)[number]) => <span data-testid={t === "UNCLASSIFIED" ? "capture-unclassified" : undefined}>{c.t.byType[t] ?? 0}</span> })),
          ]} />}
          {review.length > 0 && <DataTable caption="Messages a person should look at (not typed by the rules)" rows={review} rowKey={(r) => r.key} columns={[
            { key: "c", header: "Channel", render: (r) => <span className="ds-strong">{r.channel}</span> }, { key: "w", header: "When", render: (r) => <span className="ds-xsmall">{formatIst(r.at)}</span> },
            { key: "r", header: "Why", render: (r) => <span className="ds-xsmall">{REVIEW_TEXT[r.reason ?? ""] ?? "uncertain"}</span> },
            { key: "x", header: "Message (first 140 characters)", render: (r) => <span className="ds-xsmall">{r.excerpt}</span> },
          ]} />}
          {notes.length > 0 && <ul className="ds-muted ds-xsmall cc-bullets" data-testid="capture-notes">{notes.map((x) => <li key={`${x.channel}-${x.n}`}><strong>{x.channel}:</strong> {x.n}</li>)}</ul>}
          {typed.length > 0 && <p className="ds-small" data-testid="capture-labels-link">How often are these types right? <Link href="/admin/message-labels">Measure them against a person&apos;s blind labels</Link> (Message labels, TG-10).</p>}
          <Note>{d.note}</Note>
        </>);
      }}</Async>
    </OpsPanel>
  );
}
