"use client";
import { RSection } from "@/ui/reference";
/**
 * R5 BACKTESTING STUDIO: choose a strategy version and a dataset, state every execution and cost assumption, queue the run, then read the report: validation verdict, statistics in and out of
 * sample, walk-forward folds, breakdowns, benchmark, trades and the reproducibility record. Nothing is defaulted silently for charges: the fee schedule is entered with its source, because a fee
 * is never guessed. Every number shown was computed by the backend; this file only formats.
 */
import { RunChart } from "./RunChart";
import { useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { getSessionRoute } from "@/api/client";
import type { QuantRunDetailT, QuantTradeT } from "@/api/quantTypes";
import { fileSafe, saveFile, toCsv } from "@/lib/download";
import { useCancelRun, useQuantRun, useQuantRuns, useQuantStrategy, useQuantTrades, useQueueRun } from "@/api/quantHooks";
import type { QuantDatasetT, QuantSpecT, QuantStrategyT } from "@/api/quantTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Button, Field } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { label } from "@/components/desk/parts";
import { ErrorNote, PROVENANCE_TEXT, ProvenanceBadge, timeframe } from "./parts";
import { Explain } from "@/ui/primitives";

const RUN_CLS: Record<string, string> = { COMPLETED: "b-ok", FAILED: "b-warn", CANCELLED: "b-na", RUNNING: "b-neutral", QUEUED: "b-neutral" };
const ERROR_TEXT: Record<string, string> = { FEES_NOT_IN_EFFECT: "No fee schedule was in effect at a trade's entry time. A fee is never guessed: add a schedule that covers the tested period.", NO_BARS_IN_RANGE: "The dataset has no bars for that instrument in the chosen dates.", NOT_ENOUGH_BARS: "There are too few bars for the chosen split.", TOO_MANY_ATTEMPTS: "The run was started several times without finishing and was stopped.", BAD_SPLIT: "The split settings do not fit the data.", ENGINE_ERROR: "The engine failed. Nothing partial was stored." };
type M = Record<string, unknown>;
const cell = (m: M | undefined, k: string, suffix = ""): string => { const v = m?.[k]; return v === null || v === undefined ? "not measurable" : `${Array.isArray(v) ? v.join(" to ") : String(v)}${suffix}`; };
const ROWS: Array<[string, string, string?]> = [["trades", "Trades"], ["winRate", "Win rate (0 to 1)"], ["winRateCi95", "Win rate, 95% interval"], ["netProfit", "Net profit after costs"], ["grossPnl", "Gross P&L before costs"], ["totalCosts", "Total charges"], ["expectancy", "Expectancy per trade"], ["expectancyR", "Mean R per trade"], ["tStat", "t-statistic of the mean"],
  ["profitFactor", "Profit factor"], ["averageWin", "Average win"], ["averageLoss", "Average loss"], ["maxDrawdown", "Maximum drawdown"], ["maxDrawdownPct", "Maximum drawdown", "%"], ["averageDrawdown", "Average drawdown"], ["recoveryFactor", "Recovery factor"], ["returnOnCapitalPct", "Return on capital", "%"], ["sharpe", "Sharpe (daily, annualised)"], ["sortino", "Sortino (daily, annualised)"],
  ["averageRisk", "Average risk per trade"], ["maxConsecutiveWins", "Longest winning run"], ["maxConsecutiveLosses", "Longest losing run"], ["averageHoldingBars", "Average holding (bars)"], ["exposurePct", "Time in the market", "%"], ["turnover", "Turnover (x capital)"], ["worstTrade", "Worst trade"], ["cvar5", "Mean of worst 5% of trades"], ["ambiguous", "Ambiguous trades (stop/target order unknown)"], ["netProfitExcludingAmbiguous", "Net profit without ambiguous trades"]];

const TRADE_COLUMNS = ["seq", "segment", "instrument", "side", "entryAt", "entryPrice", "exitAt", "exitPrice", "exitReason", "quantity", "grossPnl", "totalCosts", "netPnl"] as const;
/** Downloads: the report exactly as the server returned it (JSON), and EVERY trade, read page by page from the server (CSV). Nothing is recomputed. */
function RunExport({ id, name, detail }: { id: string; name: string; detail: unknown }) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [done, setDone] = useState<string | null>(null), base = fileSafe(name);
  const trades = async (): Promise<void> => {
    setBusy(true); setErr(null); setDone(null);
    try { const all: QuantTradeT[] = []; let after = -1;
      for (let page = 0; page < 500; page++) { const r = await getSessionRoute<{ trades: QuantTradeT[]; nextAfter: number | null }>(`/quant/runs/${id}/trades?after=${after}&limit=200`); all.push(...r.trades); if (r.nextAfter === null) break; after = r.nextAfter; }
      saveFile(`${base}-trades.csv`, "text/csv", toCsv(TRADE_COLUMNS, all as unknown as Array<Record<string, unknown>>)); setDone(`${all.length} trades saved.`);
    } catch { setErr("The trades could not be read, so nothing was saved. Try again."); } finally { setBusy(false); }
  };
  return (
    <div className="grid" data-testid="run-export">
      <div className="row"><Button onClick={() => { saveFile(`${base}-report.json`, "application/json", `${JSON.stringify(detail, null, 2)}\n`); setDone("Report saved."); }}>Download report (JSON)</Button>
        <Button disabled={busy} aria-busy={busy} onClick={() => void trades()}>{busy ? "Reading trades…" : "Download all trades (CSV)"}</Button></div>
      {done && <p role="status" className="xs">{done}</p>}{err && <Banner tone="info" label="NOT SAVED"><span role="alert">{err}</span></Banner>}
    </div>
  );
}

function RunReport({ id, datasets }: { id: string; datasets: QuantDatasetT[] }) {
  const d = useQuantRun(id), done = d.data?.run.status === "COMPLETED", tr = useQuantTrades(id, done), cancel = useCancelRun();
  const run = d.data?.run, cfg = d.data?.config, mx = (d.data?.metrics ?? {}) as Record<string, M>, sum = (run?.summary ?? {}) as M, ds = datasets.find((x) => x.id === cfg?.datasetId), rep = d.data?.report;
  const scopes = ["ALL", "IN_SAMPLE", "OUT_OF_SAMPLE"].filter((s) => mx[s]), folds = Object.keys(mx).filter((k) => /^FOLD:\d+$/.test(k)).sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)));
  const groups = Object.keys(mx).filter((k) => /^(REGIME|INSTRUMENT|HOUR|SIDE):/.test(k)), bench = Object.keys(mx).filter((k) => k.startsWith("BENCHMARK:")), notReal = ds ? ds.provenance === "FIXTURE" || ds.provenance === "SIMULATED" : false;
  return (
    <div className="grid" data-testid="run-report">
      <DataRegion state={deriveState({ loading: d.isLoading, error: d.error, hasData: !!d.data, empty: false, privateRoute: true })} what="the run" onRetry={() => void d.refetch()}>
        {run && cfg && <>
          <h3 className="small">{cfg.name} <span className={`badge ${RUN_CLS[run.status] ?? "b-neutral"}`} data-testid="run-status">{label(run.status)}</span>{(run.status === "RUNNING" || run.status === "QUEUED") && <span className="xs muted"> · {run.progress}%</span>}</h3>
          {notReal && <Banner label="NOT MARKET DATA"><span data-testid="fixture-warning">This run used {ds ? PROVENANCE_TEXT[ds.provenance]?.toLowerCase() : "non-market data"}. Its figures show that the engine works; they are not the performance of any strategy in a real market and cannot validate one.</span></Banner>}
          {(run.status === "QUEUED" || run.status === "RUNNING") && <><p role="status" className="small">The worker runs backtests in the background. This page re-reads the status every two seconds.</p><div><Button disabled={cancel.isPending || run.cancelRequested} onClick={() => cancel.mutate({ id })}>{run.cancelRequested ? "Stop requested…" : "Cancel run"}</Button></div></>}
          {run.status === "FAILED" && <Banner label="FAILED"><span data-testid="run-error"><b>{run.errorCode ?? "ERROR"}.</b> {ERROR_TEXT[run.errorCode ?? ""] ?? "The run failed. Nothing partial was stored."}</span></Banner>}
          {run.status === "CANCELLED" && <p className="small muted">Cancelled. Nothing was stored for this run.</p>}
          {done && <>
            <h3 className="small">Validation</h3>
            {rep ? <><p className="small" data-testid="verdict"><span className={`badge ${rep.verdict === "PASS" ? "b-ok" : rep.verdict === "FAIL" ? "b-warn" : "b-na"}`}>{label(rep.verdict)}</span> <span className="xs muted">{rep.verdict === "PASS" ? "Every mandatory criterion is met. Paper approval is still your decision." : rep.verdict === "FAIL" ? "At least one mandatory criterion is not met." : "There is not enough evidence to judge: real data, an out-of-sample test and enough trades come first."} Policy {rep.policyVersion}.</span></p>
              <DataTable wide caption="Validation criteria" rows={rep.criteria} rowKey={(c) => c.id} columns={[{ key: "t", header: "Criterion", wrap: true, render: (c) => <>{c.title}{c.mandatory ? "" : <span className="xs muted"> (advisory)</span>}</> }, { key: "p", header: "Result", render: (c) => <span className={`badge ${c.pass === true ? "b-ok" : c.pass === false ? "b-warn" : "b-na"}`}>{c.pass === true ? "MET" : c.pass === false ? "NOT MET" : "NOT MEASURABLE"}</span> }, { key: "o", header: "Observed", wrap: true, render: (c) => <span className="xs">{c.observed}</span> }, { key: "r", header: "Required", wrap: true, hideOnMobile: true, render: (c) => <span className="xs">{c.required}</span> }]} /></> : <p className="small muted">No validation report was recorded.</p>}
            <h3 className="small">Statistics (after all charges unless stated)</h3>
            <Explain className="xs muted">A high win rate is not evidence of profit: read expectancy, the t-statistic and the out-of-sample column. Sample: {cell(sum, "trades")} trades, {cell(sum, "outOfSampleTrades")} out of sample, {cell(sum, "trials")} parameter trial(s).</Explain>
            <DataTable wide caption="Performance statistics" rows={ROWS} rowKey={(r) => r[0]} columns={[{ key: "n", header: "Statistic", wrap: true, render: (r) => r[1] }, ...scopes.map((s) => ({ key: s, header: label(s), render: (r: [string, string, string?]) => <span data-stat={`${s}:${r[0]}`}>{cell(mx[s], r[0], mx[s]?.[r[0]] === null || mx[s]?.[r[0]] === undefined ? "" : r[2] ?? "")}</span> }))]} />
            {folds.length > 0 && <><h3 className="small">Walk-forward folds</h3><DataTable wide caption="Walk-forward folds" rows={folds} rowKey={(k) => k} columns={[{ key: "f", header: "Fold", render: (k) => k.slice(5) }, { key: "tt", header: "Test trades", render: (k) => cell(mx[k], "trades") }, { key: "tn", header: "Test net profit", render: (k) => cell(mx[k], "netProfit") }, { key: "tr", header: "Test mean R", render: (k) => cell(mx[k], "expectancyR") }, { key: "it", header: "Train trades", hideOnMobile: true, render: (k) => cell(mx[`${k}:TRAIN`], "trades") }, { key: "ir", header: "Train mean R", hideOnMobile: true, render: (k) => cell(mx[`${k}:TRAIN`], "expectancyR") }]} /></>}
            {groups.length > 0 && <><h3 className="small">Breakdowns ({cell(sum, "breakdownBasis") === "OUT_OF_SAMPLE" ? "out-of-sample trades" : "all trades: there is no out-of-sample segment"})</h3><DataTable wide caption="Performance breakdowns" rows={groups} rowKey={(k) => k} columns={[{ key: "g", header: "Group", render: (k) => label(k.replace(":", ": ")) }, { key: "t", header: "Trades", render: (k) => cell(mx[k], "trades") }, { key: "w", header: "Win rate", render: (k) => cell(mx[k], "winRate") }, { key: "n", header: "Net profit", render: (k) => cell(mx[k], "netProfit") }, { key: "r", header: "Mean R", hideOnMobile: true, render: (k) => cell(mx[k], "expectancyR") }]} /></>}
            {bench.map((k) => <p key={k} className="small" data-testid="benchmark">Benchmark, buy and hold {k.slice(10)}: {cell(mx[k], "returnPct", "%")} from {cell(mx[k], "firstOpen")} to {cell(mx[k], "lastClose")} ({cell(mx[k], "basis") === "OUT_OF_SAMPLE" ? "out-of-sample bars" : "all bars"}; costs {cell(mx[k], "costs")}).</p>)}
            <h3 className="small">Reproducibility</h3>
            <dl className="kv stack" data-testid="reproducibility">
              <dt>Result checksum</dt><dd><code className="xs">{run.resultChecksum}</code></dd>
              <dt>Code version</dt><dd className="xs" data-testid="code-commit">{run.codeCommit ? <code>{run.codeCommit.slice(0, 12)}</code> : <span className="muted">not recorded (a run from before the code version was kept, or a build with no known commit)</span>}</dd>
              <dt>Reruns of this configuration</dt><dd className="xs" data-testid="reruns">{rerunText(d.data?.reruns ?? [], run.resultChecksum)}</dd><dt>Engine</dt><dd className="xs">{run.engineVersion} · {Object.entries((sum["versions"] ?? {}) as Record<string, unknown>).map(([k, v]) => `${k} ${String(v)}`).join(" · ")}</dd>
              <dt>Configuration hash</dt><dd><code className="xs">{cfg.specSha256}</code></dd><dt>Dataset</dt><dd className="xs">{ds ? <>{ds.datasetKey} {ds.version} · <code>{ds.contentSha256.slice(0, 16)}</code> · <ProvenanceBadge value={ds.provenance} /></> : "no longer listed"}</dd>
              <dt>Started · completed</dt><dd className="xs">{run.startedAt ? formatIst(run.startedAt) : "?"} · {run.completedAt ? formatIst(run.completedAt) : "?"}</dd>
              <dt>Not modelled</dt><dd className="xs">{Array.isArray(sum["notModelled"]) ? (sum["notModelled"] as unknown[]).map(String).join("; ") : "not stated"}</dd>
              <dt>Signals not traded</dt><dd className="xs">{Object.entries((sum["skipped"] ?? {}) as Record<string, unknown>).map(([k, v]) => `${label(k).toLowerCase()}: ${String(v)}`).join("; ") || "none"}</dd>
            </dl>
            <h3 className="small">Export</h3>
            <RunExport id={id} name={cfg.name} detail={d.data} />
            <h3 className="small">Chart</h3>
            <RunChart runId={id} enabled={done} />
            <h3 className="small">Trades</h3>
            <DataRegion state={deriveState({ loading: tr.isLoading, error: tr.error, hasData: !!tr.data, empty: !!tr.data && tr.data.trades.length === 0, privateRoute: true })} what="trades" emptyHint="This run produced no trades." onRetry={() => void tr.refetch()}>
              {tr.data && <><DataTable wide caption="Simulated trades" rows={tr.data.trades} rowKey={(t) => String(t.seq)} columns={[{ key: "s", header: "#", render: (t) => t.seq + 1 }, { key: "g", header: "Segment", hideOnMobile: true, render: (t) => label(t.segment) }, { key: "i", header: "Instrument", render: (t) => `${t.instrument} ${t.side}` }, { key: "e", header: "Entry", render: (t) => <span className="xs">{formatIst(t.entryAt)} @ {t.entryPrice}</span> }, { key: "x", header: "Exit", render: (t) => <span className="xs">{formatIst(t.exitAt)} @ {t.exitPrice} · {label(t.exitReason).toLowerCase()}{t.ambiguous ? " · AMBIGUOUS" : ""}</span> },
                { key: "q", header: "Qty", hideOnMobile: true, render: (t) => t.quantity }, { key: "c", header: "Charges", hideOnMobile: true, render: (t) => t.totalCosts }, { key: "n", header: "Net P&L", render: (t) => t.netPnl }]} />
                {tr.data.nextAfter !== null && <p className="xs muted">Showing the first {tr.data.trades.length} trades of {cell(sum, "trades")}.</p>}</>}
            </DataRegion>
          </>}
        </>}
      </DataRegion>
    </div>
  );
}

const BLANK = { name: "", from: "", to: "", capital: "1000000", sizing: "RISK_PCT", lots: "1", riskPct: "1", maxNotionalPct: "100", slippageBps: "2", spreadBps: "4", targetIndex: "0", maxHoldBars: "", squareOff: "true", allowShort: "true", embargoBars: "0", lotSize: "", tickSize: "", segment: "", termsSource: "",
  feeVersion: "", feeSource: "OPERATOR_FILE", feeRef: "", feeFrom: "", brokerage: "", exchange: "", sebi: "", stamp: "", sttSell: "", sttBuy: "", gst: "", split: "WALK_FORWARD", trainPct: "60", validationPct: "20", testPct: "20", mode: "ROLLING", trainBars: "", testBars: "", folds: "4", grid: "" };
const COMPARE_ROWS: ReadonlyArray<[string, string, string?]> = [["trades", "Trades"], ["winRate", "Win rate (0 to 1)"], ["netProfit", "Net profit after costs"], ["expectancy", "Expectancy per trade"], ["profitFactor", "Profit factor"], ["maxDrawdownPct", "Maximum drawdown", "%"], ["returnOnCapitalPct", "Return on capital", "%"], ["totalCosts", "Total charges"]];
/** Two to four completed runs side by side: the server's statistics for all trades and out of sample, the verdict, and what makes each run reproducible. Values are shown as returned. */
function CompareRuns({ ids, names }: { ids: readonly string[]; names: Record<string, string> }) {
  const qs = useQueries({ queries: ids.map((id) => ({ queryKey: ["quant-run", id], queryFn: () => getSessionRoute<QuantRunDetailT>(`/quant/runs/${id}`), staleTime: 5_000, retry: false })) });
  const ready = qs.every((q) => q.data), err = qs.find((q) => q.error)?.error ?? null;
  type Row = { key: string; title: string; get: (d: QuantRunDetailT) => string };
  const stat = (scope: string, k: string, suffix = ""): ((d: QuantRunDetailT) => string) => (d) => cell((d.metrics as Record<string, M>)[scope], k, suffix);
  const rows: Row[] = [
    ...COMPARE_ROWS.map(([k, t, sfx]) => ({ key: `ALL:${k}`, title: `${t} (all trades)`, get: stat("ALL", k, sfx ?? "") })),
    ...COMPARE_ROWS.map(([k, t, sfx]) => ({ key: `OOS:${k}`, title: `${t} (out of sample)`, get: stat("OUT_OF_SAMPLE", k, sfx ?? "") })),
    { key: "verdict", title: "Validation verdict", get: (d) => (d.report ? label(d.report.verdict) : "no report") },
    { key: "config", title: "Configuration hash", get: (d) => d.config.specSha256.slice(0, 16) }, { key: "dataset", title: "Dataset", get: (d) => d.config.datasetId.slice(0, 8) },
    { key: "checksum", title: "Result checksum", get: (d) => (d.run.resultChecksum ?? "none").slice(0, 16) }, { key: "engine", title: "Engine", get: (d) => d.run.engineVersion ?? "?" }, { key: "commit", title: "Code version", get: (d) => (d.run.codeCommit ? d.run.codeCommit.slice(0, 12) : "not recorded") },
  ];
  return (
    <div className="grid" data-testid="run-compare">
      <h3 className="small">Comparison</h3>
      <p className="xs muted">Runs on different data, periods or charges are not like for like: compare the configuration and dataset rows first. A run with fewer out-of-sample trades says less.</p>
      <DataRegion state={deriveState({ loading: !ready && !err, error: err, hasData: ready, empty: false, privateRoute: true })} what="the runs to compare" onRetry={() => { for (const q of qs) void q.refetch(); }}>
        {ready && <DataTable wide caption="Run comparison" rows={rows} rowKey={(r) => r.key} columns={[{ key: "t", header: "Statistic", wrap: true, render: (r) => r.title }, ...ids.map((id, i) => ({ key: id, header: names[id] ?? `Run ${i + 1}`, render: (r: Row) => <span data-cmp={`${i}:${r.key}`}>{r.get(qs[i]?.data as QuantRunDetailT)}</span> }))]} />}
      </DataRegion>
    </div>
  );
}

/** GR-10: what the other completed runs of the same configuration say about this result. A different checksum on the SAME code version is a reproducibility failure and is said so. */
export function rerunText(reruns: ReadonlyArray<{ runId: string; codeCommit: string | null; resultChecksum: string | null; sameResult: boolean | null }>, mine: string | null): string {
  if (!mine) return "no result yet";
  if (reruns.length === 0) return "none yet: run the same configuration again to check that it gives the same result";
  const same = reruns.filter((r) => r.sameResult === true), diff = reruns.filter((r) => r.sameResult === false);
  if (diff.length === 0) return `${same.length} other run(s), all with the same result checksum`;
  return `${diff.length} of ${reruns.length} other run(s) gave a DIFFERENT result: ${diff.map((r) => `run ${r.runId.slice(0, 8)} on code ${r.codeCommit ? r.codeCommit.slice(0, 12) : "not recorded"}`).join("; ")}`;
}
export function BacktestStudio({ datasets, strategies }: { datasets: QuantDatasetT[]; strategies: QuantStrategyT[] }) {
  const [cmp, setCmp] = useState<string[]>([]);
  const runs = useQuantRuns(), queue = useQueueRun(), [f, setF] = useState(BLANK), [strategyId, setStrategyId] = useState(""), [versionId, setVersionId] = useState(""), [datasetId, setDatasetId] = useState(""), [picked, setPicked] = useState<string[]>([]), [sel, setSel] = useState<string | null>(null), [gridError, setGridError] = useState<string | null>(null);
  const strat = useQuantStrategy(strategyId || null), versions = strat.data?.versions ?? [], ds = datasets.find((d) => d.id === datasetId), series = ds?.series ?? [], set = (k: keyof typeof BLANK) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const chosen = series.filter((s) => picked.includes(`${s.instrument}|${s.intervalSeconds}`)), interval = chosen[0]?.intervalSeconds, mixed = chosen.some((s) => s.intervalSeconds !== interval), list = runs.data?.runs ?? [];
  const need = [f.name, f.from, f.to, f.capital, f.lotSize, f.tickSize, f.segment, f.termsSource, f.feeVersion, f.feeFrom, f.brokerage, f.exchange, f.sebi, f.stamp, f.sttSell, f.sttBuy, f.gst], ready = !!versionId && !!ds && chosen.length > 0 && !mixed && need.every((v) => v.trim() !== "") && (f.split !== "WALK_FORWARD" || (f.trainBars !== "" && f.testBars !== ""));
  const submit = () => {
    if (!ready || interval === undefined) return; setGridError(null);
    let grid: Array<Record<string, number>> = [];
    if (f.grid.trim() !== "") { try { const g: unknown = JSON.parse(f.grid); if (!Array.isArray(g) || !g.every((x) => typeof x === "object" && x !== null && !Array.isArray(x) && Object.values(x as object).every((v) => typeof v === "number"))) throw new Error("shape"); grid = g as Array<Record<string, number>>; } catch { setGridError("Parameter sets must be a JSON list of objects with numeric values, for example [{\"fast\": 5, \"slow\": 20}, {\"fast\": 10, \"slow\": 30}]."); return; } }
    const spec: QuantSpecT = {
      instruments: chosen.map((s) => s.instrument), intervalSeconds: interval as QuantSpecT["intervalSeconds"], from: f.from, to: f.to, capital: f.capital.trim(),
      sizing: f.sizing === "FIXED_LOTS" ? { kind: "FIXED_LOTS", lots: Number(f.lots) } : { kind: "RISK_PCT", riskPct: f.riskPct.trim(), maxNotionalPct: f.maxNotionalPct.trim() },
      execution: { slippageBps: Number(f.slippageBps), spreadBps: Number(f.spreadBps), targetIndex: Number(f.targetIndex), maxHoldBars: f.maxHoldBars.trim() === "" ? null : Number(f.maxHoldBars), squareOffIntraday: f.squareOff === "true", allowShort: f.allowShort === "true", embargoBars: Number(f.embargoBars) },
      terms: Object.fromEntries(chosen.map((s) => [s.instrument, { lotSize: Number(f.lotSize), tickSize: f.tickSize.trim(), segment: f.segment.trim(), source: f.termsSource.trim() }])),
      fees: [{ feeVersion: f.feeVersion.trim(), sourceKind: f.feeSource as "OFFICIAL" | "OPERATOR_FILE" | "FIXTURE", sourceRef: f.feeRef.trim() === "" ? null : f.feeRef.trim(), effectiveFrom: `${f.feeFrom}T00:00:00Z`, effectiveTo: null, segment: f.segment.trim(), brokerage: { kind: "FLAT", perOrder: f.brokerage.trim() }, exchangeChargePct: f.exchange.trim(), sebiPct: f.sebi.trim(), stampDutyBuyPct: f.stamp.trim(), sttSellPct: f.sttSell.trim(), sttBuyPct: f.sttBuy.trim(), gstPctOnServices: f.gst.trim(), otherPerOrder: "0" }],
      split: f.split === "NONE" ? { kind: "NONE" } : f.split === "HOLDOUT" ? { kind: "HOLDOUT", trainPct: Number(f.trainPct), validationPct: Number(f.validationPct), testPct: Number(f.testPct) } : { kind: "WALK_FORWARD", mode: f.mode as "ROLLING" | "ANCHORED", trainBars: Number(f.trainBars), testBars: Number(f.testBars), folds: Number(f.folds) },
      parameterGrid: grid, seed: null,
    };
    queue.mutate({ strategyVersionId: versionId, datasetId, name: f.name.trim(), spec }, { onSuccess: (r) => setSel(r.run.id) });
  };
  const sel_ = (id: string, lbl: string, value: string, onChange: (e: { target: { value: string } }) => void, options: Array<[string, string]>, hint?: string) => <div className="field"><label htmlFor={id}>{lbl}</label><select id={id} className="input" value={value} onChange={onChange}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>{hint && <div className="xs muted">{hint}</div>}</div>;
  return (
    <RSection n={4} icon="pulse" className="page-block" id="ql-b" title="Backtesting studio">
      <Explain className="small">A backtest replays one strategy version over one dataset version. A signal on one bar is filled at the next bar&apos;s open; charges, slippage and spread are applied to every trade; parameters are chosen on training data only. The same inputs always give the same result and checksum.</Explain>
      {datasets.length === 0 || strategies.length === 0 ? <Banner tone="info" label="FIRST"><span data-testid="studio-empty">You need a dataset and a strategy with at least one version before a backtest can be queued.</span></Banner> : (
        <form className="grid" onSubmit={(e) => { e.preventDefault(); submit(); }} aria-label="Backtest configuration">
          <fieldset className="grid"><legend className="small"><b>What to test</b></legend>
            <Field id="bt-name" label="Name of this run" value={f.name} maxLength={80} onChange={set("name")} />
            {sel_("bt-strategy", "Strategy", strategyId, (e) => { setStrategyId(e.target.value); setVersionId(""); }, [["", "Choose…"], ...strategies.filter((s) => s.currentVersion > 0 && s.state !== "RETIRED").map((s): [string, string] => [s.id, `${s.name} (${label(s.state).toLowerCase()})`])])}
            {sel_("bt-version", "Version", versionId, (e) => setVersionId(e.target.value), [["", strategyId ? "Choose…" : "Choose a strategy first"], ...versions.map((v): [string, string] => [v.id, `v${v.version} · ${label(v.family)} · ${Object.entries(v.definition.parameters).map(([k, x]) => `${k} ${x}`).join(", ")}`])])}
            {sel_("bt-dataset", "Dataset version", datasetId, (e) => { setDatasetId(e.target.value); setPicked([]); }, [["", "Choose…"], ...datasets.map((d): [string, string] => [d.id, `${d.datasetKey} ${d.version} · ${d.provenance}${d.quality === "WARNINGS" ? " · warnings" : ""}`])], ds ? PROVENANCE_TEXT[ds.provenance] : undefined)}
            {ds && <fieldset className="field"><legend>Instruments (one timeframe)</legend>{series.map((s) => { const k = `${s.instrument}|${s.intervalSeconds}`; return <label key={k} className="small cluster nowrap"><input type="checkbox" checked={picked.includes(k)} onChange={() => setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]))} />{s.instrument} · {timeframe(s.intervalSeconds)} · {s.bars} bars</label>; })}{mixed && <p className="xs" role="alert">Choose instruments of one timeframe.</p>}</fieldset>}
            <Field id="bt-from" type="date" label="From" value={f.from} onChange={set("from")} /><Field id="bt-to" type="date" label="To" value={f.to} onChange={set("to")} />
          </fieldset>
          <fieldset className="grid"><legend className="small"><b>Capital, size and contract terms</b></legend>
            <Field id="bt-capital" label="Capital (constant; no compounding)" inputMode="decimal" value={f.capital} onChange={set("capital")} />
            {sel_("bt-sizing", "Position size", f.sizing, set("sizing"), [["RISK_PCT", "Risk a percentage of capital to the stop"], ["FIXED_LOTS", "Fixed number of lots"]])}
            {f.sizing === "FIXED_LOTS" ? <Field id="bt-lots" label="Lots per trade" inputMode="numeric" value={f.lots} onChange={set("lots")} /> : <><Field id="bt-risk" label="Risk per trade (% of capital)" inputMode="decimal" value={f.riskPct} onChange={set("riskPct")} /><Field id="bt-notional" label="Largest position (% of capital, notional)" inputMode="decimal" value={f.maxNotionalPct} onChange={set("maxNotionalPct")} /></>}
            <Field id="bt-lot" label="Lot size (units)" inputMode="numeric" value={f.lotSize} onChange={set("lotSize")} /><Field id="bt-tick" label="Tick size" inputMode="decimal" value={f.tickSize} onChange={set("tickSize")} />
            <Field id="bt-segment" label="Segment code (links the instrument to its fee schedule, for example EQUITY_INTRADAY)" value={f.segment} maxLength={31} onChange={set("segment")} /><Field id="bt-terms-source" label="Source of the lot and tick size" value={f.termsSource} maxLength={200} onChange={set("termsSource")} />
          </fieldset>
          <fieldset className="grid"><legend className="small"><b>Execution assumptions</b></legend>
            <Field id="bt-slip" label="Slippage (basis points, against you, on market-style fills)" inputMode="decimal" value={f.slippageBps} onChange={set("slippageBps")} /><Field id="bt-spread" label="Quoted spread (basis points; half is paid per market-style fill)" inputMode="decimal" value={f.spreadBps} onChange={set("spreadBps")} />
            {sel_("bt-target", "Exit at", f.targetIndex, set("targetIndex"), [["0", "the first target"], ["1", "the second target"], ["2", "the third target"]], "Partial exits are not modelled.")}
            <Field id="bt-hold" label="Time exit after this many bars (empty = none)" inputMode="numeric" value={f.maxHoldBars} onChange={set("maxHoldBars")} />
            {sel_("bt-square", "Intraday square-off at the session's last bar", f.squareOff, set("squareOff"), [["true", "Yes"], ["false", "No"]])}{sel_("bt-short", "Short trades", f.allowShort, set("allowShort"), [["true", "Allowed"], ["false", "Not allowed"]])}
            <Field id="bt-embargo" label="Embargo: bars at the start of each segment with no new trade" inputMode="numeric" value={f.embargoBars} onChange={set("embargoBars")} />
          </fieldset>
          <fieldset className="grid"><legend className="small"><b>Charges (entered with their source; never guessed)</b></legend>
            <Field id="bt-fee-version" label="Fee schedule name / version" value={f.feeVersion} maxLength={60} onChange={set("feeVersion")} />
            {sel_("bt-fee-source", "Where the rates come from", f.feeSource, set("feeSource"), [["OFFICIAL", "An official publication (give the reference)"], ["OPERATOR_FILE", "My own record"], ["FIXTURE", "Test values (not real rates)"]])}
            <Field id="bt-fee-ref" label="Reference (required for an official source)" value={f.feeRef} maxLength={300} onChange={set("feeRef")} /><Field id="bt-fee-from" type="date" label="Rates effective from (must cover the tested dates)" value={f.feeFrom} onChange={set("feeFrom")} />
            <Field id="bt-brokerage" label="Brokerage per order (currency)" inputMode="decimal" value={f.brokerage} onChange={set("brokerage")} /><Field id="bt-exchange" label="Exchange transaction charge (% of turnover)" inputMode="decimal" value={f.exchange} onChange={set("exchange")} />
            <Field id="bt-sebi" label="SEBI charge (% of turnover)" inputMode="decimal" value={f.sebi} onChange={set("sebi")} /><Field id="bt-stamp" label="Stamp duty on buys (% of turnover)" inputMode="decimal" value={f.stamp} onChange={set("stamp")} />
            <Field id="bt-stt-sell" label="STT on sells (% of turnover)" inputMode="decimal" value={f.sttSell} onChange={set("sttSell")} /><Field id="bt-stt-buy" label="STT on buys (% of turnover)" inputMode="decimal" value={f.sttBuy} onChange={set("sttBuy")} /><Field id="bt-gst" label="GST on brokerage and exchange charges (%)" inputMode="decimal" value={f.gst} onChange={set("gst")} />
          </fieldset>
          <fieldset className="grid"><legend className="small"><b>Validation design</b></legend>
            {sel_("bt-split", "Split (always chronological; never shuffled)", f.split, set("split"), [["WALK_FORWARD", "Walk-forward (needed for validation)"], ["HOLDOUT", "Train / validation / test holdout"], ["NONE", "None (in-sample only: cannot validate)"]])}
            {f.split === "HOLDOUT" && <><Field id="bt-train-pct" label="Train %" inputMode="numeric" value={f.trainPct} onChange={set("trainPct")} /><Field id="bt-val-pct" label="Validation %" inputMode="numeric" value={f.validationPct} onChange={set("validationPct")} /><Field id="bt-test-pct" label="Test %" inputMode="numeric" value={f.testPct} onChange={set("testPct")} /></>}
            {f.split === "WALK_FORWARD" && <>{sel_("bt-mode", "Training window", f.mode, set("mode"), [["ROLLING", "Rolling (fixed length)"], ["ANCHORED", "Anchored (grows from the start)"]])}<Field id="bt-train-bars" label="Training bars per fold" inputMode="numeric" value={f.trainBars} onChange={set("trainBars")} /><Field id="bt-test-bars" label="Test bars per fold" inputMode="numeric" value={f.testBars} onChange={set("testBars")} /><Field id="bt-folds" label="Folds" inputMode="numeric" value={f.folds} onChange={set("folds")} /></>}
            <div className="field"><label htmlFor="bt-grid">Parameter sets to compare (optional JSON list; chosen on training data only, and counted as trials)</label><textarea id="bt-grid" className="input" rows={2} value={f.grid} onChange={set("grid")} spellCheck={false} /></div>
            {gridError && <p className="xs" role="alert">{gridError}</p>}
          </fieldset>
          <div><Button type="submit" variant="primary" disabled={queue.isPending || !ready} aria-busy={queue.isPending}>{queue.isPending ? "Queueing…" : "Queue backtest"}</Button>{!ready && <span className="xs muted"> Fill every field above: an assumption left blank is not assumed.</span>}</div>
          {queue.isError && <ErrorNote e={queue.error} />}
        </form>
      )}
      <h3 className="small">Runs</h3>
      <DataRegion state={deriveState({ loading: runs.isLoading, error: runs.error, hasData: !!runs.data, empty: list.length === 0, privateRoute: true })} what="runs" emptyHint="No backtest has been queued yet." onRetry={() => void runs.refetch()}>
        <DataTable wide caption="Backtest runs" rows={list} rowKey={(r) => r.id} columns={[
          { key: "n", header: "Run", wrap: true, render: (r) => <b>{r.configName}</b> }, { key: "s", header: "Status", render: (r) => <><span className={`badge ${RUN_CLS[r.status] ?? "b-neutral"}`}>{label(r.status)}</span>{r.status === "RUNNING" ? <span className="xs muted"> {r.progress}%</span> : null}</> },
          { key: "q", header: "Queued", hideOnMobile: true, render: (r) => <span className="xs">{formatIst(r.queuedAt)}</span> }, { key: "t", header: "Trades", hideOnMobile: true, render: (r) => (r.status === "COMPLETED" ? cell(r.summary as M, "trades") : <span className="muted">not available</span>) },
          { key: "p", header: "Net profit", hideOnMobile: true, render: (r) => (r.status === "COMPLETED" ? cell(r.summary as M, "netProfit") : <span className="muted">not available</span>) },
          { key: "c", header: "Compare", render: (r) => (r.status === "COMPLETED" ? <input type="checkbox" aria-label={`Compare ${r.configName}`} checked={cmp.includes(r.id)} disabled={!cmp.includes(r.id) && cmp.length >= 4} onChange={() => setCmp((c) => (c.includes(r.id) ? c.filter((x) => x !== r.id) : [...c, r.id]))} /> : <span className="muted xs">not finished</span>) },
          { key: "o", header: "Report", render: (r) => <Button onClick={() => setSel(sel === r.id ? null : r.id)} aria-label={`${sel === r.id ? "Close" : "Open"} report ${r.configName}`} aria-expanded={sel === r.id}>{sel === r.id ? "Close" : "Open"}</Button> },
        ]} />
      </DataRegion>
      {cmp.length === 1 && <p className="xs muted" role="status">Choose at least one more completed run to compare.</p>}
      {cmp.length >= 2 && <CompareRuns ids={cmp} names={Object.fromEntries(list.map((r) => [r.id, r.configName]))} />}
      {sel && <RunReport key={sel} id={sel} datasets={datasets} />}
    </RSection>
  );
}
