"use client";
import { KeyFigures, Split } from "@/ui/workstation";
/**
 * R5 PLATFORM REFERENCE DATA (administrators only): shared, read-only market reference data that every trader can use in their own research. Datasets, instrument terms, fee schedules and
 * option observations added here belong to no user. Licence metadata is mandatory, simulated data is refused, and nothing added can be edited or removed afterwards.
 * The database itself allows a platform row only while the signed-in user is an active administrator. An administrator still sees no trader's research from here.
 */
import { useState } from "react";
import { usePlatformData, usePlatformIngest } from "@/api/quantIntelHooks";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Button, PageHead, Stat } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { LoadedAt, Section, label } from "@/components/desk/parts";
import { ErrorNote, ProvenanceBadge, timeframe } from "@/components/quant/parts";
import { Code, Hash, useFileText } from "@/components/quant/QuantNav";
import { FeeScheduleForm, SizingTermForm, SizingTermsTable } from "./SizingTermsForms";

const KINDS = [["DATASET", "Historical bars (twins-quant-bars-v1)"], ["INSTRUMENTS", "Instrument terms (twins-quant-instruments-v1)"], ["FEES", "Fee schedules (twins-quant-fees-v1)"], ["OPTIONS", "Option observations (twins-quant-options-v1)"]] as const;
export function AdminPlatformDataScreen() {
  const q = usePlatformData(), ingest = usePlatformIngest(), file = useFileText(), [kind, setKind] = useState<string>("DATASET"), [payload, setPayload] = useState<{ name: string; json: unknown } | null>(null), [msg, setMsg] = useState<string | null>(null), d = q.data;
  return (
    <>
      <PageHead eyebrow="Admin" title="Platform datasets" subtitle="Shared, licensed reference data that every trader can read and none can change." status={<span className="badge b-neutral" title="Administration console: no private trader data">Admin console</span>}><p>Shared market reference data for every trader&apos;s research: licensed historical bars, the instrument master, official fee schedules and historical option data. Read-only for traders; added only here.</p></PageHead>
      <div className="grid">
        <Banner tone="warn" label="LICENCE REQUIRED">Add only data this platform is licensed to share with all of its users. Each dataset must state who licensed it, on what terms and when it was retrieved. What is added cannot be changed or removed: a correction is a new version.</Banner>
        <KeyFigures label="Platform data at a glance">
          <Stat icon="source" tone="grey" label="Datasets" value={d ? <span className="num">{d.datasets.length}</span> : <span className="muted">—</span>} />
          <Stat icon="source" tone="grey" label="Instrument terms" value={d ? <span className="num">{d.instruments.length}</span> : <span className="muted">—</span>} />
          <Stat icon="wallet" tone="blue" label="Fee schedules" value={d ? <span className="num">{d.fees.length}</span> : <span className="muted">—</span>} />
          <Stat icon="source" tone="grey" label="Sizing terms" value={d ? <span className="num">{d.sizingTerms.length}</span> : <span className="muted">—</span>} />
          <Stat icon="source" tone="grey" label="Option datasets" value={d ? <span className="num">{d.options.length}</span> : <span className="muted">—</span>} />
        </KeyFigures>
<Split wideSide sideLabel="Add platform data" side={<>
        <Section id="pd-a" title="Add platform data">
          <form className="grid" onSubmit={(e) => { e.preventDefault(); if (!payload) return; setMsg(null); ingest.mutate({ kind, payload: payload.json }, { onSuccess: (r) => { setMsg(r.status === "CREATED" ? `Added: ${r.count} ${kind === "DATASET" ? "bars" : kind === "OPTIONS" ? "rows" : "row(s)"}.` : "Already stored with identical content. Nothing was changed."); setPayload(null); } }); }}>
            <div className="field"><label htmlFor="pd-kind">What the file holds</label><select id="pd-kind" className="input" value={kind} onChange={(e) => { setKind(e.target.value); setPayload(null); }}>{KINDS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></div>
            <div className="field"><label htmlFor="pd-file">File (JSON)</label><input id="pd-file" className="input" type="file" accept="application/json,.json" disabled={ingest.isPending} onChange={(e) => { const chosen = e.target.files?.[0]; void file.read(chosen, { json: true, maxBytes: 11_000_000 }).then((r) => setPayload(r && chosen ? { name: chosen.name, json: r.json } : null)); }} />{payload && <div className="xs muted" data-testid="pd-ready">Ready: {payload.name}</div>}<div className="xs muted">{d?.licenceRule}</div></div>
            <div><Button type="submit" variant="primary" disabled={!payload || ingest.isPending}>Add as platform data</Button></div>
            {msg && <p role="status" className="small" data-testid="pd-done"><b>{msg}</b></p>}
            {file.error && <Banner tone="info" label="REFUSED"><span role="alert">{file.error}</span></Banner>}
            {ingest.isError && <ErrorNote e={ingest.error} />}
          </form>
        </Section>
        <Section id="pd-st-add" title="Add sizing terms" folded><SizingTermForm /></Section>
        <Section id="pd-fee-add" title="Add a fee schedule" folded><FeeScheduleForm /></Section>
</>}>
        <Section id="pd-st" title="Terms used for sizing">
          <p className="small">Lot size, tick size and freeze quantity for each instrument a position can be sized in. Sizing reads the row marked &ldquo;Decides today&rdquo;, together with the platform fee schedule of its segment.</p>
          {d ? <SizingTermsTable rows={d.sizingTerms} source={d.sizingSource} /> : <p className="small muted">Loading.</p>}
        </Section>
        <Section id="pd-d" title="Platform datasets" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
          <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: (d?.datasets.length ?? 0) === 0, privateRoute: false })} what="platform datasets" emptyHint="No platform dataset. Traders can still import their own private data." onRetry={() => void q.refetch()}>
            <DataTable wide caption="Platform datasets" rows={d?.datasets ?? []} rowKey={(x) => x.id} columns={[{ key: "k", header: "Dataset", wrap: true, render: (x) => <><b>{x.datasetKey}</b> <span className="xs muted">{x.version}</span></> }, { key: "p", header: "Provenance", render: (x) => <ProvenanceBadge value={x.provenance} /> }, { key: "s", header: "Coverage", wrap: true, render: (x) => <span className="xs">{x.series.map((s) => `${s.instrument} · ${timeframe(s.intervalSeconds)} · ${s.bars} bars`).join("; ")}</span> },
              { key: "l", header: "Licence", wrap: true, render: (x) => <span className="xs">{x.provider} · {x.licenceNote}{x.retrievedAt ? ` · retrieved ${formatIst(x.retrievedAt)}` : ""}</span> }, { key: "h", header: "Checksum", hideOnMobile: true, render: (x) => <Hash value={x.contentSha256} /> }]} />
          </DataRegion>
        </Section>
        <Section id="pd-i" title="Platform instrument master">
          <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: (d?.instruments.length ?? 0) === 0, privateRoute: false })} what="platform instrument terms" emptyHint="No platform instrument terms." onRetry={() => void q.refetch()}>
            <DataTable wide caption="Platform instrument terms" rows={d?.instruments ?? []} rowKey={(x) => x.id} columns={[{ key: "i", header: "Instrument", render: (x) => <b>{x.instrument}</b> }, { key: "k", header: "Kind", render: (x) => label(x.kind) }, { key: "l", header: "Lot", render: (x) => x.lotSize }, { key: "t", header: "Tick", render: (x) => x.tickSize }, { key: "s", header: "Segment", render: (x) => x.segment }, { key: "d", header: "In force", render: (x) => <span className="xs">{x.effectiveFrom} to {x.effectiveTo ?? "now"}</span> }, { key: "r", header: "Source", wrap: true, hideOnMobile: true, render: (x) => <span className="xs">{x.source}</span> }]} />
          </DataRegion>
        </Section>
        <Section id="pd-f" title="Platform fee schedules and option datasets">
          {d && d.fees.length === 0 && d.options.length === 0 ? <p className="small muted">None.</p> : <>
            <DataTable caption="Platform fee schedules" rows={d?.fees ?? []} rowKey={(x) => x.id} columns={[{ key: "v", header: "Schedule", render: (x) => <b>{x.feeVersion}</b> }, { key: "s", header: "Segment", render: (x) => x.segment }, { key: "k", header: "Source", render: (x) => <Code value={x.sourceKind} /> }, { key: "d", header: "In force", render: (x) => <span className="xs">{formatIst(x.effectiveFrom)} to {x.effectiveTo ? formatIst(x.effectiveTo) : "now"}</span> }]} />
            <DataTable caption="Platform option datasets" rows={d?.options ?? []} rowKey={(x) => x.id} columns={[{ key: "k", header: "Dataset", render: (x) => <><b>{x.datasetKey}</b> <span className="xs muted">{x.version}</span></> }, { key: "p", header: "Provenance", render: (x) => <ProvenanceBadge value={x.provenance} /> }, { key: "r", header: "Rows", render: (x) => String(x.descriptor["rows"] ?? "") }, { key: "l", header: "Licence", wrap: true, render: (x) => <span className="xs">{x.licenceNote}</span> }]} /></>}
        </Section>
</Split>
      </div>
    </>
  );
}
