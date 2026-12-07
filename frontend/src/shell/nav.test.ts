/**
 * 7 Dec 2026 (owner: "why does a trader see Data connections?"): market data and the Integration Hub are the administrator's. A trader's Account no longer serves /integrations, the
 * registry refuses the page to a trader (the page router then sends them to /brokers), and the administrator's Connections is unchanged.
 */
import { describe, expect, it } from "vitest";
import { pathAccess } from "@/nav/registry";
import { destinationOf, menuFor } from "./nav";

describe("the Integration Hub belongs to the administrator", () => {
  it("a trader's Account serves capital, broker, alerts and sign-in, and not /integrations", () => {
    const account = menuFor("TRADER").flatMap((g) => g.items).find((d) => d.id === "account");
    expect(account?.paths).toEqual(["/capital-risk", "/brokers", "/settings", "/account", "/alerts"]);
    expect(menuFor("TRADER").flatMap((g) => g.items).some((d) => d.paths.some((p) => p.startsWith("/integrations")))).toBe(false);
    expect(destinationOf("TRADER", "/integrations")).toBeNull(); expect(destinationOf("TRADER", "/brokers")?.id).toBe("account");
    expect(pathAccess("TRADER", "/integrations")).toBe(false); expect(pathAccess("TRADER", "/integrations/kite/sign-in")).toBe(false); expect(pathAccess("TRADER", "/brokers")).toBe(true);
  });
  it("the administrator's Connections is unchanged", () => {
    const connections = destinationOf("ADMIN", "/integrations");
    expect(connections?.id).toBe("connections"); expect(connections?.paths).toEqual(["/integrations", "/integrations/kite/sign-in", "/admin/news-approvals", "/admin/data-sources", "/providers", "/quant/data"]);
    expect(pathAccess("ADMIN", "/integrations")).toBe(true); expect(pathAccess("ADMIN", "/brokers")).toBe(false);
  });
});
