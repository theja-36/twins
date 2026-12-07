/** R2-E keyset pagination through the REAL BFF relay: the `cursor` query value reaches the backend only in its exact form, the page's `nextCursor` is relayed only in its own list's form, and responses without it (pre-R2 backends) still validate. */
import { describe, expect, it } from "vitest";
import { relay } from "./handlers";
import { ORIGIN, cfgHost, fakeFetch, sessionCookie } from "@/test/helpers";

const ID = "1111aaaa-bbbb-4ccc-8ddd-eeeeffff0000"; // hex letters, so the upper-case variant really differs
const rel = (path: string): Request => new Request(`${ORIGIN}/api/session${path}`, { headers: { cookie: sessionCookie } });
const segs = (path: string): string[] => path.split("?")[0]!.split("/").filter(Boolean);
const LISTS = [
  { path: "/execution/positions", key: "positions", kind: "p" },
  { path: "/execution/orders", key: "orders", kind: "o" },
  { path: "/decisions", key: "decisions", kind: "d" },
] as const;

describe("cursor through the relay", () => {
  for (const l of LISTS) {
    it(`${l.path}: the cursor is forwarded verbatim and the next cursor comes back; a pre-R2 response without it still validates`, async () => {
      const cur = `${l.kind}1.1795457831123456.${ID}`, next = `${l.kind}1.1795457831123457.${ID}`;
      const f = fakeFetch(() => ({ status: 200, body: { [l.key]: [], nextCursor: next } }));
      const r = await relay(rel(`${l.path}?limit=20&cursor=${cur}`), segs(l.path), { cfg: cfgHost(), fetcher: f.fetcher });
      expect(r.status).toBe(200); expect((await r.json()).nextCursor).toBe(next);
      expect(new URL(f.seen[0]!.url).searchParams.get("cursor")).toBe(cur);
      const old = await relay(rel(l.path), segs(l.path), { cfg: cfgHost(), fetcher: fakeFetch(() => ({ status: 200, body: { [l.key]: [] } })).fetcher });
      expect(old.status).toBe(200);
      const last = await relay(rel(l.path), segs(l.path), { cfg: cfgHost(), fetcher: fakeFetch(() => ({ status: 200, body: { [l.key]: [], nextCursor: null } })).fetcher });
      expect(last.status).toBe(200); expect((await last.json()).nextCursor).toBeNull();
    });
    it(`${l.path}: a malformed or foreign next cursor from upstream is not relayed (502), and a cursor with unsafe characters never reaches the backend`, async () => {
      for (const bad of [`${l.kind === "p" ? "o" : "p"}1.1.${ID}`, "<script>", `${l.kind}1.01.${ID}`, `${l.kind}1.1.${ID.toUpperCase()}`, 42]) {
        const r = await relay(rel(l.path), segs(l.path), { cfg: cfgHost(), fetcher: fakeFetch(() => ({ status: 200, body: { [l.key]: [], nextCursor: bad } })).fetcher });
        expect(r.status, String(bad)).toBe(502); expect(await r.text()).not.toContain("script");
      }
      const f = fakeFetch(() => ({ status: 200, body: { [l.key]: [] } }));
      for (const q of [`cursor=${encodeURIComponent("p1.1.x y")}`, `cursor=${"a".repeat(65)}`, `cursor=${encodeURIComponent("<x>")}`, `cursor=a&cursor=b`, `cursor=${l.kind === "p" ? "o" : "p"}1.1.${ID}`, `cursor=${l.kind}1.01.${ID}`, `cursor=${l.kind}1.1.${ID.toUpperCase()}`, "cursor=x"]) {
        const r = await relay(rel(`${l.path}?${q}`), segs(l.path), { cfg: cfgHost(), fetcher: f.fetcher });
        expect(r.status, q).toBeGreaterThanOrEqual(400); expect(r.status, q).toBeLessThan(500);
      }
      expect(f.seen).toHaveLength(0);
    });
  }
});
