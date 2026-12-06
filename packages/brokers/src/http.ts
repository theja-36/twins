import { liveMasterSwitchOn } from "@twins/config";

/**
 * The ONE network door of every trader broker adapter. Three kinds of call:
 *   AUTH   signing in (token exchange, consent)               } allowed whenever a transport is configured
 *   READ   profile, funds, quotes, margin, order book, positions } (the trader connects and verifies ahead of the switch)
 *   ORDER  place, modify, cancel                               -> refused unless the server master switch is on (the shared guard's liveAllowed)
 * `LOCKED_BROKER_HTTP` refuses everything and is the default of every adapter: a working transport must be passed in by the server, which does so only through
 * `brokerHttpForEnv`. Tests use recorded/fake transports only; the unit suite's network guard refuses any real socket.
 * Requests go to https only, to the hosts the broker's registry entry lists; anything else is refused before a socket is opened. No header or body is ever logged here.
 */
export type CallKind = "AUTH" | "READ" | "ORDER";
export type HttpMethod = "GET" | "POST" | "PUT" | "DELETE";
export interface BrokerHttpRequest { kind: CallKind; method: HttpMethod; url: string; headers?: Record<string, string>; form?: Record<string, string>; json?: unknown; /** a binary answer (a gzip file) comes back base64-encoded */ binary?: boolean }
export interface BrokerHttpResponse { status: number; body: string }
export interface BrokerHttp { send(r: BrokerHttpRequest): Promise<BrokerHttpResponse> }

export class BrokerTransportLocked extends Error { constructor(readonly kind: CallKind) { super("broker_transport_locked"); this.name = "BrokerTransportLocked"; } }
export const LOCKED_BROKER_HTTP: BrokerHttp = Object.freeze({ send: async (r: BrokerHttpRequest): Promise<never> => { throw new BrokerTransportLocked(r.kind); } });

/** Wraps a transport so ORDER calls are refused (the master switch is off). AUTH and READ pass through. */
export const lockOrders = (inner: BrokerHttp): BrokerHttp => ({ send: async (r) => { if (r.kind === "ORDER") throw new BrokerTransportLocked("ORDER"); return inner.send(r); } });

/** The transport the server uses: order calls are locked unless the master switch is on. With no inner transport everything is locked. */
export function brokerHttpForEnv(env: Record<string, string | undefined>, inner: BrokerHttp | null): BrokerHttp {
  if (!inner) return LOCKED_BROKER_HTTP;
  return liveMasterSwitchOn(env) ? inner : lockOrders(inner);
}

export interface FetchHttpOptions { allowedHosts: readonly string[]; timeoutMs?: number; fetchImpl?: typeof fetch }
/** The real transport (production only): https, allow-listed hosts, a timeout, no redirects followed, a bounded body. */
export function fetchBrokerHttp(o: FetchHttpOptions): BrokerHttp {
  const hosts = new Set(o.allowedHosts), timeout = o.timeoutMs ?? 8_000, f = o.fetchImpl ?? fetch;
  return {
    async send(r) {
      let u: URL; try { u = new URL(r.url); } catch { throw new Error("broker_url_invalid"); }
      if (u.protocol !== "https:" || !hosts.has(u.hostname)) throw new Error("broker_host_not_allowed");
      const headers: Record<string, string> = { accept: "application/json", ...(r.headers ?? {}) };
      let body: string | undefined;
      if (r.form) { headers["content-type"] = "application/x-www-form-urlencoded"; body = new URLSearchParams(r.form).toString(); }
      else if (r.json !== undefined) { headers["content-type"] = "application/json"; body = JSON.stringify(r.json); }
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeout);
      try {
        const res = await f(u, { method: r.method, headers, ...(body !== undefined ? { body } : {}), redirect: "manual", signal: ctl.signal });
        if (r.binary) { const buf = Buffer.from(await res.arrayBuffer()); return { status: res.status, body: buf.length > 60_000_000 ? "" : buf.toString("base64") }; }
        const text = await res.text();
        return { status: res.status, body: text.length > 4_000_000 ? text.slice(0, 4_000_000) : text };
      } finally { clearTimeout(t); }
    },
  };
}
