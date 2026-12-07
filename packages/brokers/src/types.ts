import type { BrokerExecutionAdapter, LiveContract } from "@twins/execution";

/** The brokers a trader can connect for their OWN live trading (owner decision, 5 Dec 2026). The administrator's read-only market-data Kite connection is separate and unchanged. */
export const BROKER_IDS = ["kite", "upstox", "dhan", "angelone", "groww"] as const;
export type BrokerId = (typeof BROKER_IDS)[number];
export const isBrokerId = (v: unknown): v is BrokerId => typeof v === "string" && (BROKER_IDS as readonly string[]).includes(v);

/** One instrument from a broker's own instrument master, normalised to TWINS' exchange names (NSE, BSE, NFO, BFO). `tickSize` is a decimal string (exact grid checks). */
export interface InstrumentRecord {
  exchange: string; tradingSymbol: string; /** the broker's own id: Kite instrument_token, Upstox instrument_key, Dhan security id, Angel symbol token, Groww exchange token */ token: string;
  segment: string; underlying: string; instrumentType: "future" | "option" | "equity"; expiry: string | null; strike: number | null; optionType: "CE" | "PE" | null;
  lotSize: number; tickSize: string; freezeQuantity: number | null;
}
export type InstrumentLookup = (c: LiveContract) => Promise<InstrumentRecord | null>;

/** A net position at the broker (the day's net book). */
export interface BrokerPosition { exchange: string; tradingSymbol: string; product: string; quantity: number; averagePrice: number | null; lastPrice: number | null; pnl: number | null; realised: number | null; unrealised: number | null }

/** The trader's own broker session, decrypted server-side only. Never logged, never sent to a browser. */
export interface BrokerSession { accessToken: string; /** ISO */ expiresAt: string; accountRef: string | null; refreshToken?: string; feedToken?: string }
/** The trader's own API app credentials (the broker's model: Kite api key + secret, Upstox client id + secret, Dhan app id + secret + client id, Angel api key, Groww api key + secret). */
export type AppCredentials = Readonly<Record<string, string>>;

/** The port every per-trader broker adapter implements: the execution port plus the reads the Live Orders screen needs. */
export interface TraderBrokerAdapter extends BrokerExecutionAdapter {
  readonly kind: "BROKER";
  readonly broker: BrokerId;
  /** Whether the broker accepts a resting stop (SL / SL-M) order through this API. */
  readonly supportsStopOrders: boolean;
  positions(): Promise<BrokerPosition[]>;
  /** A cheap authenticated read proving the session works; returns a MASKED account reference. */
  verify(): Promise<{ accountRef: string | null }>;
}

/** A read the broker answered with "your session is not valid" (expired, revoked, logged out). The connection must sign in again. */
export class BrokerSessionInvalid extends Error { constructor(readonly code: string) { super(code); this.name = "BrokerSessionInvalid"; } }
/** A read that failed for another reason (network, 5xx, unreadable). Nothing was changed at the broker. */
export class BrokerReadFailed extends Error { constructor(readonly code: string) { super(code); this.name = "BrokerReadFailed"; } }

/** Masks an account / client id for display and audit: the last 4 characters only. */
export const maskAccount = (v: unknown): string | null => { if (typeof v !== "string" || !v.trim()) return null; const s = v.trim().replace(/[^A-Za-z0-9_-]/g, ""); return s ? `***${s.slice(-4)}` : null; };
