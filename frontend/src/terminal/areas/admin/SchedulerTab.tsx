"use client";
/** Command Centre · Scheduler: the scheduler heartbeat, every schedule with its catch-up policy and missed slots, and the scheduled-run history (classic "Scheduler" and "Job history"). */
import { useOpsScheduler } from "@/api/opsHooks";
import type { OpsScheduler } from "@/api/opsTypes";
import { Async, Badge, Callout, DataTable, KeyValue } from "@/ds/components";
import { Empty, Note, OpsPanel, ms, stateBadge, when, words } from "./parts";

type SchedOk = Extract<OpsScheduler, { schedules: unknown }>;

export function SchedulerTab() {
  const q = useOpsScheduler(), raw = q.data, d = raw && "schedules" in raw ? (raw as SchedOk) : null, unavailable = !!raw && !d;
  const health = d ? (d.scheduler ? (d.schedules.some((s) => s.state === "FAILED") ? "FAILED" : d.schedules.some((s) => s.state === "DEGRADED") || d.scheduler.verdict.state !== "HEALTHY" ? "DEGRADED" : "HEALTHY") : "UNKNOWN") : unavailable ? "UNAVAILABLE" : undefined;
  return (
    <div className="ds-grid">
      <OpsPanel title="Scheduler" testId="cc-scheduler" health={health} asOf={raw?.asOf} onRefresh={() => void q.refetch()}>
        <Async q={q}>{() => !d ? <Callout tone="warn">The scheduler status could not be read; nothing is assumed healthy.</Callout> : (<>
          {!d.scheduler && <Callout tone="warn"><strong>No heartbeat.</strong> No scheduler heartbeat has been recorded, so no schedule can be evaluated. This is UNKNOWN, not healthy.</Callout>}
          {d.scheduler && <KeyValue rows={[["Instance", <span key="i" className="ds-mono ds-xsmall">{d.scheduler.instanceId}</span>], ["Heartbeat", stateBadge(d.scheduler.verdict.state)], ["Time zone", d.scheduler.timezone ?? "—"], ["Exchange holidays configured", d.exchangeHolidaysConfigured ? "yes" : "no (holiday slots are expected and reported if missed)"]]} />}
          <DataTable caption="Schedules and their catch-up policy" rows={d.schedules} rowKey={(r) => r.id} empty={<Empty title="No schedule is registered" />} columns={[
            { key: "i", header: "Schedule", render: (r) => <><div className="ds-strong">{r.id}</div><div className="ds-muted ds-xsmall"><span className="ds-mono">{r.cron}</span> {r.timezone}</div></>, sort: (r) => r.id },
            { key: "s", header: "State", render: (r) => stateBadge(r.state), sort: (r) => r.state },
            { key: "p", header: "Policy", render: (r) => <Badge>{words(r.policy)}</Badge> },
            { key: "l", header: "Last run", render: (r) => (r.lastRun ? <>{when(r.lastRun.slot)} <span className="ds-muted ds-xsmall">{r.lastRun.outcome}</span></> : <span className="ds-muted">none</span>) },
            { key: "n", header: "Next expected", render: (r) => (r.detectable ? when(r.nextExpectedAt) : <span className="ds-xsmall">cannot evaluate ({r.detectError})</span>) },
            { key: "m", header: "Missed (unrecorded / open)", num: true, render: (r) => <Badge tone={r.unaccountedMissed.length + r.openMissed > 0 ? "bad" : "off"}>{r.unaccountedMissed.length} / {r.openMissed}</Badge>, sort: (r) => r.unaccountedMissed.length + r.openMissed },
          ]} />
          <Note>{d.note}</Note>
        </>)}</Async>
      </OpsPanel>
      <OpsPanel title="Job history" testId="cc-history" asOf={raw?.asOf} flush>
        <Async q={q}>{() => !d ? <Empty title="Not available">The scheduler status could not be read.</Empty> : (
          <DataTable caption="Scheduled runs (newest first, last 24 h)" rows={d.history.slice(0, 100)} rowKey={(r) => `${r.scheduleId}-${r.slot}`} empty={<Empty title="No scheduled run has been recorded yet" />} columns={[
            { key: "s", header: "Schedule", render: (r) => <span className="ds-strong">{r.scheduleId}</span>, sort: (r) => r.scheduleId },
            { key: "t", header: "Slot", render: (r) => when(r.slot), sort: (r) => r.slot },
            { key: "o", header: "Outcome", render: (r) => <Badge tone={r.outcome === "RAN" ? "ok" : r.outcome === "FAILED" || r.outcome === "MISSED" ? "bad" : "off"}>{words(r.outcome)}{r.catchUp ? " · catch-up" : ""}</Badge>, sort: (r) => r.outcome },
            { key: "d", header: "Duration", num: true, render: (r) => ms(r.durationMs) },
            { key: "e", header: "Code", render: (r) => (r.errorCode ? <span className="ds-mono ds-xsmall">{r.errorCode}</span> : <span className="ds-muted ds-xsmall">—</span>) },
            { key: "i", header: "Instance", render: (r) => <span className="ds-muted ds-xsmall">{r.instanceId}</span> },
          ]} />
        )}</Async>
      </OpsPanel>
    </div>
  );
}
