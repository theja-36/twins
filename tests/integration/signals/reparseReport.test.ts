/**
 * TG-20 (Phase C) against REAL PostgreSQL: the shadow re-parse report reads stored messages and their stored parse, runs telegram-regex-v4 in memory, and writes
 * NOTHING: its read transaction is READ ONLY (a write inside it is refused by the database), and the claim and signal tables are unchanged afterwards. SYNTHETIC text.
 */
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { buildReparseReport } from "../../../packages/signals/src/reparseReport";
import { analyzeTelegramTextV3 } from "../../../packages/signals/src/extract";
import { loadReparseInput } from "../../../scripts/ops/parser-reparse-report";
import { closeClients, db, owner } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });

const CH = `reparse-${randomUUID().slice(0, 8)}`;
const FULL = "BUY NIFTY 28 NOV 2026 24500 CE ABOVE 120 SL 100 TGT 150";
const RESULT = "NIFTY 24500 CE PROFIT BOOKED";

describe("TG-20 re-parse report (read-only)", () => {
  it("reports v3 -> v4 differences for stored messages and changes nothing", async () => {
    const o = await owner(), src = randomUUID();
    await o.query("insert into telegram_sources (id, channel_identifier) values ($1, $2)", [src, CH]);
    const m1 = randomUUID(), m2 = randomUUID(), m3 = randomUUID();
    for (const [id, ext, text] of [[m1, "1", FULL], [m2, "2", RESULT], [m3, "3", "good morning"]] as const) {
      await o.query("insert into telegram_messages (id, telegram_source_id, external_message_id, message_timestamp, raw_text) values ($1, $2, $3, now(), $4)", [id, src, ext, text]);
    }
    const v3 = analyzeTelegramTextV3(FULL); if (v3.kind !== "options_claim") throw new Error("fixture");
    const insClaim = "insert into options_claims (id, telegram_message_id, parser_version, result_kind, claim, reasons, provenance) values ($1, $2, 'telegram-regex-v3', 'claim', $3::jsonb, '[]'::jsonb, '{}'::jsonb)";
    await o.query(insClaim, [randomUUID(), m1, JSON.stringify(v3.claim)]);
    await o.query(insClaim, [randomUUID(), m2, JSON.stringify({ action: null, underlying: "NIFTY", strike: 24500, optionType: "CE" })]); // what v2 stored for a result report
    const before = await o.query("select (select count(*) from options_claims)::int c, (select count(*) from signals)::int s");

    const input = await loadReparseInput(db as never, 5000);
    const r = buildReparseReport(input.filter((m) => m.channel === CH));
    expect(r.byChannel[CH]).toMatchObject({ messages: 3, storedByOlderParser: 2, unchanged: 1, changes: { "claim_incomplete -> refused_result_report": 1 }, stored: { not_recorded: 1 } });

    const after = await o.query("select (select count(*) from options_claims)::int c, (select count(*) from signals)::int s");
    expect(after.rows[0]).toEqual(before.rows[0]);
  });

  it("the same READ ONLY transaction refuses a write", async () => {
    let code: unknown = null;
    try {
      await db.transaction(async (tx) => {
        await tx.execute(sql`SET TRANSACTION READ ONLY`);
        await tx.execute(sql`insert into telegram_sources (id, channel_identifier) values (gen_random_uuid(), ${`ro-${randomUUID()}`})`);
      });
    } catch (e) { code = (e as { cause?: { code?: unknown }; code?: unknown }).cause?.code ?? (e as { code?: unknown }).code; }
    expect(code).toBe("25006"); // read_only_sql_transaction
  });
});
