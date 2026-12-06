import { BrokerOutcomeUnknown, BrokerRejection, type BrokerInstrument, type LiveContract } from "@twins/execution";
import type { BrokerHttp } from "./http";
import { InstrumentIndex } from "./instruments";
import type { AppCredentials, BrokerSession, InstrumentLookup, InstrumentRecord } from "./types";

export interface AdapterOptions {
  /** The transport. Default: LOCKED (every call refused). The server passes `brokerHttpForEnv(...)`, which locks ORDER calls while the master switch is off. */
  http?: BrokerHttp;
  session: BrokerSession;
  app: AppCredentials;
  instruments: InstrumentLookup;
  now?: () => Date;
}
/** Helpers every adapter shares: instrument resolution (a missing instrument is a REJECTION, nothing is sent) and the clock. */
export abstract class AdapterBase {
  protected constructor(protected readonly o: AdapterOptions) {}
  protected now(): Date { return (this.o.now ?? (() => new Date()))(); }
  async instrument(c: LiveContract): Promise<BrokerInstrument | null> { const r = await this.o.instruments(c); return r ? InstrumentIndex.toBroker(r) : null; }
  protected async resolve(c: LiveContract): Promise<InstrumentRecord> { const r = await this.o.instruments(c); if (!r) throw new BrokerRejection("INSTRUMENT_NOT_FOUND"); return r; }
  protected need(key: string): string { const v = this.o.app[key]; if (!v) throw new BrokerRejection("APP_CREDENTIALS_MISSING"); return v; }
  /** A well-formed order id or a refusal (an id is only ever put in a URL after this check). */
  protected static orderId(id: string, re: RegExp): string { if (!re.test(id)) throw new BrokerRejection("INVALID_ORDER_ID"); return id; }
  protected static unknownIfMissing<T>(v: T | null | undefined, code: string): T { if (v === null || v === undefined) throw new BrokerOutcomeUnknown(code); return v; }
}
