"use client";
import Link from "next/link";
import { Chip, FilterTabs, KV2, Note, RSection, RefSplit, ReviewPanel, StatusPill } from "@/ui/reference";
const UNIVERSE_TEXT: Record<string, string> = { SINGLE_SERIES: "one instrument", POINT_IN_TIME: "point-in-time members", CURRENT_CONSTITUENTS: "today's members (survivor-biased)", UNSTATED: "not stated" };
/**
 * R5 HISTORICAL DATA CENTRE: the import workflow. A dataset arrives as a CSV file, a canonical JSON file, or through a connected provider; every door runs the same checks and nothing is repaired.
 * Beside the bars live the DATED instrument terms (lot size, tick size, segment) and the DATED fee schedules that backtests and replays use, each with its source.
 * Provider import makes no call unless the deployment has enabled it: the screen says which state it is in.
 *
 * Phase 4.1 content rebuild: the readiness checklist leads; the datasets table keeps only what decides whether a dataset can be used (provenance, coverage, quality, instrument-master
 * finding, universe), and "Details" opens a dataset review below it (each series with its checks, source and licence, and where to use it); the three import doors are tabs
 * (CSV, canonical file, connected provider) under one statement of the checks every door runs.
 */
import { useState } from "react";
import { useImportDataset, useQuantDatasets } from "@/api/quantHooks";
import { useDataCentre, useImportCsv, useImportProvider, useSaveFees, useSaveInstruments } from "@/api/quantIntelHooks";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Button, Field, PageHead } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { StepTrack } from "@/ui/workstation";
import { LoadedAt, label } from "@/components/desk/parts";
import { ErrorNote, ProvenanceBadge, TIMEFRAME, timeframe } from "./parts";
import { Code, Hash, QuantNav, useFileText } from "./QuantNav";
import { Explain } from "@/ui/primitives";

const PROVENANCES = [["REAL", "Real market data"], ["DELAYED", "Real market data, delayed"], ["FIXTURE", "Fixture (not market data)"], ["SIMULATED", "Simulated (not market data)"]] as const;
const owner = (x: { visibility: string }): string => (x.visibility === "PLATFORM" ? "Platform (shared, read-only)" : "You");

function CsvImport() {
  const imp = useImportCsv(), file = useFileText();
  const [f, setF] = useState({ datasetKey: "", version: "", provider: "", provenance: "REAL", licenceNote: "", instrument: "", intervalSeconds: "300", timezone: "IST", adjustment: "" }), [csv, setCsv] = useState<{ name: string; text: string } | null>(null), [msg, setMsg] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const ready = [f.datasetKey, f.version, f.provider, f.licenceNote].every((v) => v.trim() !== "") && csv !== null;
  return (
    <form className="grid" onSubmit={(e) => { e.preventDefault(); if (!ready || !csv) return; setMsg(null);
      imp.mutate({ file: { datasetKey: f.datasetKey.trim(), version: f.version.trim(), provider: f.provider.trim(), provenance: f.provenance, licenceNote: f.licenceNote.trim(), intervalSeconds: Number(f.intervalSeconds), ...(f.instrument.trim() === "" ? {} : { instrument: f.instrument.trim() }), ...(f.timezone === "" ? {} : { timezone: f.timezone }), ...(f.adjustment === "" ? {} : { adjustment: f.adjustment }), csv: csv.text } },
        { onSuccess: (r) => { setMsg(r.created ? `Imported ${r.dataset.datasetKey} ${r.dataset.version}: ${r.dataset.barCount} bars, quality ${r.dataset.quality}.` : `${r.dataset.datasetKey} ${r.dataset.version} is already stored with identical content.`); setCsv(null); } }); }}>
      <h3 className="small">Import a CSV file</h3>
      <Explain className="xs muted">A header row is required: a time column (timestamp, datetime, or date with an optional time column), open, high, low, close; volume and oi are optional; an instrument column allows several instruments in one file. Day-first and month-first dates are refused because they are ambiguous.</Explain>
      <Field id="dc-key" label="Dataset key (lower-case letters, digits, dots and dashes)" value={f.datasetKey} maxLength={61} onChange={set("datasetKey")} /><Field id="dc-version" label="Version (a version is immutable)" value={f.version} maxLength={41} onChange={set("version")} />
      <Field id="dc-provider" label="Where the data came from (provider)" value={f.provider} maxLength={41} onChange={set("provider")} />
      <div className="field"><label htmlFor="dc-prov">What the data is</label><select id="dc-prov" className="input" value={f.provenance} onChange={set("provenance")}>{PROVENANCES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></div>
      <Field id="dc-licence" label="Licence note: who licensed it and on what terms" value={f.licenceNote} maxLength={400} onChange={set("licenceNote")} />
      <Field id="dc-instrument" label="Instrument (EXCHANGE:SYMBOL). Leave blank if the file has an instrument column" value={f.instrument} maxLength={72} onChange={set("instrument")} />
      <div className="field"><label htmlFor="dc-tf">Timeframe</label><select id="dc-tf" className="input" value={f.intervalSeconds} onChange={set("intervalSeconds")}>{Object.keys(TIMEFRAME).map((k) => <option key={k} value={k}>{timeframe(Number(k))}</option>)}</select></div>
      <div className="field"><label htmlFor="dc-tz">Timezone of times that carry no offset</label><select id="dc-tz" className="input" value={f.timezone} onChange={set("timezone")}><option value="IST">IST (India)</option><option value="UTC">UTC</option><option value="">Not stated (such times are refused)</option></select></div>
      <div className="field"><label htmlFor="dc-adj">Price adjustment</label><select id="dc-adj" className="input" value={f.adjustment} onChange={set("adjustment")}><option value="">Not stated</option><option value="RAW">Raw (unadjusted)</option><option value="ADJUSTED_BY_SUPPLIER">Adjusted by the supplier</option></select></div>
      <div className="field"><label htmlFor="dc-csv">CSV file</label><input id="dc-csv" className="input" type="file" accept=".csv,text/csv" disabled={imp.isPending} onChange={(e) => { const chosen = e.target.files?.[0]; void file.read(chosen, { json: false, maxBytes: 11_000_000 }).then((r) => setCsv(r && chosen ? { name: chosen.name, text: r.text } : null)); }} />{csv && <div className="xs muted" data-testid="dc-csv-ready">Ready: {csv.name}</div>}</div>
      <div><Button type="submit" variant="primary" disabled={!ready || imp.isPending}>Check and import</Button></div>
      {imp.isPending && <p role="status" className="small">Checking and storing the file…</p>}
      {msg && <p role="status" className="small" data-testid="dc-csv-done"><b>{msg}</b></p>}
      {file.error && <Banner tone="info" label="REFUSED"><span role="alert">{file.error}</span></Banner>}
      {imp.isError && <ErrorNote e={imp.error} />}
    </form>
  );
}
function JsonImport() {
  const imp = useImportDataset(), file = useFileText(), [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="grid">
      <h3 className="small">Import a canonical file (twins-quant-bars-v1, JSON)</h3>
      <div className="field"><label htmlFor="dc-json">Dataset file</label><input id="dc-json" className="input" type="file" accept="application/json,.json" disabled={imp.isPending} onChange={(e) => { const chosen = e.target.files?.[0]; e.target.value = ""; setMsg(null); void file.read(chosen, { json: true, maxBytes: 11_000_000 }).then((r) => { if (r) imp.mutate({ dataset: r.json }, { onSuccess: (x) => setMsg(x.created ? `Imported ${x.dataset.datasetKey} ${x.dataset.version}: ${x.dataset.barCount} bars.` : `${x.dataset.datasetKey} ${x.dataset.version} is already stored with identical content.`) }); }); }} /><div className="xs muted">The file states its own provider, provenance and licence.</div></div>
      {msg && <p role="status" className="small" data-testid="dc-json-done"><b>{msg}</b></p>}
      {file.error && <Banner tone="info" label="REFUSED"><span role="alert">{file.error}</span></Banner>}
      {imp.isError && <ErrorNote e={imp.error} />}
    </div>
  );
}
const PROVIDER_STATE: Record<string, string> = { DISABLED: "Provider import is switched off on this deployment. No request was sent to any provider.", NOT_SUPPORTED: "This provider cannot supply that history here.", NOT_CONNECTED: "Connect this provider in the Integration Hub first.", ERROR: "The provider did not return usable bars. Nothing was stored." };
function ProviderImport({ providers, state }: { providers: Array<{ provider: string; supported: boolean; intervals: number[]; note: string; enabled: boolean }>; state: "ENABLED" | "DISABLED" }) {
  const imp = useImportProvider(), [f, setF] = useState({ provider: "kite", datasetKey: "", version: "", instrument: "", providerInstrumentId: "", intervalSeconds: "300", from: "", to: "" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value })), ready = [f.datasetKey, f.version, f.instrument, f.providerInstrumentId, f.from, f.to].every((v) => v.trim() !== "");
  return (
    <div className="grid" data-testid="provider-import">
      <h3 className="small">Import from a connected provider <Code value={state} /></h3>
      <DataTable caption="Provider historical-data support" rows={providers} rowKey={(p) => p.provider} columns={[{ key: "p", header: "Provider", render: (p) => <b>{p.provider}</b> }, { key: "s", header: "Historical bars", render: (p) => (p.supported ? "supported" : "not supported") }, { key: "e", header: "Available here", render: (p) => (p.enabled ? "yes" : "no") }, { key: "n", header: "Notes", wrap: true, render: (p) => <span className="xs">{p.note}</span> }]} />
      {state === "DISABLED" && <Banner tone="info" label="NOT ENABLED">Provider import is switched off on this deployment, so no request leaves this platform for market data. Import a file instead. Fetching history through a provider needs your own connected, licensed account and the operator&apos;s decision to enable it.</Banner>}
      <form className="grid" onSubmit={(e) => { e.preventDefault(); if (!ready) return; imp.mutate({ provider: f.provider, datasetKey: f.datasetKey.trim(), version: f.version.trim(), request: { instrument: f.instrument.trim(), providerInstrumentId: f.providerInstrumentId.trim(), intervalSeconds: Number(f.intervalSeconds), from: f.from, to: f.to } }); }}>
        <div className="field"><label htmlFor="pi-provider">Provider</label><select id="pi-provider" className="input" value={f.provider} onChange={set("provider")}>{providers.map((p) => <option key={p.provider} value={p.provider}>{p.provider}</option>)}</select></div>
        <Field id="pi-key" label="Dataset key" value={f.datasetKey} maxLength={61} onChange={set("datasetKey")} /><Field id="pi-version" label="Version" value={f.version} maxLength={41} onChange={set("version")} />
        <Field id="pi-instrument" label="Instrument (EXCHANGE:SYMBOL)" value={f.instrument} maxLength={72} onChange={set("instrument")} /><Field id="pi-token" label="The provider's own instrument id" value={f.providerInstrumentId} maxLength={80} onChange={set("providerInstrumentId")} />
        <div className="field"><label htmlFor="pi-tf">Timeframe</label><select id="pi-tf" className="input" value={f.intervalSeconds} onChange={set("intervalSeconds")}>{Object.keys(TIMEFRAME).map((k) => <option key={k} value={k}>{timeframe(Number(k))}</option>)}</select></div>
        <Field id="pi-from" label="From (YYYY-MM-DD)" type="date" value={f.from} onChange={set("from")} /><Field id="pi-to" label="To (YYYY-MM-DD)" type="date" value={f.to} onChange={set("to")} />
        <div><Button type="submit" disabled={!ready || imp.isPending}>Request import</Button></div>
      </form>
      {imp.data && (imp.data.dataset ? <p role="status" className="small" data-testid="pi-done"><b>Imported {imp.data.dataset.datasetKey} {imp.data.dataset.version}: {imp.data.dataset.barCount} bars.</b></p> : <Banner tone="info" label={label(imp.data.status)}><span role="status" data-testid="pi-state">{PROVIDER_STATE[imp.data.status] ?? "Nothing was imported."} {imp.data.reason}</span></Banner>)}
      {imp.isError && <ErrorNote e={imp.error} />}
    </div>
  );
}
function ReferenceUpload({ id, title, hint, format, onSave, pending, error, done }: { id: string; title: string; hint: string; format: string; onSave: (json: unknown) => void; pending: boolean; error: unknown; done: string | null }) {
  const file = useFileText();
  return (
    <div className="grid">
      <div className="field"><label htmlFor={id}>{title}</label><input id={id} className="input" type="file" accept="application/json,.json" disabled={pending} onChange={(e) => { const chosen = e.target.files?.[0]; e.target.value = ""; void file.read(chosen, { json: true, maxBytes: 1_900_000 }).then((r) => { if (r) onSave(r.json); }); }} /><div className="xs muted">{hint} Format: {format}.</div></div>
      {done && <p role="status" className="small" data-testid={`${id}-done`}><b>{done}</b></p>}
      {file.error && <Banner tone="info" label="REFUSED"><span role="alert">{file.error}</span></Banner>}
      {error ? <ErrorNote e={error} /> : null}
    </div>
  );
}

type DatasetT = NonNullable<ReturnType<typeof useQuantDatasets>["data"]>["datasets"][number];
/** One dataset in full: each series with its bars, period, adjustment and the checks that found something; the instrument-master finding; source, licence and checksum; where it can be used. */
function DatasetReview({ x, onClose }: { x: DatasetT; onClose: () => void }) {
  return (
    <ReviewPanel kind="Dataset Review" label={`Dataset ${x.datasetKey} ${x.version}`} testId="dataset-review" onBack={onClose} backLabel="Close the dataset review"
      status={x.quality === "OK" ? <StatusPill tone="ok">Quality OK</StatusPill> : <StatusPill tone="pending">Warnings</StatusPill>} title={<>{x.datasetKey} <span className="xs muted">{x.version}</span></>}
      meta={<span className="cluster"><ProvenanceBadge value={x.provenance} /><Chip icon="source">{owner(x)}</Chip><Chip icon="calendar">imported {formatIst(x.createdAt)}</Chip></span>}>
      <RSection n={1} icon="candles" as="h3" title="Series">
        <DataTable caption={`Series in ${x.datasetKey}`} rows={x.series} rowKey={(r) => `${r.instrument}|${r.intervalSeconds}`} columns={[{ key: "i", header: "Instrument", render: (r) => <b>{r.instrument}</b> }, { key: "t", header: "Timeframe", render: (r) => timeframe(r.intervalSeconds) }, { key: "b", header: "Bars", align: "right", render: (r) => <span className="num">{r.bars}</span> },
          { key: "p", header: "Period", wrap: true, render: (r) => <span className="xs">{r.first ? formatIst(r.first) : "?"} to {r.last ? formatIst(r.last) : "?"}</span> }, { key: "a", header: "Prices", render: (r) => label(r.adjustment).toLowerCase() }]} />
      </RSection>
      <RSection n={2} icon="okcircle" as="h3" title="Checks and the instrument master">
        <ul className="plain rows-gap small">{x.series.map((r) => <li key={`${r.instrument}|${r.intervalSeconds}`}><b>{r.instrument} · {timeframe(r.intervalSeconds)}</b>: {r.warnings.length === 0 ? "no missing or suspect bar found" : r.warnings.map((w) => `${label(w.code).toLowerCase()} ${w.count}`).join("; ")} · master: {r.master ? `${label(r.master.status).toLowerCase()}${r.master.lotSize ? ` (lot ${r.master.lotSize}, tick ${r.master.tickSize})` : ""}` : "not checked"}</li>)}</ul>
        {x.quality === "OK" ? <Note tone="ok">Every check passed: this dataset can be used to validate a strategy.</Note> : <Note tone="pending">A dataset with warnings is kept and shown, but it cannot validate a strategy. Missing bars are never filled.</Note>}
      </RSection>
      <RSection n={3} icon="doc" as="h3" title="Source and licence">
        <KV2 cols={1} label="Source and licence" items={[["Provider", x.provider], ["Licence", x.licenceNote], ["Retrieved", x.retrievedAt ? formatIst(x.retrievedAt) : "not stated"], ["Universe", <span key="u">{UNIVERSE_TEXT[x.universeBasis] ?? x.universeBasis}{x.universeNote ? ` · ${x.universeNote}` : ""}</span>], ["Checksum", <Hash key="h" value={x.contentSha256} />]]} />
      </RSection>
      <RSection n={4} icon="arrow" as="h3" title="Where to use it">
        <p className="small m-0">Run a backtest in the <Link href="/quant">Quant lab</Link>, or replay a channel history against it in <Link href="/quant/signals">Telegram intelligence</Link>. Both take lot size, tick size and charges only from the reference data on this page.</p>
      </RSection>
    </ReviewPanel>
  );
}

type Door = "csv" | "json" | "provider";
export function DataCentreScreen() {
  const ds = useQuantDatasets(), dc = useDataCentre(), terms = useSaveInstruments(), fees = useSaveFees(), [tMsg, setTMsg] = useState<string | null>(null), [fMsg, setFMsg] = useState<string | null>(null), [door, setDoor] = useState<Door>("csv"), [open, setOpen] = useState<string | null>(null);
  const datasets = ds.data?.datasets ?? [], d = dc.data, saved = (r: { inserted: number; existing: number }, what: string): string => `${r.inserted} ${what} saved${r.existing ? `; ${r.existing} already stored and left unchanged` : ""}.`;
  const chosen = datasets.find((x) => x.id === open) ?? null, warned = datasets.filter((x) => x.quality !== "OK").length;
  return (
    <>
      <PageHead eyebrow="Research workspace" title="Historical data centre" art="market-structure" subtitle="Import historical market data and see what was checked and what is missing." status={<span className="badge b-neutral">Research only</span>}><p>Bring historical market data in, see exactly what was checked and what is missing, and keep the dated contract terms and charges that every backtest and replay needs. Nothing is repaired, filled in or assumed.</p></PageHead>
      <QuantNav current="/quant/data" />
      <div className="grid">
        <StepTrack label="Ready for a replay or backtest" steps={[
          { name: "Dataset imported", state: datasets.length > 0 ? "done" : "current", note: ds.data ? `${datasets.length} stored · ${warned} with warnings` : "loading" },
          { name: "Instrument terms saved", state: (d?.instruments.length ?? 0) > 0 ? "done" : "todo", note: d ? `${d.instruments.length} rows` : "loading" },
          { name: "Fee schedule saved", state: (d?.fees.length ?? 0) > 0 ? "done" : "todo", note: d ? `${d.fees.length} schedules` : "loading" },
          { name: "Replay or backtest", state: "todo", note: "Quant lab or Telegram intelligence" },
        ]} />
        <RefSplit sideKind="Import data" sideLabel="Import data" side={<>
          <RSection n={4} icon="download" className="page-block" id="dc-i" title="Import">
            <Explain className="small">Every door runs the same checks: times with a known offset, strictly ascending bars with no duplicate, the NSE session and the timeframe grid, sane prices. A defective file is refused whole. Missing bars are counted and reported, never filled; a dataset with warnings cannot validate a strategy.</Explain>
            <FilterTabs label="Import from" value={door} onChange={setDoor} items={[{ id: "csv", label: "CSV file", icon: "doc" }, { id: "json", label: "Canonical file", icon: "source" }, { id: "provider", label: "Provider", icon: "link" }]} />
            {door === "csv" && <CsvImport />}
            {door === "json" && <JsonImport />}
            {door === "provider" && (d ? <ProviderImport providers={d.providers} state={d.providerImport} /> : <DataRegion state={deriveState({ loading: dc.isLoading, error: dc.error, hasData: false, empty: false, privateRoute: true })} what="provider import" onRetry={() => void dc.refetch()}><span /></DataRegion>)}
          </RSection>
        </>}>
        <RSection n={1} icon="source" className="page-block" id="dc-d" title="Datasets" aside={<LoadedAt updatedAt={ds.dataUpdatedAt} />}>
          <DataRegion state={deriveState({ loading: ds.isLoading, error: ds.error, hasData: !!ds.data, empty: datasets.length === 0, privateRoute: true })} what="datasets" emptyHint="No dataset yet. Import a file below. Until then there is nothing to backtest: no data is invented." deniedNote="The data centre is private to a trading account." onRetry={() => void ds.refetch()}>
            {warned > 0 && <Note tone="pending">{warned} of {datasets.length} dataset{datasets.length === 1 ? "" : "s"} carry warnings: they are kept and shown, but cannot validate a strategy.</Note>}
            <DataTable wide caption="Datasets" rows={datasets} rowKey={(x) => x.id} selectedKey={open ?? undefined} columns={[
              { key: "k", header: "Dataset", wrap: true, render: (x) => <><b>{x.datasetKey}</b> <span className="xs muted">{x.version}</span></> },
              { key: "x", header: "Details", render: (x) => <Button onClick={() => setOpen(open === x.id ? null : x.id)} aria-expanded={open === x.id} aria-controls="dc-review" aria-label={`${open === x.id ? "Close" : "Open"} details of ${x.datasetKey} ${x.version}`}>{open === x.id ? "Close" : "Details"}</Button> },
              { key: "p", header: "Provenance", render: (x) => <ProvenanceBadge value={x.provenance} /> },
              { key: "s", header: "Coverage", wrap: true, render: (x) => <span className="xs">{x.series.map((s) => `${s.instrument} · ${timeframe(s.intervalSeconds)} · ${s.bars} bars · ${s.first ? formatIst(s.first) : "?"} to ${s.last ? formatIst(s.last) : "?"}`).join("; ")}</span> },
              { key: "q", header: "Quality", render: (x) => (x.quality === "OK" ? <span className="badge b-ok">OK</span> : <span className="badge b-warn">WARNINGS</span>) },
              { key: "m", header: "Instrument master", wrap: true, render: (x) => <span className="xs" data-testid="master-status">{x.series.map((s) => (s.master ? `${label(s.master.status).toLowerCase()}${s.master.lotSize ? ` (lot ${s.master.lotSize}, tick ${s.master.tickSize})` : ""}` : "not checked")).join("; ")}</span> },
              { key: "un", header: "Universe", hideOnMobile: true, render: (x) => <span className={`badge ${x.universeBasis === "CURRENT_CONSTITUENTS" ? "b-alert" : x.universeBasis === "UNSTATED" ? "b-warn" : "b-neutral"}`} title={x.universeNote ?? undefined} data-testid="dataset-universe">{UNIVERSE_TEXT[x.universeBasis] ?? x.universeBasis}</span> },
            ]} />
            <div id="dc-review">{chosen && <DatasetReview key={chosen.id} x={chosen} onClose={() => setOpen(null)} />}</div>
          </DataRegion>
        </RSection>
        <RSection n={2} icon="doc" className="page-block" id="dc-t" title="Instrument master: dated contract terms" aside={<LoadedAt updatedAt={dc.dataUpdatedAt} />}>
          <Explain className="small">Lot size, tick size and segment for each instrument, with the dates they applied and where they came from. An imported dataset is checked against these: bars after a contract&apos;s expiry, or prices off its tick grid, refuse the file.</Explain>
          <DataRegion state={deriveState({ loading: dc.isLoading, error: dc.error, hasData: !!d, empty: (d?.instruments.length ?? 0) === 0, privateRoute: true })} what="instrument terms" emptyHint="No terms saved. Until there are, every dataset shows as not in the master and a replay cannot be sized." onRetry={() => void dc.refetch()}>
            <DataTable wide caption="Instrument terms" rows={d?.instruments ?? []} rowKey={(x) => x.id} columns={[{ key: "i", header: "Instrument", render: (x) => <b>{x.instrument}</b> }, { key: "k", header: "Kind", render: (x) => label(x.kind) }, { key: "l", header: "Lot", render: (x) => x.lotSize }, { key: "t", header: "Tick", render: (x) => x.tickSize }, { key: "s", header: "Segment", hideOnMobile: true, render: (x) => x.segment },
              { key: "c", header: "Contract", wrap: true, hideOnMobile: true, render: (x) => (x.kind === "OPTION" || x.kind === "FUTURE" ? <span className="xs">{x.underlying} · expiry {x.expiry}{x.strike ? ` · ${x.strike} ${x.optionType}` : ""}</span> : <span className="muted">not a derivative</span>) }, { key: "d", header: "In force", render: (x) => <span className="xs">{x.effectiveFrom} to {x.effectiveTo ?? "now"}</span> }, { key: "o", header: "Owner", hideOnMobile: true, render: owner }, { key: "r", header: "Source", wrap: true, hideOnMobile: true, render: (x) => <span className="xs">{x.source}</span> }]} />
          </DataRegion>
          <ReferenceUpload id="dc-terms" title="Add terms from a file (JSON)" hint="Rows are immutable: a change is a new row with a new start date." format={d?.formats["instruments"] ?? "twins-quant-instruments-v1"} pending={terms.isPending} error={terms.isError ? terms.error : null} done={tMsg} onSave={(json) => { setTMsg(null); terms.mutate({ terms: json }, { onSuccess: (r) => setTMsg(saved(r, "row(s)")) }); }} />
        </RSection>
        <RSection n={3} icon="coins" className="page-block" id="dc-f" title="Transaction charges: dated fee schedules">
          <Explain className="small">Brokerage, exchange, regulator, stamp duty, securities transaction tax and GST, with the dates each schedule applied and its source. A backtest uses the schedule in force on each trade&apos;s entry date; with none in force it stops rather than guess a charge.</Explain>
          <DataRegion state={deriveState({ loading: dc.isLoading, error: dc.error, hasData: !!d, empty: (d?.fees.length ?? 0) === 0, privateRoute: true })} what="fee schedules" emptyHint="No fee schedule saved. A replay needs one for each segment it trades." onRetry={() => void dc.refetch()}>
            <DataTable wide caption="Fee schedules" rows={d?.fees ?? []} rowKey={(x) => x.id} columns={[{ key: "v", header: "Schedule", render: (x) => <b>{x.feeVersion}</b> }, { key: "s", header: "Segment", render: (x) => x.segment }, { key: "k", header: "Source", render: (x) => <Code value={x.sourceKind} /> }, { key: "d", header: "In force", render: (x) => <span className="xs">{formatIst(x.effectiveFrom)} to {x.effectiveTo ? formatIst(x.effectiveTo) : "now"}</span> }, { key: "o", header: "Owner", hideOnMobile: true, render: owner }]} />
          </DataRegion>
          <ReferenceUpload id="dc-fees" title="Add fee schedules from a file (JSON)" hint="An official schedule must name its reference." format={d?.formats["fees"] ?? "twins-quant-fees-v1"} pending={fees.isPending} error={fees.isError ? fees.error : null} done={fMsg} onSave={(json) => { setFMsg(null); fees.mutate({ fees: json }, { onSuccess: (r) => setFMsg(saved(r, "schedule(s)")) }); }} />
        </RSection>
        </RefSplit>
      </div>
    </>
  );
}
