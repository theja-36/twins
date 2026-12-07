import net from "node:net";
import { createServer, request } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { callbackForwardQuery, createCallbackReceiver, loadCallbackConfig, type CallbackConfig, type CallbackReceiver } from "../../../apps/api/src/integrations/callbackReceiver";

/**
 * The provider callback receiver: the loopback listener a broker's browser sign-in returns to. Real sockets on an unused loopback port; every code and state here is synthetic.
 * What must hold: it binds loopback only; it sends the browser on to ONE configured address carrying only a well-formed code and state; it completes nothing; it never records an address;
 * and it tells the truth about whether it is answering (which is what the pre-login check asks).
 */
const freePort = (): Promise<number> => new Promise((res, rej) => { const s = net.createServer(); s.once("error", rej); s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const STATE = "3eea23a4-ee5b-448c-9a31-6db351365fb8.AbCdEfGhIjKlMnOpQrStUvWxYz012345", CODE = "syntheticRequestToken0000000001";
const open: CallbackReceiver[] = [], extra: Array<() => Promise<void>> = [];
afterEach(async () => { for (const r of open.splice(0)) await r.close(); for (const c of extra.splice(0)) await c(); });
async function receiver(port?: number): Promise<{ r: CallbackReceiver; cfg: CallbackConfig; lines: Array<{ event: string; fields: unknown }> }> {
  const p = port ?? (await freePort()), cfg = loadCallbackConfig({ TWINS_PROVIDER_CALLBACK_URL: `http://127.0.0.1:${p}/callback`, TWINS_PUBLIC_ORIGIN: "http://localhost:3300" }) as CallbackConfig;
  const lines: Array<{ event: string; fields: unknown }> = [], log = { info: (event: string, fields?: unknown) => { lines.push({ event, fields }); }, warn: (event: string, fields?: unknown) => { lines.push({ event, fields }); } };
  const r = createCallbackReceiver(cfg, log, { probeTimeoutMs: 800 }); open.push(r); await r.start();
  return { r, cfg, lines };
}
/** A raw request, so the Host header and the method are exactly what the test says. */
const raw = (port: number, path: string, o: { method?: string; host?: string } = {}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> => new Promise((res, rej) => {
  const q = request({ host: "127.0.0.1", port, path, method: o.method ?? "GET", headers: { host: o.host ?? `127.0.0.1:${port}` } }, (r) => { let b = ""; r.on("data", (d) => { b += d; }); r.on("end", () => res({ status: r.statusCode ?? 0, headers: r.headers, body: b })); });
  q.on("error", rej); q.end();
});

describe("callback configuration", () => {
  it("unset means no receiver; a set address must be a literal loopback http address with a port and a path, and needs the public origin", () => {
    expect(loadCallbackConfig({})).toBeNull(); expect(loadCallbackConfig({ TWINS_PROVIDER_CALLBACK_URL: "" })).toBeNull();
    expect(loadCallbackConfig({ TWINS_PROVIDER_CALLBACK_URL: "http://127.0.0.1:8765/callback", TWINS_PUBLIC_ORIGIN: "http://localhost:3300/" })).toEqual({ url: "http://127.0.0.1:8765/callback", host: "127.0.0.1", port: 8765, path: "/callback", forwardTo: "http://localhost:3300/provider-return" });
    for (const bad of ["http://0.0.0.0:8765/callback", "http://localhost:8765/callback", "http://192.168.1.5:8765/callback", "https://127.0.0.1:8765/callback", "http://127.0.0.1/callback", "http://127.0.0.1:8765", "http://127.0.0.1:8765/", "http://127.0.0.1:8765/callback?x=1", "http://127.0.0.1:80/callback", "http://127.0.0.1:99999/callback", "http://evil.example:8765/callback", "127.0.0.1:8765/callback"])
      expect(() => loadCallbackConfig({ TWINS_PROVIDER_CALLBACK_URL: bad, TWINS_PUBLIC_ORIGIN: "http://localhost:3300" }), bad).toThrow(/TWINS_PROVIDER_CALLBACK_URL/);
    for (const origin of [undefined, "", "localhost:3300", "http://localhost:3300/path", "javascript:alert(1)"]) expect(() => loadCallbackConfig({ TWINS_PROVIDER_CALLBACK_URL: "http://127.0.0.1:8765/callback", ...(origin === undefined ? {} : { TWINS_PUBLIC_ORIGIN: origin }) }), String(origin)).toThrow(/TWINS_PUBLIC_ORIGIN/);
  });
  it("the forwarded query is at most the code and the state, each only when well formed", () => {
    const q = (s: string) => callbackForwardQuery(new URLSearchParams(s));
    expect(q(`action=login&type=login&status=success&request_token=${CODE}&state=${STATE}`)).toBe(`?request_token=${CODE}&state=${STATE}`);
    expect(q(`code=${CODE}&state=${STATE}&next=https://evil.example&to=//evil.example`)).toBe(`?code=${CODE}&state=${STATE}`);
    expect(q(`request_token=${CODE}&state=bad%20state`)).toBe(`?request_token=${CODE}`);
    for (const s of ["", "status=success", `state=${STATE}`, "request_token=abc", "request_token=has%20space", "request_token=%3Cscript%3E"]) expect(q(s), s).toBe("");
  });
});

describe("callback receiver", () => {
  it("listens on loopback only, and says it is ready only when THIS listener really answers", async () => {
    const { r, cfg, lines } = await receiver();
    expect(r.state()).toEqual({ status: "LISTENING", reason: null }); expect(await r.ready()).toEqual({ ok: true });
    expect(lines).toContainEqual({ event: "provider_callback.listening", fields: { host: "127.0.0.1", port: cfg.port } });
    // not reachable on another interface: a connection to a non-loopback address of this machine is not accepted by this listener (it never bound it)
    const s = createServer(); await new Promise<void>((res) => s.listen(cfg.port, "::1", () => res())).catch(() => undefined); extra.push(() => new Promise((res) => s.close(() => res()))); // the IPv6 loopback port is still free: proof the receiver did not bind "all interfaces"
    expect(s.listening).toBe(true);
  });
  it("the provider's return is sent on to the hub's return page on the configured origin with only the code and the state; nothing else in the request can change the destination", async () => {
    const { cfg, lines } = await receiver();
    const ok = await raw(cfg.port, `/callback?action=login&type=login&status=success&request_token=${CODE}&state=${STATE}&next=https://evil.example&redirect=//evil.example`);
    expect(ok.status).toBe(302); expect(ok.headers["location"]).toBe(`http://localhost:3300/provider-return?request_token=${CODE}&state=${STATE}`);
    expect(ok.headers["cache-control"]).toBe("no-store, max-age=0"); expect(ok.headers["referrer-policy"]).toBe("no-referrer"); expect(ok.body).not.toContain(CODE);
    const none = await raw(cfg.port, "/callback?status=cancelled"); expect(none.status).toBe(302); expect(none.headers["location"]).toBe("http://localhost:3300/provider-return");
    const noState = await raw(cfg.port, `/callback?request_token=${CODE}`); expect(noState.headers["location"]).toBe(`http://localhost:3300/provider-return?request_token=${CODE}`);
    // the log says THAT a return arrived and its fixed outcome, never the code, the state or the address
    const text = JSON.stringify(lines); expect(text).not.toContain(CODE); expect(text).not.toContain(STATE); expect(text).not.toContain("evil");
    expect(lines.filter((l) => l.event === "provider_callback.received").map((l) => (l.fields as { outcome: string }).outcome)).toEqual(["forwarded_code_and_state", "no_code", "forwarded_code_without_state"]);
  });
  it("only GET on the one path: other paths, other methods and another host name are refused, and none of them redirects", async () => {
    const { cfg } = await receiver();
    for (const p of ["/", "/callback/", "/callback/x", "/other", "/callbackx"]) { const r = await raw(cfg.port, `${p}?request_token=${CODE}&state=${STATE}`); expect(r.status, p).toBe(404); expect(r.headers["location"]).toBeUndefined(); }
    for (const m of ["POST", "PUT", "DELETE", "OPTIONS"]) { const r = await raw(cfg.port, `/callback?request_token=${CODE}`, { method: m }); expect(r.status, m).toBe(405); expect(r.headers["location"]).toBeUndefined(); }
    for (const h of ["evil.example", `evil.example:${cfg.port}`, `localhost:${cfg.port}`, "127.0.0.1"]) { const r = await raw(cfg.port, `/callback?request_token=${CODE}&state=${STATE}`, { host: h }); expect(r.status, h).toBe(421); expect(r.headers["location"]).toBeUndefined(); }
  });
  it("a port held by another program: the receiver reports it, is NOT ready, and does not mistake that program for itself; when the port is freed the next check binds it and is ready", async () => {
    const port = await freePort(), other = createServer((_q, s) => { s.writeHead(200, { "content-type": "application/json" }); s.end(JSON.stringify({ receiver: "provider-callback-v1", instance: "someone-else" })); });
    await new Promise<void>((res) => other.listen(port, "127.0.0.1", () => res()));
    const { r, lines } = await receiver(port);
    expect(r.state()).toEqual({ status: "FAILED", reason: "port_in_use" }); expect(await r.ready()).toEqual({ ok: false, reason: "port_in_use" });
    expect(lines).toContainEqual({ event: "provider_callback.listen_failed", fields: { port, reason: "port_in_use" } });
    await new Promise<void>((res) => other.close(() => res()));
    expect(await r.ready()).toEqual({ ok: true }); expect(r.state().status).toBe("LISTENING");
  });
  it("closing stops it: the port refuses connections, it is not ready, and it can be started again", async () => {
    const { r, cfg } = await receiver();
    await r.close(); expect(r.state()).toEqual({ status: "STOPPED", reason: "not_listening" });
    await expect(raw(cfg.port, "/callback")).rejects.toMatchObject({ code: "ECONNREFUSED" });
    await r.start(); expect(await r.ready()).toEqual({ ok: true });
  });
});
