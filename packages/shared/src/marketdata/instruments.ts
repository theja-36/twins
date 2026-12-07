/**
 * R4-E: the canonical instruments TWINS can check across providers, with each provider's key and the BASIS for that key. A key whose basis is not verified is marked so; the provider's response
 * must echo the requested key exactly (an observation with another identity is INSTRUMENT_MISMATCH), so a wrong mapping fails closed instead of returning another instrument's price.
 * Only indices are listed: they are what the existing engines read for market context, and they need no contract-expiry handling.
 */
export interface ProviderKey { key: string; verified: boolean; basis: string }
export interface CanonicalInstrument { id: string; exchange: string; segment: "INDEX"; symbol: string; providers: Partial<Record<"kite" | "upstox" | "dhan", ProviderKey>> }

export const CANONICAL_INDICES: readonly CanonicalInstrument[] = [
  { id: "NSE:NIFTY 50", exchange: "NSE", segment: "INDEX", symbol: "NIFTY 50", providers: {
    kite: { key: "NSE:NIFTY 50", verified: true, basis: "Kite identifies instruments as exchange:tradingsymbol (market-quotes page, read 2026-11-15); this key was present in the real instruments dump of 2026-10-31 (token 256265)." },
    upstox: { key: "NSE_INDEX|Nifty 50", verified: true, basis: "Confirmed 2026-12-07 on Upstox's official pages: the Option Contracts and Put/Call Option Chain pages use NSE_INDEX|Nifty 50 as the underlying instrument_key (sample request and response), and the Full Market Quotes V3 page shows the index under NSE_INDEX:Nifty 50." },
    dhan: { key: "13", verified: true, basis: "Confirmed 2026-12-07 on Dhan's official documentation (docs.dhanhq.co): the Get Expiry List page says to enter \"the underlying's security ID and segment, for example 13 and IDX_I for NIFTY\", and the Get Option Chain sample is \"NIFTY (13)\" with UnderlyingSeg IDX_I." },
  } },
  { id: "NSE:NIFTY BANK", exchange: "NSE", segment: "INDEX", symbol: "NIFTY BANK", providers: {
    kite: { key: "NSE:NIFTY BANK", verified: true, basis: "Present in the real Kite instruments dump of 2026-10-31 (token 260105)." },
    upstox: { key: "NSE_INDEX|Nifty Bank", verified: true, basis: "Confirmed 2026-12-07 on Upstox's official Market Data Feed V3 page, whose subscription example names NSE_INDEX|Nifty Bank." },
    dhan: { key: "25", verified: true, basis: "Confirmed 2026-12-07 on Dhan's official segment instrument list (GET api.dhan.co/v2/instrument/IDX_I): the row NSE,I,25,…,INDEX,25,BANKNIFTY,BANKNIFTY,Nifty Bank." },
  } },
  { id: "BSE:SENSEX", exchange: "BSE", segment: "INDEX", symbol: "SENSEX", providers: {
    kite: { key: "BSE:SENSEX", verified: true, basis: "Present in the real Kite instruments dump of 2026-10-31 (token 265)." },
    upstox: { key: "BSE_INDEX|SENSEX", verified: false, basis: "Format documented; exact symbol not confirmed against the Upstox instrument master (no official page read on 2026-12-07 names it). Not requested until confirmed." },
    dhan: { key: "51", verified: true, basis: "Confirmed 2026-12-07 on Dhan's official segment instrument list (GET api.dhan.co/v2/instrument/IDX_I): the row BSE,I,51,…,INDEX,51,SENSEX,SENSEX,Sensex." },
  } },
];
export const canonicalIndex = (id: string): CanonicalInstrument | undefined => CANONICAL_INDICES.find((i) => i.id === id);
