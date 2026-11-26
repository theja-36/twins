"use client";
/**
 * R5 OPTIONS DATA COVERAGE: what historical options data exists to work with, in counts, and what is BLOCKED until a licensed historical dataset is supplied.
 * A current option chain is never accepted as history. Greeks are shown only as provider-reported or model-derived (with the model named); none is computed on this screen or assumed.
 *
 * Phase 4.1 content rebuild: the blocked statement and the readiness ladder lead; "what is held" gives the counts, how complete each field is, and where the Greeks came from; each
 * imported dataset's field coverage is a field-by-dataset matrix (it was one run-on line per row); contracts by underlying sit with the data they qualify; the import is a guided panel
 * that states the three rules a file must meet before anything is sent.
 */
import Link from "next/link";
import { useState } from "react";
import { useImportOptions, useOptionCoverage } from "@/api/quantIntelHooks";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, PageHead } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { Meter, StepTrack } from "@/ui/workstation";
import { SplitBar } from "@/ui/viz";
import { Figures, Note, RSection, RefSplit } from "@/ui/reference";
import { LoadedAt, label } from "@/components/desk/parts";
import { ErrorNote, ProvenanceBadge } from "./parts";
import { Code, QuantNav, useFileText } from "./QuantNav";

const FIELDS = [["bid", "Bid"], ["ask", "Ask"], ["ltp", "Last traded price"], ["volume", "Volume"], ["openInterest", "Open interest"], ["oiChange", "Change in open interest"], ["impliedVolatility", "Implied volatility"], ["delta", "Delta"], ["gamma", "Gamma"], ["theta", "Theta"], ["vega", "Vega"], ["underlyingPrice", "Underlying price"]] as const;
type DS = { id: string; datasetKey: string; version: string; descriptor: Record<string, unknown> };
/** The share of a dataset's rows that carry a field, as the server recorded it (a fraction); shown as a whole percentage, or "not recorded". */
const share = (ds: DS, k: string): number | null => { const c = (ds.descriptor["fieldCoverage"] as Record<string, number> | undefined)?.[k]; return typeof c === "number" ? c : null; };
const pctText = (c: number | null): string => (c === null ? "not recorded" : `${(c * 100).toFixed(0)}%`);

function ImportPanel({ format }: { format: string }) {
  const imp = useImportOptions(), file = useFileText(), [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="grid">
      <ol className="rules" aria-label="What a file must meet">
        <li><b>A historical archive.</b> Each row carries its own observation time. A file whose rows are all one moment, taken when it was retrieved, is a current chain and is refused.</li>
        <li><b>Contracts already in the master.</b> Every row names a contract (expiry, strike, call or put) saved in the <Link href="/quant/data">Historical Data Centre</Link>; other rows refuse the file.</li>
        <li><b>Greeks with a basis.</b> Greeks must say whether the provider reported them or a named model derived them. None is computed here.</li>
      </ol>
      <div className="field"><label htmlFor="oc-file">Import historical option observations (JSON, {format})</label><input id="oc-file" className="input" type="file" accept="application/json,.json" disabled={imp.isPending} onChange={(e) => { const chosen = e.target.files?.[0]; e.target.value = ""; setMsg(null); void file.read(chosen, { json: true, maxBytes: 11_000_000 }).then((r) => { if (r) imp.mutate({ options: r.json }, { onSuccess: (x) => setMsg(x.created ? `Imported ${x.rows} rows on ${x.instruments} contract(s).` : "This dataset version is already stored with identical content.") }); }); }} /></div>
      {imp.isPending && <p role="status" className="small">Checking the file against the instrument master…</p>}
      {msg && <p role="status" className="small" data-testid="options-done"><b>{msg}</b></p>}
      {file.error && <Banner tone="info" label="REFUSED"><span role="alert">{file.error}</span></Banner>}
      {imp.isError && <ErrorNote e={imp.error} />}
    </div>
  );
}

export function OptionsCoverageScreen() {
  const q = useOptionCoverage(), d = q.data, s = d?.snapshots;
  return (
    <>
      <PageHead eyebrow="Research workspace" title="Options data coverage" art="market-volatility" subtitle="Which historical options data is held, and what stays blocked without a licensed dataset." status={<span className="badge b-neutral">Research only</span>} actions={<LoadedAt updatedAt={q.dataUpdatedAt} />}><p>Options research needs historical option data: contracts with their expiry, strike and lot size, and dated observations of price, open interest, implied volatility and Greeks. This screen shows exactly what is held and what is missing.</p></PageHead>
      <QuantNav current="/quant/options" />
      <div className="grid">
        <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: false, privateRoute: true })} what="options coverage" deniedNote="Options coverage is private to a trading account." onRetry={() => void q.refetch()}>
          {d && s && <>
            <Banner tone="warn" label="REAL-DATA VALIDATION BLOCKED"><span data-testid="options-blocked">Validation of any options strategy on real data is <Code value={d.realDataValidation} />: {d.blockedBecause}. No options result is shown or implied. <details className="more-inline"><summary>More</summary><span>What is built is the intake, the storage, the contract checks and this view.</span></details></span></Banner>
            <StepTrack label="What options research needs" steps={[
              { name: "Contracts in the master", state: d.contracts > 0 ? "done" : "current", note: d.contracts > 0 ? `${d.contracts} contracts` : "none recorded" },
              { name: "Historical observations", state: s.rows > 0 ? "done" : d.contracts > 0 ? "current" : "todo", note: s.rows > 0 ? `${s.rows} rows` : "none imported" },
              { name: "Premium bars", state: d.premiumBars.bars > 0 ? "done" : "todo", note: d.premiumBars.bars > 0 ? `${d.premiumBars.bars} bars` : "none" },
              { name: "Real-data validation", state: "stopped", note: label(d.realDataValidation).toLowerCase() },
            ]} />
            <RefSplit sideKind="Import observations" sideLabel="Import historical option observations" side={<RSection n={5} icon="download" className="page-block" id="oc-i" title="Import observations"><ImportPanel format={d.format} /></RSection>}>
              <RSection n={1} icon="candles" className="page-block" id="oc-s" title="What is held">
                <Figures label="Options data held" items={[
                  { label: "Contracts in the master", value: <span className="num">{d.contracts}</span>, tone: d.contracts > 0 ? "default" : "muted" },
                  { label: "Observation rows", value: <span className="num">{s.rows}</span>, tone: s.rows > 0 ? "default" : "muted" },
                  { label: "Contracts observed", value: <span className="num">{s.instruments}</span>, tone: s.instruments > 0 ? "default" : "muted" },
                  { label: "Premium bars", value: <span className="num">{d.premiumBars.bars}</span>, tone: d.premiumBars.bars > 0 ? "default" : "muted" },
                ]} />
                {s.rows > 0 ? <>
                  <div className="meters">
                    <Meter label="With a two-sided quote" used={s.withQuote} limit={s.rows} usedText={<span className="num">{s.withQuote}</span>} limitText={<span className="num">{s.rows} rows</span>} />
                    <Meter label="With open interest" used={s.withOpenInterest} limit={s.rows} usedText={<span className="num">{s.withOpenInterest}</span>} limitText={<span className="num">{s.rows} rows</span>} />
                    <Meter label="With implied volatility" used={s.withImpliedVolatility} limit={s.rows} usedText={<span className="num">{s.withImpliedVolatility}</span>} limitText={<span className="num">{s.rows} rows</span>} />
                  </div>
                  <div className="greeksplit"><p className="small m-0"><b>Where the Greeks came from</b></p><SplitBar label="Greeks by basis" parts={[{ name: "Reported by the provider", count: s.greeksProviderReported, tone: "a" }, { name: "Derived by a named model", count: s.greeksModelDerived, tone: "b" }, { name: "None", count: s.rows - s.greeksProviderReported - s.greeksModelDerived, tone: "flat" }]} /></div>
                </> : <Note tone="neutral">No observation is held, so there is no field to measure. Coverage appears here as soon as an archive is imported for contracts in the master.</Note>}
                <dl className="kv stack" data-testid="options-summary">
                  <dt>Option contracts in the instrument master</dt><dd>{d.contracts === 0 ? "none" : d.contracts}</dd>
                  <dt>Historical observations</dt><dd>{s.rows === 0 ? "none" : `${s.rows} rows on ${s.instruments} contract(s), ${s.first ? formatIst(s.first) : "?"} to ${s.last ? formatIst(s.last) : "?"}`}</dd>
                  <dt>Greeks</dt><dd>{s.greeksProviderReported} row(s) reported by the provider · {s.greeksModelDerived} row(s) derived by a named model · {s.rows - s.greeksProviderReported - s.greeksModelDerived} row(s) with none</dd>
                  <dt>Premium bars for backtesting</dt><dd>{d.premiumBars.bars === 0 ? "none: an options backtest has no price series to run on" : `${d.premiumBars.bars} bars on ${d.premiumBars.instruments} contract(s)`}</dd>
                </dl>
              </RSection>
              <RSection n={2} icon="source" className="page-block" id="oc-d" title="Observation datasets">
                {d.datasets.length === 0 ? <p className="small muted" data-testid="no-option-datasets">No historical option dataset has been imported. Nothing is substituted: a present-day option chain says nothing about the past and is refused.</p> : <>
                  <DataTable wide caption="Option datasets" rows={d.datasets} rowKey={(x) => x.id} columns={[{ key: "k", header: "Dataset", wrap: true, render: (x) => <><b>{x.datasetKey}</b> <span className="xs muted">{x.version}</span></> }, { key: "p", header: "Provenance", render: (x) => <ProvenanceBadge value={x.provenance} /> }, { key: "o", header: "Owner", hideOnMobile: true, render: (x) => (x.visibility === "PLATFORM" ? "Platform" : "You") },
                    { key: "r", header: "Rows", align: "right", render: (x) => <span className="num">{String(x.descriptor["rows"] ?? "")}</span> }, { key: "s", header: "Source and licence", wrap: true, hideOnMobile: true, render: (x) => <span className="xs">{x.provider} · {x.licenceNote}{x.retrievedAt ? ` · retrieved ${formatIst(x.retrievedAt)}` : ""}</span> }]} />
                  <div className="tablewrap" role="region" aria-label="Field coverage by dataset" tabIndex={0}><table className="covmatrix"><caption className="small">Field coverage by dataset: the share of each dataset&apos;s rows that carry the field</caption>
                    <thead><tr><th scope="col">Field</th>{d.datasets.map((x) => <th key={x.id} scope="col">{x.datasetKey} <span className="xs muted">{x.version}</span></th>)}</tr></thead>
                    <tbody>{FIELDS.map(([k, t]) => <tr key={k}><th scope="row">{t}</th>{d.datasets.map((x) => { const c = share(x, k); return <td key={x.id} className="num"><span className="cov" aria-hidden="true"><i style={{ width: `${c === null ? 0 : c * 100}%` }} /></span>{pctText(c)}</td>; })}</tr>)}</tbody>
                  </table></div>
                </>}
              </RSection>
              <RSection n={3} icon="pie" className="page-block" id="oc-c" title="Contracts by underlying">
                {d.underlyings.length === 0 ? <p className="small muted" data-testid="no-contracts">No option contract is recorded. Add contracts (expiry, strike, call or put, lot size, tick size) to the instrument master in the Historical Data Centre: observations are accepted only for contracts that are in it.</p> : <DataTable caption="Option contracts" rows={d.underlyings} rowKey={(u) => u.underlying} columns={[{ key: "u", header: "Underlying", render: (u) => <b>{u.underlying}</b> }, { key: "c", header: "Contracts", align: "right", render: (u) => <span className="num">{u.contracts}</span> }, { key: "e", header: "Expiries", align: "right", render: (u) => <span className="num">{u.expiries}</span> }, { key: "f", header: "First expiry", render: (u) => u.firstExpiry ?? "" }, { key: "l", header: "Last expiry", render: (u) => u.lastExpiry ?? "" }]} />}
              </RSection>
              <RSection n={4} icon="lock" className="page-block" folded id="oc-n" title="Not available">
                <ul className="plain rows-gap small"><li><b>Greeks computed here.</b> None is: a Greek is shown only as reported or as derived by a named model.</li><li><b>A live option chain as history.</b> A present-moment chain says nothing about the past.</li><li><b>Any options result.</b> Real-data validation stays {label(d.realDataValidation).toLowerCase()} until a licensed historical dataset is supplied.</li></ul>
              </RSection>
            </RefSplit>
          </>}
        </DataRegion>
      </div>
    </>
  );
}
