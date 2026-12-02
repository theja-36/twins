/**
 * SE-37: the BFF body read is bounded even when the client sends no Content-Length (chunked transfer). The stream is read with a byte cap and cancelled
 * as soon as the cap is passed, so a signed-in client cannot make the BFF buffer an unbounded body.
 */
import { describe, expect, it } from "vitest";
import { ORIGIN, cfgHost, counters, fakeFetch } from "@/test/helpers";
import { login, readBodyBounded, readJson } from "./handlers";

/** A body stream that yields `chunks` chunks of `size` bytes each and records how many were pulled and whether it was cancelled. */
function countingStream(chunks: number, size: number, byte = 0x20) {
  const state = { pulled: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>({
    pull(ctrl) { if (state.pulled >= chunks) { ctrl.close(); return; } state.pulled += 1; ctrl.enqueue(new Uint8Array(size).fill(byte)); },
    cancel() { state.cancelled = true; },
  }, { highWaterMark: 0 });
  return { stream, state };
}
const chunkedRequest = (body: ReadableStream<Uint8Array>, headers: Record<string, string> = {}): Request =>
  new Request(`${ORIGIN}/api/auth/login`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", ...headers }, body, duplex: "half" } as RequestInit & { duplex: "half" });

describe("SE-37: bounded body read", () => {
  it("a chunked body with no Content-Length stops being read once the byte cap is passed, and the stream is cancelled", async () => {
    const { stream, state } = countingStream(10_000, 1024); // 10 MB offered
    const req = chunkedRequest(stream); expect(req.headers.get("content-length")).toBeNull();
    expect(await readJson(req, 4096)).toBeUndefined();
    expect(state.pulled).toBeLessThanOrEqual(17 + 2); // 4 096 * 4 bytes = 16 chunks of 1 KiB, plus the one that crosses the cap (and at most one read-ahead)
    expect(state.cancelled).toBe(true);
  });
  it("a false, small Content-Length does not lift the cap", async () => {
    const { stream, state } = countingStream(10_000, 1024);
    expect(await readJson(chunkedRequest(stream, { "content-length": "10" }), 4096)).toBeUndefined();
    expect(state.pulled).toBeLessThan(25);
  });
  it("a chunked body within the cap is read whole and parsed", async () => {
    const text = JSON.stringify({ email: "a@b.test", password: "pw" }), bytes = new TextEncoder().encode(text);
    const stream = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(bytes.slice(0, 5)); c.enqueue(bytes.slice(5)); c.close(); } });
    expect(await readJson(chunkedRequest(stream))).toEqual({ email: "a@b.test", password: "pw" });
  });
  it("readBodyBounded: exactly the cap passes, one byte more is refused; multi-byte UTF-8 split across chunks decodes correctly", async () => {
    const mk = (n: number) => new Request(`${ORIGIN}/x`, { method: "POST", body: "a".repeat(n) });
    expect(await readBodyBounded(mk(100), 100)).toBe("a".repeat(100));
    expect(await readBodyBounded(mk(101), 100)).toBeUndefined();
    const euro = new TextEncoder().encode("\"€\""), s = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(euro.slice(0, 2)); c.enqueue(euro.slice(2)); c.close(); } });
    expect(await readJson(chunkedRequest(s))).toBe("€");
  });
  it("an endless chunked sign-in body is answered 422 without contacting the backend", async () => {
    const { stream, state } = countingStream(1_000_000, 4096), f = fakeFetch(() => ({ status: 200, body: {} }));
    const res = await login(chunkedRequest(stream), { cfg: cfgHost(), fetcher: f.fetcher, ...counters() });
    expect(res.status).toBe(422); expect(f.seen).toHaveLength(0); expect(state.pulled).toBeLessThan(10); expect(state.cancelled).toBe(true);
  });
});
