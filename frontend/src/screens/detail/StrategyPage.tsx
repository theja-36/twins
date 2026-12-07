"use client";
/**
 * One playbook, its own page at /strategies/[id] (administrators; the list's gate). From the top: what it is and which version is active; the chosen version (state, sample, confidence,
 * limitations, its lifecycle events); every version; drift. Read-only: nothing here activates, retires or rolls back a version.
 * A version's definition and performance are JSON of unverified shape, so the relay does not pass them to the browser; the page says so instead of inventing them.
 */
import { useState } from "react";
import type { PublicUser } from "@twins/api-contracts";
import { usePlaybook } from "@/api/strategyHooks";
import type { PlaybookDetail } from "@/api/strategyTypes";
import { formatIst } from "@/lib/format";
import { Badge, Card, Chips, Empty, KeyValue, Notice, Region, Table, type Tone } from "@/design/ui";
import { BackLink, ConsoleRoot, Fig, ReportHead, Summary } from "../admin/console";
import { words } from "../shared/parts";

type Version = PlaybookDetail["versions"][number];
const STATE: Record<Version["state"], { text: string; tone: Tone }> = { DRAFT: { text: "Draft", tone: "off" }, EVALUATING: { text: "Evaluating", tone: "info" }, ACTIVE: { text: "Active", tone: "ok" }, RETIRED: { text: "Retired", tone: "off" }, ROLLED_BACK: { text: "Rolled back", tone: "warn" } };
const StateBadge = ({ s }: { s: Version["state"] }) => <Badge tone={STATE[s].tone}>{STATE[s].text}</Badge>;
const yesNo = (v: boolean | null) => (v === null ? "Unknown" : v ? "Yes" : "No");
/** A lifecycle state in plain words (the known version states first). */
const stateText = (s: string): string => (Object.prototype.hasOwnProperty.call(STATE, s) ? STATE[s as Version["state"]].text : words(s));

export function StrategyPage({ id }: { id: string; user: PublicUser }) {
  const q = usePlaybook(id);
  return (
    <ConsoleRoot path="/strategies/[id]">
      <BackLink href="/strategies" label="Playbooks" />
      <Region q={q} what="this playbook" empty={<Empty title="This playbook was not found" />}>{(d) => <Body d={d} />}</Region>
    </ConsoleRoot>
  );
}

function Body({ d }: { d: PlaybookDetail }) {
  const p = d.playbook, inUse = d.versions.find((x) => x.version === p.activeVersion) ?? null, start = p.activeVersion ?? p.latestVersion ?? d.versions[0]?.version ?? null;
  const [pick, setPick] = useState<string>(start === null ? "" : String(start)), v = d.versions.find((x) => String(x.version) === pick) ?? null;
  return (
    <>
      <div className="cs-top">
        <ReportHead eyebrow="Playbook" title={p.name} purpose={<>{words(p.sourceKind)} · created {formatIst(p.createdAt)}</>}
          meta={<div className="row">{p.activeVersion !== null ? <Badge tone="ok">Version {p.activeVersion} active</Badge> : <Badge tone="off">No active version</Badge>}<Badge tone="info">Read-only</Badge></div>} />
      </div>
      <Summary label="Playbook at a glance">
        <Fig label="Version in use" value={p.activeVersion !== null ? `v${p.activeVersion}` : null} missing="None in use: the pipeline does not follow it" tone={p.activeVersion !== null ? "ok" : "off"} sub={inUse?.activatedAt ? `since ${formatIst(inUse.activatedAt)}` : undefined} />
        <Fig label="Latest version" value={p.latestVersion !== null ? `v${p.latestVersion}` : null} missing="None yet" sub={`${p.versions} version${p.versions === 1 ? "" : "s"} in all`} tone="info" />
        <Fig label="Being evaluated" value={String(d.versions.filter((x) => x.state === "EVALUATING").length)} sub="versions on trial" tone="info" />
        <Fig label="Drift findings" value={String(d.drift.length)} sub={d.drift.length ? "behaviour moved from its baseline" : "as recorded"} tone={d.drift.length ? "warn" : "ok"} />
      </Summary>
      <p className="muted small">A playbook is a trading method TWINS learned from {words(p.sourceKind).toLowerCase()}. Each change makes a new version; a version is evaluated first and only the one in use guides the running pipeline. Drift shows where real behaviour moved away from what a version expected.</p>
      <Notice title="Definition and performance are not shown.">Their format is not verified yet, so the server does not send them to the browser. Nothing on this page activates, retires or rolls back a version.</Notice>
      {d.versions.length === 0 ? <Card><Empty title="No version yet" /></Card> : (<>
        <Card title="Version" aside={d.versions.length > 1 ? <Chips label="Version" value={pick} onChange={setPick} items={d.versions.map((x) => ({ id: String(x.version), label: `v${x.version}` }))} /> : undefined}>
          {v ? (
            <div className="stack">
              <p className="muted small">The chosen version: its state, how much evidence it rests on, its known limits and what happened to it.</p>
              <KeyValue rows={[
                ["State", <StateBadge key="s" s={v.state} />], ["Sample size", String(v.sampleSize)], ["Confidence", v.confidence !== null ? String(v.confidence) : null],
                ["Used by the running pipeline", yesNo(v.influencesLive)], ["Activated", v.activatedAt ? formatIst(v.activatedAt) : "Never"], ["Created", formatIst(v.createdAt)], ["Updated", formatIst(v.updatedAt)],
              ]} />
              <div><div className="stat-label">Limitations</div><p className="small">{v.limitations || <span className="faint">None recorded</span>}</p></div>
              {v.events.length > 0 ? (
                <ul className="list" aria-label="Lifecycle of this version">{v.events.map((e, i) => (
                  <li key={`${e.at}-${i}`}><div className="li-main"><div className="li-title">{e.fromState ? `${stateText(e.fromState)} → ` : ""}{stateText(e.toState)}</div><div className="li-sub">{e.actor}{e.reason ? ` · ${e.reason}` : ""}</div></div><div className="li-aside faint xsmall">{formatIst(e.at)}</div></li>
                ))}</ul>
              ) : <p className="faint small">No lifecycle event recorded.</p>}
            </div>
          ) : <Empty title="Choose a version" />}
        </Card>
        <Card title="Every version" flush>
          <p className="card-body muted small">All versions of this playbook. A row shows that version above.</p>
          <Table caption="Versions of this playbook (a row shows that version above)" rows={d.versions} rowKey={(x) => String(x.version)} selected={pick} onOpen={(x) => setPick(String(x.version))} columns={[
            { key: "v", header: "Version", num: true, render: (x) => `v${x.version}`, sort: (x) => x.version }, { key: "s", header: "State", render: (x) => <StateBadge s={x.state} />, sort: (x) => x.state },
            { key: "n", header: "Sample", num: true, render: (x) => x.sampleSize, sort: (x) => x.sampleSize }, { key: "c", header: "Confidence", num: true, render: (x) => (x.confidence !== null ? String(x.confidence) : "—") },
            { key: "a", header: "Activated", render: (x) => (x.activatedAt ? formatIst(x.activatedAt) : "—") }, { key: "t", header: "Created", render: (x) => formatIst(x.createdAt), sort: (x) => x.createdAt },
          ]} />
        </Card>
      </>)}
      <Card title="Drift" flush>
        <p className="card-body muted small">Where a measure observed in practice moved away from the baseline a version expected. A finding is a reason to look closer, not an action.</p>
        <Table caption="Drift detected against each version's baseline" rows={d.drift} rowKey={(x) => `${x.version}-${x.metric}-${x.detectedAt}`} empty={<Empty title="No drift recorded">Findings appear here when a version's observed behaviour moves away from its baseline.</Empty>} columns={[
          { key: "v", header: "Version", num: true, render: (x) => `v${x.version}` }, { key: "k", header: "Kind", render: (x) => words(x.kind) }, { key: "m", header: "Measure", render: (x) => x.metric },
          { key: "b", header: "Baseline", num: true, render: (x) => String(x.baseline) }, { key: "o", header: "Observed", num: true, render: (x) => String(x.observed) },
          { key: "d", header: "Detected", render: (x) => formatIst(x.detectedAt), sort: (x) => x.detectedAt },
        ]} />
      </Card>
      {d.note && <p className="faint small">{d.note}</p>}
    </>
  );
}
