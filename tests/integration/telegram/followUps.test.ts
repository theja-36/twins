/**
 * PHASE 9 STEP 19 (TG-06 / SC-01) on REAL PostgreSQL: a channel's REPLY that ends a call withdraws its candidate. The candidate comes from the real Telegram candidate cycle (Stage 03) on a
 * stored parsed claim; the replies carry `replyTo` in their raw payload exactly as the capture client now sends it. Synthetic messages only (FIXTURE): not a real channel.
 *  - a cancellation, an exit, or a stop, target or entry change withdraws the parent's active candidate, once, with the reply in the reason;
 *  - a partial booking, a result claim or unrelated chatter changes nothing;
 *  - a reply in ANOTHER channel to the same message id, or to a message with no candidate, touches nothing;
 *  - an edited parent (a revision row) is still matched by its plain id;
 *  - off by default: nothing is read or changed.
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { createDb } from "../../../packages/database/src/index";
import { DEFAULT_TELEGRAM_CANDIDATE_RUN, runTelegramCandidateCycle } from "../../../packages/signals/src/index";
import { loadFollowUpConfig, runFollowUpCycle } from "../../../services/worker/src/telegramFollowUps";
import { requireTestDatabaseUrl } from "../targetConfig";

const URL_ = requireTestDatabaseUrl(), db = createDb(URL_);
let shared: pg.Client | null = null;
const own = async (): Promise<pg.Client> => { if (!shared) { shared = new pg.Client({ connectionString: URL_ }); await shared.connect(); } return shared; };
afterAll(async () => { await shared?.end().catch(() => undefined); });
const NOW = new Date(), at = (minAgo: number): Date => new Date(NOW.getTime() - minAgo * 60_000);
const ON = { enabled: true, lookbackHours: 24, intervalMs: 60_000 };
const claimJson = () => ({ action: "buy", intent: "long_entry_presumed", underlying: "NIFTY", underlyingAliasUsed: false, strike: 24500, optionType: "CE", compactCodeUnrecognized: false, optionTypeConflict: false, expiry: { status: "missing" }, entry: { type: "above", price: 118 }, stopLoss: 96, targets: [140, 165], levelBasis: "premium", levelBasisConflict: false, impliedUnderlyingView: "bullish" });
async function channel(): Promise<string> { const id = randomUUID(); await (await own()).query("insert into telegram_sources (id, channel_identifier) values ($1, $2)", [id, `tg_chat_-100${Date.now()}${Math.floor(Math.random() * 1e6)}`]); return id; }
async function message(sourceId: string, o: { ext: string; origin?: string; ts: Date; text: string; replyTo?: number }): Promise<string> {
  const id = randomUUID(), payload = { source: "telegram-user-capture", chat: { id: -100, type: "channel" }, message: { id: Number(o.origin ?? o.ext), date: Math.floor(o.ts.getTime() / 1000), text: o.text, ...(o.replyTo ? { replyTo: { messageId: o.replyTo } } : {}) } };
  await (await own()).query("insert into telegram_messages (id, telegram_source_id, external_message_id, message_timestamp, raw_text, origin_message_id, raw_payload) values ($1, $2, $3, $4, $5, $6, $7)", [id, sourceId, o.ext, o.ts, o.text, o.origin ?? o.ext, JSON.stringify(payload)]);
  return id;
}
async function claim(messageId: string): Promise<void> {
  await (await own()).query("insert into options_claims (id, telegram_message_id, parser_version, result_kind, claim, detail, reasons, provenance) values ($1, $2, $3, 'claim', $4, null, '[]', '{}')", [randomUUID(), messageId, `fu-${randomUUID().slice(0, 8)}`, JSON.stringify(claimJson())]);
}
/** A channel with one stored call (message 100) that the real candidate cycle turned into an ACTIVE candidate. */
async function callWithCandidate(): Promise<{ source: string; candidateId: string }> {
  const source = await channel(); await claim(await message(source, { ext: "100", ts: at(30), text: "BUY NIFTY 24500 CE ABOVE 118 SL 96 TGT 140 165" }));
  await runTelegramCandidateCycle({ db, config: { ...DEFAULT_TELEGRAM_CANDIDATE_RUN, enabled: true, forceDataSource: "FIXTURE" as const }, now: () => NOW, scope: { sourceIds: [source] } });
  const k = (await (await own()).query("select k.id, k.state from opportunity_candidates k join options_claims c on c.id = k.claim_id join telegram_messages m on m.id = c.telegram_message_id where m.telegram_source_id = $1", [source])).rows;
  expect(k).toHaveLength(1); expect(["NEW", "IN_RESEARCH", "READY_FOR_DECISION"]).toContain(k[0].state);
  return { source, candidateId: k[0].id as string };
}
const stateOf = async (id: string) => ((await (await own()).query("select state, state_reason from opportunity_candidates where id = $1", [id])).rows[0] ?? {}) as { state?: string; state_reason?: string | null };

describe("channel follow-ups that end a call (TG-06 / SC-01)", () => {
  it("off by default: nothing is read and nothing changes", async () => {
    expect(loadFollowUpConfig({})).toMatchObject({ enabled: false }); expect(() => loadFollowUpConfig({ TWINS_TELEGRAM_FOLLOWUPS_ENABLED: "yes" })).toThrow();
    const c = await callWithCandidate(); await message(c.source, { ext: "101", ts: at(10), text: "Cancel this call", replyTo: 100 });
    expect(await runFollowUpCycle({ db, config: { ...ON, enabled: false }, now: () => NOW, sourceIds: [c.source] })).toMatchObject({ skipped: "DISABLED", withdrawn: 0 });
    expect((await stateOf(c.candidateId)).state).not.toBe("WITHDRAWN");
  });
  it.each([["Cancel this call", "CANCELLATION"], ["Exit now, square off", "EXIT"], ["Trail SL to 110", "STOP_UPDATE"], ["New target 180", "TARGET_UPDATE"]])("a reply %j (%s) withdraws the candidate, once, naming the reply", async (text, rel) => {
    const c = await callWithCandidate(); await message(c.source, { ext: "102", ts: at(10), text, replyTo: 100 });
    expect(await runFollowUpCycle({ db, config: ON, now: () => NOW, sourceIds: [c.source] })).toMatchObject({ examined: 1, withdrawn: 1 });
    const s = await stateOf(c.candidateId); expect(s.state).toBe("WITHDRAWN"); expect(s.state_reason).toContain(`reply 102 to message 100 is a ${rel}`);
    expect(await runFollowUpCycle({ db, config: ON, now: () => NOW, sourceIds: [c.source] })).toMatchObject({ examined: 0, withdrawn: 0 }); // the candidate is no longer active: nothing to do again
  });
  it("a partial booking, a result claim or chatter changes nothing", async () => {
    const c = await callWithCandidate();
    for (const [ext, text] of [["103", "Book partial profits"], ["104", "Target 1 hit"], ["105", "good morning all"]] as const) await message(c.source, { ext, ts: at(10), text, replyTo: 100 });
    const r = await runFollowUpCycle({ db, config: ON, now: () => NOW, sourceIds: [c.source] });
    expect(r).toMatchObject({ examined: 3, withdrawn: 0, ignored: { PARTIAL_BOOKING: 1, OUTCOME_CLAIM: 1, NONE: 1 } });
    expect((await stateOf(c.candidateId)).state).not.toBe("WITHDRAWN");
  });
  it("a reply in ANOTHER channel to the same id, or to a message without a candidate, touches nothing", async () => {
    const c = await callWithCandidate(), other = await channel();
    await message(other, { ext: "106", ts: at(10), text: "Cancel this call", replyTo: 100 }); await message(c.source, { ext: "107", ts: at(10), text: "Cancel this call", replyTo: 99 });
    expect(await runFollowUpCycle({ db, config: ON, now: () => NOW, sourceIds: [c.source, other] })).toMatchObject({ examined: 0, withdrawn: 0 });
    expect((await stateOf(c.candidateId)).state).not.toBe("WITHDRAWN");
  });
  it("a reply to a call that was EDITED still finds it by its plain id", async () => {
    const source = await channel();
    await message(source, { ext: "200", ts: at(40), text: "BUY NIFTY 24500 CE ABOVE 118 SL 96 TGT 140 165" });
    const edit = await message(source, { ext: "200_edit_1_abc", origin: "200", ts: at(35), text: "BUY NIFTY 24500 CE ABOVE 118 SL 96 TGT 140 165" }); await claim(edit);
    await runTelegramCandidateCycle({ db, config: { ...DEFAULT_TELEGRAM_CANDIDATE_RUN, enabled: true, forceDataSource: "FIXTURE" as const }, now: () => NOW, scope: { sourceIds: [source] } });
    const k = (await (await own()).query("select k.id from opportunity_candidates k join options_claims c on c.id = k.claim_id where c.telegram_message_id = $1", [edit])).rows[0];
    expect(k).toBeDefined();
    await message(source, { ext: "201", ts: at(10), text: "Void this, do not enter", replyTo: 200 });
    expect(await runFollowUpCycle({ db, config: ON, now: () => NOW, sourceIds: [source] })).toMatchObject({ withdrawn: 1 });
    expect((await stateOf(k.id as string)).state).toBe("WITHDRAWN");
  });
});
