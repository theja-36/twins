import { describe, expect, it } from "vitest";
import { rolesReferencedBySchema } from "../../../packages/backup/src/index";

describe("rolesReferencedBySchema (restore drill on a recovery host)", () => {
  it("collects TWINS roles named by policies and role clauses", () => {
    const sql = [
      "CREATE POLICY p1 ON public.ai_budget FOR SELECT TO twins_budget_door, twins_usage_reader USING (true);",
      "CREATE POLICY p2 ON public.inbox TO twins_web_door USING (true);",
      "ALTER DEFAULT PRIVILEGES FOR ROLE twins_owner IN SCHEMA public GRANT SELECT ON TABLES TO twins_app;",
      "CREATE POLICY p3 ON public.t TO PUBLIC USING (true);",
    ].join("\n");
    expect(rolesReferencedBySchema(sql)).toEqual(["twins_app", "twins_budget_door", "twins_owner", "twins_usage_reader", "twins_web_door"]);
  });

  it("never returns a non-TWINS or unsafe name", () => {
    const sql = "CREATE POLICY x ON t TO postgres, twins_ok, \"twins_quoted\" USING (true); GRANT x TO twins_a;drop";
    const roles = rolesReferencedBySchema(sql);
    expect(roles).toContain("twins_ok");
    expect(roles.every((r) => /^twins_[a-z0-9_]+$/.test(r))).toBe(true);
    expect(roles).not.toContain("postgres");
  });

  it("returns nothing for a schema without TWINS roles", () => {
    expect(rolesReferencedBySchema("CREATE TABLE a (id int);")).toEqual([]);
  });
});
