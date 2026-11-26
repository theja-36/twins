"use client";
/**
 * R5 OPTIONS DATA COVERAGE: what historical options data exists to work with, in counts, and what is BLOCKED until a licensed historical dataset is supplied.
 * A current option chain is never accepted as history. Greeks are shown only as provider-reported or model-derived (with the model named); none is computed on this screen or assumed.
 */
import { useState } from "react";
import { useImportOptions, useOptionCoverage } from "@/api/quantIntelHooks";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, PageHead } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { Meter, Split, StepTrack } from "@/ui/workstation";
import { LoadedAt, Section, label } from "@/components/desk/parts";
import { ErrorNote, ProvenanceBadge } from "./parts";
import { Code, QuantNav, useFileText } from "./QuantNav";

const FIELDS = [["bid", "Bid"], ["ask", "Ask"], ["ltp", "Last traded price"], ["volume", "Volume"], ["openInterest", "Open interest"], ["oiChange", "Change in open interest"], ["impliedVolatility", "Implied volatility"], ["delta", "Delta"], ["gamma", "Gamma"], ["theta", "Theta"], ["vega", "Vega"], ["underlyingPrice", "Underlying price"]] as const;
export function OptionsCoverageScreen() {
  const q = useOptionCoverage(), imp = useImportOptions(), file = useFileText(), [msg, setMsg] = useState<string | null>(null), d = q.data, s = d?.snapshots;
  const cover = (ds: { descriptor: Record<string, unknown> }, k: string): string => { const c = (ds.descriptor["fieldCoverage"] as Record<string, number> | undefined)?.[k]; return typeof c === "number" ? `${(c * 100).toFixed(0)}%` : "0%"; };
  return (
    <>
      <PageHead eyebrow="Research workspace" title="Options data coverage" art="market-volatility" subtitle="Which historical options data is held, and what stays blocked without a licensed dataset." status={<span className="badge b-neutral">Research only</span>}><p>Options research needs historical option data: contracts with their expiry, strike and lot size, and dated observations of price, open interest, implied volatility and Greeks. This screen shows exactly what is held and what is missing.</p></PageHead>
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
            <Split sideLabel="Contracts by underlying" side={<>
              <Section id="oc-c" title="Contracts by underlying">
              {d.underlyings.length === 0 ? <p className="small muted" data-testid="no-contracts">No option contract is recorded. Add contracts (expiry, strike, call or put, lot size, tick size) to the instrument master in the Historical Data Centre: observations are accepted only for contracts that are in it.</p> : <DataTable caption="Option contracts" rows={d.underlyings} rowKey={(u) => u.underlying} columns={[{ key: "u", header: "Underlying", render: (u) => <b>{u.underlying}</b> }, { key: "c", header: "Contracts", render: (u) => u.contracts }, { key: "e", header: "Expiries", render: (u) => u.expiries }, { key: "f", header: "First expiry", render: (u) => u.firstExpiry ?? "" }, { key: "l", header: "Last expiry", render: (u) => u.lastExpiry ?? "" }]} />}
            </Section>
            </>}>
            <Section id="oc-s" title="What is held" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
              <div className="meters mb-4">
                <Meter label="With a two-sided quote" used={s.withQuote} limit={s.rows} usedText={<span className="num">{s.withQuote}</span>} limitText={<span className="num">{s.rows} rows</span>} />
                <Meter label="With open interest" used={s.withOpenInterest} limit={s.rows} usedText={<span className="num">{s.withOpenInterest}</span>} limitText={<span className="num">{s.rows} rows</span>} />
                <Meter label="With implied volatility" used={s.withImpliedVolatility} limit={s.rows} usedText={<span className="num">{s.withImpliedVolatility}</span>} limitText={<span className="num">{s.rows} rows</span>} />
              </div>
              <dl className="kv stack" data-testid="options-summary">
                <dt>Option contracts in the instrument master</dt><dd>{d.contracts === 0 ? "none" : d.contracts}</dd>
                <dt>Historical observations</dt><dd>{s.rows === 0 ? "none" : `${s.rows} rows on ${s.instruments} contract(s), ${s.first ? formatIst(s.first) : "?"} to ${s.last ? formatIst(s.last) : "?"}`}</dd>
                <dt>With a two-sided quote</dt><dd>{s.withQuote} of {s.rows}</dd><dt>With open interest</dt><dd>{s.withOpenInterest} of {s.rows}</dd><dt>With implied volatility</dt><dd>{s.withImpliedVolatility} of {s.rows}</dd>
                <dt>Greeks</dt><dd>{s.greeksProviderReported} row(s) reported by the provider · {s.greeksModelDerived} row(s) derived by a named model · {s.rows - s.greeksProviderReported - s.greeksModelDerived} row(s) with none</dd>
                <dt>Premium bars for backtesting</dt><dd>{d.premiumBars.bars === 0 ? "none: an options backtest has no price series to run on" : `${d.premiumBars.bars} bars on ${d.premiumBars.instruments} contract(s)`}</dd>
              </dl>
            </Section>
            <Section id="oc-d" title="Observation datasets">
              {d.datasets.length === 0 ? <p className="small muted" data-testid="no-option-datasets">No historical option dataset has been imported. Nothing is substituted: a present-day option chain says nothing about the past and is refused.</p> : <DataTable wide caption="Option datasets" rows={d.datasets} rowKey={(x) => x.id} columns={[{ key: "k", header: "Dataset", wrap: true, render: (x) => <><b>{x.datasetKey}</b> <span className="xs muted">{x.version}</span></> }, { key: "p", header: "Provenance", render: (x) => <ProvenanceBadge value={x.provenance} /> }, { key: "o", header: "Owner", hideOnMobile: true, render: (x) => (x.visibility === "PLATFORM" ? "Platform" : "You") },
                { key: "r", header: "Rows", render: (x) => String(x.descriptor["rows"] ?? "") }, { key: "f", header: "Field coverage", wrap: true, render: (x) => <span className="xs">{FIELDS.map(([k, t]) => `${t} ${cover(x, k)}`).join(" · ")}</span> }, { key: "s", header: "Source and licence", wrap: true, hideOnMobile: true, render: (x) => <span className="xs">{x.provider} · {x.licenceNote}{x.retrievedAt ? ` · retrieved ${formatIst(x.retrievedAt)}` : ""}</span> }]} />}
              <div className="field"><label htmlFor="oc-file">Import historical option observations (JSON, {d.format})</label><input id="oc-file" className="input" type="file" accept="application/json,.json" disabled={imp.isPending} onChange={(e) => { const chosen = e.target.files?.[0]; e.target.value = ""; setMsg(null); void file.read(chosen, { json: true, maxBytes: 11_000_000 }).then((r) => { if (r) imp.mutate({ options: r.json }, { onSuccess: (x) => setMsg(x.created ? `Imported ${x.rows} rows on ${x.instruments} contract(s).` : "This dataset version is already stored with identical content.") }); }); }} />
                <div className="xs muted">Each row carries its own observation time. The file must be a historical archive: a file whose rows are all one moment, taken when it was retrieved, is a current chain and is refused. Greeks need a stated basis.</div></div>
              {msg && <p role="status" className="small" data-testid="options-done"><b>{msg}</b></p>}
              {file.error && <Banner tone="info" label="REFUSED"><span role="alert">{file.error}</span></Banner>}
              {imp.isError && <ErrorNote e={imp.error} />}
            </Section>
            </Split>
          </>}
        </DataRegion>
      </div>
    </>
  );
}
