"use client";
/**
 * An administrator's own idea (replaces the classic AdminIdeaForm). The same hook (useSubmitAdminIdea), the same body built the same way, the same browser-side checks and the same refusal
 * wording (ideaProblemText). The server checks every scanner rule and the safety state; nothing here orders, sizes, approves or distributes anything.
 */
import { useState, type FormEvent } from "react";
import { useSubmitAdminIdea, type AdminIdeaBodyT } from "@/api/adminIdeaHooks";
import { ApiError } from "@/state/dataState";
import { ideaProblemText } from "@/components/desk/AdminIdeaForm";
import { Button, Callout, Panel, SelectField, TextField } from "@/ds/components";

type Body = AdminIdeaBodyT;
const num = (s: string): number => (s.trim() === "" ? NaN : Number(s.trim()));
const EMPTY = { underlying: "", side: "BUY", entryKind: "at", entryLow: "", entryHigh: "", stopLoss: "", targets: "", invalidationPrice: "", invalidationCondition: "", thesis: "", timeframe: "INTRADAY", ttl: "240", family: "" };

/** Builds exactly the classic body and runs exactly the classic checks: returns the body, or the problem text. */
export function ideaBody(f: typeof EMPTY): Body | string {
  const targets = f.targets.split(",").map(num), low = num(f.entryLow), high = f.entryKind === "at" ? low : num(f.entryHigh);
  const body: Body = { underlying: f.underlying.trim().toUpperCase(), side: f.side as Body["side"], entryKind: f.entryKind as Body["entryKind"], entryLow: low, entryHigh: high, stopLoss: num(f.stopLoss), targets,
    invalidationPrice: num(f.invalidationPrice), invalidationCondition: f.invalidationCondition.trim(), thesis: f.thesis.trim(), timeframe: f.timeframe as Body["timeframe"], ttlMinutes: num(f.ttl), ...(f.family ? { family: f.family as NonNullable<Body["family"]> } : {}) };
  if (!/^[A-Z0-9&_-]{1,20}$/.test(body.underlying)) return "Enter the instrument's trading symbol, for example NIFTY.";
  if (![low, high, body.stopLoss, body.invalidationPrice, ...targets].every((x) => Number.isFinite(x) && x > 0) || targets.length < 1 || targets.length > 3) return "Enter the entry, stop-loss, invalidation level and one to three targets as prices above zero (targets separated by commas).";
  if (body.thesis.length < 20) return "State the thesis in at least 20 characters: what you expect and why.";
  if (body.invalidationCondition.length < 10) return "Say in at least 10 characters what would prove the idea wrong.";
  if (!Number.isInteger(body.ttlMinutes) || body.ttlMinutes < 5 || body.ttlMinutes > 10_080) return "The idea's lifetime must be 5 to 10080 minutes.";
  return body;
}

export function IdeaTab({ onOpen }: { onOpen: (id: string) => void }) {
  const submit = useSubmitAdminIdea(), [f, setF] = useState(EMPTY), [problem, setProblem] = useState<string | null>(null);
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const onSubmit = (e: FormEvent) => { e.preventDefault(); setProblem(null); const b = ideaBody(f); if (typeof b === "string") { setProblem(b); return; } submit.mutate(b); };
  const refused = submit.error instanceof ApiError ? submit.error : null;
  return (
    <Panel title="Submit an idea of your own">
      <div className="opp-stack" data-testid="admin-idea">
        <p className="opp-p">Your own idea becomes a candidate of origin <strong>Administrator&rsquo;s idea</strong>, kept apart from channel claims and the scanner&rsquo;s own finds. It must pass the same rules as a scanner candidate (a protective stop, targets on the profit side, the minimum reward to risk, and the structure check when the feed&rsquo;s bars are fresh), and it is then researched and risk-checked like any other. It orders, sizes and approves nothing.</p>
        {submit.isSuccess ? (
          <div role="status" className="opp-stack" data-testid="idea-created">
            <p className="opp-p"><strong>{submit.data.state === "DUPLICATE" ? "Already submitted today." : "New candidate created."}</strong> {submit.data.note}</p>
            {!submit.data.structureChecked && <Callout tone="warn">The structure check could not run: {submit.data.structureReason ?? "no fresh bars"}. It is recorded as missing evidence, not as a pass.</Callout>}
            <div className="opp-row"><Button variant="primary" onClick={() => onOpen(submit.data.candidateId)}>Open it</Button><Button onClick={() => { submit.reset(); setF(EMPTY); }}>Submit another idea</Button></div>
          </div>
        ) : (
          <form className="opp-stack" onSubmit={onSubmit} noValidate aria-label="Submit an idea of your own">
            <div className="opp-form">
              <TextField id="ai-u" label="Instrument" value={f.underlying} onChange={set("underlying")} autoComplete="off" hint="the trading symbol, for example NIFTY" />
              <SelectField id="ai-s" label="Side" value={f.side} onChange={set("side")} options={[{ value: "BUY", label: "Buy" }, { value: "SELL", label: "Sell" }]} />
              <SelectField id="ai-k" label="Entry" value={f.entryKind} onChange={set("entryKind")} options={[{ value: "at", label: "At a price" }, { value: "above", label: "Above a price" }, { value: "below", label: "Below a price" }, { value: "range", label: "In a range" }]} />
              <TextField id="ai-el" label={f.entryKind === "at" ? "Entry price" : "Entry range low"} inputMode="decimal" value={f.entryLow} onChange={set("entryLow")} autoComplete="off" />
              {f.entryKind !== "at" && <TextField id="ai-eh" label="Entry range high" inputMode="decimal" value={f.entryHigh} onChange={set("entryHigh")} autoComplete="off" hint="the same as the low for a single price" />}
              <TextField id="ai-sl" label="Stop-loss" inputMode="decimal" value={f.stopLoss} onChange={set("stopLoss")} autoComplete="off" />
              <TextField id="ai-ip" label="Invalidation level" inputMode="decimal" value={f.invalidationPrice} onChange={set("invalidationPrice")} autoComplete="off" hint="the price beyond which the idea is wrong: at the stop, or between it and the entry" />
              <TextField id="ai-ic" label="What would prove it wrong" value={f.invalidationCondition} onChange={set("invalidationCondition")} autoComplete="off" maxLength={300} />
              <TextField id="ai-t" label="Targets" inputMode="decimal" value={f.targets} onChange={set("targets")} autoComplete="off" hint="one to three, separated by commas, each further from the entry" />
              <div className="ds-field opp-wide">
                <label className="ds-label" htmlFor="ai-th">Thesis</label>
                <textarea id="ai-th" className="ds-textarea" rows={3} value={f.thesis} onChange={set("thesis")} maxLength={1000} aria-describedby="ai-th-hint" />
                <span className="ds-hint" id="ai-th-hint">what you expect and why, in your own words (20 to 1000 characters)</span>
              </div>
              <SelectField id="ai-tf" label="Horizon" value={f.timeframe} onChange={set("timeframe")} options={[{ value: "INTRADAY", label: "Intraday" }, { value: "POSITIONAL", label: "Positional" }, { value: "SCALPING", label: "Scalping" }]} />
              <TextField id="ai-ttl" label="Lifetime (minutes)" inputMode="numeric" value={f.ttl} onChange={set("ttl")} autoComplete="off" hint="after this the idea expires unless research has finished" />
              <SelectField id="ai-f" label="Strategy family (optional)" value={f.family} onChange={set("family")} options={[{ value: "", label: "Not stated" }, { value: "TREND_BREAKOUT", label: "Trend breakout" }, { value: "TREND_PULLBACK", label: "Trend pullback" }, { value: "MEAN_REVERSION", label: "Reversal at a swing extreme" }, { value: "MOMENTUM", label: "Momentum continuation" }]} />
            </div>
            <div><Button type="submit" variant="primary" disabled={submit.isPending}>{submit.isPending ? "Submitting…" : "Submit the idea"}</Button></div>
            {problem && <p className="ds-error-text" role="alert">{problem}</p>}
            {refused && <div className="ds-callout" data-tone="bad" role="alert" data-testid="idea-refused"><div><strong>Not created.</strong><ul className="opp-plain">{(refused.reasons.length ? refused.reasons : ["the server refused it"]).map((r) => <li key={r}>{ideaProblemText(r)}</li>)}</ul></div></div>}
          </form>
        )}
      </div>
    </Panel>
  );
}
