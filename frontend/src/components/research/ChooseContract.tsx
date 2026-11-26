"use client";
/**
 * D22 "you pick it": on a scanner candidate that names an index, the feed owner chooses ONE option contract the latest option-data press quoted, and types that contract's own
 * premium levels. The server checks everything (which contracts, the mandatory stop-loss rule, the order of targets) and creates a NEW candidate; the index candidate is superseded.
 * Nothing is ordered, sized or approved here: the new candidate is researched and decided like any other and needs the person's approval.
 */
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useChooseContract, useContractChoices } from "@/api/hooks";
import { ApiError } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Button } from "@/ui/primitives";

const WHY: Record<string, string> = {
  not_a_scanner_candidate: "Only a candidate the scanner found can take a contract here.", already_names_a_contract: "This candidate already names a contract.", candidate_not_active: "This candidate is no longer active.",
  no_option_data: "No option data has been read yet. Press Refresh option data on the Kite connection first.", option_type_against_setup: "The option type goes against the setup's direction.",
  contract_not_quoted: "That contract was not in the latest option-data press.", entry_invalid: "Enter the entry premium as a number above zero.", targets_invalid: "Enter one to three target premiums.",
  targets_not_above_entry_in_order: "Targets must be above the entry premium, each above the one before.", no_feed_owner: "No market feed owner is set on this server.", no_licensed_market_feed_for_this_account: "The market feed on this platform is set up for another account.",
};
export const choiceProblemText = (code: string): string => WHY[code] ?? (code.startsWith("stop_loss_") ? "The stop-loss fails the mandatory stop-loss rule: for a bought option it must be below the entry premium, above zero, and not too far below it." : code.replaceAll("_", " "));
const num = (s: string): number => (s.trim() === "" ? NaN : Number(s.trim()));

export function ChooseContract({ candidateId }: { candidateId: string }) {
  const [open, setOpen] = useState(false), q = useContractChoices(candidateId, open), choose = useChooseContract(candidateId);
  const [pick, setPick] = useState<string>(""), [f, setF] = useState({ entry: "", stopLoss: "", targets: "" }), [problem, setProblem] = useState<string | null>(null);
  const d = q.data, rows = d?.contracts ?? [], chosen = rows.find((r) => `${r.expiry}|${r.strike}` === pick) ?? null;
  const submit = (e: FormEvent) => {
    e.preventDefault(); setProblem(null);
    if (!chosen) { setProblem("Choose a contract from the list."); return; }
    const targets = f.targets.split(",").map(num), body = { expiry: chosen.expiry, strike: chosen.strike, optionType: chosen.optionType, entry: num(f.entry), stopLoss: num(f.stopLoss), targets };
    if (![body.entry, body.stopLoss, ...targets].every((x) => Number.isFinite(x) && x > 0) || targets.length < 1 || targets.length > 3) { setProblem("Enter the entry, stop-loss and one to three targets as premiums above zero (targets separated by commas)."); return; }
    choose.mutate(body);
  };
  const refused = choose.error instanceof ApiError ? choose.error : null;
  return (
    <details className="more" data-testid="choose-contract" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>Choose a contract for this index setup</summary>
      <div className="grid">
        <p className="small">An index cannot be traded. Choose one option contract from the latest option-data press and type its own levels as premiums. A {d ? (d.optionType === "CE" ? "bullish setup takes a call (CE)" : "bearish setup takes a put (PE)") : "setup takes an option in its direction"}; options are bought, never sold. This creates a new candidate that is researched, sized and decided like any other, and still needs your approval.</p>
        {q.isLoading && <p className="small muted">Loading the quoted contracts…</p>}
        {q.isError && <p className="small" role="alert">{q.error instanceof ApiError && q.error.reasons[0] ? choiceProblemText(q.error.reasons[0]) : "The contracts could not be loaded."}</p>}
        {d && !d.available && <p className="small" role="status">{choiceProblemText(d.reason ?? "")}</p>}
        {choose.isSuccess ? (
          <p role="status" className="small" data-testid="contract-chosen"><b>New candidate created.</b> <Link href={`/research/${choose.data.candidateId}`}>Open its research</Link>. This index candidate is now superseded by it.</p>
        ) : d?.available && (
          <form className="grid" onSubmit={submit} noValidate>
            <p className="xs muted m-0">Quotes from {d.quotesAsOf ? formatIst(d.quotesAsOf) : "unknown"}. Premiums shown are the provider&rsquo;s, at that time.</p>
            <fieldset className="grid" aria-label="Quoted contracts"><legend className="small">Contract</legend>
              {rows.length === 0 ? <p className="small muted">No quoted contract of the right type.</p> : rows.map((r) => {
                const k = `${r.expiry}|${r.strike}`;
                return <label key={k} className="row small"><input type="radio" name="contract" value={k} checked={pick === k} onChange={() => setPick(k)} /> {d.underlying} {r.strike} {r.optionType}, expiry {r.expiry} <span className="muted">· premium {r.premium ?? "none"} · bid {r.bid ?? "none"} · ask {r.ask ?? "none"}</span></label>;
              })}
            </fieldset>
            <div className="field"><label htmlFor="cc-e">Entry premium</label><input id="cc-e" className="input" inputMode="decimal" value={f.entry} onChange={(e) => setF((p) => ({ ...p, entry: e.target.value }))} autoComplete="off" /></div>
            <div className="field"><label htmlFor="cc-s">Stop-loss premium</label><input id="cc-s" className="input" inputMode="decimal" value={f.stopLoss} onChange={(e) => setF((p) => ({ ...p, stopLoss: e.target.value }))} autoComplete="off" /></div>
            <div className="field"><label htmlFor="cc-t">Target premiums</label><input id="cc-t" className="input" inputMode="decimal" value={f.targets} onChange={(e) => setF((p) => ({ ...p, targets: e.target.value }))} autoComplete="off" /><div className="xs muted">One to three, separated by commas, each above the one before.</div></div>
            <div><Button type="submit" variant="primary" disabled={choose.isPending}>Create a candidate on this contract</Button></div>
            {problem && <p className="small" role="alert">{problem}</p>}
            {refused && <div className="small" role="alert"><b>Not created.</b><ul className="plain">{(refused.reasons.length ? refused.reasons : ["the server refused it"]).map((r) => <li key={r}>{choiceProblemText(r)}</li>)}</ul></div>}
          </form>
        )}
      </div>
    </details>
  );
}
