import http from "node:http";
import { describe, expect, it } from "vitest";
import { pinnedFetch, resolvePinned } from "../../../apps/api/src/news/pinnedFetch";

describe("SA-06: DNS-pinned feed fetch", () => {
  it("every answer must be public; one lookup decides the address", async () => {
    let lookups = 0;
    const rebinding = async () => { lookups++; return lookups === 1 ? [{ address: "93.184.216.34" }] : [{ address: "127.0.0.1" }]; };
    expect(await resolvePinned("feed.example", rebinding)).toEqual({ address: "93.184.216.34", family: 4 });
    expect(lookups).toBe(1);
    await expect(resolvePinned("feed.example", async () => [{ address: "93.184.216.34" }, { address: "10.0.0.5" }])).rejects.toMatchObject({ code: "PRIVATE_ADDRESS" });
    await expect(resolvePinned("feed.example", async () => [])).rejects.toMatchObject({ code: "UNRESOLVABLE" });
    await expect(resolvePinned("169.254.169.254")).rejects.toMatchObject({ code: "PRIVATE_ADDRESS" });
    await expect(pinnedFetch({ lookup: async () => [{ address: "127.0.0.1" }] })("https://feed.example/rss")).rejects.toMatchObject({ code: "PRIVATE_ADDRESS" });
    await expect(pinnedFetch()("http://feed.example/rss")).rejects.toMatchObject({ code: "NOT_HTTPS" });
  });
  it("connects to the pinned address with the original Host header; status, headers and body come back; redirects are not followed", async () => {
    const seen: string[] = [];
    const srv = http.createServer((req, res) => { seen.push(String(req.headers.host)); if (req.url === "/moved") { res.writeHead(301, { location: "https://other.example/" }); res.end(); return; } res.writeHead(200, { etag: '"v1"', "content-type": "application/rss+xml" }); res.end("<rss/>"); });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    const port = (srv.address() as { port: number }).port, f = pinnedFetch({ lookup: async () => [{ address: "127.0.0.1" }], allowHttpLoopbackForTest: true });
    try {
      const r = await f(`http://localhost:${port}/rss`, { headers: { "user-agent": "t" } });
      expect(r.status).toBe(200); expect(r.headers.get("etag")).toBe('"v1"'); expect(await r.text()).toBe("<rss/>");
      expect(seen[0]).toBe(`localhost:${port}`);
      const m = await f(`http://localhost:${port}/moved`); expect(m.status).toBe(301); expect(m.headers.get("location")).toBe("https://other.example/");
    } finally { await new Promise<void>((r) => srv.close(() => r())); }
  });
});
