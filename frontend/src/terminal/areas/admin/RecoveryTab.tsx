"use client";
/** Command Centre · Recovery: the end-to-end canary's last result (stages, latency budget, recent runs) and the backup / disaster-recovery evidence, exactly as the status files allow. */
import { useOpsBackups, useOpsCanary } from "@/api/opsHooks";
import { Async, Badge, Callout, DataTable, KeyValue, type Tone } from "@/ds/components";
import { Note, OpsPanel, age, ms, when, words } from "./parts";

const CANARY_TEXT: Record<string, string> = { PASSED: "Passed", STALE: "Passed, but too long ago", FAILED: "Failed", REFUSED: "Refused (not an isolated database)", NEVER_RUN: "Never run", NOT_CONFIGURED: "No status directory", UNREADABLE: "Unreadable result" };
const STAGE_TONE: Record<string, Tone> = { PASSED: "ok", FAILED: "bad", SKIPPED: "off" };
const FILE_TONE: Record<string, Tone> = { OK: "ok", FAILED: "bad", NOT_EXPORTED: "off", VERIFIED_OFFHOST: "ok", UPLOADED_UNVERIFIED: "warn", CROSS_HOST_RESTORE_VERIFIED: "ok", SAME_HOST_RESTORE_ONLY: "warn", ENCRYPTED_AND_DECRYPT_VERIFIED: "ok", VERIFICATION_FAILED: "bad" };
const sec = (v: number) => (v / 1000).toFixed(1);

export function RecoveryTab() {
  return <div className="ds-grid"><CanaryPanel /><BackupsPanel /></div>;
}

function CanaryPanel() {
  const q = useOpsCanary(), d = q.data;
  return (
    <OpsPanel title="End-to-end canary" testId="cc-canary" health={d?.opsState} asOf={d?.asOf} onRefresh={() => void q.refetch()}>
      <Async q={q}>{(d) => (<>
        <KeyValue rows={[["Last result", <strong key="s" data-testid="canary-state">{CANARY_TEXT[d.state] ?? d.state}</strong>], ["Finished", when(d.finishedAt)], ["Age", age(d.ageSeconds)], ["Duration", d.durationMs === null || d.durationMs === undefined ? "—" : `${sec(d.durationMs)} s`],
          ["Database", d.database ? `${d.database.name ?? "?"} (isolated), ${d.database.migrations ?? "?"} migrations` : "—"],
          ["Latency budget", <span key="l" data-testid="canary-latency">{!d.latency ? "not recorded by this run" : d.latency.withinBudget ? `within budget (${sec(d.latency.totalMs)} s of ${(d.latency.totalBudgetMs / 1000).toFixed(0)} s, ${d.latency.version})` : `over budget: ${d.latency.overBudget.map((o) => `${o.stage} ${sec(o.ms)} s > ${sec(o.budgetMs)} s`).join("; ")}`}</span>]]} />
        {d.failure && <div data-testid="canary-failure"><Callout tone="bad"><strong>Failed at {d.failure.stage ?? "an unknown stage"}:</strong> {d.failure.message}</Callout></div>}
        {d.stages && d.stages.length > 0 && <DataTable caption="Stages, in order" rows={d.stages} rowKey={(x) => x.name} columns={[
          { key: "n", header: "Stage", render: (x) => <span className="ds-strong">{words(x.name)}</span> },
          { key: "s", header: "Result", render: (x) => <Badge tone={STAGE_TONE[x.status] ?? "off"}>{x.status === "PASSED" ? "Passed" : x.status === "FAILED" ? "Failed" : "Not reached"}</Badge> },
          { key: "t", header: "Time", num: true, render: (x) => ms(x.ms) },
          { key: "d", header: "What it showed", render: (x) => <span className="ds-xsmall">{x.detail}</span> },
        ]} />}
        {d.history && d.history.length > 1 && <p className="ds-muted ds-xsmall" data-testid="canary-history">Recent runs: {d.history.map((h) => (h.outcome === "PASSED" ? "passed" : `${h.outcome.toLowerCase()}${h.failedStage ? ` at ${words(h.failedStage)}` : ""}`)).join(" · ")}</p>}
        <Note>{d.note}{d.caveats && d.caveats.length ? ` ${d.caveats.join(" ")}` : ""}{d.state === "STALE" ? ` A passing result older than ${d.maxAgeHours ?? 26} hours does not count.` : ""}</Note>
      </>)}</Async>
    </OpsPanel>
  );
}

function BackupsPanel() {
  const q = useOpsBackups(), d = q.data;
  return (
    <OpsPanel title="Backup & disaster recovery" testId="cc-backups" health={d ? (d.local.status === "NOT_EXPORTED" ? "UNKNOWN" : d.local.status === "OK" ? "HEALTHY" : "FAILED") : undefined} asOf={d?.asOf} staleAfterSec={900} onRefresh={() => void q.refetch()}>
      <Async q={q}>{(bd) => (<>
        {!bd.statusDirConfigured && <Callout tone="warn">No status directory is mounted on this API host, so backup evidence cannot be shown.</Callout>}
        <DataTable caption="Backup evidence" rowKey={(x) => x.k} rows={[
          { k: "Last local backup", s: bd.local.status, a: bd.local.ageSeconds, x: bd.local.detail ?? "" }, { k: "Integrity (checksums + decrypt test)", s: bd.localVerify.status, a: bd.localVerify.ageSeconds, x: bd.localVerify.problems !== undefined ? `${bd.localVerify.problems} problem(s)` : "" },
          { k: "Encryption", s: bd.encryption, a: null, x: "" }, { k: "Off-host upload", s: bd.offhost.state, a: bd.offhost.ageSeconds, x: bd.offhost.verification.status === "OK" ? "verified off-host" : "no passing off-host verification" },
          { k: "Restore rehearsal", s: bd.restoreDrill.state, a: bd.restoreDrill.ageSeconds, x: bd.restoreDrill.crossHost === false ? "same host: not DR evidence" : "" }, { k: "Audit-chain verification", s: bd.auditVerification.status, a: bd.auditVerification.ageSeconds, x: "" },
        ]} columns={[
          { key: "k", header: "Evidence", render: (x) => <span className="ds-strong">{x.k}</span> }, { key: "s", header: "Status", render: (x) => <Badge tone={FILE_TONE[x.s] ?? "off"}>{words(x.s)}</Badge> },
          { key: "a", header: "Age", render: (x) => age(x.a) }, { key: "x", header: "Note", render: (x) => <span className="ds-xsmall">{x.x}</span> },
        ]} />
        <Note>{bd.note}</Note>
      </>)}</Async>
    </OpsPanel>
  );
}
