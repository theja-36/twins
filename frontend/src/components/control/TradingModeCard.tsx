"use client";
/**
 * 0107 (owner requirement, 3 Dec 2026): the trader's choice between "Paper Trading" and "Live Trading". Paper is the only mode TWINS runs: it is shown active, and the trader may record it as
 * their choice. Live is shown LOCKED ("not authorised") with the reason and every activation gate the server reports, each NOT MET; its option is disabled, the screen never sends a LIVE
 * request, and the API refuses one anyway (403, audit-logged). The effective mode and the execution facts come from the server; nothing here can make live active.
 * The form lives on Capital & Risk; Settings shows the summary only.
 */
import Link from "next/link";
import { useState } from "react";
import { useSetTradingMode, useTradingMode } from "@/api/tradingModeHooks";
import type { TradingModeT } from "@/api/tradingModeTypes";
import { Button } from "@/ui/primitives";
import { KV2, Note } from "@/ui/reference";

const PAPER_ACTIVE = "Paper Trading — active";
const LIVE_LOCKED = "Live Trading — locked: not authorised";
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

function ExecutionFacts({ d }: { d: TradingModeT }) {
  const ex = d.execution;
  return (
    <KV2 label="Trading mode in force" cols={1} items={[
      ["Your selection", <b key="s">Paper Trading</b>],
      ["Effective mode (set by the server)", <span key="e" className="badge b-neutral" data-testid="trading-mode-effective">PAPER</span>],
      ["Actual execution", <span key="x">Paper engine (simulated fills, no broker orders) · {plural(ex.accounts.length, "paper account")} · automatic paper trading {ex.autoExecution.enabled ? "on" : "off"}</span>],
      ["Selection and execution", d.consistent ? <span key="c" className="badge b-ok" data-testid="trading-mode-consistent">CONSISTENT: both paper</span> : <span key="c" className="badge b-bad" data-testid="trading-mode-consistent">NOT CONSISTENT: check with the operator</span>],
    ]} />
  );
}

/** The selector and the live gates (Capital & Risk). */
export function TradingModeCard() {
  const q = useTradingMode(), set = useSetTradingMode(), [saved, setSaved] = useState<string | null>(null);
  if (q.isLoading) return <p className="small muted m-0">Loading…</p>;
  if (!q.data) return <Note tone="bad">Your trading mode could not be loaded. Trading stays paper only.</Note>;
  const d = q.data, seen = d.selection.version;
  const confirm = () => set.mutate({ mode: "PAPER", expectedVersion: seen }, { onSuccess: (r) => setSaved(`Recorded: Paper Trading (version ${r.selection.version}).`) });
  return (
    <div className="stack g14" data-testid="trading-mode">
      <fieldset className="mode-choice" aria-describedby="tm-live-why">
        <legend className="small"><b>Trading mode</b></legend>
        <label data-testid="trading-mode-paper">
          <input type="radio" name="trading-mode" value="PAPER" checked readOnly />
          <span className="stack g4"><b>{PAPER_ACTIVE}</b><span className="small muted">Orders are simulated with paper fills. No order reaches a broker and no real money is used. Your automatic paper trading rule, limits and the kill switch apply as now.</span></span>
        </label>
        <label className="locked" data-testid="trading-mode-live">
          <input type="radio" name="trading-mode" value="LIVE" checked={false} disabled aria-disabled="true" readOnly />
          <span className="stack g4"><span><b>{LIVE_LOCKED}</b> <span className="badge b-warn">LOCKED</span></span><span className="small muted" id="tm-live-why">{d.live.reason}</span></span>
        </label>
      </fieldset>
      <ExecutionFacts d={d} />
      <div className="stack g8" data-testid="trading-mode-gates">
        <p className="small m-0"><b>Live activation gates</b> ({d.live.unmet.length} of {d.live.gates.length} not met)</p>
        <ul className="mode-gates small">
          {d.live.gates.map((g) => <li key={g.id} data-testid={`gate-${g.id}`}><b>{g.label}</b>: <span className={`badge ${g.status === "MET" ? "b-ok" : "b-neutral"}`}>{g.status === "MET" ? "MET" : "NOT MET"}</span> <span className="muted">{g.detail}</span></li>)}
        </ul>
      </div>
      <ul className="plain small m-0">{d.notes.map((n) => <li key={n}>{n}</li>)}</ul>
      <div className="row g8 wrap">
        <Button variant="primary" onClick={confirm} disabled={set.isPending}>Confirm Paper Trading</Button>
        <span className="small muted">{seen > 0 && d.selection.selectedAt ? `Your choice is recorded (version ${seen}).` : "Paper is your default; confirming records it as your choice."}</span>
      </div>
      {saved && <p className="small m-0" role="status" data-testid="trading-mode-saved">{saved}</p>}
      {set.error && <p className="small m-0" role="alert" data-testid="trading-mode-error">{set.error.status === 409 ? "Not saved: your selection changed since this page loaded. Reload it and decide again." : `Not saved: ${set.error.message}`}</p>}
    </div>
  );
}

/** Settings: the mode in force only, and where to change it. */
export function TradingModeSummary() {
  const q = useTradingMode();
  if (q.isLoading) return <p className="small muted m-0">Loading…</p>;
  if (!q.data) return <Note tone="bad">Your trading mode could not be loaded. Trading stays paper only.</Note>;
  return (
    <div data-testid="trading-mode-summary">
      <KV2 label="Trading mode" cols={1} items={[["Paper", <b key="p">{PAPER_ACTIVE}</b>], ["Live", <span key="l">{LIVE_LOCKED} <span className="badge b-warn">LOCKED</span></span>]]} />
      <Note tone={q.data.consistent ? "ok" : "bad"}>{q.data.consistent ? "Your selection and the actual execution are both paper." : "Your selection and the actual execution do not agree; trading stays paper only."} <Link href="/capital-risk#cr-m">See the live activation gates on Capital &amp; Risk</Link>.</Note>
    </div>
  );
}
