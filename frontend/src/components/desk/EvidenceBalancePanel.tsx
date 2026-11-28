"use client";
/**
 * Phase 7 step 9: the candidate's evidence FOR and AGAINST, as the engine recorded it (evidence-balance-v1), plus the levels it kept and the correlated candidates it names. Shown as recorded: nothing is
 * weighed, scored or turned into a verdict here, and a candidate without this evidence (one recorded before step 9) simply shows nothing.
 */
import { kindOf } from "./parts";

type Item = { code: string; note: string };
type Balance = { supporting: Item[]; contradicting: Item[]; neutral: Item[]; missing: string[] };
type Levels = { targets: Array<{ price: number; justified: boolean; reason: string }>; structuralLimit: { level: number } | null };
type Corr = { held: Array<{ underlying: string; correlation: number }>; activePeers: Array<{ underlying: string; correlation: number }>; oppositeSide: Array<{ underlying: string; correlation: number }> };
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const items = (v: unknown): Item[] => arr(v).filter((x): x is Item => typeof x === "object" && x !== null && typeof (x as Item).code === "string" && typeof (x as Item).note === "string").slice(0, 30);
const find = (ev: readonly unknown[], kind: string): Record<string, unknown> | null => (ev.find((e) => kindOf(e) === kind) as Record<string, unknown> | undefined) ?? null;

function List({ title, rows, testId }: { title: string; rows: Item[]; testId: string }) {
  return (
    <div data-testid={testId}>
      <h4 className="small m-0">{title} <span className="muted">({rows.length})</span></h4>
      {rows.length === 0 ? <p className="small muted m-0">none recorded</p> : <ul className="plain small">{rows.map((r, i) => <li key={`${r.code}-${i}`}><code className="xs">{r.code}</code> {r.note}</li>)}</ul>}
    </div>
  );
}
export function EvidenceBalancePanel({ items: ev }: { items: readonly unknown[] }) {
  const b = find(ev, "evidence_balance"), lv = find(ev, "levels") as unknown as Levels | null, cr = find(ev, "correlated_candidates") as unknown as Corr | null;
  if (!b && !lv && !cr) return null;
  const bal: Balance | null = b ? { supporting: items(b["supporting"]), contradicting: items(b["contradicting"]), neutral: items(b["neutral"]), missing: arr(b["missing"]).filter((x): x is string => typeof x === "string").slice(0, 30) } : null;
  const peers = (k: keyof Corr) => arr(cr?.[k]).filter((x): x is { underlying: string; correlation: number } => typeof x === "object" && x !== null && typeof (x as { underlying?: unknown }).underlying === "string");
  return (
    <div className="grid mb-3" data-testid="evidence-balance">
      {bal && <>
        <p className="small m-0">Evidence for and against, sorted by the engine. It is <b>not a verdict</b>, a probability or a recommendation.</p>
        <List title="Supporting" rows={bal.supporting} testId="ev-supporting" />
        <List title="Contradicting" rows={bal.contradicting} testId="ev-contradicting" />
        {bal.neutral.length > 0 && <List title="Neutral" rows={bal.neutral} testId="ev-neutral" />}
        <div data-testid="ev-missing"><h4 className="small m-0">Missing <span className="muted">({bal.missing.length})</span></h4>{bal.missing.length === 0 ? <p className="small muted m-0">nothing recorded as missing</p> : <p className="small m-0">{bal.missing.join(", ")}</p>}</div>
      </>}
      {lv && Array.isArray(lv.targets) && (
        <div data-testid="ev-levels"><h4 className="small m-0">Targets and structure</h4>
          <ul className="plain small">{lv.targets.slice(0, 3).map((t) => <li key={t.price}><span className="num">{t.price}</span>: {t.justified ? "kept" : "not kept"} ({t.reason})</li>)}</ul>
          {lv.structuralLimit && <p className="xs muted m-0">The nearest opposing swing level is {lv.structuralLimit.level}.</p>}
        </div>
      )}
      {cr && (
        <div data-testid="ev-correlated"><h4 className="small m-0">Correlated instruments</h4>
          <ul className="plain small">
            {peers("held").map((p) => <li key={`h-${p.underlying}`}>Held a weaker proposal on {p.underlying} (correlation {p.correlation})</li>)}
            {peers("activePeers").map((p) => <li key={`a-${p.underlying}`}>An active candidate on {p.underlying} is on the same side (correlation {p.correlation})</li>)}
            {peers("oppositeSide").map((p) => <li key={`o-${p.underlying}`}>{p.underlying} moves with it (correlation {p.correlation}) and has a proposal on the other side</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}
