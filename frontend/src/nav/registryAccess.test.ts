import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SCREENS, canView, canViewDetail, findScreen } from "./registry";

/**
 * The access table the browser suite enforces on every screen (e2e/fixtures/routeAccess.json) is the registry's own gate, and it keeps the owner's two rules. A trader never reaches an
 * administration screen. An administrator never reaches a private trading screen.
 */
const T = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixtures/routeAccess.json"), "utf8")) as { routes: Record<string, { TRADER: boolean; ADMIN: boolean }> };
const DETAIL_GATE: Record<string, { list: string; gate: "detail" | "list" }> = {
  "/decisions/[id]": { list: "/decisions", gate: "detail" }, "/opportunities/[id]": { list: "/opportunities", gate: "detail" }, "/research/[id]": { list: "/research", gate: "detail" },
  "/strategies/[id]": { list: "/strategies", gate: "list" }, // D-5: a playbook is administrator intelligence (D33); the page takes the list's gate
};
describe("route access table = the registry's gate", () => {
  it("covers every registered screen and every detail page", () => {
    expect(Object.keys(T.routes).sort()).toEqual([...SCREENS.map((s) => s.path), ...Object.keys(DETAIL_GATE)].sort());
  });
  it("each screen's gate matches the table for both roles", () => {
    for (const s of SCREENS) for (const role of ["TRADER", "ADMIN"] as const) expect(canView(role, s), `${s.path} ${role}`).toBe(T.routes[s.path]![role]);
    for (const [path, d] of Object.entries(DETAIL_GATE)) { const s = findScreen(d.list)!; for (const role of ["TRADER", "ADMIN"] as const) expect((d.gate === "list" ? canView : canViewDetail)(role, s), `${path} ${role}`).toBe(T.routes[path]![role]); }
  });
  it("owner rules: no administration screen for a trader, no private trading screen for an administrator", () => {
    for (const s of SCREENS) {
      if (s.kind === "admin") expect(T.routes[s.path]!.TRADER, s.path).toBe(false);
      if (s.kind === "private" && ["decisions:read", "orders:read", "positions:read", "capital:read", "analytics:read"].includes(String(s.permission))) expect(T.routes[s.path]!.ADMIN, s.path).toBe(false);
    }
    expect(T.routes["/strategies/[id]"]).toEqual({ TRADER: false, ADMIN: true });
  });
});
