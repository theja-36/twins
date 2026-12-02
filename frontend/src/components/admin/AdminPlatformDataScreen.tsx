"use client";
/**
 * R5 PLATFORM REFERENCE DATA (administrators only): shared, read-only market reference data that every trader can use in their own research. Datasets, instrument terms, fee schedules and
 * option observations added here belong to no user. Licence metadata is mandatory, simulated data is refused, and nothing added can be edited or removed afterwards.
 * The database itself allows a platform row only while the signed-in user is an active administrator. An administrator still sees no trader's research from here.
 *
 * Phase 4.1 content rebuild: the sizing terms (what sizing reads TODAY) lead; the four shared catalogues are one catalogue with a tab per kind, each with its count, what it is for and
 * its own empty state; choosing a kind there also chooses it in the guided "Add platform data" panel (and the other way round), so the file being added and the table it lands in match.
 */
import { useState } from "react";
import { usePlatformData, usePlatformIngest } from "@/api/quantIntelHooks";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Button, PageHead, Stat } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { KeyFigures } from "@/ui/workstation";
import { FilterTabs, Note, RSection, RefSplit } from "@/ui/reference";
import { LoadedAt, label } from "@/components/desk/parts";
import { ErrorNote, ProvenanceBadge, timeframe } from "@/components/quant/parts";
import { Code, Hash, useFileText } from "@/components/quant/QuantNav";
import { FeeScheduleForm, SizingTermForm, SizingTermsTable } from "./SizingTermsForms";
import { ContractMasterImportForm, ContractMasterStatus } from "./ContractMasterPanel";

type Kind = "DATASET" | "INSTRUMENTS" | "FEES" | "OPTIONS";
const KINDS: ReadonlyArray<{ id: Kind; tab: string; option: string; format: string; icon: string; what: string; empty: string; added: string }> = [
  { id: "DATASET", tab: "Historical bars", option: "Historical bars (twins-quant-bars-v1)", format: "bars", icon: "candles", what: "Licensed OHLC bars every trader can backtest and replay on.", empty: "No platform dataset. Traders can still import their own private data.", added: "bars" },
  { id: "INSTRUMENTS", tab: "Instrument terms", option: "Instrument terms (twins-quant-instruments-v1)", format: "instruments", icon: "doc", what: "Lot size, tick size and segment of each instrument, dated, with their source. Imported bars are checked against them.", empty: "No platform instrument terms.", added: "row(s)" },
  { id: "FEES", tab: "Fee schedules", option: "Fee schedules (twins-quant-fees-v1)", format: "fees", icon: "coins", what: "Official charges by segment and date. A backtest uses the schedule in force on each trade's entry date.", empty: "No platform fee schedule.", added: "row(s)" },
  { id: "OPTIONS", tab: "Option observations", option: "Option observations (twins-quant-options-v1)", format: "options", icon: "layers", what: "Historical option quotes, open interest and implied volatility, each row with its own observation time.", empty: "No platform option dataset.", added: "rows" },
];

const KIND_OF = Object.fromEntries(KINDS.map((x) => [x.id, x])) as Record<Kind, (typeof KINDS)[number]>;

function AddPlatformData({ kind, setKind, formats, licenceRule }: { kind: Kind; setKind: (k: Kind) => void; formats: Record<string, string> | undefined; licenceRule: string | undefined }) {
  const ingest = usePlatformIngest(), file = useFileText(), [payload, setPayload] = useState<{ name: string; json: unknown } | null>(null), [msg, setMsg] = useState<string | null>(null);
  const k = KIND_OF[kind];
  return (
    <form className="grid addflow" aria-label="Add platform data" onSubmit={(e) => { e.preventDefault(); if (!payload) return; setMsg(null); ingest.mutate({ kind, payload: payload.json }, { onSuccess: (r) => { setMsg(r.status === "CREATED" ? `Added: ${r.count} ${k.added}.` : "Already stored with identical content. Nothing was changed."); setPayload(null); } }); }}>
      <ol className="addsteps">
        <li><span className="addsteps-n" aria-hidden="true">1</span><div className="field"><label htmlFor="pd-kind">What the file holds</label><select id="pd-kind" className="input" value={kind} onChange={(e) => { setKind(e.target.value as Kind); setPayload(null); setMsg(null); }}>{KINDS.map((x) => <option key={x.id} value={x.id}>{x.option}</option>)}</select><div className="xs muted">{k.what}</div></div></li>
        <li><span className="addsteps-n" aria-hidden="true">2</span><div className="field"><label htmlFor="pd-file">File (JSON)</label><input id="pd-file" className="input" type="file" accept="application/json,.json" disabled={ingest.isPending} onChange={(e) => { const chosen = e.target.files?.[0]; void file.read(chosen, { json: true, maxBytes: 11_000_000 }).then((r) => setPayload(r && chosen ? { name: chosen.name, json: r.json } : null)); }} />
          <div className="xs muted">Format <Code value={formats?.[k.format] ?? k.option.replace(/^.*\((.*)\)$/, "$1")} />. {licenceRule}</div>{payload && <div className="xs" data-testid="pd-ready"><b>Ready: {payload.name}</b></div>}</div></li>
        <li><span className="addsteps-n" aria-hidden="true">3</span><div className="grid"><div><Button type="submit" variant="primary" disabled={!payload || ingest.isPending}>{ingest.isPending ? "Adding…" : "Add as platform data"}</Button></div><div className="xs muted">Added data is shared with every trader, read-only, and cannot be changed or removed: a correction is a new version.</div></div></li>
      </ol>
      {msg && <p role="status" className="small" data-testid="pd-done"><b>{msg}</b></p>}
      {file.error && <Banner tone="info" label="REFUSED"><span role="alert">{file.error}</span></Banner>}
      {ingest.isError && <ErrorNote e={ingest.error} />}
    </form>
  );
}

export function AdminPlatformDataScreen() {
  const q = usePlatformData(), d = q.data, [kind, setKind] = useState<Kind>("DATASET");
  const count: Record<Kind, number | null> = { DATASET: d ? d.datasets.length : null, INSTRUMENTS: d ? d.instruments.length : null, FEES: d ? d.fees.length : null, OPTIONS: d ? d.options.length : null };
  const k = KIND_OF[kind], region = (empty: boolean) => deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty, privateRoute: false });
  return (
    <>
      <PageHead eyebrow="Admin" title="Platform datasets" subtitle="Shared, licensed reference data that every trader can read and none can change." status={<span className="badge b-neutral" title="Administration console: no private trader data">Admin console</span>} actions={<LoadedAt updatedAt={q.dataUpdatedAt} />}><p>Shared market reference data for every trader&apos;s research: licensed historical bars, the instrument master, official fee schedules and historical option data. Read-only for traders; added only here.</p></PageHead>
      <div className="grid">
        <Note tone="pending" icon="alert">Add only data this platform is licensed to share with all of its users. Each dataset must state who licensed it, on what terms and when it was retrieved. What is added cannot be changed or removed: a correction is a new version.</Note>
        <KeyFigures label="Platform data at a glance">
          <Stat icon="scale" tone="blue" label="Sizing terms" value={d ? <span className="num">{d.sizingTerms.length}</span> : <span className="muted">—</span>} sub={d ? (d.sizingSource === "DATABASE" ? "from this platform's own rows" : "from the bundled file") : undefined} />
          <Stat icon="candles" tone="grey" label="Datasets" value={d ? <span className="num">{d.datasets.length}</span> : <span className="muted">—</span>} />
          <Stat icon="doc" tone="grey" label="Instrument terms" value={d ? <span className="num">{d.instruments.length}</span> : <span className="muted">—</span>} />
          <Stat icon="coins" tone="grey" label="Fee schedules" value={d ? <span className="num">{d.fees.length}</span> : <span className="muted">—</span>} />
          <Stat icon="layers" tone="grey" label="Option datasets" value={d ? <span className="num">{d.options.length}</span> : <span className="muted">—</span>} />
        </KeyFigures>
        <RefSplit sideKind="Add platform data" wide sideLabel="Add platform data" side={<>
          <RSection n={3} icon="download" className="page-block" id="pd-a" title="Add platform data"><AddPlatformData kind={kind} setKind={setKind} formats={d?.formats} licenceRule={d?.licenceRule} /></RSection>
          <RSection n={4} icon="scale" className="page-block" folded id="pd-st-add" title="Add sizing terms"><SizingTermForm /></RSection>
          <RSection n={5} icon="coins" className="page-block" folded id="pd-fee-add" title="Add a fee schedule"><FeeScheduleForm /></RSection>
          <RSection n={7} icon="download" className="page-block" folded id="pd-cm-add" title="Update the contract master"><ContractMasterImportForm /></RSection>
        </>}>
          <RSection n={1} icon="scale" className="page-block" id="pd-st" title="Terms used for sizing">
            <p className="small">Lot size, tick size and freeze quantity for each instrument a position can be sized in. Sizing reads the row marked &ldquo;Decides today&rdquo;, together with the platform fee schedule of its segment.</p>
            {d ? <SizingTermsTable rows={d.sizingTerms} source={d.sizingSource} /> : <DataRegion state={region(false)} what="sizing terms" onRetry={() => void q.refetch()}><span /></DataRegion>}
          </RSection>
          <RSection n={2} icon="source" className="page-block" id="pd-d" title="Shared catalogue">
            <FilterTabs label="Catalogue" value={kind} onChange={setKind} items={KINDS.map((x) => ({ id: x.id, label: x.tab, count: count[x.id], icon: x.icon }))} />
            <p className="small muted m-0 catwhat">{k.what} <span className="xs">File format: <Code value={d?.formats[k.format] ?? k.option.replace(/^.*\((.*)\)$/, "$1")} /></span></p>
            {kind === "DATASET" && <DataRegion state={region((d?.datasets.length ?? 0) === 0)} what="platform datasets" emptyHint={k.empty} onRetry={() => void q.refetch()}>
              <DataTable wide caption="Platform datasets" rows={d?.datasets ?? []} rowKey={(x) => x.id} columns={[{ key: "k", header: "Dataset", wrap: true, render: (x) => <><b>{x.datasetKey}</b> <span className="xs muted">{x.version}</span></> }, { key: "p", header: "Provenance", render: (x) => <ProvenanceBadge value={x.provenance} /> }, { key: "s", header: "Coverage", wrap: true, render: (x) => <span className="xs">{x.series.map((s) => `${s.instrument} · ${timeframe(s.intervalSeconds)} · ${s.bars} bars`).join("; ")}</span> },
                { key: "l", header: "Licence", wrap: true, render: (x) => <span className="xs">{x.provider} · {x.licenceNote}{x.retrievedAt ? ` · retrieved ${formatIst(x.retrievedAt)}` : ""}</span> }, { key: "h", header: "Checksum", hideOnMobile: true, render: (x) => <Hash value={x.contentSha256} /> }]} />
            </DataRegion>}
            {kind === "INSTRUMENTS" && <DataRegion state={region((d?.instruments.length ?? 0) === 0)} what="platform instrument terms" emptyHint={k.empty} onRetry={() => void q.refetch()}>
              <DataTable wide caption="Platform instrument terms" rows={d?.instruments ?? []} rowKey={(x) => x.id} columns={[{ key: "i", header: "Instrument", render: (x) => <b>{x.instrument}</b> }, { key: "k", header: "Kind", render: (x) => label(x.kind) }, { key: "l", header: "Lot", render: (x) => x.lotSize }, { key: "t", header: "Tick", render: (x) => x.tickSize }, { key: "s", header: "Segment", render: (x) => x.segment }, { key: "d", header: "In force", render: (x) => <span className="xs">{x.effectiveFrom} to {x.effectiveTo ?? "now"}</span> }, { key: "r", header: "Source", wrap: true, hideOnMobile: true, render: (x) => <span className="xs">{x.source}</span> }]} />
            </DataRegion>}
            {kind === "FEES" && <DataRegion state={region((d?.fees.length ?? 0) === 0)} what="platform fee schedules" emptyHint={k.empty} onRetry={() => void q.refetch()}>
              <DataTable caption="Platform fee schedules" rows={d?.fees ?? []} rowKey={(x) => x.id} columns={[{ key: "v", header: "Schedule", render: (x) => <b>{x.feeVersion}</b> }, { key: "s", header: "Segment", render: (x) => x.segment }, { key: "k", header: "Source", render: (x) => <Code value={x.sourceKind} /> }, { key: "d", header: "In force", render: (x) => <span className="xs">{formatIst(x.effectiveFrom)} to {x.effectiveTo ? formatIst(x.effectiveTo) : "now"}</span> }, { key: "a", header: "Added", hideOnMobile: true, render: (x) => <span className="xs">{formatIst(x.createdAt)}</span> }]} />
            </DataRegion>}
            {kind === "OPTIONS" && <DataRegion state={region((d?.options.length ?? 0) === 0)} what="platform option datasets" emptyHint={k.empty} onRetry={() => void q.refetch()}>
              <DataTable caption="Platform option datasets" rows={d?.options ?? []} rowKey={(x) => x.id} columns={[{ key: "k", header: "Dataset", render: (x) => <><b>{x.datasetKey}</b> <span className="xs muted">{x.version}</span></> }, { key: "p", header: "Provenance", render: (x) => <ProvenanceBadge value={x.provenance} /> }, { key: "r", header: "Rows", render: (x) => String(x.descriptor["rows"] ?? "") }, { key: "l", header: "Licence", wrap: true, render: (x) => <span className="xs">{x.provider} · {x.licenceNote}</span> }, { key: "a", header: "Added", hideOnMobile: true, render: (x) => <span className="xs">{formatIst(x.createdAt)}</span> }]} />
            </DataRegion>}
          </RSection>
          {/* Step 45 (MD-03): what a provider's instruments file listed, kept beside the sizing terms and never read by sizing */}
          <RSection n={6} icon="doc" className="page-block" id="pd-cm" title="Contract master (provider-listed)">
            <p className="small">Every option contract a provider&apos;s instruments file listed, with the day each lot size, tick size or token was first seen. An update adds rows and never rewrites one.</p>
            {d && <ContractMasterStatus master={d.contractMaster} />}
          </RSection>
        </RefSplit>
      </div>
    </>
  );
}
