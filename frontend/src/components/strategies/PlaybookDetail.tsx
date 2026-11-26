"use client";
import Link from "next/link";
import { usePlaybook } from "@/api/strategyHooks";
import type { PlaybookDetail as PlaybookDetailT } from "@/api/strategyTypes";
import { ApiError, deriveState } from "@/state/dataState";
import { formatDecimal, formatIst } from "@/lib/format";
import { PageHead } from "@/ui/primitives";
import { Figures, KV2, MasterDetail, Note, RecordCard, ReviewPanel, RSection, StatusPill } from "@/ui/reference";
import { DataRegion, PlannedPanel } from "@/ui/state";
import { DataTable, type Column } from "@/ui/table";
import { StepTrack, type StepState } from "@/ui/workstation";
import { LoadedAt, label } from "@/components/desk/parts";

type Version = PlaybookDetailT["versions"][number];
function VersionCard({ v }: { v: Version }) {
  const tone = v.state === "ACTIVE" ? "ok" : v.state === "RETIRED" || v.state === "ROLLED_BACK" ? "neutral" : "pending";
  return (
    <RecordCard kind="Version" label={`Version ${v.version}`} status={<StatusPill tone={tone}>{label(v.state)}</StatusPill>} title={`Version ${v.version}`} tag={label(v.state)} tagTone={tone === "ok" ? "ok" : "neutral"}
      figures={<Figures label={`Version ${v.version} at a glance`} items={[{ label: "Sample size", value: <span className="num">{v.sampleSize}</span> }, { label: "Confidence", value: v.confidence === null ? <span className="muted small">not provided</span> : <span className="num">{formatDecimal(v.confidence)}</span> }, { label: "Activated", value: <span className="small">{v.activatedAt ? formatIst(v.activatedAt) : "never"}</span>, tone: "muted" }]} />}
      actions={<div className="grid w-full">
        <KV2 label={`Version ${v.version} record`} cols={1} items={[["Influences live (record flag)", v.influencesLive === null ? "not recorded" : v.influencesLive ? "Yes (record flag only; live trading is disabled)" : "No"], ["Created", formatIst(v.createdAt)], ["Limitations", v.limitations || "none stated"]]} />
        <h4 className="small subhead m-0">State history</h4>
        {v.events.length === 0 ? <p className="small muted m-0">No state changes are recorded for this version.</p> : <DataTable wide caption={`Version ${v.version} state history`} rows={v.events} rowKey={(e) => `${e.at}${e.toState}`} columns={[{ key: "a", header: "When", render: (e) => formatIst(e.at) }, { key: "f", header: "From", render: (e) => (e.fromState ? label(e.fromState) : "—") }, { key: "t", header: "To", render: (e) => label(e.toState) }, { key: "r", header: "Reason", wrap: true, render: (e) => e.reason ?? "—" }]} />}
      </div>} />
  );
}

type Drift = PlaybookDetailT["drift"][number];
const DRIFT_COLUMNS: Column<Drift>[] = [{ key: "v", header: "Version", render: (x) => `v${x.version}` }, { key: "k", header: "Kind", render: (x) => label(x.kind) }, { key: "m", header: "Metric", render: (x) => label(x.metric) }, { key: "b", header: "Baseline", align: "right", render: (x) => <span className="num">{formatDecimal(x.baseline)}</span> }, { key: "o", header: "Observed", align: "right", render: (x) => <span className="num">{formatDecimal(x.observed)}</span> }, { key: "d", header: "Detected", render: (x) => formatIst(x.detectedAt) }];

/** One playbook, read-only: head, every version with its audited state history, and drift events. A version's content and performance are not shown (their structure is not contract-verified). */
export function PlaybookDetail({ id }: { id: string }) {
  const q = usePlaybook(id), d = q.data, notFound = q.error instanceof ApiError && q.error.status === 404;
  const st = deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: false });
  return (
    <>
      <PageHead eyebrow="Research workspace" title={d ? d.playbook.name : "Playbook detail"} status={d ? <><span className="badge b-neutral">{label(d.playbook.sourceKind)}</span><span className="badge b-neutral">Read-only</span></> : undefined} facts={d ? <><span><b className="num">{d.playbook.versions}</b> {d.playbook.versions === 1 ? "version" : "versions"}</span><span>Active {d.playbook.activeVersion === null ? "none" : `v${d.playbook.activeVersion}`}</span><span>Created {formatIst(d.playbook.createdAt)}</span></> : undefined} links={<><Link href="/strategies">← All playbooks</Link></>} />
      <div className="grid">
        <Note tone="info" icon="info">Read-only. Versions never change; only their state moves, by the owner, after an out-of-sample evaluation. This screen cannot activate, retire or edit anything, and live trading is disabled.</Note>
        {notFound && <p className="muted" role="status">No playbook has this id.</p>}
        <DataRegion state={st} what="the playbook" onRetry={() => void q.refetch()}>
          {d && (
            <MasterDetail listLabel="Versions" detailId="pd-review" list={<>
              <RSection n={1} icon="layers" title="Versions" id="pv-h" className="page-block">{d.versions.length === 0 ? <p className="muted" role="status">This playbook has no versions.</p> : <div className="rstack">{d.versions.map((v) => <VersionCard key={v.version} v={v} />)}</div>}
                <Note tone="neutral">Version content and performance are stored as free-form data whose structure is not verified, so they are not displayed.</Note></RSection>
            </>} detail={
              <ReviewPanel kind="Playbook Review" label={`Playbook review: ${d.playbook.name}`} status={<StatusPill tone={d.playbook.activeVersion !== null ? "ok" : "neutral"}>{d.playbook.activeVersion !== null ? `Active v${d.playbook.activeVersion}` : "No active version"}</StatusPill>} title={d.playbook.name} meta={<span>{label(d.playbook.sourceKind)}</span>}>
                <RSection n={2} icon="book" title="Playbook" id="pd-h" as="h3" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
                  <KV2 label="Playbook" cols={1} items={[["Kind", label(d.playbook.sourceKind)], ["Created", formatIst(d.playbook.createdAt)], ["Versions", String(d.playbook.versions)], ["Active version", d.playbook.activeVersion === null ? "none" : `v${d.playbook.activeVersion}`]]} />
                  <p className="small muted m-0">{d.note}</p>
                </RSection>
                {d.versions.length > 0 && <RSection n={3} icon="arrow" title="Where each version stands" as="h3"><StepTrack label="Where each version stands" steps={d.versions.map((v) => ({ name: `Version ${v.version}`, state: (v.state === "ACTIVE" ? "current" : v.state === "RETIRED" || v.state === "ROLLED_BACK" ? "stopped" : "todo") as StepState, note: `${label(v.state).toLowerCase()} · sample ${v.sampleSize}` }))} /></RSection>}
                <RSection n={4} icon="trend" title="Drift events" id="dr-h" as="h3">{d.drift.length === 0 ? <PlannedPanel title="Drift events" kind="UNAVAILABLE">No drift event is recorded for this playbook.</PlannedPanel> : <DataTable wide caption="Drift events" rows={d.drift} rowKey={(x) => `${x.version}${x.metric}${x.detectedAt}`} columns={DRIFT_COLUMNS} />}</RSection>
              </ReviewPanel>
            } />
          )}
        </DataRegion>
      </div>
    </>
  );
}
