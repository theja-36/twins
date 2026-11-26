import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Static checks of migration 0069 (master roadmap WS-6: hand reviews of signal messages). Behaviour is proven on PostgreSQL in tests/integration/quant/r5Intelligence.test.ts. */
const DIR = join(__dirname, "../../../packages/database/drizzle"), sql = readFileSync(join(DIR, "0069_signal_reviews.sql"), "utf8"), statements = sql.split("\n").filter((l) => !l.startsWith("--")).join("\n");
describe("migration 0069: signal reviews", () => {
  it("creates one table tied to the owner, the history and messages of that same history", () => {
    expect(statements.match(/CREATE TABLE/g)).toHaveLength(1); expect(statements).toContain("CREATE TABLE public.quant_signal_reviews");
    expect(statements).toContain("FOREIGN KEY (set_id, user_id) REFERENCES public.quant_signal_sets (id, user_id) ON DELETE RESTRICT");
    expect(statements).toContain("FOREIGN KEY (signal_id, user_id) REFERENCES public.quant_signals (id, user_id) ON DELETE RESTRICT");
    expect(statements).toContain("FOREIGN KEY (link_signal_id, user_id) REFERENCES public.quant_signals (id, user_id) ON DELETE RESTRICT");
    expect([...statements.matchAll(/FOREIGN KEY \(([^)]*)\) REFERENCES public\.quant_/g)].every((m) => (m[1] ?? "").includes("user_id"))).toBe(true); // every key to another owner table carries the owner
  });
  it("a review needs a reason, a known resolution, and a link target exactly when it is a link", () => {
    expect(statements).toContain("CHECK (resolution IN ('LINK_TO_SIGNAL', 'NOT_A_SIGNAL'))");
    expect(statements).toContain("CHECK (char_length(btrim(reason)) BETWEEN 10 AND 400)");
    expect(statements).toContain("CHECK ((resolution = 'LINK_TO_SIGNAL') = (link_signal_id IS NOT NULL))");
    expect(statements).toContain("CHECK (link_signal_id IS NULL OR link_signal_id <> signal_id)");
  });
  it("is append-only and owner-only on the transaction-bound identity", () => {
    expect(statements).toContain("BEFORE UPDATE OR DELETE ON public.quant_signal_reviews FOR EACH ROW EXECUTE FUNCTION public.twins_quant_guard()");
    expect(statements).toContain("BEFORE TRUNCATE ON public.quant_signal_reviews FOR EACH STATEMENT");
    expect(statements).toContain("ALTER TABLE public.quant_signal_reviews FORCE ROW LEVEL SECURITY");
    expect(statements).toContain("USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()))"); expect(statements).not.toContain("current_setting");
  });
  it("is purely additive: it touches no signal, set, outcome, role or grant", () => {
    expect(statements).not.toMatch(/\bDROP\b|\bGRANT\b|\bREVOKE\b|\bCREATE ROLE\b|\bALTER ROLE\b|\bUPDATE public\b|\bDELETE FROM\b/i);
    expect([...statements.matchAll(/ALTER TABLE public\.([a-z_]+)/g)].every((m) => m[1] === "quant_signal_reviews")).toBe(true);
    expect([...statements.matchAll(/CREATE TRIGGER \w+ BEFORE \w+(?: OR \w+)? ON public\.([a-z_]+)/g)].every((m) => m[1] === "quant_signal_reviews")).toBe(true);
  });
  it("sits in the journal directly after 0068 (0070 came later)", () => {
    const journal = JSON.parse(readFileSync(join(DIR, "meta/_journal.json"), "utf8")) as { entries: Array<{ idx: number; tag: string; when: number }> };
    const at = journal.entries.findIndex((e) => e.tag === "0069_signal_reviews"), me = journal.entries[at]!, prev = journal.entries[at - 1]!;
    expect([me.tag, me.idx, prev.tag]).toEqual(["0069_signal_reviews", 69, "0068_alert_read_markers"]); expect(me.when).toBeGreaterThan(prev.when);
  });
});
