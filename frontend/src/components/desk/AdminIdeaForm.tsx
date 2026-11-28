"use client";
/**
 * Phase 7 step 9 (GR-04): an ADMINISTRATOR'S OWN IDEA, the third candidate origin, kept apart from Telegram claims and the scanner's discovery. The administrator states the instrument, side, entry, stop-loss,
 * invalidation, targets and the thesis in words. The SERVER checks every rule a scanner candidate meets (protective stop, profit-side targets, the minimum reward:risk on the worst entry, and, with fresh bars, the
 * structure screen) and the safety state, then creates a NEW candidate that is revalidated, researched and risk-checked like any other. Nothing here orders, sizes, approves or distributes anything.
 */
import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import { useSubmitAdminIdea, type AdminIdeaBodyT } from "@/api/adminIdeaHooks";
import { ApiError } from "@/state/dataState";
import { Button } from "@/ui/primitives";

type Body = AdminIdeaBodyT;
const WHY: Record<string, string> = {
  "stopLoss:NOT_PROTECTIVE": "The stop-loss must be below the entry for a buy, above it for a sell.", "invalidationPrice:WRONG_SIDE": "The invalidation level must be on the stop's side of the entry.",
  "invalidationPrice:BEYOND_STOP": "The idea must be void no later than the stop is hit: put the invalidation level at the stop or between the stop and the entry.",
  "targets:NOT_ON_PROFIT_SIDE": "Every target must be on the profit side of the whole entry range.", "targets:NOT_MOVING_AWAY": "Each target must be further from the entry than the one before.",
  "entry:LOW_ABOVE_HIGH": "The low of the entry range is above its high.", "entry:AT_NEEDS_ONE_PRICE": "An entry “at” a price takes one price: make the low and the high equal.",
  safety_refused: "The platform's safety state refuses new candidates now (kill switch or intake control).", no_licensed_market_feed_for_this_account: "The market feed on this platform is set up for another account.",
};
export const ideaProblemText = (code: string): string => {
  if (WHY[code]) return WHY[code];
  if (code.startsWith("rewardRisk:BELOW_")) return `The reward to the second target (or the only one) is less than ${code.slice("rewardRisk:BELOW_".length)} times the risk, measured from the worst entry of the range.`;
  if (code.startsWith("structure:")) return `A swing level in the way leaves too little room to the target (${code.slice("structure:".length).replaceAll("_", " ").toLowerCase()}): the same structure check a scanner candidate must pass.`;
  const [field, rule] = code.split(":"); return `${field ?? code}: ${(rule ?? "invalid").replaceAll("_", " ").toLowerCase()}`;
};
const num = (s: string): number => (s.trim() === "" ? NaN : Number(s.trim()));
const EMPTY = { underlying: "", side: "BUY", entryKind: "at", entryLow: "", entryHigh: "", stopLoss: "", targets: "", invalidationPrice: "", invalidationCondition: "", thesis: "", timeframe: "INTRADAY", ttl: "240", family: "" };

export function AdminIdeaForm() {
  const submit = useSubmitAdminIdea(), [f, setF] = useState(EMPTY), [problem, setProblem] = useState<string | null>(null);
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const onSubmit = (e: FormEvent) => {
    e.preventDefault(); setProblem(null);
    const targets = f.targets.split(",").map(num), low = num(f.entryLow), high = f.entryKind === "at" ? low : num(f.entryHigh);
    const body: Body = { underlying: f.underlying.trim().toUpperCase(), side: f.side as Body["side"], entryKind: f.entryKind as Body["entryKind"], entryLow: low, entryHigh: high, stopLoss: num(f.stopLoss), targets,
      invalidationPrice: num(f.invalidationPrice), invalidationCondition: f.invalidationCondition.trim(), thesis: f.thesis.trim(), timeframe: f.timeframe as Body["timeframe"], ttlMinutes: num(f.ttl), ...(f.family ? { family: f.family as NonNullable<Body["family"]> } : {}) };
    if (!/^[A-Z0-9&_-]{1,20}$/.test(body.underlying)) { setProblem("Enter the instrument's trading symbol, for example NIFTY."); return; }
    if (![low, high, body.stopLoss, body.invalidationPrice, ...targets].every((x) => Number.isFinite(x) && x > 0) || targets.length < 1 || targets.length > 3) { setProblem("Enter the entry, stop-loss, invalidation level and one to three targets as prices above zero (targets separated by commas)."); return; }
    if (body.thesis.length < 20) { setProblem("State the thesis in at least 20 characters: what you expect and why."); return; }
    if (body.invalidationCondition.length < 10) { setProblem("Say in at least 10 characters what would prove the idea wrong."); return; }
    if (!Number.isInteger(body.ttlMinutes) || body.ttlMinutes < 5 || body.ttlMinutes > 10_080) { setProblem("The idea's lifetime must be 5 to 10080 minutes."); return; }
    submit.mutate(body);
  };
  const refused = submit.error instanceof ApiError ? submit.error : null, field = (id: string, text: string, node: ReactNode, hint?: string) => <div className="field"><label htmlFor={id}>{text}</label>{node}{hint && <div className="xs muted">{hint}</div>}</div>;
  return (
    <div className="grid" data-testid="admin-idea">
      <p className="small m-0">Your own idea becomes a candidate of origin <b>Administrator&rsquo;s idea</b>, kept apart from channel claims and the scanner&rsquo;s own finds. It must pass the same rules as a scanner candidate (a protective stop, targets on the profit side, the minimum reward to risk, and the structure check when the feed&rsquo;s bars are fresh), and it is then researched and risk-checked like any other. It orders, sizes and approves nothing.</p>
      {submit.isSuccess ? (
        <div role="status" className="small" data-testid="idea-created">
          <p className="m-0"><b>{submit.data.state === "DUPLICATE" ? "Already submitted today." : "New candidate created."}</b> <Link href={`/opportunities/${submit.data.candidateId}`}>Open it</Link>. {submit.data.note}</p>
          {!submit.data.structureChecked && <p className="m-0 muted">The structure check could not run: {submit.data.structureReason ?? "no fresh bars"}. It is recorded as missing evidence, not as a pass.</p>}
          <Button onClick={() => { submit.reset(); setF(EMPTY); }}>Submit another idea</Button>
        </div>
      ) : (
        <form className="grid" onSubmit={onSubmit} noValidate aria-label="Submit an idea of your own">
          {field("ai-u", "Instrument", <input id="ai-u" className="input" value={f.underlying} onChange={set("underlying")} autoComplete="off" />, "the trading symbol, for example NIFTY")}
          {field("ai-s", "Side", <select id="ai-s" className="input" value={f.side} onChange={set("side")}><option value="BUY">Buy</option><option value="SELL">Sell</option></select>)}
          {field("ai-k", "Entry", <select id="ai-k" className="input" value={f.entryKind} onChange={set("entryKind")}><option value="at">At a price</option><option value="above">Above a price</option><option value="below">Below a price</option><option value="range">In a range</option></select>)}
          {field("ai-el", f.entryKind === "at" ? "Entry price" : "Entry range low", <input id="ai-el" className="input" inputMode="decimal" value={f.entryLow} onChange={set("entryLow")} autoComplete="off" />)}
          {f.entryKind !== "at" && field("ai-eh", "Entry range high", <input id="ai-eh" className="input" inputMode="decimal" value={f.entryHigh} onChange={set("entryHigh")} autoComplete="off" />, "the same as the low for a single price")}
          {field("ai-sl", "Stop-loss", <input id="ai-sl" className="input" inputMode="decimal" value={f.stopLoss} onChange={set("stopLoss")} autoComplete="off" />)}
          {field("ai-ip", "Invalidation level", <input id="ai-ip" className="input" inputMode="decimal" value={f.invalidationPrice} onChange={set("invalidationPrice")} autoComplete="off" />, "the price beyond which the idea is wrong: at the stop, or between it and the entry")}
          {field("ai-ic", "What would prove it wrong", <input id="ai-ic" className="input" value={f.invalidationCondition} onChange={set("invalidationCondition")} autoComplete="off" maxLength={300} />)}
          {field("ai-t", "Targets", <input id="ai-t" className="input" inputMode="decimal" value={f.targets} onChange={set("targets")} autoComplete="off" />, "one to three, separated by commas, each further from the entry")}
          {field("ai-th", "Thesis", <textarea id="ai-th" className="input" rows={3} value={f.thesis} onChange={set("thesis")} maxLength={1000} />, "what you expect and why, in your own words (20 to 1000 characters)")}
          {field("ai-tf", "Horizon", <select id="ai-tf" className="input" value={f.timeframe} onChange={set("timeframe")}><option value="INTRADAY">Intraday</option><option value="POSITIONAL">Positional</option><option value="SCALPING">Scalping</option></select>)}
          {field("ai-ttl", "Lifetime (minutes)", <input id="ai-ttl" className="input" inputMode="numeric" value={f.ttl} onChange={set("ttl")} autoComplete="off" />, "after this the idea expires unless research has finished")}
          {field("ai-f", "Strategy family (optional)", <select id="ai-f" className="input" value={f.family} onChange={set("family")}><option value="">Not stated</option><option value="TREND_BREAKOUT">Trend breakout</option><option value="TREND_PULLBACK">Trend pullback</option><option value="MEAN_REVERSION">Reversal at a swing extreme</option><option value="MOMENTUM">Momentum continuation</option></select>)}
          <div><Button type="submit" variant="primary" disabled={submit.isPending}>Submit the idea</Button></div>
          {problem && <p className="small" role="alert">{problem}</p>}
          {refused && <div className="small" role="alert" data-testid="idea-refused"><b>Not created.</b><ul className="plain">{(refused.reasons.length ? refused.reasons : ["the server refused it"]).map((r) => <li key={r}>{ideaProblemText(r)}</li>)}</ul></div>}
        </form>
      )}
    </div>
  );
}
