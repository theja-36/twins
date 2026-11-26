/**
 * R2-E keyset cursor: the wire form is strict, bound to its list, inside the browser relay's query-value rule, and refused (400 VALIDATION) through the real routes when it is anything else.
 * The page queries themselves (ordering, ties, microseconds, ownership on every page) are proven on real PostgreSQL in tests/integration/database/r2Pagination.test.ts.
 */
import { describe, expect, it } from "vitest";
import { decodeCursor, encodeCursor, InvalidCursorError, pageOf } from "../../../packages/database/src/stores/keyset";
import { build } from "../../support/contractHarness";
import { BAD_IDS, PATH_TRAVERSAL, SQL_INJECTION, UNICODE_EDGE, XSS } from "../../support/hostileCorpus";

const RELAY_VALUE = /^[A-Za-z0-9_.:-]{1,64}$/; // frontend/src/bff/allowlist.ts VALUE
const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("cursor wire form", () => {
  it("round-trips exactly, including the largest PostgreSQL timestamp, and always fits the relay's query-value rule", () => {
    for (const us of ["0", "1", "1795457831123456", "253402300799999999"]) for (const k of ["p", "o", "d"] as const) {
      const s = encodeCursor(k, { us, id: ID });
      expect(decodeCursor(k, s)).toEqual({ us, id: ID });
      expect(s).toMatch(RELAY_VALUE); expect(s.length).toBeLessThanOrEqual(64);
    }
  });
  it("is bound to its list: a positions cursor is refused by the orders and decisions lists", () => {
    const p = encodeCursor("p", { us: "1", id: ID });
    expect(() => decodeCursor("o", p)).toThrow(InvalidCursorError); expect(() => decodeCursor("d", p)).toThrow(InvalidCursorError);
  });
  it("refuses every malformed or hostile value (never 'first page' by accident)", () => {
    const bad = ["", "p1", "p1.", "p1..", `p1.1.${ID.toUpperCase()}`, `p1.-1.${ID}`, `p1.1.5.${ID}`, `p2.1.${ID}`, `P1.1.${ID}`, `p1.${"9".repeat(18)}.${ID}`, `p1.253402300800000000.${ID}`, `p1.1.${ID} `, ` p1.1.${ID}`, `p1.1.${ID}\n`, `p1.0x10.${ID}`, `p1.1e5.${ID}`, `p1.01.${ID}`, `p1.00.${ID}`,
      ...BAD_IDS, ...SQL_INJECTION, ...PATH_TRAVERSAL, ...XSS, ...UNICODE_EDGE].map(String);
    for (const v of bad) expect(() => decodeCursor("p", v), JSON.stringify(v)).toThrow(InvalidCursorError);
  });
  it("pageOf keeps exactly `limit` rows, and the next cursor is the last RETURNED row (the probe row is never returned)", () => {
    const rows = [1, 2, 3].map((n) => ({ id: `${n}`, cursor_us: `${n}0` }));
    expect(pageOf(rows, 2, (r) => r["id"])).toEqual({ rows: ["1", "2"], next: { us: "20", id: "2" } });
    expect(pageOf(rows, 3, (r) => r["id"])).toEqual({ rows: ["1", "2", "3"], next: null });
    expect(pageOf([], 3, (r) => r["id"])).toEqual({ rows: [], next: null });
  });
});

describe("the real routes refuse an invalid cursor with VALIDATION (HTTP 422, like every invalid parameter) and accept a valid one", () => {
  it("decisions, orders and positions", async () => {
    const h = await build(), t = await h.trader();
    for (const [path, kind] of [["/decisions", "d"], ["/execution/orders", "o"], ["/execution/positions", "p"]] as const) {
      const ok = await h.call("GET", `${path}?cursor=${encodeCursor(kind, { us: "1", id: ID })}`, t.token);
      expect(ok.statusCode, path).toBe(200);
      for (const v of ["garbage", encodeCursor(kind === "p" ? "o" : "p", { us: "1", id: ID }), `${kind}1.1.not-a-uuid`]) {
        const r = await h.call("GET", `${path}?cursor=${encodeURIComponent(v)}`, t.token);
        expect(r.statusCode, `${path} ${v}`).toBe(422); expect(r.json().error, v).toBe("VALIDATION"); expect(r.body).not.toContain("stack");
      }
    }
  });
});
