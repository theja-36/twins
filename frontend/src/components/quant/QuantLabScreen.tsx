"use client";
import { Figures, MasterDetail, Note, ReviewPanel, RSection, StatusPill, revealDetail } from "@/ui/reference";
/**
 * R5 QUANT LAB: the Historical Data Centre, the Strategy Research Lab and the Backtesting Studio in one workspace. Every figure on this screen comes from the backend; nothing is computed here.
 * A dataset's provenance is always shown: FIXTURE and SIMULATED data are labelled as not being market data, and results from them are labelled the same way.
 * Research only: nothing on this screen can place, size or approve a trade.
 */
import { useState } from "react";
import { useAddVersion, useCreateStrategy, useImportDataset, useQuantDatasets, useQuantOverview, useQuantStrategies, useQuantStrategy, useTransitionStrategy } from "@/api/quantHooks";
import type { QuantDatasetT, QuantOverviewT, QuantStrategyT } from "@/api/quantTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Button, Field, PageHead } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { Meter, StepTrack } from "@/ui/workstation";
import { LoadedAt, label } from "@/components/desk/parts";
import { BacktestStudio } from "./BacktestStudio";
import { ErrorNote, ProvenanceBadge, StateBadge, TIMEFRAME, timeframe } from "./parts";
import { QuantNav } from "./QuantNav";
import { EXCLUDABLE_REGIMES, REGIME_TEXT, REGIME_VERSION, regimeRuleText, type ExcludableRegime } from "@/lib/regimeRule";
import { Explain } from "@/ui/primitives";

const UNIVERSE_TEXT: Record<string, string> = { SINGLE_SERIES: "one instrument", POINT_IN_TIME: "point-in-time members", CURRENT_CONSTITUENTS: "today's members (survivor-biased)", UNSTATED: "not stated" };
/** The moves a PERSON may make from each state. VALIDATED is never offered: only a passing validation report sets it. */
const NEXT: Record<string, string[]> = { RESEARCH: ["CANDIDATE", "RETIRED"], CANDIDATE: ["VALIDATION_PENDING", "RESEARCH", "RETIRED"], VALIDATION_PENDING: ["CANDIDATE", "REJECTED", "RETIRED"], VALIDATED: ["APPROVED_FOR_PAPER", "REJECTED", "RETIRED"], REJECTED: ["RESEARCH", "RETIRED"], APPROVED_FOR_PAPER: ["SUSPENDED", "RETIRED"], SUSPENDED: ["APPROVED_FOR_PAPER", "RETIRED"], RETIRED: [] };

function DataCentre({ datasets, loading, error, updatedAt, retry }: { datasets: QuantDatasetT[]; loading: boolean; error: unknown; updatedAt: number; retry: () => void }) {
  const imp = useImportDataset(), [msg, setMsg] = useState<string | null>(null), [bad, setBad] = useState<string | null>(null);
  const onFile = async (file: File | undefined) => {
    setMsg(null); setBad(null); if (!file) return;
    let dataset: unknown; try { dataset = JSON.parse(await file.text()); } catch { setBad("That file is not valid JSON."); return; }
    imp.mutate({ dataset }, { onSuccess: (r) => setMsg(r.created ? `Imported ${r.dataset.datasetKey} ${r.dataset.version}: ${r.dataset.barCount} bars, quality ${r.dataset.quality}.` : `${r.dataset.datasetKey} ${r.dataset.version} is already stored with identical content.`) });
  };
  return (
    <RSection n={3} icon="source" className="page-block" id="ql-d" title="Historical data centre" aside={<LoadedAt updatedAt={updatedAt} />}>
      <Explain className="small">A dataset is one immutable, content-hashed version of historical bars. Nothing is repaired on import: a defective file is refused whole, and missing bars are reported, never filled. Private datasets are yours alone; platform datasets are shared and read-only.</Explain>
      <DataRegion state={deriveState({ loading, error, hasData: !loading && !error, empty: datasets.length === 0, privateRoute: true })} what="datasets" emptyHint="No dataset yet. Import a twins-quant-bars-v1 file below. Until then there is nothing to backtest: no data is invented." deniedNote="The Quant Lab is private to a trading account." onRetry={retry}>
        <DataTable wide caption="Datasets" rows={datasets} rowKey={(d) => d.id} columns={[
          { key: "k", header: "Dataset", wrap: true, render: (d) => <><b>{d.datasetKey}</b> <span className="xs muted">{d.version}</span></> },
          { key: "p", header: "Provenance", render: (d) => <ProvenanceBadge value={d.provenance} /> },
          { key: "o", header: "Owner", hideOnMobile: true, render: (d) => (d.visibility === "PLATFORM" ? "Platform (shared, read-only)" : "You") },
          { key: "s", header: "Coverage", wrap: true, render: (d) => <span className="xs">{d.series.map((s) => `${s.instrument} · ${timeframe(s.intervalSeconds)} · ${s.bars} bars · ${s.first ? formatIst(s.first) : "?"} to ${s.last ? formatIst(s.last) : "?"} · prices ${s.adjustment === "RAW" ? "raw" : s.adjustment === "ADJUSTED_BY_SUPPLIER" ? "adjusted by the supplier" : "adjustment not stated"}`).join("; ")}</span> },
          { key: "q", header: "Quality", render: (d) => (d.quality === "OK" ? <span className="badge b-ok">OK</span> : <span className="badge b-warn" title={d.series.flatMap((s) => s.warnings.map((w) => `${w.code} x ${w.count}`)).join(", ")}>WARNINGS</span>) },
          { key: "w", header: "Gaps and warnings", wrap: true, hideOnMobile: true, render: (d) => { const w = d.series.flatMap((s) => s.warnings.map((x) => `${label(x.code).toLowerCase()}: ${x.count}`)); return w.length ? <span className="xs" data-testid="dataset-warnings">{w.join("; ")}</span> : <span className="muted">none found</span>; } },
          { key: "un", header: "Universe", hideOnMobile: true, render: (d) => <span className={`badge ${d.universeBasis === "CURRENT_CONSTITUENTS" ? "b-alert" : d.universeBasis === "UNSTATED" ? "b-warn" : "b-neutral"}`} title={d.universeNote ?? undefined} data-testid="dataset-universe">{UNIVERSE_TEXT[d.universeBasis] ?? d.universeBasis}</span> },
          { key: "v", header: "Source", wrap: true, hideOnMobile: true, render: (d) => <span className="xs">{d.provider} · {d.licenceNote}</span> },
          { key: "h", header: "Content hash", hideOnMobile: true, render: (d) => <code className="xs" title={d.contentSha256}>{d.contentSha256.slice(0, 12)}</code> },
        ]} />
      </DataRegion>
      <div className="field"><label htmlFor="ql-file">Import a dataset file (twins-quant-bars-v1, JSON)</label><input id="ql-file" className="input" type="file" accept="application/json,.json" disabled={imp.isPending} onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} /><div className="xs muted">The file states its own provider, provenance and licence. They are stored with the data and shown everywhere it is used.</div></div>
      {imp.isPending && <p role="status" className="small">Checking and storing the file…</p>}
      {msg && <p role="status" className="small" data-testid="dataset-done"><b>{msg}</b></p>}
      {bad && <Banner tone="info" label="REFUSED"><span role="alert">{bad}</span></Banner>}
      {imp.isError && <ErrorNote e={imp.error} />}
    </RSection>
  );
}

function StrategyDetail({ id, overview }: { id: string; overview: QuantOverviewT | undefined }) {
  const d = useQuantStrategy(id), add = useAddVersion(), move = useTransitionStrategy();
  const [family, setFamily] = useState(""), [params, setParams] = useState<Record<string, string>>({}), [universe, setUniverse] = useState(""), [tf, setTf] = useState("300"), [to, setTo] = useState(""), [reason, setReason] = useState(""), [msg, setMsg] = useState<string | null>(null), [exclude, setExclude] = useState<ExcludableRegime[]>([]);
  const fam = overview?.families.find((f) => f.family === family), s = d.data?.strategy, next = s ? NEXT[s.state] ?? [] : [];
  const universeList = universe.split(",").map((x) => x.trim()).filter(Boolean);
  return (
    <div className="grid" data-testid="strategy-detail">
      <DataRegion state={deriveState({ loading: d.isLoading, error: d.error, hasData: !!d.data, empty: false, privateRoute: true })} what="the strategy" onRetry={() => void d.refetch()}>
        {d.data && s && <>
          <h3 className="small">{s.name} <StateBadge value={s.state} /></h3>
          <p className="small"><b>Hypothesis.</b> {s.hypothesis}</p>
          {msg && <p role="status" className="small" data-testid="strategy-done"><b>{msg}</b></p>}
          {(add.isError || move.isError) && <ErrorNote e={add.error ?? move.error} />}
          <DataTable wide caption="Strategy versions" rows={d.data.versions} rowKey={(v) => v.id} columns={[
            { key: "v", header: "Version", render: (v) => <b>v{v.version}{v.version === s.currentVersion ? " (current)" : ""}</b> }, { key: "f", header: "Rule family", render: (v) => label(v.family) },
            { key: "p", header: "Parameters", wrap: true, render: (v) => <span className="xs">{Object.entries(v.definition.parameters).map(([k, x]) => `${k} ${x}`).join(" · ")}</span> },
            { key: "u", header: "Universe · timeframe", wrap: true, hideOnMobile: true, render: (v) => <span className="xs">{v.definition.universe.join(", ")} · {v.definition.timeframeSeconds.map(timeframe).join(", ")}</span> },
            { key: "e", header: "Entry and exits", wrap: true, hideOnMobile: true, render: (v) => <span className="xs">{v.definition.entry} {v.definition.exits}</span> },
            { key: "r", header: "Regime rule", wrap: true, render: (v) => (v.definition.regimeRule ? <span className="xs" data-testid="version-regime-rule">{regimeRuleText(v.definition.regimeRule)}</span> : <span className="xs muted">none</span>) },
            { key: "h", header: "Definition hash", hideOnMobile: true, render: (v) => <code className="xs" title={v.definitionSha256}>{v.definitionSha256.slice(0, 12)}</code> },
          ]} />
          {d.data.versions.length === 0 && <p className="small muted">No version yet. A version fixes the rule family and its parameters; every change is a new version, and results stay tied to the exact version that produced them.</p>}
          {s.state !== "RETIRED" && (
            <form className="grid" onSubmit={(e) => { e.preventDefault(); if (!fam || universeList.length === 0) return; setMsg(null); add.mutate({ id, definition: { family, parameters: Object.fromEntries(Object.entries(params).filter(([, v]) => v !== "").map(([k, v]) => [k, Number(v)])), universe: universeList, timeframeSeconds: [Number(tf)], ...(exclude.length > 0 ? { regimeRule: { regimeVersion: REGIME_VERSION, timeframeSeconds: Number(tf), exclude: EXCLUDABLE_REGIMES.filter((x) => exclude.includes(x)) } } : {}) } }, { onSuccess: (r) => setMsg(r.created ? `Version ${r.version.version} recorded. The strategy is back in research: earlier evidence does not apply to a new version.` : "That definition is identical to the current version: nothing was added.") }); }}>
              <h3 className="small">Add a version</h3>
              <div className="field"><label htmlFor="sv-family">Rule family</label><select id="sv-family" className="input" value={family} onChange={(e) => { setFamily(e.target.value); setParams({}); }}><option value="">Choose…</option>{(overview?.families ?? []).map((f) => <option key={f.family} value={f.family}>{label(f.family)} ({label(f.category).toLowerCase()})</option>)}</select>{fam && <div className="xs muted">{fam.description}</div>}</div>
              {fam && Object.entries(fam.params).map(([k, p]) => <Field key={k} id={`sv-p-${k}`} label={`${k} (default ${p.default}, ${p.min} to ${p.max})`} inputMode="decimal" value={params[k] ?? ""} hint={p.help} onChange={(e) => setParams((x) => ({ ...x, [k]: e.target.value }))} />)}
              <Field id="sv-universe" label="Instrument universe (comma separated, for example NSE:NIFTY 50)" value={universe} maxLength={400} onChange={(e) => setUniverse(e.target.value)} />
              <div className="field"><label htmlFor="sv-tf">Timeframe</label><select id="sv-tf" className="input" value={tf} onChange={(e) => setTf(e.target.value)}>{Object.keys(TIMEFRAME).map((k) => <option key={k} value={k}>{timeframe(Number(k))}</option>)}</select></div>
              <fieldset className="field" data-testid="sv-regime-rule"><legend>Regime rule (optional, enforced)</legend>
                <p className="xs muted m-0">Do not enter in these market regimes, read on the timeframe above. The same rule is applied by the backtest and, at decision time, to live bars; without a readable regime the version does not enter.</p>
                {EXCLUDABLE_REGIMES.map((r) => <label key={r} className="xs"><input type="checkbox" checked={exclude.includes(r)} disabled={!exclude.includes(r) && exclude.length >= 5} onChange={(e) => setExclude((x) => (e.target.checked ? [...x, r] : x.filter((y) => y !== r)))} /> {REGIME_TEXT[r]}</label>)}
              </fieldset>
              <div><Button type="submit" variant="primary" disabled={add.isPending || !fam || universeList.length === 0}>Record version</Button></div>
            </form>
          )}
          {next.length > 0 && (
            <form className="grid" onSubmit={(e) => { e.preventDefault(); if (!to || reason.trim().length < 5) return; setMsg(null); move.mutate({ id, to, reason: reason.trim() }, { onSuccess: (r) => { setMsg(`Moved to ${label(r.strategy.state).toLowerCase()}.`); setTo(""); setReason(""); } }); }}>
              <h3 className="small">Move the strategy</h3>
              <p className="xs muted">Validated is set only by a passing validation report on the current version. Approval for paper needs that report and your decision; an approved strategy still passes the risk engine and your approval for every trade.</p>
              <div className="field"><label htmlFor="sv-to">Move to</label><select id="sv-to" className="input" value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose…</option>{next.map((n) => <option key={n} value={n}>{label(n)}</option>)}</select></div>
              <Field id="sv-reason" label="Reason (required, recorded in the history)" value={reason} maxLength={400} onChange={(e) => setReason(e.target.value)} />
              <div><Button type="submit" disabled={move.isPending || !to || reason.trim().length < 5}>Record the move</Button></div>
            </form>
          )}
          <h3 className="small">Validation reports</h3>
          {d.data.reports.length === 0 ? <p className="small muted">No validation report yet. A report is written when a backtest of a version completes.</p> : <DataTable wide caption="Validation reports" rows={d.data.reports} rowKey={(r) => r.id} columns={[{ key: "w", header: "When", render: (r) => <span className="xs">{formatIst(r.createdAt)}</span> }, { key: "v", header: "Version", render: (r) => (r.strategyVersion === null ? "?" : `v${r.strategyVersion}`) }, { key: "d", header: "Verdict", render: (r) => <span className={`badge ${r.verdict === "PASS" ? "b-ok" : r.verdict === "FAIL" ? "b-warn" : "b-na"}`}>{label(r.verdict)}</span> }, { key: "f", header: "Not met", wrap: true, render: (r) => <span className="xs">{r.criteria.filter((c) => c.mandatory && c.pass !== true).map((c) => c.title).join("; ") || "nothing"}</span> }]} />}
          <h3 className="small">History</h3>
          <DataTable wide caption="Strategy history" rows={d.data.events} rowKey={(e) => `${e.at}${e.to}${e.reason}`} columns={[{ key: "w", header: "When", render: (e) => <span className="xs">{formatIst(e.at)}</span> }, { key: "c", header: "Change", render: (e) => `${e.from ? label(e.from) : "new"} → ${label(e.to)}` }, { key: "r", header: "Reason", wrap: true, render: (e) => <span className="xs">{e.reason}</span> }, { key: "a", header: "By", hideOnMobile: true, render: (e) => <span className="xs">{e.actor}</span> }]} />
        </>}
      </DataRegion>
    </div>
  );
}

function StrategyLab({ strategies, overview, loading, error, retry, selected, onSelect }: { strategies: QuantStrategyT[]; overview: QuantOverviewT | undefined; loading: boolean; error: unknown; retry: () => void; selected: string | null; onSelect: (id: string | null) => void }) {
  const create = useCreateStrategy(), [name, setName] = useState(""), [category, setCategory] = useState("BREAKOUT"), [hypothesis, setHypothesis] = useState("");
  return (
    <RSection n={2} icon="book" className="page-block" id="ql-s" title="Strategy research lab">
      <Explain className="small">A research strategy starts as a hypothesis. It becomes a candidate, is validated only by an out-of-sample backtest on real data, and reaches paper trading only with your approval. A category is a research label, not a claim that the idea is profitable.</Explain>
      <DataRegion state={deriveState({ loading, error, hasData: !loading && !error, empty: strategies.length === 0, privateRoute: true })} what="strategies" emptyHint="No research strategy yet. Record a hypothesis below." onRetry={retry}>
        <DataTable wide caption="Research strategies" rows={strategies} rowKey={(s) => s.id} columns={[
          { key: "n", header: "Strategy", wrap: true, render: (s) => <b>{s.name}</b> }, { key: "c", header: "Category", hideOnMobile: true, render: (s) => label(s.category) }, { key: "s", header: "State", render: (s) => <StateBadge value={s.state} /> },
          { key: "v", header: "Version", render: (s) => (s.currentVersion === 0 ? <span className="muted">none</span> : `v${s.currentVersion}`) }, { key: "u", header: "Updated", hideOnMobile: true, render: (s) => <span className="xs">{formatIst(s.updatedAt)}</span> },
          { key: "o", header: "Open", render: (s) => <Button onClick={() => { onSelect(selected === s.id ? null : s.id); revealDetail("ql-review"); }} aria-label={`${selected === s.id ? "Close" : "Open"} ${s.name}`} aria-expanded={selected === s.id}>{selected === s.id ? "Close" : "Open"}</Button> },
        ]} />
      </DataRegion>
      <form className="grid" onSubmit={(e) => { e.preventDefault(); if (name.trim() === "" || hypothesis.trim().length < 10) return; create.mutate({ name: name.trim(), category, hypothesis: hypothesis.trim() }, { onSuccess: (r) => { setName(""); setHypothesis(""); onSelect(r.strategy.id); } }); }}>
        <h3 className="small">Record a hypothesis</h3>
        <Field id="st-name" label="Name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        <div className="field"><label htmlFor="st-cat">Research category</label><select id="st-cat" className="input" value={category} onChange={(e) => setCategory(e.target.value)}>{(overview?.categories ?? ["BREAKOUT"]).map((c) => <option key={c} value={c}>{label(c)}</option>)}</select></div>
        <div className="field"><label htmlFor="st-hyp">Hypothesis (what you expect, and why)</label><textarea id="st-hyp" className="input" rows={3} maxLength={1000} value={hypothesis} onChange={(e) => setHypothesis(e.target.value)} /></div>
        <div><Button type="submit" variant="primary" disabled={create.isPending || name.trim() === "" || hypothesis.trim().length < 10}>Record hypothesis</Button></div>
        {create.isError && <ErrorNote e={create.error} />}
      </form>
    </RSection>
  );
}

export function QuantLabScreen() {
  const ov = useQuantOverview(), ds = useQuantDatasets(), st = useQuantStrategies(), [sel, setSel] = useState<string | null>(null);
  const datasets = ds.data?.datasets ?? [], strategies = st.data?.strategies ?? [], u = ov.data?.usage;
  return (
    <>
      <PageHead eyebrow="Research workspace" title="Quant lab" art="data-to-insight" subtitle="Study history, record hypotheses, backtest with realistic costs and read the validation." status={<span className="badge b-neutral" title="Nothing here trades">Research only</span>}><p>Study historical data, record strategy hypotheses, backtest them with realistic costs, and see whether the evidence holds out of sample. Nothing here trades: an approved strategy still passes the risk engine and your approval for every paper trade.</p></PageHead>
      <QuantNav current="/quant" />
      <div className="grid">
        {ov.data && u && <Figures label="Your research at a glance" items={[
          { label: "Datasets", value: <span className="num">{u.datasets}</span> }, { label: "Real-data datasets", value: <span className="num">{datasets.filter((d) => d.provenance === "REAL" || d.provenance === "DELAYED").length}</span>, tone: datasets.some((d) => d.provenance === "REAL" || d.provenance === "DELAYED") ? "pos" : "warn" },
          { label: "Strategies", value: <span className="num">{u.strategies}</span> }, { label: "Validated", value: <span className="num">{strategies.filter((x) => x.state === "VALIDATED").length}</span> },
          { label: "Approved for paper", value: <span className="num">{strategies.filter((x) => x.state === "APPROVED_FOR_PAPER").length}</span> }, { label: "Backtests running", value: <span className="num">{u.openRuns}</span> },
        ]} />}
        <Note tone="pending" icon="info">Research only. Backtest results describe the past on the data supplied. They are not predictions and not advice. Results from fixture or simulated data are labelled and can never validate a strategy.</Note>
        {ov.data && u && <RSection n={1} icon="arrow" title="Your research pipeline" className="page-block">
          <StepTrack label="Your research pipeline" steps={[
            { name: "Data", state: u.datasets > 0 ? "done" : "current", note: `${u.datasets} ${u.datasets === 1 ? "dataset" : "datasets"}` },
            { name: "Strategy hypothesis", state: u.strategies > 0 ? "done" : u.datasets > 0 ? "current" : "todo", note: `${u.strategies} recorded` },
            { name: "Backtest", state: u.openRuns > 0 ? "current" : "todo", note: `${u.openRuns} waiting or running` },
            { name: "Validated", state: strategies.some((x) => x.state === "VALIDATED") ? "done" : "todo", note: `${strategies.filter((x) => x.state === "VALIDATED").length} validated` },
            { name: "Approved for paper", state: strategies.some((x) => x.state === "APPROVED_FOR_PAPER") ? "done" : "todo", note: `${strategies.filter((x) => x.state === "APPROVED_FOR_PAPER").length} · research only otherwise` },
          ]} />
          <div className="meters">
            <Meter label="Bars stored" used={u.bars} limit={ov.data.limits["maxBarsPerUser"] ?? null} usedText={<span className="num">{u.bars}</span>} limitText={<span className="num">{String(ov.data.limits["maxBarsPerUser"] ?? "no limit stated")}</span>} />
            <Meter label="Backtests waiting or running" used={u.openRuns} limit={ov.data.limits["maxOpenRuns"] ?? null} usedText={<span className="num">{u.openRuns}</span>} limitText={<span className="num">{String(ov.data.limits["maxOpenRuns"] ?? "no limit stated")}</span>} />
          </div>
        </RSection>}
        <MasterDetail listLabel="Quant research" detailId="ql-review" list={<>
          <StrategyLab strategies={strategies} overview={ov.data} loading={st.isLoading} error={st.error} retry={() => void st.refetch()} selected={sel} onSelect={setSel} />
          <DataCentre datasets={datasets} loading={ds.isLoading} error={ds.error} updatedAt={ds.dataUpdatedAt} retry={() => void ds.refetch()} />
          <BacktestStudio datasets={datasets} strategies={strategies} />
          {ov.data && ov.data.setupEvidence.length > 0 && <RSection n={5} icon="target" className="page-block span2" id="ql-se" title="Opportunity engine setups: your historical evidence">
              <Explain className="xs muted">The opportunity engine detects these setups live. This table says whether you have backtested each one and with what result. It is evidence to read beside an opportunity; it does not change how opportunities are found, ranked or approved.</Explain>
              <DataTable wide caption="Setup evidence" rows={ov.data.setupEvidence} rowKey={(e) => e.family} columns={[{ key: "s", header: "Setup", render: (e) => label(e.setup) }, { key: "t", header: "Evidence", render: (e) => <span className={`badge ${e.status === "VALIDATED" || e.status === "APPROVED_FOR_PAPER" ? "b-ok" : e.status === "REJECTED" ? "b-warn" : "b-na"}`} data-evidence={e.status}>{e.status === "NOT_TESTED" ? "NOT BACKTESTED" : label(e.status)}</span> }, { key: "d", header: "Your strategies", wrap: true, render: (e) => (e.strategies.length ? <span className="xs">{e.strategies.map((x) => `${x.name} v${x.version}: ${label(x.state).toLowerCase()}${x.latestVerdict ? `, last verdict ${label(x.latestVerdict).toLowerCase()}` : ", no report yet"}`).join("; ")}</span> : <span className="muted">none</span>) }]} />
          </RSection>}
        </>} detail={
          <ReviewPanel kind="Strategy Review" label="Strategy review" onBack={sel ? () => setSel(null) : undefined} backLabel="Close the strategy" status={<StatusPill tone="info" icon="flask">Research only</StatusPill>} title={sel ? (strategies.find((x) => x.id === sel)?.name ?? "Strategy") : "Research at a glance"}>
            {sel ? <StrategyDetail key={sel} id={sel} overview={ov.data} /> : <RSection n={7} icon="bars" as="h3" id="ql-o" title="Research at a glance" aside={<LoadedAt updatedAt={ov.dataUpdatedAt} />}>
          <DataRegion state={deriveState({ loading: ov.isLoading, error: ov.error, hasData: !!ov.data, empty: false, privateRoute: true })} what="the overview" deniedNote="The Quant Lab is private to a trading account." onRetry={() => void ov.refetch()}>
            {ov.data && u && <dl className="kv stack" data-testid="quant-overview">
              <dt>Your datasets</dt><dd>{u.datasets} · {u.bars} bars stored (limit {ov.data.limits["maxBarsPerUser"]})</dd>
              <dt>Real-data datasets</dt><dd data-testid="real-datasets">{datasets.filter((d) => d.provenance === "REAL" || d.provenance === "DELAYED").length === 0 ? "none: nothing on this screen is market performance yet" : datasets.filter((d) => d.provenance === "REAL" || d.provenance === "DELAYED").length}</dd>
              <dt>Research strategies</dt><dd>{u.strategies} · validated {strategies.filter((s) => s.state === "VALIDATED").length} · approved for paper {strategies.filter((s) => s.state === "APPROVED_FOR_PAPER").length}</dd>
              <dt>Backtests waiting or running</dt><dd>{u.openRuns} (limit {ov.data.limits["maxOpenRuns"]})</dd>
              <dt>Engine</dt><dd className="xs">{Object.entries(ov.data.versions).map(([k, v]) => `${k} ${v}`).join(" · ")}</dd>
              <dt>Validation needs</dt><dd className="xs">real data without warnings; at least {ov.data.validationThresholds["minOutOfSampleTrades"]} out-of-sample trades; positive expectancy after costs; profit factor at least {ov.data.validationThresholds["minProfitFactor"]}; drawdown at most {ov.data.validationThresholds["maxDrawdownPct"]}%; walk-forward over at least {ov.data.validationThresholds["minFolds"]} folds</dd>
            </dl>}
          </DataRegion>
        </RSection>}
          </ReviewPanel>
        } />
      </div>
    </>
  );
}
