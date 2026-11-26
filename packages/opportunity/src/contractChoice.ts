import { validateStopLoss } from "@twins/stop-loss";

/**
 * CONTRACT CHOICE FOR A SCANNER CANDIDATE (owner decision D22, 19 November 2026: "You pick it"). The scanner finds setups on an INDEX, which cannot be sized or traded.
 * The person chooses ONE quoted option contract for it and types that contract's own levels (premiums); the result is a NEW candidate that goes through research, risk,
 * sizing and the person's approval like any other. Nothing is chosen, priced or levelled automatically. Pure rules: the route stores what passes.
 *
 *   - ONLY a scanner candidate that names no contract, still active.
 *   - BUYING an option in the setup's direction only: a BUY (bullish) setup takes a call (CE), a SELL (bearish) setup takes a put (PE). Selling options is not offered: the
 *     platform does not size short options (no margin model), and a bought option's loss is limited to its premium.
 *   - ONLY a contract the latest option-data press QUOTED (so research and sizing have its own premium); an expiry already past is refused.
 *   - The levels are the person's, in premium terms, and must pass the MANDATORY STOP-LOSS RULE exactly as the decision engine applies it; targets above the entry, in order.
 * Futures are not offered yet: the candidate, research and paper-pricing models carry options and equities only (a future priced by its index symbol would repeat defect F-1).
 */
export interface QuotedOption { exchange: string; underlying: string; expiry: string; strike: number; optionType: "CE" | "PE"; premium: number | null; bid: number | null; ask: number | null; asOf: string }
export interface ChoiceParent { id: string; /** only "INDEPENDENT" (a scanner candidate) can take a contract */ source: string; state: string; underlying: string; exchange: string; side: "BUY" | "SELL"; strike: number | null; optionType: string | null; expiresAt: Date }
export interface ContractPick { expiry: string; strike: number; optionType: "CE" | "PE" }
export interface PickLevels { entry: number; stopLoss: number; targets: number[] }
const ACTIVE = new Set(["NEW", "IN_RESEARCH", "READY_FOR_DECISION"]);
export const allowedOptionType = (side: ChoiceParent["side"]): "CE" | "PE" => (side === "BUY" ? "CE" : "PE");

/** Why this candidate cannot take a contract at all, or null. */
export function parentProblem(p: ChoiceParent, now: Date): string | null {
  if (p.source !== "INDEPENDENT") return "not_a_scanner_candidate";
  if (p.strike !== null || p.optionType !== null) return "already_names_a_contract";
  if (!ACTIVE.has(p.state) || p.expiresAt.getTime() <= now.getTime()) return "candidate_not_active";
  return null;
}
/** The contracts the person may choose from: quoted, of the allowed type, same underlying, expiry not past; nearest expiry first, then by strike. */
export function contractChoices(p: ChoiceParent, quoted: readonly QuotedOption[], now: Date): QuotedOption[] {
  const today = now.toISOString().slice(0, 10), type = allowedOptionType(p.side);
  return quoted.filter((q) => q.underlying === p.underlying && q.optionType === type && q.expiry >= today).sort((a, b) => (a.expiry === b.expiry ? a.strike - b.strike : a.expiry < b.expiry ? -1 : 1));
}
const pos = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
/** Problems with a choice, as codes the screen turns into sentences. Empty = it may be stored. */
export function checkContractChoice(p: ChoiceParent, pick: ContractPick, levels: PickLevels, quoted: readonly QuotedOption[], now: Date): string[] {
  const out: string[] = [], parent = parentProblem(p, now);
  if (parent) return [parent];
  if (pick.optionType !== allowedOptionType(p.side)) out.push("option_type_against_setup");
  if (!contractChoices(p, quoted, now).some((q) => q.expiry === pick.expiry && q.strike === pick.strike && q.optionType === pick.optionType)) out.push("contract_not_quoted");
  if (!pos(levels.entry)) out.push("entry_invalid");
  if (!Array.isArray(levels.targets) || levels.targets.length < 1 || levels.targets.length > 3 || !levels.targets.every(pos)) out.push("targets_invalid");
  else if (pos(levels.entry) && levels.targets.some((t, i) => t <= levels.entry || (i > 0 && t <= (levels.targets[i - 1] as number)))) out.push("targets_not_above_entry_in_order");
  const stop = validateStopLoss({ instrumentType: "option", side: "buy", optionType: pick.optionType, stopLoss: levels.stopLoss, entryPrice: pos(levels.entry) ? levels.entry : null, levelBasis: "premium" });
  if (stop.result !== "VALID") out.push(`stop_loss_${String(stop.reasonCode ?? stop.result).toLowerCase()}`.slice(0, 60));
  return out;
}
