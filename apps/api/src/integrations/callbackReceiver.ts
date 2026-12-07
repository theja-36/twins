import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

/**
 * THE PROVIDER CALLBACK RECEIVER (`provider-callback-v1`): the one address a broker's browser sign-in (Kite Connect login, Upstox OAuth) returns to on a local installation.
 *
 * Why it exists. A provider returns the browser ONLY to the redirect URL saved in the person's app at the provider; TWINS cannot change that per request. On a local installation that URL is a loopback
 * address with its own port (`TWINS_PROVIDER_CALLBACK_URL`, e.g. http://127.0.0.1:8765/callback). Something must be listening there BEFORE the provider's page is opened, or the sign-in succeeds at the
 * provider and the browser lands on "connection refused". This module is that listener, owned by the API process: started with it, stopped with it, and asked whether it is really answering before any
 * sign-in is started (`ready`).
 *
 * What it does, and nothing else:
 *   - LOOPBACK ONLY. It binds 127.0.0.1 and nothing else; a configured address that is not a literal loopback http address stops start-up.
 *   - ONE ROUTE. `GET <path>` takes the provider's return and sends the browser on (302) to the hub's return page on the ONE configured public origin, carrying ONLY a well-formed one-time code
 *     (`request_token` or `code`) and `state`. Every other parameter is dropped. The destination is fixed by configuration: nothing in the request can name it.
 *   - IT COMPLETES NOTHING. It holds no session, opens no secret and calls no provider. The exchange happens only when the signed-in hub submits the code and the state to the API, which verifies the state
 *     (issued to that user and connection, unexpired, single use) exactly as before.
 *   - NOTHING SENSITIVE IS KEPT. The address of a request is never logged or stored; log lines carry an event name and a fixed outcome only. Responses are never cached and send no referrer.
 *   - HONEST ABOUT ITSELF. A port that cannot be bound (in use, not permitted) does not stop the API: the receiver reports FAILED with a fixed reason, sign-in is refused while it is not ready, and the
 *     next readiness check tries to bind again.
 */
export const CALLBACK_RECEIVER_VERSION = "provider-callback-v1";
export const CALLBACK_URL_ENV = "TWINS_PROVIDER_CALLBACK_URL", PUBLIC_ORIGIN_ENV = "TWINS_PUBLIC_ORIGIN", HUB_RETURN_PATH = "/provider-return";
export interface CallbackConfig { /** Exactly what must be saved at the provider. */ url: string; host: "127.0.0.1"; port: number; path: string; /** Where the browser is sent on: the hub's return page on the public origin. */ forwardTo: string }
export type CallbackNotReady = "not_listening" | "port_in_use" | "bind_refused" | "bind_failed" | "not_answering" | "another_program_is_answering";
export interface CallbackReceiver { readonly config: CallbackConfig; /** Binds the port. Resolves either way; the outcome is in `state()`. */ start(): Promise<void>; /** Really asks the listener, over the loopback socket, whether it is this one. Tries to bind again first when it is not listening. */ ready(): Promise<{ ok: true } | { ok: false; reason: CallbackNotReady }>; state(): { status: "STOPPED" | "LISTENING" | "FAILED"; reason: CallbackNotReady | null }; close(): Promise<void> }
export interface CallbackLog { info(event: string, fields?: Record<string, unknown>): void; warn(event: string, fields?: Record<string, unknown>): void }

const CALLBACK_URL = /^http:\/\/127\.0\.0\.1:(\d{4,5})(\/[A-Za-z0-9._~-]{1,60}){1,4}$/, ORIGIN = /^https?:\/\/[A-Za-z0-9.-]{1,253}(:\d{2,5})?$/;
const CODE = /^[A-Za-z0-9_-]{4,128}$/, STATE = /^[A-Za-z0-9._-]{8,200}$/;

/** Unset: no receiver (the hub's own return page is the callback address). Set: it must be a literal loopback http address with a port and a path, and the public origin must be set too. Anything else throws (the API does not start). */
export function loadCallbackConfig(env: Record<string, string | undefined>): CallbackConfig | null {
  const raw = env[CALLBACK_URL_ENV]; if (raw === undefined || raw === "") return null;
  const m = CALLBACK_URL.exec(raw); if (!m) throw new Error(`${CALLBACK_URL_ENV} must be a loopback address of the form http://127.0.0.1:<port>/<path> (no query, no other host)`);
  const port = Number(m[1]); if (!(port >= 1024 && port <= 65535)) throw new Error(`${CALLBACK_URL_ENV}: the port must be between 1024 and 65535`);
  const origin = (env[PUBLIC_ORIGIN_ENV] ?? "").replace(/\/+$/, ""); if (!ORIGIN.test(origin)) throw new Error(`${PUBLIC_ORIGIN_ENV} must be the origin TWINS is used on (for example http://localhost:3300) when ${CALLBACK_URL_ENV} is set`);
  return { url: raw, host: "127.0.0.1", port, path: new URL(raw).pathname, forwardTo: `${origin}${HUB_RETURN_PATH}` };
}
/** The query carried on to the hub: at most the code parameter and the state, each only when well formed. */
export function callbackForwardQuery(search: URLSearchParams): string {
  const name = search.has("request_token") ? "request_token" : search.has("code") ? "code" : null, code = name ? search.get(name) : null, state = search.get("state");
  if (!name || !code || !CODE.test(code)) return "";
  const out = new URLSearchParams(); out.set(name, code); if (state && STATE.test(state)) out.set("state", state);
  return `?${out.toString()}`;
}

export function createCallbackReceiver(config: CallbackConfig, log: CallbackLog, o: { probeTimeoutMs?: number } = {}): CallbackReceiver {
  const instance = randomBytes(16).toString("hex"), hostHeader = `${config.host}:${config.port}`; // `instance` proves a readiness answer came from THIS listener, not from another program that happens to hold the port
  let server: Server | null = null, status: "STOPPED" | "LISTENING" | "FAILED" = "STOPPED", reason: CallbackNotReady | null = "not_listening";
  const send = (res: ServerResponse, code: number, headers: Record<string, string>, body = ""): void => { res.writeHead(code, { "cache-control": "no-store, max-age=0", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "content-length": String(Buffer.byteLength(body)), ...headers }); res.end(body); };
  const handle = (req: IncomingMessage, res: ServerResponse): void => {
    try {
      if (req.headers.host !== hostHeader) { send(res, 421, { "content-type": "text/plain; charset=utf-8" }, "wrong host"); return; } // a page that reached this port under another name (DNS rebinding) is turned away
      const u = new URL(req.url ?? "/", `http://${hostHeader}`);
      if (req.method !== "GET") { send(res, 405, { allow: "GET", "content-type": "text/plain; charset=utf-8" }, "method not allowed"); return; }
      if (u.pathname === "/__twins_callback_ready") { send(res, 200, { "content-type": "application/json" }, JSON.stringify({ receiver: CALLBACK_RECEIVER_VERSION, instance })); return; }
      if (u.pathname !== config.path) { send(res, 404, { "content-type": "text/plain; charset=utf-8" }, "not found"); return; }
      const fwd = callbackForwardQuery(u.searchParams);
      log.info("provider_callback.received", { outcome: fwd ? (fwd.includes("state=") ? "forwarded_code_and_state" : "forwarded_code_without_state") : "no_code" }); // never the address, the code or the state
      send(res, 302, { location: `${config.forwardTo}${fwd}`, "content-type": "text/plain; charset=utf-8" }, "Returning to TWINS…");
    } catch { try { send(res, 400, { "content-type": "text/plain; charset=utf-8" }, "bad request"); } catch { /* the socket is gone */ } }
  };
  const start = (): Promise<void> => new Promise((resolve) => {
    if (status === "LISTENING") { resolve(); return; }
    const s = createServer(handle); s.requestTimeout = 5_000; s.headersTimeout = 5_000; s.keepAliveTimeout = 1_000; s.maxHeadersCount = 50;
    s.once("error", (e: NodeJS.ErrnoException) => {
      status = "FAILED"; reason = e.code === "EADDRINUSE" ? "port_in_use" : e.code === "EACCES" || e.code === "EPERM" ? "bind_refused" : "bind_failed"; server = null;
      log.warn("provider_callback.listen_failed", { port: config.port, reason }); resolve();
    });
    s.listen({ host: config.host, port: config.port, exclusive: true }, () => {
      server = s; status = "LISTENING"; reason = null;
      s.on("error", () => undefined); s.on("close", () => { if (server === s) { server = null; status = "STOPPED"; reason = "not_listening"; } });
      log.info("provider_callback.listening", { host: config.host, port: config.port }); resolve();
    });
  });
  const probe = async (): Promise<{ ok: true } | { ok: false; reason: CallbackNotReady }> => {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), o.probeTimeoutMs ?? 1_500);
    try {
      const r = await fetch(`http://${hostHeader}/__twins_callback_ready`, { signal: ac.signal, redirect: "error", headers: { accept: "application/json" } });
      const b = (await r.json().catch(() => null)) as { instance?: unknown } | null;
      return r.status === 200 && b?.instance === instance ? { ok: true } : { ok: false, reason: "another_program_is_answering" };
    } catch { return { ok: false, reason: "not_answering" }; } finally { clearTimeout(t); }
  };
  return {
    config, start, state: () => ({ status, reason }),
    async ready() {
      if (status !== "LISTENING") await start(); // the port may have been freed since the last attempt
      if (status !== "LISTENING") { const other = await probe(); return { ok: false, reason: !other.ok && other.reason === "another_program_is_answering" ? "port_in_use" : (reason ?? "not_listening") }; }
      return probe();
    },
    close: () => new Promise((resolve) => { const s = server; server = null; status = "STOPPED"; reason = "not_listening"; if (!s) { resolve(); return; } s.close(() => resolve()); s.closeAllConnections?.(); }),
  };
}
