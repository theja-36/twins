"use client";
import { FilterTabs, Note, RSection, RefSplit, ReviewPanel, StatusPill } from "@/ui/reference";
import { Meter, StepTrack } from "@/ui/workstation";
/**
 * R5 TELEGRAM INTELLIGENCE: a user's own channel history, reconstructed and replayed. The history is uploaded by its owner with a statement of their right to use it; the backend reconstructs
 * original signals and their updates, and a replay scores each one against a dataset through the same queue, engine and validation as every backtest.
 * Everything shown is what the backend returned. A signal that cannot be scored honestly is shown as UNVERIFIABLE with its reason; a channel's own "target hit" is shown as a claim, never as a result.
 *
 * Phase 4.1 content rebuild: the import is a staged form (the file, what it is, your right to use it) beside the histories, with the account's usage as meters; an opened history is a
 * full-width workspace in the order the work happens: where it stands (reconstructed, reviewed, replayed), the reconstruction, the messages by state with their counts, the review queue,
 * the replay and its results.
 */
import { useState } from "react";
import { useQuantDatasets, useQuantRun } from "@/api/quantHooks";
import { useDataCentre, useImportSignalSet, useQueueReplay, useReviewSignal, useRunOutcomes, useRunSensitivity, useSignalReviews, useSignalSet, useSignalSets, useSignals } from "@/api/quantIntelHooks";
import type { QuantSpecT } from "@/api/quantTypes";
import type { SignalReviewQueueT, SignalSetT, SignalT } from "@/api/quantIntelTypes";
import { deriveState } from "@/state/dataState";
import { formatDecimal, formatIst } from "@/lib/format";
import { Banner, Button, Field, PageHead, Stat } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { Facts, KeyFigures } from "@/ui/workstation";
import { LoadedAt, label } from "@/components/desk/parts";
import { ErrorNote, ProvenanceBadge, timeframe } from "./parts";
import { Code, Hash, QuantNav, ResearchOnly, fixed, pct, useFileText } from "./QuantNav";
import { Explain } from "@/ui/primitives";
import { WaError, whatsappToStructured } from "@/lib/whatsappExport";

const WA_TEXT: Record<WaError["code"], string> = { NO_MESSAGES: "No message was found in that file. Is it a WhatsApp chat export?", DATE_ORDER: "A date in the export does not fit the date order you chose. Choose the other order.", BAD_DATE: "The export contains a date or time that does not exist, so nothing was read.", TOO_MANY_MESSAGES: "The export has more messages than one import accepts (20,000)." };

const stat = (s: SignalSetT, k: string): string => { const v = s.stats[k]; return typeof v === "number" ? String(v) : "0"; };
const FILTERS = [{ id: "all", title: "All messages", relation: undefined, state: undefined }, { id: "originals", title: "Original signals", relation: "ORIGINAL", state: undefined }, { id: "review", title: "Needs review", relation: undefined, state: "NEEDS_REVIEW" }, { id: "duplicates", title: "Duplicates", relation: undefined, state: "DUPLICATE" }, { id: "noise", title: "Not signals", relation: undefined, state: "NOT_A_SIGNAL" }] as const;

function parsed(m: SignalT): string {
  const r = m.record as Record<string, unknown>;
  if (r["kind"] === "ORIGINAL") {
    const entry = r["entry"] as { type?: string; price?: number; low?: number; high?: number } | null, targets = (r["targets"] as number[] | undefined) ?? [], missing = (r["missing"] as string[] | undefined) ?? [];
    const inst = [r["underlying"], r["strike"], r["optionType"], r["expiryDate"]].filter((x) => x !== null && x !== undefined).join(" ");
    const e = !entry ? "entry not stated" : entry.type === "market" ? "entry at market" : entry.type === "range" ? `entry ${entry.low} to ${entry.high}` : `entry ${entry.type} ${entry.price}`;
    return `${String(r["side"] ?? "?")} ${inst || "instrument not stated"} · ${e} · stop ${r["stopLoss"] ?? "not stated"} · targets ${targets.length ? targets.join(", ") : "not stated"}${missing.length ? ` · missing: ${missing.join(", ")}` : ""}`;
  }
  if (r["kind"] === "FOLLOW_UP") { const link = r["link"] as { rootRef?: string; method?: string } | null, value = JSON.stringify(r["value"] ?? {}); return `${value === "{}" ? "no value" : value} · ${link ? `linked to ${link.rootRef} (${link.method === "REPLY" ? "a reply" : "the only open signal"})` : `not linked: ${label(String(r["note"] ?? "unknown")).toLowerCase()}`}`; }
  return label(String(r["note"] ?? "")).toLowerCase();
}

function ImportForm() {
  const imp = useImportSignalSet(), file = useFileText();
  const [f, setF] = useState({ name: "", sourceLabel: "", sourceKind: "TELEGRAM_EXPORT", provenance: "REAL", defaultMarket: "NSE", permissionNote: "", waOrder: "DAY_FIRST", waZone: "IST" }), [content, setContent] = useState<{ name: string; json: unknown; note?: string } | null>(null), [msg, setMsg] = useState<string | null>(null), [waError, setWaError] = useState<string | null>(null);
  const wa = f.sourceKind === "WHATSAPP_TEXT";
  /** A WhatsApp export is converted HERE (sender names and numbers dropped) and sent as a structured history; the server never sees the raw export. */
  const readWa = (name: string, text: string, order: string, zone: string): void => {
    setWaError(null);
    try { const r = whatsappToStructured(text, { dayFirst: order === "DAY_FIRST", zone: zone === "UTC" ? "UTC" : "IST" }); setContent({ name, json: { format: r.format, messages: r.messages }, note: `${r.messages.length} messages read; ${r.skipped.media} media, ${r.skipped.deleted} deleted and ${r.skipped.system} system lines skipped; ${r.edited} marked edited (edit times are not in the export). Sender names were removed.` }); }
    catch (e) { setContent(null); setWaError(e instanceof WaError ? WA_TEXT[e.code] : "That export could not be read."); }
  };
  const [waRaw, setWaRaw] = useState<{ name: string; text: string } | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const ready = f.name.trim() !== "" && f.sourceLabel.trim() !== "" && f.permissionNote.trim().length >= 10 && content !== null;
  return (
    <form className="grid" onSubmit={(e) => { e.preventDefault(); if (!ready || !content) return; setMsg(null);
      imp.mutate({ set: { name: f.name.trim(), sourceLabel: f.sourceLabel.trim(), sourceKind: wa ? "STRUCTURED" : f.sourceKind, provenance: f.provenance, defaultMarket: f.defaultMarket === "" ? null : f.defaultMarket, permissionNote: f.permissionNote.trim(), content: content.json } },
        { onSuccess: (r) => { setMsg(r.created ? `Imported "${r.set.name}": ${r.set.messageCount} messages, ${stat(r.set, "originals")} original signals.` : `"${r.set.name}" is already stored with identical content.`); setContent(null); } }); }}>
      <Explain className="xs muted">Use Telegram Desktop: open the channel, Export chat history, format JSON, without media. Only message ids, times, reply links and text are sent: sender names and ids in the file are dropped before upload. A history is stored once and never edited.</Explain>
      <fieldset className="grid stage"><legend><span className="stage-n" aria-hidden="true">1</span>The file</legend>
      <div className="field"><label htmlFor="ti-kind">File type</label><select id="ti-kind" className="input" value={f.sourceKind} onChange={set("sourceKind")}><option value="TELEGRAM_EXPORT">Telegram Desktop export (result.json)</option><option value="STRUCTURED">Structured file (twins-signals-v1)</option><option value="WHATSAPP_TEXT">WhatsApp chat export (.txt, without media)</option></select></div>
      {wa && <>
        <div className="field"><label htmlFor="ti-wa-order">Date order in the export</label><select id="ti-wa-order" className="input" value={f.waOrder} onChange={(e) => { set("waOrder")(e); if (waRaw) readWa(waRaw.name, waRaw.text, e.target.value, f.waZone); }}><option value="DAY_FIRST">Day first (19/11/2026)</option><option value="MONTH_FIRST">Month first (11/19/2026)</option></select></div>
        <div className="field"><label htmlFor="ti-wa-zone">Time zone of the phone that exported it</label><select id="ti-wa-zone" className="input" value={f.waZone} onChange={(e) => { set("waZone")(e); if (waRaw) readWa(waRaw.name, waRaw.text, f.waOrder, e.target.value); }}><option value="IST">India (IST)</option><option value="UTC">UTC</option></select></div>
        <p className="xs muted">WhatsApp has no official way to read a group or channel. On your phone: open the chat, More, Export chat, Without media. The file is converted in this browser: sender names and numbers are removed before anything is sent.</p>
      </>}
      <div className="field"><label htmlFor="ti-file">{wa ? "History file (text)" : "History file (JSON)"}</label><input id="ti-file" className="input" type="file" accept={wa ? "text/plain,.txt" : "application/json,.json"} disabled={imp.isPending} onChange={(e) => { const chosen = e.target.files?.[0];
        void file.read(chosen, { json: !wa, maxBytes: 11_000_000 }).then((r) => { if (!r || !chosen) { setContent(null); return; } if (wa) { setWaRaw({ name: chosen.name, text: r.text }); readWa(chosen.name, r.text, f.waOrder, f.waZone); } else setContent({ name: chosen.name, json: r.json }); }); }} />
        {content && <div className="xs muted" data-testid="ti-file-ready">Ready: {content.name}{content.note ? ` · ${content.note}` : ""}</div>}
        {waError && <Banner tone="info" label="REFUSED"><span role="alert">{waError}</span></Banner>}</div>
      </fieldset>
      <fieldset className="grid stage"><legend><span className="stage-n" aria-hidden="true">2</span>What it is</legend>
      <Field id="ti-name" label="Name for this history" value={f.name} maxLength={80} onChange={set("name")} />
      <Field id="ti-label" label="Channel or source it came from" value={f.sourceLabel} maxLength={120} onChange={set("sourceLabel")} />
      <div className="field"><label htmlFor="ti-prov">What the messages are</label><select id="ti-prov" className="input" value={f.provenance} onChange={set("provenance")}><option value="REAL">Real messages from the channel</option><option value="FIXTURE">Fixture (test content, not a real channel)</option><option value="SIMULATED">Simulated</option></select></div>
      <div className="field"><label htmlFor="ti-market">Exchange to assume when a message names none</label><select id="ti-market" className="input" value={f.defaultMarket} onChange={set("defaultMarket")}><option value="NSE">NSE</option><option value="BSE">BSE</option><option value="">Assume none (such signals stay incomplete)</option></select></div>
      </fieldset>
      <fieldset className="grid stage"><legend><span className="stage-n" aria-hidden="true">3</span>Your right to use it</legend>
      <div className="field"><label htmlFor="ti-note">Your right to use this history (required)</label><textarea id="ti-note" className="input" rows={2} maxLength={400} value={f.permissionNote} onChange={set("permissionNote")} /><div className="xs muted">For example: my own channel, or a channel whose owner allowed me to analyse its history. It is stored with the history. Your history is never used for another user.</div></div>
      </fieldset>
      <div><Button type="submit" variant="primary" disabled={!ready || imp.isPending}>Import and reconstruct</Button></div>
      {imp.isPending && <p role="status" className="small">Reconstructing the history…</p>}
      {msg && <p role="status" className="small" data-testid="ti-done"><b>{msg}</b></p>}
      {file.error && <Banner tone="info" label="REFUSED"><span role="alert">{file.error}</span></Banner>}
      {imp.isError && <ErrorNote e={imp.error} />}
    </form>
  );
}

function ReplayForm({ set }: { set: SignalSetT }) {
  const ds = useQuantDatasets(), dc = useDataCentre(), queue = useQueueReplay();
  const [datasetId, setDatasetId] = useState(""), [picked, setPicked] = useState<string[]>([]), [f, setF] = useState({ name: "", capital: "1000000", lots: "1", slippageBps: "2", spreadBps: "4", maxHoldBars: "", squareOff: "true", allowShort: "false", entryValidBars: "12", minConfidence: "0.6" }), [msg, setMsg] = useState<string | null>(null);
  const setK = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const dataset = (ds.data?.datasets ?? []).find((d) => d.id === datasetId), series = dataset?.series ?? [], chosen = series.filter((s) => picked.includes(`${s.instrument}|${s.intervalSeconds}`));
  const intervals = [...new Set(chosen.map((s) => s.intervalSeconds))], terms = dc.data?.instruments ?? [], fees = dc.data?.fees ?? [];
  // contract terms and charges come ONLY from what is saved in the data centre: none is typed here and none is assumed
  const termOf = (instrument: string) => terms.filter((t) => t.instrument === instrument).sort((a, b) => Number(b.mine) - Number(a.mine) || b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  const missingTerms = chosen.filter((s) => !termOf(s.instrument)).map((s) => s.instrument), segments = [...new Set(chosen.map((s) => termOf(s.instrument)?.segment).filter((x): x is string => !!x))], missingFees = segments.filter((g) => !fees.some((x) => x.segment === g));
  const first = chosen.map((s) => s.first).filter((x): x is string => !!x).sort()[0], last = chosen.map((s) => s.last).filter((x): x is string => !!x).sort().at(-1);
  const ready = f.name.trim() !== "" && chosen.length > 0 && intervals.length === 1 && missingTerms.length === 0 && missingFees.length === 0 && !!first && !!last;
  const submit = () => {
    if (!ready || !first || !last) return; setMsg(null);
    const spec: QuantSpecT = { instruments: chosen.map((s) => s.instrument), intervalSeconds: intervals[0] as QuantSpecT["intervalSeconds"], from: first.slice(0, 10), to: last.slice(0, 10), capital: f.capital.trim(), sizing: { kind: "FIXED_LOTS", lots: Number(f.lots) },
      execution: { slippageBps: Number(f.slippageBps), spreadBps: Number(f.spreadBps), targetIndex: 0, maxHoldBars: f.maxHoldBars.trim() === "" ? null : Number(f.maxHoldBars), squareOffIntraday: f.squareOff === "true", allowShort: f.allowShort === "true", embargoBars: 0 },
      terms: Object.fromEntries(chosen.flatMap((s) => { const t = termOf(s.instrument); return t ? [[s.instrument, { lotSize: t.lotSize, tickSize: t.tickSize, segment: t.segment, source: t.source.slice(0, 200) }] as const] : []; })), // only saved terms: `ready` already requires one for every instrument
      fees: fees.filter((x) => segments.includes(x.segment)).map((x) => x.schedule) as unknown as QuantSpecT["fees"], split: { kind: "NONE" }, parameterGrid: [], seed: null };
    queue.mutate({ id: set.id, datasetId, name: f.name.trim(), spec, parameters: { entryValidBars: Number(f.entryValidBars), minConfidence: Number(f.minConfidence) } }, { onSuccess: () => { setMsg("Replay queued. It runs in the background; this page follows it."); setF((x) => ({ ...x, name: "" })); } });
  };
  return (
    <form className="grid" onSubmit={(e) => { e.preventDefault(); submit(); }} data-testid="replay-form">
      <Explain className="xs muted">Each signal is scored only on bars that open after its own message. Entry, stop and targets are the signal&apos;s own; nothing is fitted. Lot size, tick size and charges are taken from the Historical Data Centre: save them there first.</Explain>
      <Field id="rp-name" label="Name for this replay" value={f.name} maxLength={80} onChange={setK("name")} />
      <div className="field"><label htmlFor="rp-ds">Dataset</label><select id="rp-ds" className="input" value={datasetId} onChange={(e) => { setDatasetId(e.target.value); setPicked([]); }}><option value="">Choose…</option>{(ds.data?.datasets ?? []).map((d) => <option key={d.id} value={d.id}>{d.datasetKey} {d.version} ({d.provenance})</option>)}</select></div>
      {dataset && <fieldset className="grid"><legend className="small"><b>Instruments to score</b></legend>{series.map((s) => { const k = `${s.instrument}|${s.intervalSeconds}`; return <label key={k} className="small"><input type="checkbox" checked={picked.includes(k)} onChange={(e) => setPicked((x) => (e.target.checked ? [...x, k] : x.filter((y) => y !== k)))} /> {s.instrument} · {timeframe(s.intervalSeconds)} · {s.bars} bars</label>; })}</fieldset>}
      {intervals.length > 1 && <Banner tone="info" label="CHECK"><span role="alert">Choose instruments of one timeframe.</span></Banner>}
      {missingTerms.length > 0 && <Banner tone="info" label="NEEDED"><span role="alert" data-testid="rp-missing-terms">No lot and tick size is saved for {missingTerms.join(", ")}. Add them in the Historical Data Centre: they are never assumed.</span></Banner>}
      {missingFees.length > 0 && <Banner tone="info" label="NEEDED"><span role="alert" data-testid="rp-missing-fees">No fee schedule is saved for segment {missingFees.join(", ")}. Add one in the Historical Data Centre: charges are never assumed.</span></Banner>}
      <Field id="rp-capital" label="Capital" inputMode="decimal" value={f.capital} onChange={setK("capital")} /><Field id="rp-lots" label="Lots per signal" inputMode="numeric" value={f.lots} onChange={setK("lots")} />
      <Field id="rp-slip" label="Slippage (basis points)" inputMode="decimal" value={f.slippageBps} onChange={setK("slippageBps")} /><Field id="rp-spread" label="Spread (basis points)" inputMode="decimal" value={f.spreadBps} onChange={setK("spreadBps")} />
      <Field id="rp-valid" label="Entry stays valid for (bars)" inputMode="numeric" value={f.entryValidBars} onChange={setK("entryValidBars")} /><Field id="rp-conf" label="Least reconstruction confidence scored (0 to 1)" inputMode="decimal" value={f.minConfidence} onChange={setK("minConfidence")} />
      <Field id="rp-hold" label="Close after this many bars (blank: no time exit)" inputMode="numeric" value={f.maxHoldBars} onChange={setK("maxHoldBars")} />
      <div className="field"><label htmlFor="rp-sq">Close at the end of each session (intraday data)</label><select id="rp-sq" className="input" value={f.squareOff} onChange={setK("squareOff")}><option value="true">Yes</option><option value="false">No</option></select></div>
      <div className="field"><label htmlFor="rp-short">Score sell signals</label><select id="rp-short" className="input" value={f.allowShort} onChange={setK("allowShort")}><option value="false">No (they are shown as not scored)</option><option value="true">Yes</option></select></div>
      <div><Button type="submit" variant="primary" disabled={!ready || queue.isPending}>Queue replay</Button></div>
      {msg && <p role="status" className="small" data-testid="rp-done"><b>{msg}</b></p>}
      {queue.isError && <ErrorNote e={queue.error} />}
    </form>
  );
}

/** SV-07 (step 23) and OL-06 (step 38): the source's own plan, TWINS's fixed paper management and (with an approved management policy) TWINS's adaptive management, on the same cases, costs, fills, sizing and horizon. Read field by field from the stored summary; a run made before step 23 has none, one before step 38 has no adaptive side. */
type PolicySideV = { cases: number; trades: number; wins: number; winRate: number | null; ambiguous: number; netPnl: string; meanR: number | null };
const isSide = (x: unknown): x is PolicySideV => !!x && typeof x === "object" && typeof (x as PolicySideV).trades === "number" && typeof (x as PolicySideV).netPnl === "string" && typeof (x as PolicySideV).ambiguous === "number";
function PolicyComparisonBlock({ value }: { value: unknown }) {
  const v = (value && typeof value === "object" ? value : null) as { version?: unknown; cases?: unknown; excluded?: { count?: unknown }; source?: unknown; twins?: unknown; adaptive?: unknown; transitions?: Record<string, unknown>; rules?: { twins?: unknown; adaptive?: unknown }; note?: unknown } | null;
  if (!v || typeof v.cases !== "number" || !isSide(v.source) || !isSide(v.twins)) return <p className="xs muted" data-testid="policy-comparison-none">No policy comparison was recorded with this replay (runs made before it existed have none).</p>;
  const rows: Array<[string, PolicySideV]> = [["The source's own plan", v.source], ["TWINS's paper management", v.twins], ...(isSide(v.adaptive) ? [["TWINS's adaptive management", v.adaptive] as [string, PolicySideV]] : [])];
  const moved = Object.entries(v.transitions ?? {}).filter(([k, n]) => typeof n === "number" && k.split("->")[0] !== k.split("->")[1]).map(([k, n]) => `${k.split("->").map((x) => label(x).toLowerCase()).join(" → ")} ${String(n)}`);
  return (
    <div data-testid="policy-comparison">
      <h4 className="small">The source&apos;s plan against TWINS&apos;s own management{isSide(v.adaptive) ? " (fixed and adaptive)" : ""}, on the same {v.cases} signal(s)</h4>
      <DataTable caption="Policy comparison" rows={rows} rowKey={([k]) => k} columns={[{ key: "p", header: "Policy", wrap: true, render: ([k]) => <b>{k}</b> }, { key: "t", header: "Trades", align: "right", render: ([, x]) => <span className="num">{x.trades}</span> },
        { key: "w", header: "Win rate", render: ([, x]) => pct(x.winRate) }, { key: "r", header: "Mean R", render: ([, x]) => fixed(x.meanR) }, { key: "n", header: "Net after costs", render: ([, x]) => formatDecimal(x.netPnl) },
        { key: "a", header: "Ambiguous (counted apart)", align: "right", hideOnMobile: true, render: ([, x]) => <span className="num">{x.ambiguous}</span> }]} />
      <p className="xs muted">{typeof v.rules?.twins === "string" ? `TWINS: ${v.rules.twins}. ` : ""}<span data-testid="policy-comparison-adaptive">{typeof v.rules?.adaptive === "string" ? `Adaptive: ${v.rules.adaptive}. ` : "rules" in v && v.rules && "adaptive" in v.rules ? "Adaptive: no management policy is approved, so it was not run. " : ""}</span>{typeof v.excluded?.count === "number" && v.excluded.count > 0 ? `${v.excluded.count} signal(s) that either policy could not score are left out of both. ` : ""}{moved.length ? `Outcomes that changed: ${moved.join(" · ")}. ` : "No outcome changed. "}{typeof v.note === "string" ? v.note : ""}</p>
    </div>
  );
}

function RunResult({ runId, fixture }: { runId: string; fixture: boolean }) {
  const run = useQuantRun(runId), out = useRunOutcomes(run.data?.run.status === "COMPLETED" ? runId : null), sens = useRunSensitivity(run.data?.run.status === "COMPLETED" ? runId : null);
  const r = run.data, replay = (r?.run.summary["replay"] ?? null) as { originals?: number; duplicates?: number; verifiable?: number; verifiableShare?: number | null; outcomes?: Record<string, number> } | null;
  const metrics = r?.metrics ?? {}, groups = Object.keys(metrics).filter((k) => /^(ALL|CHANNEL|STYLE|ENTRY|SIDE|INSTRUMENT|FOLD):?/.test(k) && k !== "OUT_OF_SAMPLE"), m = (k: string, f: string): unknown => (metrics[k] as Record<string, unknown> | undefined)?.[f];
  const numOf = (v: unknown): number | null => (typeof v === "number" ? v : null), outcomesMeta = metrics["OUTCOMES"] as { claimAgreement?: Record<string, number>; unverifiableReasons?: Record<string, number> } | undefined;
  return (
    <div className="grid" data-testid="replay-result">
      <DataRegion state={deriveState({ loading: run.isLoading, error: run.error, hasData: !!r, empty: false, privateRoute: true })} what="the replay" onRetry={() => void run.refetch()}>
        {r && r.run.status !== "COMPLETED" && <p role="status" className="small">Replay {label(r.run.status).toLowerCase()}{r.run.status === "RUNNING" ? ` (${r.run.progress}%)` : ""}{r.run.errorCode ? `: ${label(r.run.errorCode).toLowerCase()}` : ""}.</p>}
        {r && r.run.status === "COMPLETED" && <>
          {fixture && <Banner tone="warn" label="FIXTURE">This result is built on fixture or simulated content. It demonstrates the calculation; it is not the channel&apos;s performance.</Banner>}
          <dl className="kv stack" data-testid="replay-summary">
            <dt>Signals</dt><dd>{replay?.originals ?? 0} original · {replay?.duplicates ?? 0} duplicates set aside</dd>
            <dt>Could be scored</dt><dd>{replay?.verifiable ?? 0} of {replay?.originals ?? 0} ({pct(replay?.verifiableShare)})</dd>
            <dt>Outcomes</dt><dd>{Object.entries(replay?.outcomes ?? {}).sort().map(([k, v]) => `${label(k).toLowerCase()} ${v}`).join(" · ") || "none"}</dd>
            <dt>Not scored because</dt><dd className="xs">{Object.entries(outcomesMeta?.unverifiableReasons ?? {}).map(([k, v]) => `${label(k).toLowerCase()} ${v}`).join(" · ") || "nothing was left unscored"}</dd>
            <dt>The channel&apos;s own result claims</dt><dd className="xs">{Object.entries(outcomesMeta?.claimAgreement ?? {}).map(([k, v]) => `${label(k).toLowerCase()} ${v}`).join(" · ") || "none"} · a claim is compared with the replay and never decides an outcome</dd>
            <dt>Result checksum</dt><dd>{r.run.resultChecksum ? <Hash value={r.run.resultChecksum} /> : "none"}</dd>
          </dl>
          <h4 className="small">Performance by channel, style and period</h4>
          <DataTable wide caption="Replay performance" rows={groups} rowKey={(k) => k} columns={[{ key: "g", header: "Group", render: (k) => label(k.replace(":", " · ")) }, { key: "t", header: "Trades", render: (k) => String(m(k, "trades") ?? 0) }, { key: "w", header: "Win rate", render: (k) => pct(numOf(m(k, "winRate"))) },
            { key: "r", header: "Mean R", render: (k) => fixed(numOf(m(k, "expectancyR"))) }, { key: "p", header: "Profit factor", hideOnMobile: true, render: (k) => fixed(numOf(m(k, "profitFactor"))) }, { key: "n", header: "Net after costs", render: (k) => formatDecimal(String(m(k, "netProfit") ?? "0")) }, { key: "c", header: "Charges", hideOnMobile: true, render: (k) => formatDecimal(String(m(k, "totalCosts") ?? "0")) }]} />
          <PolicyComparisonBlock value={r.run.summary["policyComparison"]} />
          {r.report && <><h4 className="small">Validation: <Code value={r.report.verdict} /></h4><p className="xs muted">Policy {r.report.policyVersion}. These are research gates on past data, not a guarantee of profit.</p>
            <DataTable wide caption="Validation criteria" rows={r.report.criteria} rowKey={(c) => c.id} columns={[{ key: "t", header: "Criterion", wrap: true, render: (c) => c.title }, { key: "p", header: "Result", render: (c) => (c.pass === null ? <span className="badge b-na">NOT MEASURABLE</span> : c.pass ? <span className="badge b-ok">PASS</span> : <span className="badge b-warn">{c.mandatory ? "FAIL" : "NOTE"}</span>) }, { key: "o", header: "Observed", wrap: true, render: (c) => <span className="xs">{c.observed}</span> }, { key: "r", header: "Required", wrap: true, hideOnMobile: true, render: (c) => <span className="xs">{c.required}</span> }]} /></>}
          {sens.data && <p className="xs" data-testid="replay-sensitivity">Gate sensitivity: {sens.data.rows.filter((x) => x.changes).length === 0 ? "no single gate, made stricter or looser, changes this verdict." : `${sens.data.rows.filter((x) => x.changes).map((x) => `${x.gate} at ${x.value} gives ${label(x.verdict).toLowerCase()}`).join("; ")}.`}</p>}
          <h4 className="small">Each signal</h4>
          <DataRegion state={deriveState({ loading: out.isLoading, error: out.error, hasData: !!out.data, empty: (out.data?.outcomes.length ?? 0) === 0, privateRoute: true })} what="signal outcomes" onRetry={() => void out.refetch()}>
            <DataTable wide caption="Signal outcomes" rows={out.data?.outcomes ?? []} rowKey={(x) => x.signalId} columns={[{ key: "r", header: "Message", render: (x) => x.sourceRef }, { key: "o", header: "Outcome", render: (x) => <Code value={x.outcome} /> }, { key: "w", header: "Why", wrap: true, render: (x) => <span className="xs">{x.reason ? label(x.reason).toLowerCase() : ""}</span> },
              { key: "n", header: "Net after costs", render: (x) => (x.netPnl === null ? <span className="muted">no trade</span> : formatDecimal(x.netPnl)) }, { key: "t", header: "Targets hit", hideOnMobile: true, render: (x) => String((x.evidence["targetsHit"] as number | undefined) ?? "") }, { key: "c", header: "Channel's claim", hideOnMobile: true, render: (x) => <span className="xs">{label(String(x.evidence["claimAgreement"] ?? "")).toLowerCase()}</span> }]} />
          </DataRegion>
        </>}
      </DataRegion>
    </div>
  );
}

/**
 * WS-6: the review queue. Reconstruction never guesses, so a follow-up that could belong to more than one open signal (or an ambiguous message) waits here for a person. A review is recorded with a reason as a
 * separate row; the message, its text and its hash never change. A hand link is the reader's judgement, so replays label it and count it apart, and marking a message "not a signal" can never raise the scoreable share.
 */
function ReviewItem({ setId, item }: { setId: string; item: SignalReviewQueueT["items"][number] }) {
  const save = useReviewSignal(setId), [open, setOpen] = useState(item.review === null), [target, setTarget] = useState(item.candidates[0] ?? ""), [reason, setReason] = useState("");
  const k = `rv-${item.seq}`, canLink = item.kind === "FOLLOW_UP", ok = reason.trim().length >= 10 && !save.isPending;
  const send = (resolution: "LINK_TO_SIGNAL" | "NOT_A_SIGNAL"): void => save.mutate({ sourceRef: item.sourceRef, resolution, linkToRef: resolution === "LINK_TO_SIGNAL" ? target : null, reason: reason.trim() }, { onSuccess: () => { setOpen(false); setReason(""); } });
  return (
    <li className="grid" data-testid={`review-${item.sourceRef}`}>
      <p className="small"><b>{item.rawText.length > 240 ? `${item.rawText.slice(0, 240)}…` : item.rawText}</b></p>
      <p className="xs muted">Message {item.sourceRef} · {formatIst(item.messageAt)} · read as {label(item.relation)}{item.ambiguous.length ? ` · unclear: ${item.ambiguous.join(", ")}` : ""}</p>
      {item.review && <p className="small" data-testid={`review-state-${item.sourceRef}`}>{item.review.resolution === "LINK_TO_SIGNAL" ? <>You linked this to signal <Code value={item.review.linkToRef ?? ""} />.</> : <>You marked this as not a signal.</>} <span className="xs muted">{item.review.reason} · {formatIst(item.review.createdAt)}</span></p>}
      {!open && <div><Button onClick={() => setOpen(true)} aria-expanded={false}>Change review of message {item.sourceRef}</Button></div>}
      {open && <form className="grid" onSubmit={(e) => e.preventDefault()} aria-label={`Review message ${item.sourceRef}`}>
        {canLink && (item.candidates.length > 0
          ? <div className="field"><label htmlFor={`${k}-t`}>Belongs to signal</label><select id={`${k}-t`} className="input" value={target} onChange={(e) => setTarget(e.target.value)}>{item.candidates.map((c) => <option key={c} value={c}>{c}</option>)}</select></div>
          : <Field id={`${k}-t`} label="Belongs to signal (message reference)" value={target} maxLength={120} onChange={(e) => setTarget(e.target.value)} />)}
        <Field id={`${k}-r`} label="Your reason (at least 10 characters)" value={reason} maxLength={400} onChange={(e) => setReason(e.target.value)} />
        <div className="row">
          {canLink && <Button disabled={!ok || target === ""} onClick={() => send("LINK_TO_SIGNAL")}>Link to this signal</Button>}
          <Button disabled={!ok} onClick={() => send("NOT_A_SIGNAL")}>Not a signal</Button>
        </div>
        {save.isError && <ErrorNote e={save.error} />}
      </form>}
    </li>
  );
}
function ReviewQueue({ set }: { set: SignalSetT }) {
  const q = useSignalReviews(set.id), items = q.data?.items ?? [];
  return (
    <div className="grid" data-testid="review-queue">
      <h3 className="small">Messages waiting for your review <span className="num">({q.data ? q.data.awaiting : "…"})</span></h3>
      <p className="xs muted">Linking a message is your reading of it: replays label hand-linked updates and count them separately. The original message is never changed.</p>
      <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: items.length === 0, privateRoute: true })} what="messages to review" emptyHint="Nothing in this history needs a review." onRetry={() => void q.refetch()}>
        <ul className="grid plain">{items.map((i) => <ReviewItem key={`${i.sourceRef}:${i.review?.id ?? "open"}`} setId={set.id} item={i} />)}</ul>
        {q.data && q.data.resolved > 0 && <p className="xs muted">{q.data.resolved} reviewed. A replay uses only the reviews recorded before it was queued.</p>}
      </DataRegion>
    </div>
  );
}
/** A count from the reconstruction's own statistics (stats.states / stats.relations); null when the server sent no such breakdown, so no count is shown rather than a 0. */
const tally = (set: SignalSetT, group: "states" | "relations", key: string): number | null => { const g = set.stats[group]; if (!g || typeof g !== "object") return null; const v = (g as Record<string, unknown>)[key]; return typeof v === "number" ? v : 0; };
function SetDetail({ set, onClose }: { set: SignalSetT; onClose: () => void }) {
  const d = useSignalSet(set.id), rv = useSignalReviews(set.id), [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("originals"), fl = FILTERS.find((x) => x.id === filter) ?? FILTERS[0], sig = useSignals(set.id, { relation: fl.relation, state: fl.state }), [runId, setRunId] = useState<string | null>(null);
  const runs = d.data?.runs ?? [], rows = sig.data?.signals ?? [], done = runs.filter((r) => r.status === "COMPLETED").length, awaiting = rv.data?.awaiting;
  const counts: Record<(typeof FILTERS)[number]["id"], number | null> = { all: set.messageCount, originals: tally(set, "relations", "ORIGINAL"), review: tally(set, "states", "NEEDS_REVIEW"), duplicates: tally(set, "states", "DUPLICATE"), noise: tally(set, "states", "NOT_A_SIGNAL") };
  return (
    <ReviewPanel kind="History Review" label={`History ${set.name}`} testId="set-detail" onBack={onClose} backLabel={`Close ${set.name}`}
      status={done > 0 ? <StatusPill tone="ok">Replayed</StatusPill> : awaiting !== undefined && awaiting > 0 ? <StatusPill tone="pending">{awaiting} to review</StatusPill> : <StatusPill tone="neutral">Not replayed yet</StatusPill>}
      title={set.name} meta={<span className="cluster"><ProvenanceBadge value={set.provenance} /><span className="xs muted">{set.sourceLabel} · imported {formatIst(set.createdAt)}</span></span>}>
      <StepTrack label="Where this history stands" steps={[
        { name: "Reconstructed", state: "done", note: `${stat(set, "originals")} original signals` },
        { name: "Unclear messages reviewed", state: awaiting === undefined ? "todo" : awaiting > 0 ? "current" : "done", note: awaiting === undefined ? "loading" : awaiting > 0 ? `${awaiting} waiting for you` : "nothing waiting" },
        { name: "Replayed against data", state: runs.length > 0 ? "done" : awaiting === 0 ? "current" : "todo", note: runs.length > 0 ? `${runs.length} replay${runs.length === 1 ? "" : "s"}` : "none yet" },
        { name: "Results", state: done > 0 ? "done" : "todo", note: done > 0 ? `${done} completed` : "none yet" },
      ]} />
      <RSection n={1} icon="layers" as="h3" title="Reconstruction">
        <KeyFigures label="Signal lifecycle in this history">
          <Stat icon="send" tone="blue" label="Messages" value={<span className="num">{set.messageCount}</span>} sub="captured" />
          <Stat icon="pulse" tone="blue" label="Original signals" value={<span className="num">{stat(set, "originals")}</span>} sub="reconstructed" />
          <Stat icon="alert" tone="amber" label="Duplicates set aside" value={<span className="num">{stat(set, "duplicates")}</span>} />
          <Stat icon="pulse" tone="blue" label="Updates linked" value={<span className="num">{stat(set, "linkedFollowUps")}</span>} sub="to an original" />
          <Stat icon="pulse" tone="blue" label="Updates not linked" value={<span className="num">{stat(set, "unlinkedFollowUps")}</span>} sub="kept, not scored" />
          <Stat icon="pulse" tone="blue" label="Edited after posting" value={<span className="num">{stat(set, "editedLate")}</span>} />
        </KeyFigures>
        <Facts label="History source" items={[
          ["Source", <>{set.sourceLabel} · {set.sourceKind === "TELEGRAM_EXPORT" ? "Telegram Desktop export" : "structured file"}</>], ["Right to use", <span className="xs">{set.permissionNote}</span>],
          ["Mean confidence of originals", typeof set.stats["meanOriginalConfidence"] === "number" ? fixed(set.stats["meanOriginalConfidence"]) : "no original signal"], ["Reconstruction", <span className="xs">{set.algorithmVersion} · content <Hash value={set.contentSha256} /></span>],
        ]} />
      </RSection>
      <RSection n={2} icon="list" as="h3" title="Messages">
        <FilterTabs label="Message filter sections" value={filter} onChange={setFilter} items={FILTERS.map((x) => ({ id: x.id, label: x.title, count: counts[x.id] }))} />
        <DataRegion state={deriveState({ loading: sig.isLoading, error: sig.error, hasData: !!sig.data, empty: rows.length === 0, privateRoute: true })} what="messages" emptyHint="No message matches this filter." onRetry={() => void sig.refetch()}>
          <DataTable wide caption="Reconstructed messages" rows={rows} rowKey={(m) => m.id} columns={[{ key: "t", header: "Posted", render: (m) => <span className="xs">{formatIst(m.messageAt)}{m.editedAt ? " (edited)" : ""}</span> }, { key: "r", header: "Message", hideOnMobile: true, render: (m) => m.sourceRef }, { key: "k", header: "Read as", render: (m) => label(m.relation) }, { key: "s", header: "State", render: (m) => <Code value={m.state} /> },
            { key: "c", header: "Confidence", render: (m) => fixed(m.confidence) }, { key: "p", header: "Reconstruction", wrap: true, render: (m) => <span className="xs">{parsed(m)}</span> }, { key: "x", header: "Source text (preserved)", wrap: true, hideOnMobile: true, render: (m) => <span className="xs" title={m.rawText}>{m.rawText.length > 140 ? `${m.rawText.slice(0, 140)}…` : m.rawText}</span> }]} />
          {sig.data?.nextAfter !== null && sig.data?.nextAfter !== undefined && <p className="xs muted">Showing the first 200 messages of this filter.</p>}
        </DataRegion>
      </RSection>
      <RSection n={3} icon="inbox" as="h3" title="Review what is unclear"><ReviewQueue set={set} /></RSection>
      <RSection n={4} icon="candles" as="h3" title="Replay against market data"><ReplayForm set={set} /></RSection>
      <RSection n={5} icon="bars" as="h3" title="Replays and results">
        {runs.length === 0 ? <p className="small muted" data-testid="no-replays">No replay yet. Until one completes there is no outcome to show: none is estimated.</p> : <DataTable wide caption="Replays" rows={runs} rowKey={(r) => r.runId} columns={[{ key: "s", header: "Status", render: (r) => <Code value={r.status} /> }, { key: "o", header: "Open", render: (r) => <Button onClick={() => setRunId(runId === r.runId ? null : r.runId)} aria-expanded={runId === r.runId} aria-label={`${runId === r.runId ? "Close" : "Open"} replay ${r.runId.slice(0, 8)}`}>{runId === r.runId ? "Close" : "Open"}</Button> }, { key: "v", header: "Strategy version", hideOnMobile: true, render: (r) => `${r.strategyName} v${r.strategyVersion}` }, { key: "w", header: "Finished", render: (r) => <span className="xs">{r.completedAt ? formatIst(r.completedAt) : "not yet"}</span> },
          { key: "t", header: "Scored trades", render: (r) => String((r.summary["trades"] as number | undefined) ?? "") }, { key: "d", header: "Verdict", render: (r) => (r.verdict ? <Code value={r.verdict} /> : <span className="muted">none yet</span>) }]} />}
        {runId && <RunResult key={runId} runId={runId} fixture={set.provenance !== "REAL"} />}
      </RSection>
    </ReviewPanel>
  );
}

export function TelegramIntelligenceScreen() {
  const sets = useSignalSets(), [sel, setSel] = useState<string | null>(null), list = sets.data?.sets ?? [], chosen = list.find((s) => s.id === sel), u = sets.data;
  return (
    <>
      <PageHead eyebrow="Research workspace" title="Telegram intelligence" art="evidence-flow" subtitle="Reconstruct a channel history into signals and replay them against market data." status={<span className="badge b-neutral">Research only</span>} actions={<LoadedAt updatedAt={sets.dataUpdatedAt} />}><p>Bring a channel history you own, see every message reconstructed into signals and their updates, and replay the signals against market data with realistic fills and charges. Nothing is guessed: what cannot be read or scored is shown as such.</p></PageHead>
      <QuantNav current="/quant/signals" />
      <div className="grid">
        <ResearchOnly>A replay shows what would have happened to the signals as written, on the data supplied. It is not a forecast and not advice. A channel&apos;s own &quot;target hit&quot; messages are recorded as claims and never used as results.</ResearchOnly>
        <RefSplit sideKind="Import a history" sideLabel="Import a history" side={<>
          <RSection n={2} icon="download" className="page-block" id="ti-imp" title="Import a history you own"><ImportForm /></RSection>
          {u && <RSection n={3} icon="gauge" className="page-block" id="ti-use" title="Your usage">
            <div className="meters">
              <Meter label="Histories" used={u.usage.sets} limit={u.limits["maxSignalSets"] ?? null} usedText={<span className="num">{u.usage.sets}</span>} limitText={<span className="num">{u.limits["maxSignalSets"] ?? "no limit stated"}</span>} />
              <Meter label="Messages" used={u.usage.messages} limit={u.limits["maxSignalMessages"] ?? null} usedText={<span className="num">{u.usage.messages}</span>} limitText={<span className="num">{u.limits["maxSignalMessages"] ?? "no limit stated"}</span>} />
            </div>
            <p className="xs muted m-0">{u.usage.sets} of {u.limits["maxSignalSets"]} histories · {u.usage.messages} of {u.limits["maxSignalMessages"]} messages · reconstruction {u.versions["reconstruction"]} · replay {u.versions["replay"]}</p>
          </RSection>}
        </>}>
          <RSection n={1} icon="list" className="page-block" id="ti-sets" title="Your signal histories">
          <DataRegion state={deriveState({ loading: sets.isLoading, error: sets.error, hasData: !!sets.data, empty: list.length === 0, privateRoute: true })} what="signal histories" emptyHint="No history yet. Import one below. Until then there is nothing to analyse: no signal is invented." deniedNote="Telegram intelligence is private to a trading account." onRetry={() => void sets.refetch()}>
            <DataTable wide caption="Signal histories" rows={list} rowKey={(s) => s.id} selectedKey={sel ?? undefined} columns={[{ key: "n", header: "History", wrap: true, render: (s) => <><b>{s.name}</b> <span className="xs muted">{s.sourceLabel}</span></> },
              { key: "x", header: "Open", render: (s) => <Button onClick={() => setSel(sel === s.id ? null : s.id)} aria-expanded={sel === s.id} aria-controls="ti-workspace" aria-label={`${sel === s.id ? "Close" : "Open"} ${s.name}`}>{sel === s.id ? "Close" : "Open"}</Button> },
              { key: "p", header: "Content", render: (s) => <ProvenanceBadge value={s.provenance} /> }, { key: "m", header: "Messages", align: "right", render: (s) => <span className="num">{s.messageCount}</span> },
              { key: "o", header: "Original signals", align: "right", render: (s) => <span className="num">{stat(s, "originals")}</span> }, { key: "d", header: "Duplicates", hideOnMobile: true, render: (s) => stat(s, "duplicates") }, { key: "u", header: "Updates not linked", hideOnMobile: true, render: (s) => stat(s, "unlinkedFollowUps") }, { key: "c", header: "Imported", hideOnMobile: true, render: (s) => <span className="xs">{formatIst(s.createdAt)}</span> }]} />
          </DataRegion>
          </RSection>
        </RefSplit>
        <div id="ti-workspace">{chosen ? <SetDetail key={chosen.id} set={chosen} onClose={() => setSel(null)} /> : list.length > 0 ? <Note tone="info">Open a history to see its reconstruction, review what is unclear, and replay it against market data.</Note> : null}</div>
      </div>
    </>
  );
}
