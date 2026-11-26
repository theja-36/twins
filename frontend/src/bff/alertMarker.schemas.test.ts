import { describe, expect, it } from "vitest";
import { WRITE_BODY_SCHEMAS, WRITE_RESPONSE_SCHEMAS } from "./schemas.approval";
import { CAPITAL_RELAY_SCHEMAS } from "./schemas.capital";
import { matchRoute, matchWriteRoute } from "./allowlist";

/** WS-5: the relay's contract for the alert read marker. One timestamp in, one timestamp (or null) out; anything else is refused before the backend is contacted or the browser is answered. */
describe("alert read marker relay schemas", () => {
  const T = "2026-01-05T09:30:00.000Z";
  it("the read and the write are both relayed, on the one exact path", () => {
    expect(matchRoute("GET", "/alerts/read-marker")?.entry.id).toBe("alerts.readMarker");
    expect(matchWriteRoute("/alerts/read-marker")?.entry.id).toBe("alerts.markRead");
    expect(matchRoute("GET", "/alerts")).toBeNull(); expect(matchWriteRoute("/alerts/read-marker/extra")).toBeNull();
  });
  it("the request body is exactly one UTC timestamp", () => {
    const body = WRITE_BODY_SCHEMAS["alerts.markRead"];
    expect(body.safeParse({ seenThrough: T }).success).toBe(true); expect(body.safeParse({ seenThrough: "2026-01-05T09:30:00Z" }).success).toBe(true);
    for (const bad of [{}, { seenThrough: 1767605400000 }, { seenThrough: "2026-01-05" }, { seenThrough: "2026-01-05T09:30:00+05:30" }, { seenThrough: T, userId: "x" }, { seenThrough: T, scope: "ADMIN_ALERTS" }, { seenThrough: `${T} ` }]) expect(body.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
  it("the response is the scope and a timestamp or null, and nothing more", () => {
    for (const schema of [CAPITAL_RELAY_SCHEMAS["alerts.readMarker"], WRITE_RESPONSE_SCHEMAS["alerts.markRead"]]) {
      expect(schema.safeParse({ scope: "TRADER_ALERTS", seenThrough: T }).success).toBe(true); expect(schema.safeParse({ scope: "TRADER_ALERTS", seenThrough: null }).success).toBe(true);
      for (const bad of [{ scope: "ADMIN_ALERTS", seenThrough: T }, { scope: "TRADER_ALERTS" }, { scope: "TRADER_ALERTS", seenThrough: "yesterday" }, { scope: "TRADER_ALERTS", seenThrough: T, userId: "u" }]) expect(schema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});
