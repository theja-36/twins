"use client";
/**
 * One playbook, terminal version of the classic `src/components/strategies/PlaybookDetail.tsx`. Read-only: the playbook head, every version with its audited state history,
 * where each version stands, and drift events. Same hook (`usePlaybook`), one request, no write of any kind. A version's content and performance are not shown (their structure
 * is not contract-verified). Financial risk policy impact: NO CHANGE.
 */
import Link from "next/link";
import type { Role } from "@twins/api-contracts";
import { usePlaybook } from "@/api/strategyHooks";
import type { PlaybookDetail as PlaybookDetailT } from "@/api/strategyTypes";
import { ApiError } from "@/state/dataState";
import { formatDecimal, formatIst } from "@/lib/format";
import { label } from "@/components/desk/parts";
import { Async, Badge, Callout, DataTable, EmptyState, Freshness, KeyValue, PageHeader, Panel, PermissionState, type Column, type Tone } from "@/ds/components";
import { playbookLinks } from "./links";
import "./detail2.css";

type Version = PlaybookDetailT["versions"][number];
type Drift = PlaybookDetailT["drift"][number];
type Event = Version["events"][number];
const at = (ms: number): string | null => (ms ? new Date(ms).toISOString() : null);
const toneOf = (s: string): Tone => (s === "ACTIVE" ? "ok" : s === "RETIRED" || s === "ROLLED_BACK" ? "off" : "info");
const STAND: Record<Tone, string> = { ok: "Current", off: "Stopped", info: "To do", warn: "To do", bad: "Stopped" };

const EVENT_COLUMNS: Array<Column<Event>> = [
  { key: "a", header: "When", render: (e) => formatIst(e.at), sort: (e) => e.at },
  { key: "f", header: "From", render: (e) => (e.fromState ? label(e.fromState) : "—") },
  { key: "t", header: "To", render: (e) => label(e.toState) },
  { key: "r", header: "Reason", render: (e) => <span className="d2-wrap">{e.reason ?? "—"}</span> },
];
const DRIFT_COLUMNS: Array<Column<Drift>> = [
  { key: "v", header: "Version", render: (x) => `v${x.version}`, sort: (x) => x.version },
  { key: "k", header: "Kind", render: (x) => label(x.kind) },
  { key: "m", header: "Metric", render: (x) => label(x.metric) },
  { key: "b", header: "Baseline", num: true, render: (x) => formatDecimal(x.baseline) },
  { key: "o", header: "Observed", num: true, render: (x) => formatDecimal(x.observed) },
  { key: "d", header: "Detected", render: (x) => formatIst(x.detectedAt), sort: (x) => x.detectedAt },
];

function VersionRecord({ v }: { v: Version }) {
  return (
    <article className="d2-version" aria-label={`Version ${v.version}`}>
      <div className="d2-row"><h3 className="d2-version-title">Version {v.version}</h3><Badge tone={toneOf(v.state)}>{label(v.state)}</Badge></div>
      <KeyValue rows={[
        ["Sample size", String(v.sampleSize)],
        ["Confidence", v.confidence === null ? <span key="c" className="ds-muted">not provided</span> : formatDecimal(v.confidence)],
        ["Activated", v.activatedAt ? formatIst(v.activatedAt) : "never"],
        ["Influences live (record flag)", v.influencesLive === null ? "not recorded" : v.influencesLive ? "Yes (record flag only; live trading is disabled)" : "No"],
        ["Created", formatIst(v.createdAt)],
        ["Limitations", v.limitations || "none stated"],
      ]} />
      <h4 className="d2-h3">State history</h4>
      {v.events.length === 0 ? <p className="d2-note">No state changes are recorded for this version.</p> : <DataTable<Event> caption={`Version ${v.version} state history`} rows={v.events} rowKey={(e) => `${e.at}${e.toState}`} columns={EVENT_COLUMNS} />}
    </article>
  );
}

export function PlaybookDetail({ id, role }: { id: string; role: Role }) {
  const q = usePlaybook(id), d = q.data, status = q.error instanceof ApiError ? q.error.status : (q.error as { status?: number } | null)?.status;
  const links = playbookLinks(role);
  return (
    <div className="d2-stack">
      <PageHeader title={d ? d.playbook.name : "Playbook detail"}
        subtitle={d ? <span className="d2-row"><Badge tone="off">{label(d.playbook.sourceKind)}</Badge><Badge tone="info">Read-only</Badge><span className="d2-facts"><span>{d.playbook.versions} {d.playbook.versions === 1 ? "version" : "versions"}</span><span>Active {d.playbook.activeVersion === null ? "none" : `v${d.playbook.activeVersion}`}</span><span>Created {formatIst(d.playbook.createdAt)}</span></span></span> : undefined}
        actions={links.length ? <nav aria-label="Related pages" className="d2-links">{links.map((l) => <Link key={l.href} className="ds-btn ds-btn-sm" href={l.href}>{l.label}</Link>)}</nav> : undefined} />
      <Callout tone="info"><span>Read-only. Versions never change; only their state moves, by the owner, after an out-of-sample evaluation. This screen cannot activate, retire or edit anything, and live trading is disabled.</span></Callout>
      {status === 404 ? <Panel title="Playbook"><EmptyState title="Not found"><span role="status">No playbook has this id.</span></EmptyState></Panel>
        : status === 403 && !d ? <Panel title="Playbook"><PermissionState what="This playbook" /></Panel>
        : <Async q={q}>{(p) => (
          <div className="ds-grid ds-grid-main">
            <Panel title="Versions" flush>
              {p.versions.length === 0 ? <EmptyState title="No versions"><span role="status">This playbook has no versions.</span></EmptyState> : p.versions.map((v) => <VersionRecord key={v.version} v={v} />)}
              <div className="d2-version"><p className="d2-note">Version content and performance are stored as free-form data whose structure is not verified, so they are not displayed.</p></div>
            </Panel>
            <div className="d2-stack">
              <Panel title={`Playbook review: ${p.playbook.name}`} meta={<Freshness at={at(q.dataUpdatedAt)} />}>
                <div className="d2-stack">
                  <span><Badge tone={p.playbook.activeVersion !== null ? "ok" : "off"}>{p.playbook.activeVersion !== null ? `Active v${p.playbook.activeVersion}` : "No active version"}</Badge></span>
                  <KeyValue rows={[["Kind", label(p.playbook.sourceKind)], ["Created", formatIst(p.playbook.createdAt)], ["Versions", String(p.playbook.versions)], ["Active version", p.playbook.activeVersion === null ? "none" : `v${p.playbook.activeVersion}`]]} />
                  <p className="d2-note">{p.note}</p>
                </div>
              </Panel>
              {p.versions.length > 0 && (
                <Panel title="Where each version stands">
                  <ol className="d2-steps" aria-label="Where each version stands">{p.versions.map((v) => { const t = toneOf(v.state); return <li key={v.version}><strong>Version {v.version}</strong><span><Badge tone={t}>{STAND[t]}</Badge></span><span className="ds-muted">{label(v.state).toLowerCase()} · sample {v.sampleSize}</span></li>; })}</ol>
                </Panel>
              )}
              <Panel title="Drift events" flush={p.drift.length > 0}>
                {p.drift.length === 0 ? <EmptyState title="Drift events">No drift event is recorded for this playbook.</EmptyState> : <DataTable<Drift> caption="Drift events" rows={p.drift} rowKey={(x) => `${x.version}${x.metric}${x.detectedAt}`} columns={DRIFT_COLUMNS} />}
              </Panel>
            </div>
          </div>
        )}</Async>}
    </div>
  );
}
