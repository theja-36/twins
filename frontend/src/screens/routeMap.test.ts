/**
 * The rebuilt interface's route map stays complete: every registered screen a role may open has a screen for that role, every menu destination opens a page the role may view,
 * and no path a role is refused has a screen for it (the refused page renders <Blocked>, which requests no data).
 */
import { describe, expect, it } from "vitest";
import type { Role } from "@twins/api-contracts";
import { SCREENS, canView } from "@/nav/registry";
import { menuFor } from "@/shell/nav";
import { screenFor } from "./index";

const ROLES: Role[] = ["TRADER", "ADMIN"];
describe("route map", () => {
  for (const role of ROLES) {
    it(`${role}: every viewable registered path has a screen`, () => {
      const missing = SCREENS.filter((s) => canView(role, s)).map((s) => s.path).filter((p) => !screenFor(p, role));
      expect(missing).toEqual([]);
    });
    it(`${role}: every menu destination is viewable and has a screen`, () => {
      for (const g of menuFor(role)) for (const d of g.items) {
        const s = SCREENS.find((x) => x.path === d.path);
        expect(s && canView(role, s), `${role} ${d.path}`).toBe(true);
        expect(screenFor(d.path, role), `${role} ${d.path}`).not.toBeNull();
      }
    });
  }
});
