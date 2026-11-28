/** Phase 9 step 12 (GR-10): what the run detail says about the other runs of the same configuration. A different result on the same code is a reproducibility failure and is said so. SYNTHETIC ids. */
import { describe, expect, it } from "vitest";
import { rerunText } from "./BacktestStudio";

const SUM = "a".repeat(64), OTHER = "b".repeat(64);
const run = (id: string, o: { codeCommit?: string | null; resultChecksum?: string | null; sameResult?: boolean | null } = {}) => ({ runId: id, codeCommit: "codeCommit" in o ? (o.codeCommit ?? null) : "abc1234def", resultChecksum: o.resultChecksum ?? SUM, sameResult: o.sameResult ?? true }); // an explicit null means "not recorded"

describe("rerunText", () => {
  it("no result yet, and no rerun yet, say so", () => {
    expect(rerunText([], null)).toBe("no result yet");
    expect(rerunText([], SUM)).toMatch(/^none yet: run the same configuration again/);
  });
  it("every rerun with the same checksum", () => {
    expect(rerunText([run("11111111-0000-4000-8000-000000000001"), run("11111111-0000-4000-8000-000000000002")], SUM)).toBe("2 other run(s), all with the same result checksum");
  });
  it("a DIFFERENT result names the run and the code it ran on (or that the code was not recorded)", () => {
    const t = rerunText([run("11111111-0000-4000-8000-000000000001"), run("22222222-0000-4000-8000-000000000002", { resultChecksum: OTHER, sameResult: false, codeCommit: "f3e3b6943024" }), run("33333333-0000-4000-8000-000000000003", { resultChecksum: OTHER, sameResult: false, codeCommit: null })], SUM);
    expect(t).toBe("2 of 3 other run(s) gave a DIFFERENT result: run 22222222 on code f3e3b6943024; run 33333333 on code not recorded");
  });
});
