"use client";
/**
 * Owner decision D4: instrument terms and fee schedules for SIZING, entered by an administrator from the screen instead of a file on the server.
 * These forms only BUILD the same documents the file upload sends (`twins-sizing-terms-v1`, `twins-quant-fees-v1`) and post them through the existing administrator route; they add no route of
 * their own. The server and the database decide everything: who may add (an active administrator), what is valid, and that nothing added is ever changed or removed.
 * A row is VERIFIED only when it names the official circular it was taken from. A row without one is still usable, but every sizing that reads it stays restricted. The form never lets the person
 * choose "verified": it follows from whether a reference was given.
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { usePlatformIngest } from "@/api/quantIntelHooks";
import type { PlatformDataT } from "@/api/quantIntelTypes";
import { Banner, Button } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { ErrorNote } from "@/components/quant/parts";

type Term = PlatformDataT["sizingTerms"][number];
const TYPE: Record<Term["instrumentType"], string> = { equity: "Equity", future: "Future", option: "Option" };
const DEC = /^\d{1,14}(\.\d{1,8})?$/, YMD = /^\d{4}-\d{2}-\d{2}$/, POS_INT = /^[1-9]\d{0,8}$/;
const Field = ({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) => <div className="field"><label htmlFor={id}>{label}</label>{children}{hint && <div className="xs muted">{hint}</div>}</div>;

/** What the administrator entered, with which row decides today and whether it is verified. Never folded: this is what sizing reads. */
export function SizingTermsTable({ rows, source }: { rows: readonly Term[]; source: PlatformDataT["sizingSource"] }) {
  return (
    <>
      {source === "FILE" && <Banner tone="warn" label="NOT IN USE">This server is set to read sizing terms from a file. What is entered here is stored but is not used for sizing until that file setting is removed.</Banner>}
      {rows.length === 0 ? <p className="small muted" data-testid="st-empty">No sizing terms have been entered. Until they are, a candidate cannot be sized: it is reported as &ldquo;no instrument specification&rdquo;.</p> : (
        <DataTable wide caption="Terms used for sizing" rows={[...rows]} rowKey={(x) => x.id} columns={[
          { key: "i", header: "Instrument", render: (x) => <><b>{x.exchange}:{x.underlying}</b> <span className="xs muted">{TYPE[x.instrumentType]}</span></> },
          { key: "l", header: "Lot", render: (x) => <span className="num">{x.lotSize}</span> }, { key: "t", header: "Tick", render: (x) => <span className="num">{x.tickSize}</span> },
          { key: "f", header: "Freeze quantity", hideOnMobile: true, render: (x) => (x.freezeQuantity === null ? <span className="muted">none entered</span> : <span className="num">{x.freezeQuantity}</span>) },
          { key: "s", header: "Segment", hideOnMobile: true, render: (x) => x.segment },
          { key: "d", header: "From", render: (x) => <span className="xs">{x.effectiveFrom}{x.effectiveTo ? ` to ${x.effectiveTo}` : ""}</span> },
          { key: "u", header: "Used today", render: (x) => (x.inForce ? <span className="badge b-ok">Decides today</span> : <span className="badge b-neutral">Not in force</span>) },
          { key: "v", header: "Verified", wrap: true, render: (x) => (x.verified ? <><span className="badge b-ok">Official reference</span> <span className="xs">{x.sourceRef}</span></> : <span className="badge b-warn" title="Sizing that reads this row stays restricted">No official reference: sizing stays restricted</span>) },
          { key: "n", header: "Note", wrap: true, hideOnMobile: true, render: (x) => <span className="xs">{x.note}</span> },
        ]} />
      )}
    </>
  );
}

const EMPTY_TERM = { exchange: "NSE", underlying: "", instrumentType: "option", segment: "", lotSize: "", tickSize: "", freezeQuantity: "", effectiveFrom: "", effectiveTo: "", officialReference: "", note: "" };
/** What is wrong with the form, in plain words, or null. The server checks everything again. */
export function sizingTermProblem(f: typeof EMPTY_TERM): string | null {
  if (!/^[A-Z0-9&._-]{1,30}$/.test(f.underlying)) return "Enter the underlying's symbol in capitals, for example NIFTY.";
  if (!/^[A-Z][A-Z0-9_]{1,30}$/.test(f.segment)) return "Enter the segment in capitals with no spaces, for example NFO_OPT.";
  if (!POS_INT.test(f.lotSize)) return "The lot size must be a whole number of 1 or more.";
  if (!DEC.test(f.tickSize) || Number(f.tickSize) <= 0) return "The tick size must be a number above zero, for example 0.05.";
  if (f.freezeQuantity !== "" && !POS_INT.test(f.freezeQuantity)) return "The freeze quantity must be a whole number, or left empty.";
  if (!YMD.test(f.effectiveFrom)) return "Choose the date these terms start.";
  if (f.effectiveTo !== "" && (!YMD.test(f.effectiveTo) || f.effectiveTo <= f.effectiveFrom)) return "The end date must be after the start date, or left empty.";
  if (f.officialReference.trim() !== "" && f.officialReference.trim().length < 8) return "The official reference is too short. Give the circular's number and date, or leave it empty.";
  if (f.note.trim().length < 10) return "Say in a few words where these values come from.";
  return null;
}
export function sizingTermDocument(f: typeof EMPTY_TERM) {
  return { format: "twins-sizing-terms-v1" as const, terms: [{ exchange: f.exchange, underlying: f.underlying, instrumentType: f.instrumentType, segment: f.segment, lotSize: Number(f.lotSize), tickSize: f.tickSize, ...(f.freezeQuantity !== "" ? { freezeQuantity: Number(f.freezeQuantity) } : {}),
    ...(f.officialReference.trim() !== "" ? { officialReference: f.officialReference.trim() } : {}), note: f.note.trim(), effectiveFrom: f.effectiveFrom, ...(f.effectiveTo !== "" ? { effectiveTo: f.effectiveTo } : {}) }] };
}

export function SizingTermForm() {
  const ingest = usePlatformIngest(), [f, setF] = useState(EMPTY_TERM), [msg, setMsg] = useState<string | null>(null), [problem, setProblem] = useState<string | null>(null);
  const set = (k: keyof typeof EMPTY_TERM, upper = false) => (e: { target: { value: string } }) => { setMsg(null); setProblem(null); setF((p) => ({ ...p, [k]: upper ? e.target.value.toUpperCase() : e.target.value })); };
  const submit = (e: FormEvent) => { e.preventDefault(); const p = sizingTermProblem(f); setProblem(p); setMsg(null); if (p) return;
    ingest.mutate({ kind: "SIZING_TERMS", payload: sizingTermDocument(f) }, { onSuccess: (r) => { setMsg(r.status === "CREATED" ? `Added. ${f.officialReference.trim() ? "It names an official reference, so it counts as verified." : "It names no official reference, so sizing that reads it stays restricted."}` : "Terms for this instrument and start date are already stored. Nothing was changed: to correct them, add a row with a later start date."); if (r.status === "CREATED") setF(EMPTY_TERM); } }); };
  return (
    <form className="grid" onSubmit={submit} data-testid="st-form" noValidate>
      <p className="small">One row per exchange, underlying and instrument type. What is added cannot be changed or removed: a correction is a new row with a later start date, and the latest start date decides.</p>
      <Field id="st-ex" label="Exchange"><select id="st-ex" className="input" value={f.exchange} onChange={set("exchange")}><option value="NSE">NSE</option><option value="BSE">BSE</option></select></Field>
      <Field id="st-un" label="Underlying" hint="As the scanner names it, for example NIFTY or BANKNIFTY."><input id="st-un" className="input" value={f.underlying} onChange={set("underlying", true)} maxLength={30} autoComplete="off" /></Field>
      <Field id="st-ty" label="Instrument type"><select id="st-ty" className="input" value={f.instrumentType} onChange={set("instrumentType")}><option value="option">Option</option><option value="future">Future</option><option value="equity">Equity</option></select></Field>
      <Field id="st-sg" label="Segment" hint="The segment its fee schedule is filed under, for example NFO_OPT."><input id="st-sg" className="input" value={f.segment} onChange={set("segment", true)} maxLength={31} autoComplete="off" /></Field>
      <Field id="st-lot" label="Lot size"><input id="st-lot" className="input" inputMode="numeric" value={f.lotSize} onChange={set("lotSize")} maxLength={9} autoComplete="off" /></Field>
      <Field id="st-tick" label="Tick size"><input id="st-tick" className="input" inputMode="decimal" value={f.tickSize} onChange={set("tickSize")} maxLength={20} autoComplete="off" /></Field>
      <Field id="st-fz" label="Freeze quantity (optional)" hint="The largest quantity in one order. Empty means none was entered, and sizing applies no such limit."><input id="st-fz" className="input" inputMode="numeric" value={f.freezeQuantity} onChange={set("freezeQuantity")} maxLength={9} autoComplete="off" /></Field>
      <Field id="st-from" label="In force from"><input id="st-from" className="input" type="date" value={f.effectiveFrom} onChange={set("effectiveFrom")} /></Field>
      <Field id="st-to" label="In force until (optional)"><input id="st-to" className="input" type="date" value={f.effectiveTo} onChange={set("effectiveTo")} /></Field>
      <Field id="st-ref" label="Official reference (optional)" hint="The exchange or regulator circular these values were taken from: its number and date, or its address. Leave empty if you have none: the row is then stored as not verified and sizing stays restricted."><input id="st-ref" className="input" value={f.officialReference} onChange={set("officialReference")} maxLength={300} autoComplete="off" /></Field>
      <Field id="st-note" label="Where these values come from"><input id="st-note" className="input" value={f.note} onChange={set("note")} maxLength={400} autoComplete="off" /></Field>
      <div><Button type="submit" variant="primary" disabled={ingest.isPending}>Add sizing terms</Button></div>
      {problem && <p className="small" role="alert" data-testid="st-problem">{problem}</p>}
      {msg && <p role="status" className="small" data-testid="st-done"><b>{msg}</b></p>}
      {ingest.isError && <ErrorNote e={ingest.error} />}
    </form>
  );
}

const EMPTY_FEE = { feeVersion: "", segment: "", effectiveFrom: "", brokerageKind: "FLAT", brokerageValue: "", brokerageCap: "", exchangeChargePct: "", sebiPct: "", stampDutyBuyPct: "", sttSellPct: "", sttBuyPct: "", gstPctOnServices: "", otherPerOrder: "0", officialReference: "" };
const RATES: Array<[keyof typeof EMPTY_FEE, string]> = [["exchangeChargePct", "Exchange transaction charge (% of turnover)"], ["sebiPct", "Regulator fee (% of turnover)"], ["stampDutyBuyPct", "Stamp duty on buys (% of turnover)"], ["sttSellPct", "Securities transaction tax on sells (% of turnover)"], ["sttBuyPct", "Securities transaction tax on buys (% of turnover)"], ["gstPctOnServices", "GST on brokerage and charges (%)"], ["otherPerOrder", "Other charge per order (amount)"]];
export function feeProblem(f: typeof EMPTY_FEE): string | null {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/.test(f.feeVersion)) return "Give the schedule a short name with no spaces, for example nfo-opt-2026-11.";
  if (!/^[A-Z][A-Z0-9_]{1,30}$/.test(f.segment)) return "Enter the segment in capitals with no spaces, for example NFO_OPT.";
  if (!YMD.test(f.effectiveFrom)) return "Choose the date this schedule starts.";
  if (f.brokerageKind !== "NONE" && !DEC.test(f.brokerageValue)) return f.brokerageKind === "FLAT" ? "Enter the brokerage per order as a number." : "Enter the brokerage percentage as a number.";
  if (f.brokerageKind === "PCT" && f.brokerageCap !== "" && !DEC.test(f.brokerageCap)) return "The brokerage cap per order must be a number, or left empty.";
  for (const [k, name] of RATES) if (!DEC.test(f[k])) return `Enter a number for: ${name}. Use 0 if it does not apply.`;
  if (f.officialReference.trim() !== "" && f.officialReference.trim().length < 8) return "The official reference is too short. Give the circular's number and date, or leave it empty.";
  return null;
}
export function feeDocument(f: typeof EMPTY_FEE) {
  const ref = f.officialReference.trim();
  return { format: "twins-quant-fees-v1" as const, schedules: [{ feeVersion: f.feeVersion, sourceKind: ref ? ("OFFICIAL" as const) : ("OPERATOR_FILE" as const), sourceRef: ref || null, effectiveFrom: `${f.effectiveFrom}T00:00:00+05:30`, effectiveTo: null, segment: f.segment,
    brokerage: f.brokerageKind === "NONE" ? { kind: "NONE" as const } : f.brokerageKind === "FLAT" ? { kind: "FLAT" as const, perOrder: f.brokerageValue } : { kind: "PCT" as const, percent: f.brokerageValue, capPerOrder: f.brokerageCap === "" ? null : f.brokerageCap },
    exchangeChargePct: f.exchangeChargePct, sebiPct: f.sebiPct, stampDutyBuyPct: f.stampDutyBuyPct, sttSellPct: f.sttSellPct, sttBuyPct: f.sttBuyPct, gstPctOnServices: f.gstPctOnServices, otherPerOrder: f.otherPerOrder }] };
}

export function FeeScheduleForm() {
  const ingest = usePlatformIngest(), [f, setF] = useState(EMPTY_FEE), [msg, setMsg] = useState<string | null>(null), [problem, setProblem] = useState<string | null>(null);
  const set = (k: keyof typeof EMPTY_FEE, upper = false) => (e: { target: { value: string } }) => { setMsg(null); setProblem(null); setF((p) => ({ ...p, [k]: upper ? e.target.value.toUpperCase() : e.target.value })); };
  const submit = (e: FormEvent) => { e.preventDefault(); const p = feeProblem(f); setProblem(p); setMsg(null); if (p) return;
    ingest.mutate({ kind: "FEES", payload: feeDocument(f) }, { onSuccess: (r) => { setMsg(r.status === "CREATED" ? `Added. ${f.officialReference.trim() ? "It names an official reference, so it counts as verified." : "It names no official reference, so sizing that reads it stays restricted."}` : "A schedule with this name, segment and start date is already stored. Nothing was changed."); if (r.status === "CREATED") setF(EMPTY_FEE); } }); };
  return (
    <form className="grid" onSubmit={submit} data-testid="fee-form" noValidate>
      <p className="small">One schedule per segment and start date. Every rate is a percentage of turnover (price times quantity) unless it says otherwise. Enter 0 where a charge does not apply. The schedule with the latest start date decides.</p>
      <Field id="fe-name" label="Schedule name" hint="Letters, digits, dots, dashes or underscores, no spaces; for example nfo-opt-2026-11."><input id="fe-name" className="input" value={f.feeVersion} onChange={set("feeVersion")} maxLength={60} autoComplete="off" /></Field>
      <Field id="fe-seg" label="Segment" hint="Must match the segment of the sizing terms it applies to."><input id="fe-seg" className="input" value={f.segment} onChange={set("segment", true)} maxLength={31} autoComplete="off" /></Field>
      <Field id="fe-from" label="In force from"><input id="fe-from" className="input" type="date" value={f.effectiveFrom} onChange={set("effectiveFrom")} /></Field>
      <Field id="fe-bk" label="Brokerage"><select id="fe-bk" className="input" value={f.brokerageKind} onChange={set("brokerageKind")}><option value="FLAT">A fixed amount per order</option><option value="PCT">A percentage of turnover</option><option value="NONE">None</option></select></Field>
      {f.brokerageKind !== "NONE" && <Field id="fe-bv" label={f.brokerageKind === "FLAT" ? "Brokerage per order (amount)" : "Brokerage (% of turnover)"}><input id="fe-bv" className="input" inputMode="decimal" value={f.brokerageValue} onChange={set("brokerageValue")} maxLength={20} autoComplete="off" /></Field>}
      {f.brokerageKind === "PCT" && <Field id="fe-bc" label="Brokerage cap per order (optional)"><input id="fe-bc" className="input" inputMode="decimal" value={f.brokerageCap} onChange={set("brokerageCap")} maxLength={20} autoComplete="off" /></Field>}
      {RATES.map(([k, name]) => <Field key={k} id={`fe-${k}`} label={name}><input id={`fe-${k}`} className="input" inputMode="decimal" value={f[k]} onChange={set(k)} maxLength={20} autoComplete="off" /></Field>)}
      <Field id="fe-ref" label="Official reference (optional)" hint="The circular or published rate card these rates were taken from. Leave empty if you have none: the schedule is then stored as not verified and sizing stays restricted."><input id="fe-ref" className="input" value={f.officialReference} onChange={set("officialReference")} maxLength={300} autoComplete="off" /></Field>
      <div><Button type="submit" variant="primary" disabled={ingest.isPending}>Add fee schedule</Button></div>
      {problem && <p className="small" role="alert" data-testid="fee-problem">{problem}</p>}
      {msg && <p role="status" className="small" data-testid="fee-done"><b>{msg}</b></p>}
      {ingest.isError && <ErrorNote e={ingest.error} />}
    </form>
  );
}
