"use client";
/**
 * Quant lab (replaces src/components/quant/QuantLabScreen.tsx). The Strategy research lab, the Historical data centre, the Backtesting studio and the setup evidence, with the SAME hooks and
 * mutations and the same request bodies. Every figure comes from the backend; counts of server lists are the only arithmetic, as on the classic screen. Research only: nothing here can place,
 * size or approve a trade; an approved strategy still passes the risk engine and a person's approval for every paper trade.
 * PARTIAL: the Backtesting studio (queue form, run report, candlestick chart, exports) is the classic component embedded in a Panel (see NOTES.md).
 */
import Link from "next/link";
import { useState } from "react";
import type { PublicUser } from "@twins/api-contracts";
import { useAddVersion, useCreateStrategy, useImportDataset, useQuantDatasets, useQuantOverview, useQuantStrategies, useQuantStrategy, useTransitionStrategy } from "@/api/quantHooks";
import type { QuantOverviewT } from "@/api/quantTypes";
import { formatIst } from "@/lib/format";
import { EXCLUDABLE_REGIMES, REGIME_TEXT, REGIME_VERSION, regimeRuleText, type ExcludableRegime } from "@/lib/regimeRule";
import { label } from "@/components/desk/parts";
import { BacktestStudio } from "@/components/quant/BacktestStudio";
import { canView, findScreen } from "@/nav/registry";
import { Async, Badge, Button, Callout, ConfirmDialog, DataTable, Drawer, EmptyState, Freshness, Grid, KeyValue, Metric, Metrics, Panel, SelectField, TextField } from "@/ds/components";
import { Code, Done, ErrorNote, Hash, ProvenanceBadge, ResearchOnly, StateBadge, SubHead, TIMEFRAME, at, timeframe } from "./parts";

const UNIVERSE_TEXT: Record<string, string> = { SINGLE_SERIES: "one instrument", POINT_IN_TIME: "point-in-time members", CURRENT_CONSTITUENTS: "today's members (survivor-biased)", UNSTATED: "not stated" };
/** The moves a PERSON may make from each state (unchanged from the classic screen). VALIDATED is never offered: only a passing validation report sets it. */
const NEXT: Record<string, string[]> = { RESEARCH: ["CANDIDATE", "RETIRED"], CANDIDATE: ["VALIDATION_PENDING", "RESEARCH", "RETIRED"], VALIDATION_PENDING: ["CANDIDATE", "REJECTED", "RETIRED"], VALIDATED: ["APPROVED_FOR_PAPER", "REJECTED", "RETIRED"], REJECTED: ["RESEARCH", "RETIRED"], APPROVED_FOR_PAPER: ["SUSPENDED", "RETIRED"], SUSPENDED: ["APPROVED_FOR_PAPER", "RETIRED"], RETIRED: [] };
/** Quant tools that live in other terminal areas (Intelligence, Integrations): linked only when the viewer's role may open them. */
const RELATED = [["/quant/signals", "Telegram intelligence"], ["/quant/knowledge", "Historical learning"], ["/quant/data", "Historical data centre"], ["/quant/options", "Options coverage"]] as const;
const isReal = (p: string) => p === "REAL" || p === "DELAYED";

export function QuantLabTab({ user }: { user: PublicUser }) {
  const ov = useQuantOverview(), ds = useQuantDatasets(), st = useQuantStrategies(), [sel, setSel] = useState<string | null>(null);
  const datasets = ds.data?.datasets ?? [], strategies = st.data?.strategies ?? [], u = ov.data?.usage;
  const real = datasets.filter((d) => isReal(d.provenance)).length, validated = strategies.filter((x) => x.state === "VALIDATED").length, approved = strategies.filter((x) => x.state === "APPROVED_FOR_PAPER").length;
  const related = RELATED.filter(([p]) => { const s = findScreen(p); return !!s && canView(user.role, s); });
  return (
    <div className="rs-stack">
      <Metrics label="Your research at a glance">
        <Metric label="Datasets" source="Quant overview (server)" value={u ? String(u.datasets) : null} sub={u ? `${u.bars} bars stored` : undefined} missingReason={ov.isLoading ? "Loading" : "Overview not loaded"} />
        <Metric label="Real-data datasets" source="Dataset list (server)" value={ds.data ? String(real) : null} sub={ds.data && real === 0 ? "None: nothing here is market performance yet" : undefined} missingReason={ds.isLoading ? "Loading" : "Datasets not loaded"} />
        <Metric label="Strategies" source="Quant overview (server)" value={u ? String(u.strategies) : null} missingReason={ov.isLoading ? "Loading" : "Overview not loaded"} />
        <Metric label="Validated" source="Strategy list (server)" value={st.data ? String(validated) : null} missingReason={st.isLoading ? "Loading" : "Strategies not loaded"} />
        <Metric label="Approved for paper" source="Strategy list (server)" value={st.data ? String(approved) : null} missingReason={st.isLoading ? "Loading" : "Strategies not loaded"} />
        <Metric label="Backtests running" source="Quant overview (server)" value={u ? String(u.openRuns) : null} sub={ov.data ? `limit ${String(ov.data.limits["maxOpenRuns"] ?? "not stated")}` : undefined} missingReason={ov.isLoading ? "Loading" : "Overview not loaded"} />
      </Metrics>
      <ResearchOnly>Backtest results describe the past on the data supplied. They are not predictions and not advice. Results from fixture or simulated data are labelled and can never validate a strategy.</ResearchOnly>
      {ov.data && u && <Panel title="Your research pipeline">
        <ol className="rs-steps" aria-label="Your research pipeline">{[
          ["Data", u.datasets > 0 ? "done" : "current", `${u.datasets} ${u.datasets === 1 ? "dataset" : "datasets"}`],
          ["Strategy hypothesis", u.strategies > 0 ? "done" : u.datasets > 0 ? "current" : "todo", `${u.strategies} recorded`],
          ["Backtest", u.openRuns > 0 ? "current" : "todo", `${u.openRuns} waiting or running`],
          ["Validated", validated > 0 ? "done" : "todo", `${validated} validated`],
          ["Approved for paper", approved > 0 ? "done" : "todo", `${approved} · research only otherwise`],
        ].map(([name, state, note]) => <li key={name} data-state={state}><span className="rs-step-name">{name}</span><Badge tone={state === "done" ? "ok" : state === "current" ? "info" : "off"}>{state === "done" ? "Done" : state === "current" ? "Current" : "To do"}</Badge><span className="ds-muted ds-xsmall">{note}</span></li>)}</ol>
        <div className="ds-mt-2"><KeyValue rows={[["Bars stored", `${u.bars} of ${String(ov.data.limits["maxBarsPerUser"] ?? "no limit stated")}`], ["Backtests waiting or running", `${u.openRuns} of ${String(ov.data.limits["maxOpenRuns"] ?? "no limit stated")}`]]} /></div>
      </Panel>}
      <Grid main>
        <div className="rs-stack">
          <StrategyLab overview={ov.data} q={st} onOpen={setSel} selected={sel} />
          <DataCentre q={ds} />
        </div>
        <div className="rs-stack">
          <Panel title="Research at a glance" meta={<Freshness at={at(ov.dataUpdatedAt)} staleAfterSec={600} />}>
            <Async q={ov}>{(o) => <div data-testid="quant-overview"><KeyValue rows={[
              ["Your datasets", `${o.usage.datasets} · ${o.usage.bars} bars stored (limit ${String(o.limits["maxBarsPerUser"])})`],
              ["Real-data datasets", <span key="r" data-testid="real-datasets">{real === 0 ? "none: nothing on this screen is market performance yet" : real}</span>],
              ["Research strategies", `${o.usage.strategies} · validated ${validated} · approved for paper ${approved}`],
              ["Backtests waiting or running", `${o.usage.openRuns} (limit ${String(o.limits["maxOpenRuns"])})`],
              ["Engine", <span key="e" className="ds-xsmall">{Object.entries(o.versions).map(([k, v]) => `${k} ${v}`).join(" · ")}</span>],
              ["Validation needs", <span key="v" className="ds-xsmall">real data without warnings; at least {String(o.validationThresholds["minOutOfSampleTrades"])} out-of-sample trades; positive expectancy after costs; profit factor at least {String(o.validationThresholds["minProfitFactor"])}; drawdown at most {String(o.validationThresholds["maxDrawdownPct"])}%; walk-forward over at least {String(o.validationThresholds["minFolds"])} folds</span>],
            ]} /></div>}</Async>
          </Panel>
          {related.length > 0 && <Panel title="Related quant tools"><ul className="ds-list">{related.map(([p, t]) => <li key={p}><Link href={p}>{t}</Link></li>)}</ul></Panel>}
        </div>
      </Grid>
      <Panel title="Backtesting studio" meta={<Badge tone="warn">Classic view</Badge>}>
        <div className="rs-classic"><BacktestStudio datasets={datasets} strategies={strategies} /></div>
      </Panel>
      {ov.data && ov.data.setupEvidence.length > 0 && <Panel title="Opportunity engine setups: your historical evidence">
        <p className="ds-muted ds-small">The opportunity engine detects these setups live. This table says whether you have backtested each one and with what result. It is evidence to read beside an opportunity; it does not change how opportunities are found, ranked or approved.</p>
        <DataTable caption="Setup evidence" rows={ov.data.setupEvidence} rowKey={(e) => e.family} columns={[
          { key: "s", header: "Setup", render: (e) => label(e.setup) },
          { key: "t", header: "Evidence", render: (e) => <span data-evidence={e.status}><Badge tone={e.status === "VALIDATED" || e.status === "APPROVED_FOR_PAPER" ? "ok" : e.status === "REJECTED" ? "warn" : "off"}>{e.status === "NOT_TESTED" ? "NOT BACKTESTED" : label(e.status)}</Badge></span> },
          { key: "d", header: "Your strategies", render: (e) => (e.strategies.length ? <span className="ds-small rs-wrap">{e.strategies.map((x) => `${x.name} v${x.version}: ${label(x.state).toLowerCase()}${x.latestVerdict ? `, last verdict ${label(x.latestVerdict).toLowerCase()}` : ", no report yet"}`).join("; ")}</span> : <span className="ds-muted">none</span>) },
        ]} />
      </Panel>}
      <Drawer open={sel !== null} title={sel ? (strategies.find((x) => x.id === sel)?.name ?? "Strategy") : ""} onClose={() => setSel(null)}>
        {sel && <StrategyDetail key={sel} id={sel} overview={ov.data} />}
      </Drawer>
    </div>
  );
}

type StrategiesQ = ReturnType<typeof useQuantStrategies>;
function StrategyLab({ overview, q, onOpen, selected }: { overview: QuantOverviewT | undefined; q: StrategiesQ; onOpen: (id: string) => void; selected: string | null }) {
  const create = useCreateStrategy(), [name, setName] = useState(""), [category, setCategory] = useState("BREAKOUT"), [hypothesis, setHypothesis] = useState("");
  const ok = name.trim() !== "" && hypothesis.trim().length >= 10;
  return (
    <Panel title="Strategy research lab" meta={<Freshness at={at(q.dataUpdatedAt)} staleAfterSec={600} />}>
      <p className="ds-muted ds-small">A research strategy starts as a hypothesis. It becomes a candidate, is validated only by an out-of-sample backtest on real data, and reaches paper trading only with your approval. A category is a research label, not a claim that the idea is profitable.</p>
      <Async q={q} isEmpty={(d) => d.strategies.length === 0} empty={<EmptyState title="No research strategy yet">Record a hypothesis below.</EmptyState>}>{(d) => (
        <DataTable caption="Research strategies" rows={d.strategies} rowKey={(s) => s.id} onOpen={(s) => onOpen(s.id)} selected={selected} columns={[
          { key: "n", header: "Strategy", render: (s) => <span className="ds-strong">{s.name}</span>, sort: (s) => s.name },
          { key: "c", header: "Category", render: (s) => label(s.category) },
          { key: "s", header: "State", render: (s) => <StateBadge value={s.state} />, sort: (s) => s.state },
          { key: "v", header: "Version", render: (s) => (s.currentVersion === 0 ? <span className="ds-muted">none</span> : `v${s.currentVersion}`) },
          { key: "u", header: "Updated", render: (s) => <span className="ds-num">{formatIst(s.updatedAt)}</span>, sort: (s) => s.updatedAt },
          { key: "o", header: "Open", render: (s) => <Button size="sm" onClick={(e) => { e.stopPropagation(); onOpen(s.id); }} aria-label={`Open ${s.name}`}>Open</Button> },
        ]} />)}</Async>
      <form className="rs-form" onSubmit={(e) => { e.preventDefault(); if (!ok) return; create.mutate({ name: name.trim(), category, hypothesis: hypothesis.trim() }, { onSuccess: (r) => { setName(""); setHypothesis(""); onOpen(r.strategy.id); } }); }}>
        <h3 className="rs-form-title">Record a hypothesis</h3>
        <TextField id="st-name" label="Name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        <SelectField id="st-cat" label="Research category" value={category} onChange={(e) => setCategory(e.target.value)} options={(overview?.categories ?? ["BREAKOUT"]).map((c) => ({ value: c, label: label(c) }))} />
        <div className="ds-field"><label className="ds-label" htmlFor="st-hyp">Hypothesis (what you expect, and why)</label><textarea id="st-hyp" className="ds-textarea" rows={3} maxLength={1000} value={hypothesis} onChange={(e) => setHypothesis(e.target.value)} /></div>
        <div><Button type="submit" variant="primary" disabled={create.isPending || !ok}>{create.isPending ? "Recording…" : "Record hypothesis"}</Button></div>
        {create.isError && <ErrorNote e={create.error} />}
      </form>
    </Panel>
  );
}

type DatasetsQ = ReturnType<typeof useQuantDatasets>;
function DataCentre({ q }: { q: DatasetsQ }) {
  const imp = useImportDataset(), [msg, setMsg] = useState<string | null>(null), [bad, setBad] = useState<string | null>(null);
  const onFile = async (file: File | undefined) => {
    setMsg(null); setBad(null); if (!file) return;
    let dataset: unknown; try { dataset = JSON.parse(await file.text()); } catch { setBad("That file is not valid JSON."); return; }
    imp.mutate({ dataset }, { onSuccess: (r) => setMsg(r.created ? `Imported ${r.dataset.datasetKey} ${r.dataset.version}: ${r.dataset.barCount} bars, quality ${r.dataset.quality}.` : `${r.dataset.datasetKey} ${r.dataset.version} is already stored with identical content.`) });
  };
  return (
    <Panel title="Historical data centre" meta={<Freshness at={at(q.dataUpdatedAt)} staleAfterSec={600} />}>
      <p className="ds-muted ds-small">A dataset is one immutable, content-hashed version of historical bars. Nothing is repaired on import: a defective file is refused whole, and missing bars are reported, never filled. Private datasets are yours alone; platform datasets are shared and read-only.</p>
      <Async q={q} isEmpty={(d) => d.datasets.length === 0} empty={<EmptyState title="No dataset yet">Import a twins-quant-bars-v1 file below. Until then there is nothing to backtest: no data is invented.</EmptyState>}>{(d) => (
        <DataTable caption="Datasets" rows={d.datasets} rowKey={(x) => x.id} columns={[
          { key: "k", header: "Dataset", render: (x) => <><div className="ds-strong">{x.datasetKey}</div><div className="ds-muted ds-xsmall">{x.version}</div></>, sort: (x) => x.datasetKey },
          { key: "p", header: "Provenance", render: (x) => <ProvenanceBadge value={x.provenance} /> },
          { key: "o", header: "Owner", render: (x) => (x.visibility === "PLATFORM" ? "Platform (shared, read-only)" : "You") },
          { key: "s", header: "Coverage", render: (x) => <span className="ds-xsmall rs-wrap">{x.series.map((s) => `${s.instrument} · ${timeframe(s.intervalSeconds)} · ${s.bars} bars · ${s.first ? formatIst(s.first) : "?"} to ${s.last ? formatIst(s.last) : "?"} · prices ${s.adjustment === "RAW" ? "raw" : s.adjustment === "ADJUSTED_BY_SUPPLIER" ? "adjusted by the supplier" : "adjustment not stated"}`).join("; ")}</span> },
          { key: "q", header: "Quality", render: (x) => (x.quality === "OK" ? <Badge tone="ok">OK</Badge> : <span title={x.series.flatMap((s) => s.warnings.map((w) => `${w.code} x ${w.count}`)).join(", ")}><Badge tone="warn">WARNINGS</Badge></span>) },
          { key: "w", header: "Gaps and warnings", render: (x) => { const w = x.series.flatMap((s) => s.warnings.map((y) => `${label(y.code).toLowerCase()}: ${y.count}`)); return w.length ? <span className="ds-xsmall rs-wrap" data-testid="dataset-warnings">{w.join("; ")}</span> : <span className="ds-muted">none found</span>; } },
          { key: "un", header: "Universe", render: (x) => <span title={x.universeNote ?? undefined} data-testid="dataset-universe"><Badge tone={x.universeBasis === "CURRENT_CONSTITUENTS" ? "bad" : x.universeBasis === "UNSTATED" ? "warn" : "off"}>{UNIVERSE_TEXT[x.universeBasis] ?? x.universeBasis}</Badge></span> },
          { key: "v", header: "Source", render: (x) => <span className="ds-xsmall rs-wrap">{x.provider} · {x.licenceNote}</span> },
          { key: "h", header: "Content hash", render: (x) => <Hash value={x.contentSha256} /> },
        ]} />)}</Async>
      <div className="rs-form">
        <div className="ds-field"><label className="ds-label" htmlFor="ql-file">Import a dataset file (twins-quant-bars-v1, JSON)</label>
          <input id="ql-file" className="rs-file" type="file" accept="application/json,.json" disabled={imp.isPending} aria-describedby="ql-file-hint" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} />
          <span className="ds-hint" id="ql-file-hint">The file states its own provider, provenance and licence. They are stored with the data and shown everywhere it is used.</span></div>
        {imp.isPending && <p role="status" className="ds-small">Checking and storing the file…</p>}
        {msg && <Done testId="dataset-done">{msg}</Done>}
        {bad && <Callout tone="bad"><span role="alert">{bad}</span></Callout>}
        {imp.isError && <ErrorNote e={imp.error} />}
      </div>
    </Panel>
  );
}

function StrategyDetail({ id, overview }: { id: string; overview: QuantOverviewT | undefined }) {
  const d = useQuantStrategy(id), add = useAddVersion(), move = useTransitionStrategy();
  const [family, setFamily] = useState(""), [params, setParams] = useState<Record<string, string>>({}), [universe, setUniverse] = useState(""), [tf, setTf] = useState("300"), [to, setTo] = useState(""), [reason, setReason] = useState(""), [msg, setMsg] = useState<string | null>(null), [exclude, setExclude] = useState<ExcludableRegime[]>([]), [confirm, setConfirm] = useState(false);
  const fam = overview?.families.find((f) => f.family === family), s = d.data?.strategy, next = s ? NEXT[s.state] ?? [] : [];
  const universeList = universe.split(",").map((x) => x.trim()).filter(Boolean), moveOk = to !== "" && reason.trim().length >= 5;
  const doMove = () => { setMsg(null); move.mutate({ id, to, reason: reason.trim() }, { onSuccess: (r) => { setMsg(`Moved to ${label(r.strategy.state).toLowerCase()}.`); setTo(""); setReason(""); }, onSettled: () => setConfirm(false) }); };
  return (
    <div className="rs-stack" data-testid="strategy-detail">
      <Async q={d}>{(x) => s ? <>
        <div className="rs-row"><StateBadge value={s.state} /><Badge tone="info">Research only</Badge></div>
        <p className="ds-small"><strong>Hypothesis.</strong> {s.hypothesis}</p>
        {msg && <Done testId="strategy-done">{msg}</Done>}
        {(add.isError || move.isError) && <ErrorNote e={add.error ?? move.error} />}
        <SubHead>Versions</SubHead>
        <DataTable caption="Strategy versions" rows={x.versions} rowKey={(v) => v.id} empty={<p className="ds-muted ds-small">No version yet. A version fixes the rule family and its parameters; every change is a new version, and results stay tied to the exact version that produced them.</p>} columns={[
          { key: "v", header: "Version", render: (v) => <span className="ds-strong">v{v.version}{v.version === s.currentVersion ? " (current)" : ""}</span> },
          { key: "f", header: "Rule family", render: (v) => label(v.family) },
          { key: "p", header: "Parameters", render: (v) => <span className="ds-xsmall rs-wrap">{Object.entries(v.definition.parameters).map(([k, y]) => `${k} ${y}`).join(" · ")}</span> },
          { key: "u", header: "Universe · timeframe", render: (v) => <span className="ds-xsmall rs-wrap">{v.definition.universe.join(", ")} · {v.definition.timeframeSeconds.map(timeframe).join(", ")}</span> },
          { key: "e", header: "Entry and exits", render: (v) => <span className="ds-xsmall rs-wrap">{v.definition.entry} {v.definition.exits}</span> },
          { key: "r", header: "Regime rule", render: (v) => (v.definition.regimeRule ? <span className="ds-xsmall rs-wrap" data-testid="version-regime-rule">{regimeRuleText(v.definition.regimeRule)}</span> : <span className="ds-muted ds-xsmall">none</span>) },
          { key: "h", header: "Definition hash", render: (v) => <Hash value={v.definitionSha256} /> },
        ]} />
        {s.state !== "RETIRED" && (
          <form className="rs-form" onSubmit={(e) => { e.preventDefault(); if (!fam || universeList.length === 0) return; setMsg(null); add.mutate({ id, definition: { family, parameters: Object.fromEntries(Object.entries(params).filter(([, v]) => v !== "").map(([k, v]) => [k, Number(v)])), universe: universeList, timeframeSeconds: [Number(tf)], ...(exclude.length > 0 ? { regimeRule: { regimeVersion: REGIME_VERSION, timeframeSeconds: Number(tf), exclude: EXCLUDABLE_REGIMES.filter((r) => exclude.includes(r)) } } : {}) } }, { onSuccess: (r) => setMsg(r.created ? `Version ${r.version.version} recorded. The strategy is back in research: earlier evidence does not apply to a new version.` : "That definition is identical to the current version: nothing was added.") }); }}>
            <h3 className="rs-form-title">Add a version</h3>
            <div className="ds-field"><label className="ds-label" htmlFor="sv-family">Rule family</label><select id="sv-family" className="ds-select" value={family} onChange={(e) => { setFamily(e.target.value); setParams({}); }}><option value="">Choose…</option>{(overview?.families ?? []).map((f) => <option key={f.family} value={f.family}>{label(f.family)} ({label(f.category).toLowerCase()})</option>)}</select>{fam && <span className="ds-hint">{fam.description}</span>}</div>
            {fam && Object.entries(fam.params).map(([k, p]) => <TextField key={k} id={`sv-p-${k}`} label={`${k} (default ${p.default}, ${p.min} to ${p.max})`} inputMode="decimal" value={params[k] ?? ""} hint={p.help} onChange={(e) => setParams((y) => ({ ...y, [k]: e.target.value }))} />)}
            <TextField id="sv-universe" label="Instrument universe (comma separated, for example NSE:NIFTY 50)" value={universe} maxLength={400} onChange={(e) => setUniverse(e.target.value)} />
            <SelectField id="sv-tf" label="Timeframe" value={tf} onChange={(e) => setTf(e.target.value)} options={Object.keys(TIMEFRAME).map((k) => ({ value: k, label: timeframe(Number(k)) }))} />
            <fieldset className="rs-checks" data-testid="sv-regime-rule"><legend>Regime rule (optional, enforced)</legend>
              <p className="ds-muted ds-xsmall">Do not enter in these market regimes, read on the timeframe above. The same rule is applied by the backtest and, at decision time, to live bars; without a readable regime the version does not enter.</p>
              {EXCLUDABLE_REGIMES.map((r) => <label key={r}><input type="checkbox" checked={exclude.includes(r)} disabled={!exclude.includes(r) && exclude.length >= 5} onChange={(e) => setExclude((y) => (e.target.checked ? [...y, r] : y.filter((z) => z !== r)))} /> {REGIME_TEXT[r]}</label>)}
            </fieldset>
            <div><Button type="submit" variant="primary" disabled={add.isPending || !fam || universeList.length === 0}>{add.isPending ? "Recording…" : "Record version"}</Button></div>
          </form>
        )}
        {next.length > 0 && (
          <form className="rs-form" onSubmit={(e) => { e.preventDefault(); if (moveOk) setConfirm(true); }}>
            <h3 className="rs-form-title">Move the strategy</h3>
            <p className="ds-muted ds-xsmall">Validated is set only by a passing validation report on the current version. Approval for paper needs that report and your decision; an approved strategy still passes the risk engine and your approval for every trade.</p>
            <SelectField id="sv-to" label="Move to" value={to} onChange={(e) => setTo(e.target.value)} options={[{ value: "", label: "Choose…" }, ...next.map((n) => ({ value: n, label: label(n) }))]} />
            <TextField id="sv-reason" label="Reason (required, recorded in the history)" value={reason} maxLength={400} onChange={(e) => setReason(e.target.value)} />
            <div><Button type="submit" disabled={move.isPending || !moveOk}>Record the move</Button></div>
          </form>
        )}
        <ConfirmDialog open={confirm} title={`Move ${s.name} to ${label(to).toLowerCase()}?`} busy={move.isPending} confirmLabel="Record the move" onConfirm={doMove} onClose={() => setConfirm(false)}
          body={<>The move is recorded in the strategy history with your reason. {to === "APPROVED_FOR_PAPER" ? "An approved strategy still passes the risk engine and your approval for every paper trade." : "Validated is set only by a passing validation report."}</>} />
        <SubHead>Validation reports</SubHead>
        <DataTable caption="Validation reports" rows={x.reports} rowKey={(r) => r.id} empty={<p className="ds-muted ds-small">No validation report yet. A report is written when a backtest of a version completes.</p>} columns={[
          { key: "w", header: "When", render: (r) => <span className="ds-num">{formatIst(r.createdAt)}</span> },
          { key: "v", header: "Version", render: (r) => (r.strategyVersion === null ? "?" : `v${r.strategyVersion}`) },
          { key: "d", header: "Verdict", render: (r) => <Code value={r.verdict} /> },
          { key: "f", header: "Not met", render: (r) => <span className="ds-xsmall rs-wrap">{r.criteria.filter((c) => c.mandatory && c.pass !== true).map((c) => c.title).join("; ") || "nothing"}</span> },
        ]} />
        <SubHead>History</SubHead>
        <DataTable caption="Strategy history" rows={x.events} rowKey={(e) => `${e.at}${e.to}${e.reason}`} empty={<p className="ds-muted ds-small">No history recorded.</p>} columns={[
          { key: "w", header: "When", render: (e) => <span className="ds-num">{formatIst(e.at)}</span> },
          { key: "c", header: "Change", render: (e) => `${e.from ? label(e.from) : "new"} → ${label(e.to)}` },
          { key: "r", header: "Reason", render: (e) => <span className="ds-xsmall rs-wrap">{e.reason}</span> },
          { key: "a", header: "By", render: (e) => <span className="ds-xsmall">{e.actor}</span> },
        ]} />
      </> : null}</Async>
    </div>
  );
}
