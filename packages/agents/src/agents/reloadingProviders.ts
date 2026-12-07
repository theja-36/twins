import { statSync } from "node:fs";
import { AgentUnavailableError } from "../contract";
import { fileInstrumentReference, type InstrumentReference } from "./instrumentReference";
import { fileOptionsChainProvider, fileOptionsQuoteProvider, fileQuoteProvider, type OptionsChainProvider, type OptionsQuoteProvider, type QuoteProvider } from "./quoteProviders";
import { fileNewsProvider, type NewsProvider } from "./newsProviders";
import { fileEconomicCalendar, type EconomicCalendarProvider } from "./calendarProviders";
import { fileMacroProvider, type MacroContextProvider } from "./macroProvider";

/**
 * RE-READING snapshot sources (`reload:<path>`) for the four files the owner feed's option refresh writes: the instrument reference, instrument quotes, option quotes and the option chain.
 * A `file:` source is read once when the process starts and a missing file stops start-up. A `reload:` source may not exist yet and is replaced while the process runs, so it is read again whenever the
 * file changes (same inode / modification time / size rule as the price-bar sources).
 *   - NO FILE YET: the quote, option-quote and chain sources answer "nothing for this instrument" (null), which every agent already treats as missing evidence, never as a pass. The instrument reference
 *     cannot answer "not listed" for a contract it never loaded, so it refuses with `INSTRUMENT_REFERENCE_NOT_LOADED`: the instrument is UNAVAILABLE for verification, never verified and never blocked on a guess.
 *   - A FILE THAT DOES NOT LOAD is an error on every call, and the previous snapshot is never served in its place.
 * The loaders are the same strict ones the `file:` sources use.
 */
function reloading<T>(path: string, load: (path: string) => T): () => T | null {
  let signature: string | null = null, current: T | null = null;
  return () => {
    let st; try { st = statSync(path); } catch { signature = null; current = null; return null; }
    const s = `${st.ino}:${st.mtimeMs}:${st.size}`;
    if (s !== signature) { current = null; signature = null; current = load(path); signature = s; } // a failure leaves nothing loaded, so the next call tries (and fails) again
    return current;
  };
}
const nameOf = <T extends { name: string }>(get: () => T | null): string => { try { return get()?.name ?? "reload:none"; } catch { return "reload:none"; } };
export function reloadingQuoteProvider(path: string): QuoteProvider { const get = reloading(path, fileQuoteProvider); return { get name() { return nameOf(get); }, quote: async (q) => { const p = get(); return p ? p.quote(q) : null; } }; }
export function reloadingOptionsQuoteProvider(path: string): OptionsQuoteProvider { const get = reloading(path, fileOptionsQuoteProvider); return { get name() { return nameOf(get); }, quote: async (q) => { const p = get(); return p ? p.quote(q) : null; } }; }
export function reloadingOptionsChainProvider(path: string): OptionsChainProvider { const get = reloading(path, fileOptionsChainProvider); return { get name() { return nameOf(get); }, chain: async (q) => { const p = get(); return p ? p.chain(q) : null; } }; }
/**
 * Phase 3.1: the evidence-ledger news file (`scripts/ops/ledger-news-export.ts`), rewritten on a schedule while the worker runs. NO FILE YET: the snapshot time is unknown and the items call
 * refuses, so the News / Sentiment agent is UNAVAILABLE (never a pass, never "no news"). A file that does not load is an error on every call.
 */
export function reloadingNewsProvider(path: string): NewsProvider {
  const get = reloading(path, fileNewsProvider);
  return {
    get name() { return nameOf(get); }, get asOf() { try { return get()?.asOf ?? null; } catch { return null; } },
    items: async (q) => { const p = get(); if (!p) throw new Error("no news snapshot has been written yet"); return p.items(q); },
  };
}
export function reloadingInstrumentReference(path: string): InstrumentReference {
  const get = reloading(path, fileInstrumentReference);
  const need = (): InstrumentReference => { const r = get(); if (!r) throw new AgentUnavailableError("INSTRUMENT_REFERENCE_NOT_LOADED", "no instrument reference snapshot has been written yet; the instrument cannot be verified"); return r; };
  return {
    get name() { return nameOf(get); }, get asOf() { try { return get()?.asOf ?? null; } catch { return null; } },
    supportsMarket: async (m) => need().supportsMarket(m), underlyingKnown: async (m, u) => need().underlyingKnown(m, u), lookup: async (q) => need().lookup(q), listedExpiries: async (m, u, t) => need().listedExpiries(m, u, t),
  };
}
/**
 * FRED world data (owner decision 7 Dec 2026): the macro context and the economic calendar written by the provider exporter (`scripts/ops/provider-exporter.ts`, a separate container) while the
 * worker runs. Same rules as above; a missing, invalid or stale file never stops the process and never passes:
 *   - MACRO: no file yet = "no context for this market" (null), so the Macro / Global agent is UNAVAILABLE (MACRO_CONTEXT_NOT_AVAILABLE); a file that does not load throws on every call
 *     (MACRO_PROVIDER_UNAVAILABLE); a stale file is judged by the agent from the snapshot's own `as_of` (MACRO_CONTEXT_TOO_OLD), exactly as for a `file:` source.
 *   - ECONOMIC CALENDAR: no file yet or a file that does not load = the coverage cannot be known, so reading it refuses with CALENDAR_PROVIDER_UNAVAILABLE and the Market Calendar agent is
 *     UNAVAILABLE; `events` throws too. A stale file is judged by the agent from its `as_of` and coverage, as for a `file:` source.
 */
export function reloadingMacroProvider(path: string): MacroContextProvider {
  const get = reloading(path, fileMacroProvider);
  return { get name() { return nameOf(get); }, context: async (q) => { const p = get(); return p ? p.context(q) : null; } };
}
export function reloadingEconomicCalendar(path: string): EconomicCalendarProvider {
  const get = reloading(path, fileEconomicCalendar);
  const need = (): EconomicCalendarProvider => {
    let p: EconomicCalendarProvider | null;
    try { p = get(); } catch { p = null; }
    if (!p) throw new AgentUnavailableError("CALENDAR_PROVIDER_UNAVAILABLE", "no valid economic calendar snapshot has been written yet; scheduled events cannot be checked");
    return p;
  };
  return {
    get name() { return nameOf(get); }, get asOf() { try { return get()?.asOf ?? null; } catch { return null; } },
    get coverage() { return need().coverage; },
    events: async (q) => need().events(q),
  };
}
