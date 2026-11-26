import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Static checks of migration 0068 (master roadmap WS-5: the alert read marker). Behaviour is proven on PostgreSQL in tests/integration/database/alertReadMarkers.test.ts. */
const DIR = join(__dirname, "../../../packages/database/drizzle"), sql = readFileSync(join(DIR, "0068_alert_read_markers.sql"), "utf8");
describe("migration 0068: alert read markers", () => {
  it("creates one owner-tied table that holds a time and nothing else", () => {
    expect(sql.match(/CREATE TABLE/g)).toHaveLength(1);
    expect(sql).toContain('CREATE TABLE "user_alert_read_markers"');
    expect(sql).toContain('FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict');
    expect(sql).toContain("CHECK (\"user_alert_read_markers\".\"scope\" in ('TRADER_ALERTS'))");
    expect(sql).toContain('"seen_through" <= "user_alert_read_markers"."at" + interval \'5 minutes\'');
    expect(sql).not.toMatch(/"(text|summary|detail|payload|message)"/); // no alert content column
  });
  it("is append-only and protected by forced owner-only row-level security", () => {
    expect(sql).toContain('CREATE TRIGGER "user_alert_read_markers_no_update_delete" BEFORE UPDATE OR DELETE ON "user_alert_read_markers"');
    expect(sql).toContain('CREATE TRIGGER "user_alert_read_markers_no_truncate" BEFORE TRUNCATE ON "user_alert_read_markers"');
    expect(sql).toContain('ALTER TABLE "user_alert_read_markers" ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('ALTER TABLE "user_alert_read_markers" FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('CREATE POLICY "user_alert_read_markers_owner_only" ON "user_alert_read_markers" USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()))');
    expect(sql.split("\n").filter((l) => !l.startsWith("--")).join("\n")).not.toContain("current_setting"); // identity is the transaction-bound user (0049), never a settable parameter
  });
  it("is purely additive: it alters, drops and grants nothing else", () => {
    const statements = sql.split("\n").filter((l) => !l.startsWith("--")).join("\n"); // the comments mention a rollback; the statements must not contain one
    expect(statements).not.toMatch(/\bDROP\b|\bGRANT\b|\bREVOKE\b|\bCREATE ROLE\b|\bALTER ROLE\b/i);
    expect([...sql.matchAll(/ALTER TABLE "([a-z_]+)"/g)].every((m) => m[1] === "user_alert_read_markers")).toBe(true);
    expect(sql).not.toMatch(/user_decisions|paper_orders|paper_positions|risk_polic|capital_profile/);
  });
  it("is in the journal directly after 0067", () => {
    const journal = JSON.parse(readFileSync(join(DIR, "meta/_journal.json"), "utf8")) as { entries: Array<{ idx: number; tag: string; when: number }> };
    const i = journal.entries.findIndex((e) => e.tag === "0068_alert_read_markers"), last = journal.entries[i]!, prev = journal.entries[i - 1]!;
    expect([last.tag, last.idx, prev.tag]).toEqual(["0068_alert_read_markers", 68, "0067_quant_intelligence"]); expect(last.when).toBeGreaterThan(prev.when);
  });
});
