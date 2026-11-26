/**
 * R4-E: the canonical instruments TWINS can check across providers, with each provider's key and the BASIS for that key. A key whose basis is not verified is marked so; the provider's response
 * must echo the requested key exactly (an observation with another identity is INSTRUMENT_MISMATCH), so a wrong mapping fails closed instead of returning another instrument's price.
 * Only indices are listed: they are what the existing engines read for market context, and they need no contract-expiry handling.
 */
export interface ProviderKey { key: string; verified: boolean; basis: string }
export interface CanonicalInstrument { id: string; exchange: string; segment: "INDEX"; symbol: string; providers: Partial<Record<"kite" | "upstox", ProviderKey>> }

export const CANONICAL_INDICES: readonly CanonicalInstrument[] = [
  { id: "NSE:NIFTY 50", exchange: "NSE", segment: "INDEX", symbol: "NIFTY 50", providers: {
    kite: { key: "NSE:NIFTY 50", verified: true, basis: "Kite identifies instruments as exchange:tradingsymbol (market-quotes page, read 2026-11-15); this key was present in the real instruments dump of 2026-10-31 (token 256265)." },
    upstox: { key: "NSE_INDEX|Nifty 50", verified: false, basis: "Upstox documents instrument_key as <segment>|<trading_symbol> (instruments page, read 2026-11-15). The exact index symbol is NOT confirmed against the instrument master; confirm at the first authorised run." },
  } },
  { id: "NSE:NIFTY BANK", exchange: "NSE", segment: "INDEX", symbol: "NIFTY BANK", providers: {
    kite: { key: "NSE:NIFTY BANK", verified: true, basis: "Present in the real Kite instruments dump of 2026-10-31 (token 260105)." },
    upstox: { key: "NSE_INDEX|Nifty Bank", verified: false, basis: "Format documented; exact symbol not confirmed against the Upstox instrument master." },
  } },
  { id: "BSE:SENSEX", exchange: "BSE", segment: "INDEX", symbol: "SENSEX", providers: {
    kite: { key: "BSE:SENSEX", verified: true, basis: "Present in the real Kite instruments dump of 2026-10-31 (token 265)." },
    upstox: { key: "BSE_INDEX|SENSEX", verified: false, basis: "Format documented; exact symbol not confirmed against the Upstox instrument master." },
  } },
];
export const canonicalIndex = (id: string): CanonicalInstrument | undefined => CANONICAL_INDICES.find((i) => i.id === id);
