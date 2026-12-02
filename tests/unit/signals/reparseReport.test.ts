/**
 * TG-20 shadow re-parse report (Phase C). The report runs telegram-regex-v4 over stored message text in memory and compares it with the stored parse. Every
 * text is SYNTHETIC. The CLI test uses a fake database handle: the script must open a READ ONLY transaction and issue no write statement.
 */
import { describe, expect, it } from "vitest";
import { analyzeTelegramText, analyzeTelegramTextV3, buildReparseReport, outcomeOfAnalysis, renderReparseReport, REPARSE_REPORT_VERSION, type ReparseInputMessage } from "../../../packages/signals/src/index";
import { runCli } from "../../../scripts/ops/parser-reparse-report";

const FULL = "BUY NIFTY 28 NOV 2026 24500 CE ABOVE 120 SL 100 TGT 150";
const PARTIAL = "BUY NIFTY 24500 CE ABOVE 120 TGT 150"; // no SL, no expiry
const FILLER = "Please wait for the buying level\n\nBuy only above 123"; // v3 = equity "ONLY", v4 = refused
const RESULT = "NIFTY 24500 CE PROFIT BOOKED";

function claimOf(text: string): unknown {
  const a = analyzeTelegramTextV3(text);
  return a.kind === "options_claim" ? a.claim : null;
}

describe("TG-20 re-parse report (pure)", () => {
  it("classifies v4 outcomes, including complete versus incomplete claims", () => {
    expect(outcomeOfAnalysis(analyzeTelegramText(FULL))).toBe("claim_complete");
    expect(outcomeOfAnalysis(analyzeTelegramText(PARTIAL))).toBe("claim_incomplete");
    expect(outcomeOfAnalysis(analyzeTelegramText(FILLER))).toBe("refused_no_instrument");
    expect(outcomeOfAnalysis(analyzeTelegramText(RESULT))).toBe("refused_result_report");
    expect(outcomeOfAnalysis(analyzeTelegramText("good morning"))).toBe("none");
    expect(outcomeOfAnalysis(analyzeTelegramText("BUY RELIANCE @ 2500 SL 2450 TGT 2600"))).toBe("signal");
  });

  it("counts v3-stored rows against v4, per channel, with transitions", () => {
    const msgs: ReparseInputMessage[] = [
      { channel: "sig", rawText: FULL, stored: [{ source: "options_claims", parserVersion: "telegram-regex-v3", resultKind: "claim", claim: claimOf(FULL) }] },
      { channel: "sig", rawText: FILLER, stored: [{ source: "signals", parserVersion: "telegram-regex-v3" }] },
      { channel: "sig", rawText: PARTIAL, stored: [{ source: "options_claims", parserVersion: "telegram-regex-v4", resultKind: "claim", claim: claimOf(PARTIAL) }] },
      { channel: "sig", rawText: "hello", stored: [] },
      { channel: "news", rawText: RESULT, stored: [{ source: "options_claims", parserVersion: "telegram-regex-v2", resultKind: "claim", claim: { action: null } }] },
    ];
    const r = buildReparseReport(msgs);
    expect(r.reportVersion).toBe(REPARSE_REPORT_VERSION);
    expect(r.currentParser).toBe("telegram-regex-v4");
    expect(r.totals.messages).toBe(5);
    expect(r.totals.storedByCurrentParser).toBe(1);
    expect(r.totals.storedByOlderParser).toBe(3);
    expect(r.totals.unchanged).toBe(1); // FULL stays a complete claim
    expect(r.totals.changes).toEqual({ "signal -> refused_no_instrument": 1, "claim_incomplete -> refused_result_report": 1 });
    expect(r.totals.claimFieldDifferences).toBe(0);
    expect(r.byChannel["sig"]!.stored).toEqual({ "telegram-regex-v3:claim_complete": 1, "telegram-regex-v3:signal": 1, "telegram-regex-v4:claim_incomplete": 1, not_recorded: 1 });
    expect(r.byChannel["news"]!.v4).toEqual({ refused_result_report: 1 });
  });

  it("flags a stored claim whose fields differ from what v4 extracts", () => {
    const stored = { ...(claimOf(FULL) as Record<string, unknown>), stopLoss: 99 };
    const r = buildReparseReport([{ channel: "c", rawText: FULL, stored: [{ source: "options_claims", parserVersion: "telegram-regex-v3", resultKind: "claim", claim: stored }] }]);
    expect(r.totals.claimFieldDifferences).toBe(1);
  });

  it("the newest stored parser version is the stored view", () => {
    const r = buildReparseReport([{ channel: "c", rawText: FILLER, stored: [{ source: "signals", parserVersion: "telegram-regex-v3" }, { source: "signals", parserVersion: "legacy-unversioned" }] }]);
    expect(r.totals.stored).toEqual({ "telegram-regex-v3:signal": 1 });
  });

  it("the rendered report carries counts and codes, never message text", () => {
    const lines = renderReparseReport(buildReparseReport([{ channel: "c", rawText: "BUY RELIANCE @ 2500 secretword", stored: [] }])).join("\n");
    expect(lines).not.toContain("secretword");
    expect(lines).not.toContain("RELIANCE");
    expect(lines).toContain("read-only");
  });
});

describe("parser-reparse-report CLI", () => {
  function fakeDb(rows: unknown[]) {
    const statements: string[] = [];
    const exec = async (q: { queryChunks?: unknown[] }) => {
      const text = JSON.stringify(q.queryChunks ?? q);
      statements.push(text);
      return { rows: /SELECT s\.channel_identifier/.test(text) ? rows : [] };
    };
    const db = { transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({ execute: exec }), execute: exec };
    return { statements, handle: { db: db as never, close: async () => undefined } };
  }

  it("opens a READ ONLY transaction first and issues no write", async () => {
    const f = fakeDb([{ channel: "sig", raw_text: FILLER, stored: [{ source: "signals", parserVersion: "telegram-regex-v3" }] }]);
    const out: string[] = [];
    const code = await runCli(["--json"], { env: { DATABASE_URL: "postgres://fake" }, out: (l) => out.push(l), err: () => undefined, openDb: () => f.handle });
    expect(code).toBe(0);
    expect(f.statements[0]).toContain("SET TRANSACTION READ ONLY");
    for (const s of f.statements) expect(s).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/);
    const report = JSON.parse(out[0]!);
    expect(report.totals.changes).toEqual({ "signal -> refused_no_instrument": 1 });
  });

  it("rejects bad usage and a missing DATABASE_URL", async () => {
    const io = { out: () => undefined, err: () => undefined };
    expect(await runCli(["--limit", "0"], { env: { DATABASE_URL: "x" }, ...io })).toBe(2);
    expect(await runCli(["--bogus"], { env: { DATABASE_URL: "x" }, ...io })).toBe(2);
    expect(await runCli([], { env: {}, ...io })).toBe(1);
  });
});
